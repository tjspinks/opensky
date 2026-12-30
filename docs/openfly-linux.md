# OpenFly label recognition on Linux

This fork has an optional reader for exact English pointing requests in Gemini Live. It can move a suggested marker onto a matching label. It cannot choose a click. It still uses the complete JPEG already captured for the request and does not reduce the provider's image traffic. The local-only Sway and niri modes remain limited to their existing commands.

## Try the worker

Use little-endian Linux, Node 24 and the matching [OpenFly Linux source](https://github.com/tjspinks/openfly/tree/10ab4dfa774e877ea99ef78a382362b03d879cc2/Linux). Install the build packages listed in its README, including English Tesseract data. From an Opensky checkout with the two repositories side by side, run the following commands. Set the path only for a worker you built and trust.

```sh
node scripts/check-lockfile.js
npm ci --ignore-scripts
make -C ../openfly/Linux test PYTHON=/usr/bin/python3
export OPENSKY_OPENFLY_WORKER="$(realpath ../openfly/Linux/.build/ocr_worker)"
npm start
```

The worker receives RGB pixels over a private pipe and runs with `--ui`. The host converts word confidence to 0–1, preserves line breaks and uses its existing complete-label, confidence and uniqueness checks. The same 700 ms deadline applies. On missing output, cancellation or malformed data the local reader returns no refinement. No provider is added. The next read can start a new worker. Stop and idle cleanup end the worker. Unset the variable and restart to return to bundled OCR.

## Reproduce the comparison

Use a disposable 960×540, scale 1, single-output Sway session with nothing personal on screen. This is a developer benchmark that calls the Linux screenshot driver directly. It requires grim, swaymsg, Electron, GTK 3, PyGObject and DejaVu Sans. The live run also requires the OpenFly portal and PipeWire stack. Keep the environment variable above set. Only select the test monitor in the portal.

```sh
export OPENSKY_DISPOSABLE_SWAY=1
node scripts/start.js scripts/openfly-bench.js
node scripts/start.js scripts/openfly-bench.js --stock
node scripts/start.js scripts/openfly-bench.js --flash
```

The first two scripts run the same typed pointing pipeline on styled controls and standard GTK dialogs. Each takes two startup readings, then alternates order for five rounds. Each side independently captures with grim, converts to JPEG through Electron, parses the request, reads labels and dispatches the resulting marker. A local socket double supplies a fixed off-target tool response. An unchanged provider suggestion counts as abstention. A hit must land inside GTK's actual allocation. A duplicate, absent or partial target requires abstention. Null reads are reported separately. A mismatched JPEG or a focus change invalidates the pair. No screen images, recognized words or provider requests are saved.

The flash run additionally opens the portal stream. Twelve distinct labels replace a single button's text for 350 ms each. The screenshot path starts after GTK's paint notification. The stream is already observing the fixture. Both timings begin with the same request to change the label. A live match needs the expected word, confidence and location. This single-word experiment only measures detection. A crop cannot establish full-screen uniqueness. It is never used to dispatch a marker or input in the application.

See the [measurements and known misses](https://github.com/tjspinks/openfly/blob/10ab4dfa774e877ea99ef78a382362b03d879cc2/docs/linux-opensky.md) for results, environment details and limits.
