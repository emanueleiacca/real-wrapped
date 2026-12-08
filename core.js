/**
 * Real Wrapped — core logic (pure functions, no DOM).
 * Works in the browser (window.RW) and in Node (module.exports) for testing.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RW = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /** Detect the format of one JSON file from Spotify's data export. */
  function detectFormat(rows) {
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const r = rows[0];
    if (r && "ms_played" in r && "ts" in r) return "extended";
    if (r && "msPlayed" in r && "endTime" in r) return "account";
    return null;
  }

  /** "Android OS 14 API 34 (Google, Pixel 7)" -> "Android" etc. */
  function platformFamily(p) {
    const s = (p || "").toLowerCase();
    if (!s) return "Unknown";
    if (s.includes("web_player") || s.includes("web player")) return "Web player";
    if (s.includes("android")) return "Android";
    if (s.includes("ios") || s.includes("iphone") || s.includes("ipad")) return "iOS";
    if (s.includes("windows")) return "Windows";
    if (s.includes("os x") || s.includes("osx") || s.includes("mac")) return "macOS";
    if (s.includes("linux")) return "Linux";
    if (s.includes("web") || s.includes("browser") || s.includes("chrome") || s.includes("firefox")) return "Web player";
    if (s.includes("cast") || s.includes("sonos") || s.includes("speaker") || s.includes("tv") || s.includes("playstation") || s.includes("xbox")) return "Speaker / TV / console";
    return "Other";
  }

  /**
   * Normalise rows to a common shape:
   * {ts, ms, track, artist, album, uri, kind, platform, country, reasonStart, reasonEnd,
   *  shuffle, skipped, offline, incognito}
   * Fields not present in the "account" format are null.
   */
  function normalize(rows, format) {
    const out = [];
    if (format === "extended") {
      for (const r of rows) {
        const isTrack = !!r.master_metadata_track_name;
        const isEpisode = !!r.episode_name;
        const isBook = !!r.audiobook_title;
        out.push({
          ts: Date.parse(r.ts),
          ms: r.ms_played | 0,
          track: isTrack ? r.master_metadata_track_name : isEpisode ? r.episode_name : isBook ? r.audiobook_chapter_title || r.audiobook_title : null,
          artist: isTrack ? r.master_metadata_album_artist_name : isEpisode ? r.episode_show_name : isBook ? r.audiobook_title : null,
          album: isTrack ? r.master_metadata_album_album_name || null : null,
          uri: r.spotify_track_uri || r.spotify_episode_uri || r.audiobook_uri || null,
          kind: isTrack ? "music" : isEpisode ? "podcast" : isBook ? "audiobook" : "other",
          platform: platformFamily(r.platform),
          country: r.conn_country || null,
          reasonStart: r.reason_start || null,
          reasonEnd: r.reason_end || null,
          shuffle: r.shuffle ?? null,
          skipped: r.skipped ?? null,
          offline: r.offline ?? null,
          incognito: r.incognito_mode ?? null,
        });
      }
    } else if (format === "account") {
      for (const r of rows) {
        const ts = Date.parse(r.endTime.replace(" ", "T") + ":00Z"); // UTC, minute precision
        const isEpisode = "episodeName" in r || "podcastName" in r;
        out.push({
          ts, ms: r.msPlayed | 0,
          track: isEpisode ? r.episodeName : r.trackName,
          artist: isEpisode ? r.podcastName : r.artistName,
          album: null, uri: null, kind: isEpisode ? "podcast" : "music",
          platform: null, country: null, reasonStart: null, reasonEnd: null,
          shuffle: null, skipped: null, offline: null, incognito: null,
        });
      }
    }
    return out.filter((s) => Number.isFinite(s.ts) && s.track);
  }

  /** Merge parsed files; extended wins over account data (avoids double counting). */
  function mergeFiles(files) {
    const hasExtended = files.some((f) => f.format === "extended");
    const used = files.filter((f) => !hasExtended || f.format === "extended");
    const streams = [];
    const seen = new Set();
    let duplicates = 0;
    for (const f of used) for (const s of normalize(f.rows, f.format)) {
      const k = s.ts + "|" + (s.uri || s.track) + "|" + s.ms;
      if (seen.has(k)) { duplicates++; continue; }
      seen.add(k); streams.push(s);
    }
    streams.sort((a, b) => a.ts - b.ts);
    return {
      streams,
      format: hasExtended ? "extended" : used.length ? "account" : null,
      filesUsed: used.map((f) => f.name),
      filesIgnored: files.filter((f) => !used.includes(f)).map((f) => f.name),
      duplicates,
    };
  }

  /** Distinct values of a field (sorted by frequency), for building filter menus. */
  function distinct(streams, field) {
    const c = new Map();
    for (const s of streams) if (s[field] != null) c.set(s[field], (c.get(s[field]) || 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1]).map(([v, n]) => ({ value: v, count: n }));
  }

  function years(streams) {
    return [...new Set(streams.map((s) => new Date(s.ts).getUTCFullYear()))].sort((a, b) => b - a);
  }

  /**
   * Filter streams. All options optional; "any"/null means no constraint.
   * opts = {from, to (exclusive, ms), minSeconds, kind, platform, country,
   *         shuffle: "on"|"off", skipped: "exclude"|"only", offline: "on"|"off",
   *         incognito: "exclude"|"only", hours: [h0,h1) local, days: "weekdays"|"weekend",
   *         reasonEnd, search (artist/track substring), tzOffsetFn}
   */
  function filterStreams(streams, o) {
    const minMs = (o.minSeconds || 0) * 1000;
    const q = o.search ? norm(o.search) : null;
    const tri = (v, mode, onVal, offVal) => !mode || mode === "any" || (mode === onVal ? v === true : mode === offVal ? v !== true : true);
    return streams.filter((s) => {
      if (o.from != null && s.ts < o.from) return false;
      if (o.to != null && s.ts >= o.to) return false;
      if (s.ms < minMs) return false;
      if (o.kind && o.kind !== "all" && s.kind !== o.kind) return false;
      if (o.platform && o.platform !== "any" && s.platform !== o.platform) return false;
      if (o.country && o.country !== "any" && s.country !== o.country) return false;
      if (o.reasonEnd && o.reasonEnd !== "any" && s.reasonEnd !== o.reasonEnd) return false;
      if (o.started && o.started !== "any" && startGroup(s.reasonStart) !== o.started) return false;
      if (!tri(s.shuffle, o.shuffle, "on", "off")) return false;
      if (!tri(s.offline, o.offline, "on", "off")) return false;
      if (o.skipped === "exclude" && s.skipped === true) return false;
      if (o.skipped === "only" && s.skipped !== true) return false;
      if (o.incognito === "exclude" && s.incognito === true) return false;
      if (o.incognito === "only" && s.incognito !== true) return false;
      if (o.hours || o.days) {
        const d = new Date(s.ts); // local time of the viewer's browser
        if (o.hours) { const h = d.getHours(); if (h < o.hours[0] || h >= o.hours[1]) return false; }
        if (o.days) { const wd = d.getDay(); const we = wd === 0 || wd === 6; if (o.days === "weekend" ? !we : we) return false; }
      }
      if (q && !norm(s.artist).includes(q) && !norm(s.track).includes(q) && !norm(s.album).includes(q)) return false;
      return true;
    });
  }

  /** How a play started: "chosen" (you tapped it), "auto" (previous track ended / autoplay), "skip" (you skipped to it). */
  function startGroup(r) {
    if (r === "clickrow" || r === "playbtn" || r === "remote") return "chosen";
    if (r === "trackdone" || r === "appload" || r === "trackerror") return "auto";
    if (r === "fwdbtn" || r === "backbtn") return "skip";
    return "other";
  }

  function norm(x) {
    return (x || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").normalize("NFC")
      .replace(/\s*[\(\[][^\)\]]*?(remaster|feat\.?|ft\.|with|radio edit|single version|mono|stereo)[^\)\]]*[\)\]]/g, "")
      .replace(/\s+-\s+((\d{4}\s+)?(digital(ly)?\s+)?remaster(ed)?(\s+\d{4})?(\s+version)?|radio edit|single version|mono|stereo|feat\.?.*)$/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  }
  /** Group versions of the same song (remasters, radio edits, single/album releases) together. */
  const trackKey = (s) => {
    const n = norm(s.track);
    return n ? "n:" + (norm(s.artist) || s.artist) + "|" + n : s.uri || s.track;
  };

  /** Rank tracks, artists, albums. metric: "minutes" | "plays". */
  function aggregate(streams, metric = "minutes") {
    const groups = { tracks: new Map(), artists: new Map(), albums: new Map() };
    let totalMs = 0, skips = 0, skipKnown = 0;
    const first = new Map();
    const add = (map, key, base, s) => {
      let g = map.get(key);
      if (!g) map.set(key, (g = { key, ...base, ms: 0, plays: 0, skips: 0, first: s.ts, last: s.ts }));
      g.ms += s.ms; g.plays += 1; if (s.skipped === true) g.skips += 1; g.last = s.ts;
    };
    for (const s of streams) {
      totalMs += s.ms;
      if (s.skipped != null) { skipKnown++; if (s.skipped) skips++; }
      add(groups.tracks, trackKey(s), { track: s.track, artist: s.artist, album: s.album, uri: s.uri }, s);
      add(groups.artists, norm(s.artist) || s.artist, { artist: s.artist }, s);
      if (s.album) add(groups.albums, norm(s.artist) + "|" + norm(s.album), { album: s.album, artist: s.artist }, s);
    }
    const by = metric === "plays" ? (a, b) => b.plays - a.plays || b.ms - a.ms : (a, b) => b.ms - a.ms || b.plays - a.plays;
    const rank = (m) => [...m.values()].sort(by).map((x, i) => ({ ...x, rank: i + 1, minutes: x.ms / 60000 }));
    return {
      tracks: rank(groups.tracks), artists: rank(groups.artists), albums: rank(groups.albums),
      totalMinutes: totalMs / 60000, streams: streams.length,
      skipRate: skipKnown ? skips / skipKnown : null,
    };
  }

  /** Minutes per bucket: "hour" (0-23 local), "weekday" (0=Mon), "month" (YYYY-MM). */
  function histogram(streams, by) {
    const m = new Map();
    for (const s of streams) {
      const d = new Date(s.ts);
      const k = by === "hour" ? d.getHours() : by === "weekday" ? (d.getDay() + 6) % 7
        : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      m.set(k, (m.get(k) || 0) + s.ms / 60000);
    }
    if (by === "hour") return Array.from({ length: 24 }, (_, h) => ({ k: h, v: m.get(h) || 0 }));
    if (by === "weekday") return Array.from({ length: 7 }, (_, d) => ({ k: d, v: m.get(d) || 0 }));
    return [...m.entries()].sort().map(([k, v]) => ({ k, v }));
  }

  /**
   * Fun facts for the selected period.
   * all: every stream (needed for "first time ever" discoveries); sel: filtered streams; minMs: play threshold.
   */
  function facts(all, sel, minMs = 30000) {
    if (!sel.length) return null;
    const from = sel[0].ts;
    const firstArtist = new Map();
    for (const s of all) {
      if (s.kind !== "music" || s.ms < minMs) continue;
      const k = norm(s.artist) || s.artist;
      if (!firstArtist.has(k)) firstArtist.set(k, s.ts);
    }
    const days = new Map(), trackDay = new Map(), skipped = new Map(), countries = new Map(), newArtists = new Map();
    for (const s of sel) {
      const day = new Date(s.ts).toISOString().slice(0, 10);
      days.set(day, (days.get(day) || 0) + s.ms);
      const tk = day + "§" + trackKey(s);
      const td = trackDay.get(tk) || { day, track: s.track, artist: s.artist, plays: 0 };
      td.plays++; trackDay.set(tk, td);
      if (s.country) countries.set(s.country, (countries.get(s.country) || 0) + s.ms);
      const ak = norm(s.artist) || s.artist;
      if (s.kind === "music" && (firstArtist.get(ak) ?? Infinity) >= from) {
        const n = newArtists.get(ak) || { artist: s.artist, ms: 0, first: firstArtist.get(ak) };
        n.ms += s.ms; newArtists.set(ak, n);
      }
    }
    for (const s of all) if (s.skipped === true && s.ts >= from && s.ts <= sel[sel.length - 1].ts && s.kind === "music") {
      const k = trackKey(s);
      const x = skipped.get(k) || { track: s.track, artist: s.artist, skips: 0 };
      x.skips++; skipped.set(k, x);
    }
    const topDay = [...days.entries()].sort((a, b) => b[1] - a[1])[0];
    const obsession = [...trackDay.values()].sort((a, b) => b.plays - a.plays)[0];
    // longest streak of consecutive days with at least one play
    const dayList = [...days.keys()].sort();
    let best = 1, cur = 1;
    for (let i = 1; i < dayList.length; i++) {
      cur = Date.parse(dayList[i]) - Date.parse(dayList[i - 1]) === 86400000 ? cur + 1 : 1;
      best = Math.max(best, cur);
    }
    return {
      topDay: topDay ? { day: topDay[0], minutes: topDay[1] / 60000 } : null,
      obsession,
      mostSkipped: [...skipped.values()].sort((a, b) => b.skips - a.skips).slice(0, 3),
      newArtists: [...newArtists.values()].sort((a, b) => b.ms - a.ms).map((x) => ({ ...x, minutes: x.ms / 60000 })),
      countries: [...countries.entries()].sort((a, b) => b[1] - a[1]).map(([c, ms]) => ({ country: c, minutes: ms / 60000 })),
      activeDays: days.size,
      streak: dayList.length ? best : 0,
    };
  }

  /** Approximate Wrapped window: 1 Jan – 15 Nov (Spotify doesn't publish the exact cut-off). */
  const wrappedWindow = (y) => ({ from: Date.UTC(y, 0, 1), to: Date.UTC(y, 10, 16) });
  const yearWindow = (y) => ({ from: Date.UTC(y, 0, 1), to: Date.UTC(y + 1, 0, 1) });

  return { detectFormat, platformFamily, normalize, mergeFiles, distinct, years, filterStreams, aggregate, histogram, facts, startGroup, wrappedWindow, yearWindow, norm };
});
