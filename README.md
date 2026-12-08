# Real Wrapped

Compute your **real** top tracks, artists and albums from the minutes you actually played
(`ms_played` in Spotify's privacy export), with filters Wrapped doesn't have.

Live: https://emanueleiacca.github.io/real-wrapped/

## How it works
1. The page explains how to request your data export from Spotify (Account → Privacy → Download your data).
2. You drop the `.zip`; it's parsed **in your browser** (JSZip), nothing is uploaded, there is no backend.
3. Streams are filtered (period, time of day, device, country, shuffle, skips, private sessions…) and ranked by minutes or plays.

Why not the Web API? `/me/top` ranks by an opaque "affinity" score, and since 2026 a Development Mode app works for max 5 hand-picked users.

## Files
- `index.html`, `style.css`, `app.js`: page + UI
- `core.js`: parsing / filtering / aggregation (pure functions, testable with Node)
- `sample/`: fake data generator + tests (`node sample/generate-sample.js && node sample/test-core.js`)

## Run locally
```bash
python -m http.server 8080 --bind 127.0.0.1
# open http://127.0.0.1:8080/
```

Not affiliated with Spotify.
