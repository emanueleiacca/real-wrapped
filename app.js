/* Real Wrapped — UI layer. Depends on core.js (window.RW) and JSZip. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const t = (...a) => I18N.t(...a);
  const fmt = (n) => Math.round(n).toLocaleString(I18N.locale);
  const dfmt = (ms, opts = { day: "numeric", month: "short", year: "numeric" }) => new Date(ms).toLocaleDateString(I18N.locale, opts);
  // status line is re-rendered on language change
  let statusFn = null;
  const setStatus = (fn) => { statusFn = fn; $("loadStatus").innerHTML = fn ? fn() : ""; };
  const DAY = 86400000;
  const state = { data: null, real: null, filtered: null, periodLabel: "", isSample: false };

  /* ---------------- loading ---------------- */
  async function readFiles(fileList) {
    const parsed = [];
    for (const file of fileList) {
      const name = file.name.toLowerCase();
      if (name.endsWith(".zip")) {
        const zip = await JSZip.loadAsync(file);
        const entries = Object.values(zip.files).filter((e) => !e.dir && /streaming_?history.*\.json$/i.test(e.name.replace(/\s/g, "_")));
        for (const e of entries) tryParse(e.name, await e.async("string"), parsed);
      } else if (name.endsWith(".json")) {
        tryParse(file.name, await file.text(), parsed);
      }
    }
    return parsed;
  }
  function tryParse(name, text, out) {
    try {
      const rows = JSON.parse(text);
      const format = RW.detectFormat(rows);
      if (format) out.push({ name: name.split("/").pop(), format, rows });
    } catch { /* not a streaming-history file */ }
  }

  async function load(files, isSample = false) {
    setStatus(() => esc(t("loading")));
    try {
      const parsed = await readFiles(files);
      if (!parsed.length) {
        setStatus(() => esc(t("not_found")));
        return;
      }
      state.data = RW.mergeFiles(parsed);
      state.isSample = isSample;
      const s = state.data.streams;
      setStatus(() => (isSample ? t("example") : "") + t("found", fmt(s.length), dfmt(s[0].ts), dfmt(s[s.length - 1].ts)) +
        (state.data.format === "extended" ? "" : t("account_note")));
      buildMenus();
      $("realPanel").hidden = false;
      render();
    } catch (err) {
      console.error(err);
      setStatus(() => esc(t("read_error", err.message)));
    }
  }

  /* ---------------- filter menus ---------------- */
  function options(el, list, first) {
    el.innerHTML = (first ? `<option value="any">${first}</option>` : "") + list.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join("");
  }
  function buildMenus() {
    const S = state.data.streams;
    const keep = ["fPeriod", "fPlatform", "fCountry"].map((id) => [id, $(id).value]);
    const ys = RW.years(S);
    const per = [];
    for (const y of ys) per.push([`wrapped:${y}`, t("p_wrapped", y)], [`year:${y}`, t("p_year", y)]);
    per.push(["last30", t("p_30")], ["last180", t("p_180")], ["last365", t("p_365")], ["all", t("p_all")], ["custom", t("p_custom")]);
    options($("fPeriod"), per);
    const iso = (t) => new Date(t).toISOString().slice(0, 10);
    if (!$("fFrom").value) { $("fFrom").value = iso(S[0].ts); $("fTo").value = iso(S[S.length - 1].ts); }
    $("fFrom").min = $("fTo").min = iso(S[0].ts); $("fFrom").max = $("fTo").max = iso(S[S.length - 1].ts);

    const ext = state.data.format === "extended";
    $("extFilters").classList.toggle("disabled", !ext);
    $("extFilters").querySelectorAll("select").forEach((el) => (el.disabled = !ext));
    $("albumsCol").hidden = !ext;
    options($("fPlatform"), RW.distinct(S, "platform").map((x) => [x.value, `${x.value} (${fmt(x.count)})`]), t("any_device"));
    let names = null;
    try { names = new Intl.DisplayNames([I18N.locale], { type: "region" }); } catch {}
    options($("fCountry"), RW.distinct(S, "country").map((x) => [x.value, `${names ? names.of(x.value) : x.value} (${fmt(x.count)})`]), t("any_country"));
    for (const [id, v] of keep) if (v && [...$(id).options].some((o) => o.value === v)) $(id).value = v;
  }

  function periodWindow(v) {
    const S = state.data.streams, last = S[S.length - 1].ts;
    const [kind, y] = v.split(":");
    if (kind === "wrapped") return RW.wrappedWindow(+y);
    if (kind === "year") return RW.yearWindow(+y);
    if (kind === "last30") return { from: last - 30 * DAY, to: last + 1 };
    if (kind === "last180") return { from: last - 182 * DAY, to: last + 1 };
    if (kind === "last365") return { from: last - 365 * DAY, to: last + 1 };
    if (kind === "custom") return { from: Date.parse($("fFrom").value + "T00:00:00Z"), to: Date.parse($("fTo").value + "T00:00:00Z") + DAY };
    return { from: null, to: null };
  }

  function currentFilters() {
    const h = $("fHours").value;
    return {
      ...periodWindow($("fPeriod").value),
      minSeconds: +$("fMin").value, kind: $("fKind").value, search: $("fSearch").value.trim() || null,
      hours: h ? h.split("-").map(Number) : null, days: $("fDays").value || null,
      platform: $("fPlatform").value, country: $("fCountry").value, shuffle: $("fShuffle").value,
      skipped: $("fSkipped").value, offline: $("fOffline").value, incognito: $("fIncognito").value,
      started: $("fStarted").value,
    };
  }

  function describeFilters() {
    const parts = [$("fPeriod").selectedOptions[0].textContent];
    if ($("fPeriod").value === "custom") parts[0] = `${$("fFrom").value} → ${$("fTo").value}`;
    for (const id of ["fHours", "fDays", "fPlatform", "fCountry"]) if ($(id).value && $(id).value !== "any") parts.push($(id).selectedOptions[0].textContent.replace(/ \([\d.,\s\u202f]+\)$/, ""));
    if ($("fSearch").value.trim()) parts.push(`"${$("fSearch").value.trim()}"`);
    return parts.join(" · ");
  }

  /* ---------------- render ---------------- */
  function render() {
    if (!state.data) return;
    $("customRange").hidden = $("fPeriod").value !== "custom";
    const metric = $("fMetric").value, top = +$("fTop").value;
    const f = currentFilters();
    state.filtered = RW.filterStreams(state.data.streams, f);
    // skip rate must ignore the "min seconds" threshold, otherwise most skips are already filtered out
    const skipBase = RW.aggregate(RW.filterStreams(state.data.streams, { ...f, minSeconds: 0, skipped: "any" })).skipRate;
    state.real = RW.aggregate(state.filtered, metric);
    state.periodLabel = describeFilters();
    const r = state.real;
    const uniqueDays = new Set(state.filtered.map((s) => new Date(s.ts).toDateString())).size;

    const tiles = [
      [fmt(r.totalMinutes), t("st_minutes")],
      [fmt(r.totalMinutes / 60), t("st_hours")],
      [fmt(r.streams), t("st_plays")],
      [fmt(r.tracks.length), t("st_songs")],
      [fmt(r.artists.length), t("st_artists")],
      [uniqueDays ? fmt(r.totalMinutes / uniqueDays) : "0", t("st_perday")],
    ];
    if (skipBase != null) tiles.push([(skipBase * 100).toFixed(0) + "%", t("st_skipped")]);
    $("stats").innerHTML = tiles.map(([v, l]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`).join("");

    const line = (x, title, sub) =>
      `<li><span class="t">${esc(title)}</span>${sub ? `<span class="s">${esc(sub)}</span>` : ""}<span class="m">${esc(t("line", fmt(x.minutes), fmt(x.plays), x.skips ? fmt(x.skips) : 0))}</span></li>`;
    const empty = `<li class='empty'>${esc(t("empty"))}</li>`;
    $("topTracks").innerHTML = r.tracks.slice(0, top).map((t) => line(t, t.track, t.artist)).join("") || empty;
    $("topArtists").innerHTML = r.artists.slice(0, top).map((a) => line(a, a.artist)).join("") || empty;
    $("topAlbums").innerHTML = r.albums.slice(0, top).map((a) => line(a, a.album, a.artist)).join("") || empty;

    renderFacts(RW.facts(state.data.streams, state.filtered, f.minSeconds * 1000));

    bars($("chHour"), RW.histogram(state.filtered, "hour"), (k) => k);
    bars($("chWeek"), RW.histogram(state.filtered, "weekday"), (k) => t("weekdays")[k]);
    bars($("chMonth"), RW.histogram(state.filtered, "month"), (k) => dfmt(Date.parse(k + "-15"), { month: "short" }).replace(".", "") + (k.endsWith("-01") ? " " + k.slice(2, 4) : ""));
  }

  const FLAGS = { IT: "🇮🇹", FR: "🇫🇷", ES: "🇪🇸", DE: "🇩🇪", GB: "🇬🇧", US: "🇺🇸", CH: "🇨🇭", NL: "🇳🇱", PT: "🇵🇹", BE: "🇧🇪", AT: "🇦🇹", MT: "🇲🇹", MX: "🇲🇽", CA: "🇨🇦" };
  function renderFacts(fx) {
    const el = $("facts");
    if (!fx || !state.filtered.length) { el.innerHTML = ""; return; }
    const date = (d) => dfmt(Date.parse(d + "T12:00:00Z"));
    const cards = [];
    if (fx.topDay) cards.push([t("f_bigday"), `${fmt(fx.topDay.minutes)} min`, date(fx.topDay.day)]);
    if (fx.obsession && fx.obsession.plays > 1) cards.push([t("f_obs"), t("f_obs_v", fx.obsession.plays), `${fx.obsession.track} — ${fx.obsession.artist}, ${date(fx.obsession.day)}`]);
    cards.push([t("f_streak"), t("f_streak_v", fmt(fx.streak)), t("f_streak_s", fmt(fx.activeDays))]);
    if (fx.newArtists.length) cards.push([t("f_new"), t("f_new_v", fmt(fx.newArtists.length)), t("f_new_s", fx.newArtists.slice(0, 3).map((a) => a.artist).join(", "))]);
    if (fx.mostSkipped.length) cards.push([t("f_skip"), fx.mostSkipped[0].track, t("f_skip_s", fx.mostSkipped[0].artist, fx.mostSkipped[0].skips)]);
    if (fx.countries.length > 1) cards.push([t("f_ctry"), t("f_ctry_v", fx.countries.length),
      fx.countries.slice(0, 5).map((c) => `${FLAGS[c.country] || c.country} ${fmt(c.minutes)}′`).join("  ")]);
    el.innerHTML = cards.map(([k, v, sub]) => `<div class="fact"><span class="k">${esc(k)}</span><b>${esc(v)}</b><span class="sub">${esc(sub)}</span></div>`).join("");
  }

  function bars(el, data, label) {
    const max = Math.max(1, ...data.map((d) => d.v));
    el.style.setProperty("--n", data.length);
    el.innerHTML = data.map((d) =>
      `<div class="bar" title="${esc(String(d.k))}: ${fmt(d.v)} min"><i style="height:${(d.v / max) * 100}%"></i><span>${esc(String(label(d.k)))}</span></div>`).join("");
  }

  /* ---------------- exports ---------------- */
  function download(name, content, type) {
    const blob = content instanceof Blob ? content : new Blob([content], { type });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function exportCsv() {
    if (!state.real) return;
    const q = (s) => `"${String(s ?? "").replace(/"/g, '""')}"`;
    const rows = ["rank,track,artist,album,minutes,plays,skips",
      ...state.real.tracks.map((t) => [t.rank, q(t.track), q(t.artist), q(t.album), t.minutes.toFixed(1), t.plays, t.skips].join(","))];
    download("real-wrapped-tracks.csv", rows.join("\n"), "text/csv");
  }

  function fit(ctx, text, maxW) {
    if (ctx.measureText(text).width <= maxW) return text;
    let t = text;
    while (t.length > 1 && ctx.measureText(t + "…").width > maxW) t = t.slice(0, -1);
    return t + "…";
  }
  async function makeStory() {
    if (!state.real) return;
    const c = $("storyCanvas"), ctx = c.getContext("2d");
    try { await document.fonts.ready; } catch {}
    const F = (w, s) => `${w} ${s}px "Figtree", system-ui, sans-serif`;
    const g = ctx.createLinearGradient(0, 0, 1080, 1920);
    g.addColorStop(0, "#1a4d2e"); g.addColorStop(0.5, "#121212"); g.addColorStop(1, "#0b2a17");
    ctx.fillStyle = g; ctx.fillRect(0, 0, 1080, 1920);
    ctx.fillStyle = "rgba(29,185,84,.22)"; ctx.beginPath(); ctx.arc(980, 180, 320, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "rgba(30,215,96,.10)"; ctx.beginPath(); ctx.arc(80, 1700, 380, 0, Math.PI * 2); ctx.fill();

    ctx.fillStyle = "#ffffff"; ctx.font = F(500, 34);
    ctx.fillText(fit(ctx, (state.isSample ? t("story_sample") : "") + state.periodLabel, 920), 80, 230);
    ctx.font = F(700, 104); ctx.fillText(t("story_my"), 80, 350);
    ctx.fillStyle = "#1ed760"; ctx.fillText("Wrapped", 80, 455);
    ctx.fillStyle = "#ffffff"; ctx.font = F(400, 40);
    ctx.fillText(t("story_min", fmt(state.real.totalMinutes)), 80, 520);

    const block = (title, items, y0, label) => {
      ctx.fillStyle = "#1ed760"; ctx.font = F(900, 44); ctx.fillText(title, 80, y0);
      items.forEach((x, i) => {
        const y = y0 + 90 + i * 100;
        ctx.fillStyle = "rgba(255,255,255,.35)"; ctx.font = F(900, 64); ctx.fillText(String(i + 1), 80, y + 18);
        ctx.fillStyle = "#ffffff"; ctx.font = F(700, 48); ctx.fillText(fit(ctx, label(x)[0], 820), 170, y);
        ctx.fillStyle = "#b3b3b3"; ctx.font = F(400, 32); ctx.fillText(fit(ctx, label(x)[1], 820), 170, y + 44);
      });
    };
    block(t("story_songs"), state.real.tracks.slice(0, 5), 620, (t) => [t.track, `${t.artist} · ${fmt(t.minutes)} min`]);
    block(t("story_artists"), state.real.artists.slice(0, 5), 1220, (a) => [a.artist, t("line", fmt(a.minutes), fmt(a.plays), 0)]);
    ctx.fillStyle = "#b3b3b3"; ctx.font = F(500, 30);
    ctx.fillText(t("story_get"), 80, 1840);

    c.toBlob(async (blob) => {
      const file = new File([blob], "my-real-wrapped.png", { type: "image/png" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: "My real Wrapped" }); return; } catch {}
      }
      download("my-real-wrapped.png", blob);
    }, "image/png");
  }

  /* ---------------- wiring ---------------- */
  const drop = $("drop");
  $("fileInput").addEventListener("change", (e) => load([...e.target.files]));
  ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => load([...e.dataTransfer.files]));
  drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") $("fileInput").click(); });
  $("loadSample").addEventListener("click", async () => {
    setStatus(() => esc(t("sample_loading")));
    const blob = await (await fetch("sample/Streaming_History_Audio_SAMPLE.json")).blob();
    load([new File([blob], "Streaming_History_Audio_SAMPLE.json")], true);
  });
  ["fPeriod", "fFrom", "fTo", "fHours", "fDays", "fKind", "fMin", "fPlatform", "fCountry", "fShuffle", "fSkipped", "fOffline", "fIncognito", "fStarted", "fMetric", "fTop"]
    .forEach((id) => $(id).addEventListener("change", render));
  let deb; $("fSearch").addEventListener("input", () => { clearTimeout(deb); deb = setTimeout(render, 200); });
  $("resetBtn").addEventListener("click", () => {
    document.querySelectorAll("#realPanel select").forEach((s) => (s.selectedIndex = 0));
    $("fMin").value = "30"; $("fKind").value = "music"; $("fTop").value = "20"; $("fSearch").value = "";
    render();
  });
  // share buttons
  const SITE = "https://emanueleiacca.github.io/real-wrapped/";
  const shareLinks = () => {
    $("shWa").href = "https://wa.me/?text=" + encodeURIComponent(t("share_msg") + " " + SITE);
    $("shLi").href = "https://www.linkedin.com/sharing/share-offsite/?url=" + encodeURIComponent(SITE);
  };
  shareLinks();
  $("shCopy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(SITE); $("shCopy").textContent = t("copied"); }
    catch { prompt(t("copy_prompt"), SITE); }
    setTimeout(() => ($("shCopy").textContent = t("copy_link")), 2000);
  });

  // language switcher
  document.querySelectorAll(".langs button").forEach((b) => b.addEventListener("click", () => I18N.set(b.dataset.lang)));
  document.addEventListener("langchange", () => {
    shareLinks();
    if (statusFn) $("loadStatus").innerHTML = statusFn();
    if (state.data) { buildMenus(); render(); }
  });

  $("storyBtn").addEventListener("click", makeStory);
  $("csvBtn").addEventListener("click", exportCsv);
})();
