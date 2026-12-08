// Generates a FAKE Spotify extended-streaming-history file for testing the page.
// Usage: node sample/generate-sample.js  -> sample/Streaming_History_Audio_SAMPLE.json
const fs = require("fs");
const path = require("path");

let seed = 42;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);

const artists = ["Neon Tram", "Lucia Vesuvio", "Basement Saints", "Kilowatt Choir", "Marea Bassa",
  "The Paper Cranes", "DJ Pignasecca", "Velvet Ostrich", "Orbit Kids", "Sirena Rossa", "Low Tide Club", "Fumo & Ferro"];
const words = ["Night", "Rome", "Static", "Mare", "Bus 7", "Concrete", "Lemon", "Tekno", "Saturday", "Paris", "Echo", "Glass"];
const tracks = [];
artists.forEach((a, i) => {
  const n = 3 + (i % 4);
  for (let j = 0; j < n; j++) tracks.push({
    artist: a, name: `${words[(i + j * 5) % words.length]} ${["Song", "Loop", "Dub", "Walk"][j % 4]}`,
    uri: `spotify:track:FAKE${i}x${j}`, len: 120000 + Math.floor(rnd() * 240000),
  });
});
// Zipf-like weights, but with some "long" tracks to show minutes != plays
const weights = tracks.map((_, i) => 1 / Math.pow(i + 1, 0.9));
const W = weights.reduce((a, b) => a + b);
const pick = () => { let r = rnd() * W; for (let i = 0; i < tracks.length; i++) { r -= weights[i]; if (r <= 0) return tracks[i]; } return tracks[0]; };

const rows = [];
let t = Date.UTC(2025, 9, 1);
const end = Date.UTC(2026, 11, 1);
while (t < end) {
  const tr = pick();
  const skipped = rnd() < 0.25;
  const ms = skipped ? Math.floor(rnd() * 25000) : tr.len - Math.floor(rnd() * 5000);
  t += ms + Math.floor(rnd() * 4 * 3600000);
  rows.push({
    ts: new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z"), ms_played: ms,
    platform: ["Android OS 14 API 34 (Google, Pixel 7)", "Windows 10 (10.0.19045; x64)", "iOS 17.1 (iPhone14,5)", "web_player windows 10;chrome 120"][Math.floor(rnd() * 4)],
    conn_country: t < Date.UTC(2026, 8, 1) ? "IT" : "FR",
    master_metadata_track_name: tr.name, master_metadata_album_artist_name: tr.artist,
    master_metadata_album_album_name: tr.artist + " LP", spotify_track_uri: tr.uri,
    episode_name: null, episode_show_name: null, spotify_episode_uri: null,
    reason_start: "trackdone", reason_end: skipped ? "fwdbtn" : rnd() < 0.1 ? "endplay" : "trackdone",
    shuffle: rnd() < 0.4, skipped, offline: rnd() < 0.1, incognito_mode: rnd() < 0.03,
  });
}
// a few podcast episodes
for (let k = 0; k < 40; k++) rows.push({
  ts: new Date(Date.UTC(2026, 3, 1) + k * 86400000).toISOString().replace(/\.\d{3}Z$/, "Z"), ms_played: 1800000,
  master_metadata_track_name: null, master_metadata_album_artist_name: null, spotify_track_uri: null,
  episode_name: `Episode ${k}`, episode_show_name: "Fake Data Podcast", spotify_episode_uri: `spotify:episode:FAKE${k}`,
});
const out = path.join(__dirname, "Streaming_History_Audio_SAMPLE.json");
fs.writeFileSync(out, JSON.stringify(rows));
console.log(`wrote ${rows.length} rows -> ${out}`);
