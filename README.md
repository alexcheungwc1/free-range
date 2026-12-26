# Free Range

A free, personal hiking app that runs in a phone browser: trails, maps, elevation, GPS tracking and offline use. No server, accounts or API keys.

- `index.html`, `style.css`, `app.js`: the app
- `core.js`: trail building, elevation, GPS filtering and GPX
- `tiles.js`: map style, map downloads and offline storage
- `info.js`: photos, tags and top sights
- `sw.js`: keeps the app itself available without signal
- `data/trails.json`: the popular hikes, with chosen photos, sights and tags. Others can be added from search or a GPX file
- `data/bay.json`: every named Bay Area trail found in the open sources below
- `tools/`: the list of hikes, the script that rebuilds the file, and tests (`node --test tools/core.test.js`)

## Put it on your iPhone

1. On github.com, create a new **public** repository, for example `free-range`.
2. Choose **uploading an existing file**, drag in everything inside this folder, and commit.
3. Open **Settings > Pages**, set the source to **Deploy from a branch**, pick `main` and `/ (root)`, and save.
4. After a minute or two, open `https://YOUR-USERNAME.github.io/free-range/` in Safari.
5. Tap **Share > Add to Home Screen**, then open it from there and allow location.

Use the home screen icon from then on: Safari and the home screen app keep separate data.

## Before a hike

- Open the hike, tap **Save offline** while you have signal, and wait for it to finish.
- iPhones stop web apps from using GPS while the screen is locked. Keep the app open and use **Pocket**, which blacks out the screen and blocks taps. If the phone does lock, the gap is filled in along the trail when you return.
- Set Auto-Lock to Never for the hike if the screen still turns off, and carry a battery.
- Hikes are stored only on the phone. Use **My hikes > Export backup** now and then.

Distances, climbs and times are estimates from map data, and closures and permits are not tracked live. Do not rely on this app alone for safety.

## Add a built-in hike

Add a line to `tools/hikes.mjs`, then run `node tools/build-trails.mjs some-cache-folder`.

## Refresh the Bay Area trails

1. `node tools/get-bay.mjs osm agencies` downloads the open data. It can take half an hour.
2. `node tools/build-bay.mjs osm agencies terrain` rebuilds `data/bay.json`.

OpenStreetMap comes first, and agency data adds only what it lacks. Tags appear only where a source states them, so a missing tag means unknown.

## Credits

Trails: © OpenStreetMap contributors, Open Database License (openstreetmap.org/copyright). More Bay Area trails: USGS National Digital Trails (including California State Parks), National Park Service, Midpeninsula Regional Open Space District, San Mateo County, Metropolitan Transportation Commission (San Francisco Bay Trail, 2024), Marin County Parks and County of Marin, provided as is. Photos: Wikimedia Commons, credited in the app. Maps: OpenFreeMap, OpenMapTiles, USGS, OpenTopoMap (CC-BY-SA). Terrain: Mapzen terrain tiles, from USGS and other agencies. Forecasts: Open-Meteo. Map library: MapLibre GL JS (BSD-3-Clause).
Difficulty uses the Shenandoah National Park formula, the square root of climb in feet × 2 × miles.
