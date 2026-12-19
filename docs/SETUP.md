# Setup

Picket has two parts: the app on GitHub Pages and a small push server on Cloudflare Workers (free plan). It's the same setup as EET, with its own repo and its own Worker.

## 1. GitHub Pages

In this repo: **Settings > Pages**. Source: **Deploy from a branch**, branch **main**, folder **/ (root)**. The app will be at `https://oilasse.github.io/pckt/`.

## 2. Cloudflare secrets

The push server deploys from a GitHub Action, which needs the same two values EET uses.

In this repo: **Settings > Secrets and variables > Actions > New repository secret**. Add:

| Name | Value |
|---|---|
| `CLOUDFLARE_API_TOKEN` | a Cloudflare API token made from the **Edit Cloudflare Workers** template |
| `CLOUDFLARE_ACCOUNT_ID` | your Account ID (Workers & Pages overview, right-hand column) |

Cloudflare only shows a token once. If you don't have EET's saved, make a new one: **My Profile > API Tokens > Create Token > Edit Cloudflare Workers**, your account under Account Resources, **All zones** under Zone Resources.

## 3. Feed key

The free plane feeds ration requests by IP address, and a Cloudflare Worker shares its address with everyone else on Cloudflare, so the server needs a key of its own.

1. Get a free key at https://flyitalyadsb.com/data/api/ (it arrives by email in about a minute).
2. Add it to this repo as a secret named `FLYITALY_KEY`.

Optional extras, if you ever get them: `AIRPLANES_KEY` (airplanes.live) and `ADSBLOL_KEY` (adsb.lol). The server tries airplanes.live, then FlyItalyADSB, then adsb.lol, then adsb.fi.

Check what the server can reach at `https://pckt-push.stormyfields.workers.dev/diag`.

## 4. Deploy the push server

**Actions > Deploy push server > Run workflow.** It refreshes the notable-aircraft list, deploys the Worker as `pckt-push` and copies the feed key into it. Run it again whenever you add or change a key. The address will be `https://pckt-push.stormyfields.workers.dev`, which is already set in `js/config.js`. If your subdomain is different, change it there or in the app under **SET > Server**.

The workflow also runs on its own every Monday to refresh the aircraft list, and whenever `worker/`, `js/sky.js` or `data/alertdb.json` changes.

## 5. Turn on alerts

1. On iPhone, open `https://oilasse.github.io/pckt/` in Safari, then **Share > Add to Home Screen**.
2. Open Picket from the Home Screen and allow location.
3. **SET > Push alerts > TURN ON**, then **Allow**.
4. Tap **TEST PUSH**.

## 6. Follow your location with OwnTracks (recommended)

OwnTracks is a free location app that reports your position in the background. In Significant mode iOS only wakes it after real movement (around 500 m), so it uses almost no battery.

1. Install **OwnTracks** from the App Store and allow location access **Always**.
2. OwnTracks > (i) > **Settings**: **Mode** HTTP, **URL** the address shown in Picket under **SET > Follow me with OwnTracks** (it ends in `/owntracks?k=` plus this device's key). No authentication.
3. On the OwnTracks map, tap the monitoring button until it reads **Significant**.

## 7. Or: follow your location with Shortcuts

The server watches the last location it received. Picket sends it whenever the app is open. To keep it current while the app is closed, set up a Shortcuts automation. **SET > Follow me with Shortcuts** shows the exact address with this device's key in it.

1. Shortcuts app > **Automation** > **New Automation**. Pick a trigger and set it to **Run Immediately**. Good ones: Leave or Arrive (home, school, work), Bluetooth (headphones connect), CarPlay, Time of Day (add a few through the day), App (when you open Maps).
2. Add **Get Current Location**.
3. Add **Get Contents of URL** and paste the address from SET.
4. In the address, replace `LAT` with **Current Location > Latitude** and `LON` with **Current Location > Longitude**.

You can make several automations with different triggers; they all use the same action. Runs that move you less than about 150 m in under 10 minutes are ignored, so frequent triggers are fine.

## Limits

- The feeds are community ADS-B networks. Coverage is good around Austin, but aircraft without ADS-B (or with it off) won't show.
- Routes come from a community database and are missing or stale for many flights, especially military.
- Free-plan Worker limits are far above what a few devices use: one feed request per minute per watched area.
- iPhone web push uses the standard notification sound and follows Focus and Silent mode.
