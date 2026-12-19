# Picket

Live aircraft tracker on a radar scope, with push alerts for notable aircraft you can actually see from where you are.

- **SCOPE**: live map with a sweep, range rings around you and data blocks (callsign, altitude in hundreds of feet, ground speed). Cyan is notable, red is an emergency squawk. Filters for notable only, military only, altitude, type and ground traffic.
- **Aircraft sheet**: airframe photo, type and operator, route when known, live numbers, where to look from your spot, and an altitude/speed graph of the trail since Picket started tracking it.
- **SKY**: look-up view of the sky from your location. Center is straight up, the edge is the horizon. Bright dots are aircraft you could see; dim ones are above the horizon but too far. USE COMPASS turns it with your phone.
- **LOG**: every alert and every LOG SIGHTING, with a tally and a rare-catch list.
- **SET**: push alerts, alert rules, sight limit, quiet hours, the Shortcuts location setup.

## Alerts

The push server checks the sky over your last known location every minute and sends an alert when an aircraft is both notable and visible:

- **Notable**: military (the feed's own military flag or plane-alert-db), government, police, rare or big types (list editable in SET), historic aircraft, and odd behavior (squawk 7500/7600/7700, low level passes, circling).
- **Visible**: at least 4° above the horizon and big enough at that distance, using its altitude, your ground elevation, Earth curvature and the aircraft's size.

Each alert says what it is, why it's notable, which way and how high to look, the distance, altitude and heading. Tapping it opens that aircraft in Picket. One alert per aircraft every 6 hours unless it starts squawking an emergency.

## Setup

See [docs/SETUP.md](docs/SETUP.md).

## Layout

- `index.html`, `css/`, `js/`: the app (GitHub Pages, no build step)
- `js/sky.js`: sight-line math and notable rules, shared by the app and the push server
- `worker/`: push server (Cloudflare Worker + one Durable Object), deployed by `.github/workflows/push-server.yml`
- `data/alertdb.json`: military/government/police/historic airframes from plane-alert-db, refreshed weekly by the same workflow
- `tools/bump-version.sh`: run before committing app changes so phones pick up new files

Data credits are in [NOTICE.md](NOTICE.md).
