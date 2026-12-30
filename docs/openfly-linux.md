# OpenFly label recognition on Linux

This fork has an optional reader for exact English pointing requests in Gemini Live. It can move a suggested marker onto a matching label. It cannot choose a click. It still uses the complete JPEG already captured for the request and does not reduce the provider's image traffic. The local-only Sway and niri modes remain limited to their existing commands.

## Try the worker

Use little-endian Linux, Node 24 and the matching [OpenFly Linux source](https://github.com/tjspinks/openfly/tree/90c6f4e422dcf9e04c4a8080e2d4f85d58981227/Linux). Install the build packages listed in its README, including English Tesseract data. From an Opensky checkout with the two repositories side by side, run the following commands. Set the path only for a worker you built and trust.

```sh
node scripts/check-lockfile.js
npm ci --ignore-scripts
make -C ../openfly/Linux test PYTHON=/usr/bin/python3
export OPENSKY_OPENFLY_WORKER="$(realpath ../openfly/Linux/.build/ocr_worker)"
npm start
```

The worker receives RGB pixels over a private pipe and runs with `--ui`. The host converts word confidence to 0–1, preserves line breaks and uses its existing complete-label, confidence and uniqueness checks. The same 700 ms deadline applies. On missing output, cancellation or malformed data the local reader returns no refinement. No provider is added. The next read can start a new worker. Stop and idle cleanup end the worker. Unset the variable and restart to return to bundled OCR.

## Use the live stream

Keep the worker path above. The extra stream is available to full-display Gemini Live clients on Opensky's Linux compositor capture path (GNOME Wayland and Hyprland). It needs the matching OpenFly checkout, system Python 3.11+ at `/usr/bin/python3`, PipeWire, a compatible ScreenCast portal, and all dependencies from the OpenFly Linux README. Start with a single opaque display up to 4 million pixels. The worker and stream are experimental. Only the Sway developer harness below has been measured here.

```sh
OPENSKY_OPENFLY_STREAM=1 npm start
```

Select the same monitor when the additional portal chooser opens. OpenFly reads the whole display on change, even between turns. Stop closes the stream. Portal revocation ends the additional capture only. Leave the flag unset to use the screenshot worker without this second share.

Opensky checks dimensions and a digest of the original bitmap before JPEG encoding. The evidence must belong to the same display version and match the most recent live frame. A fresh matching capture can reuse OCR on a static display. A change anywhere invalidates the prior words immediately upon receipt. Each request uses a host sample less than two seconds old, with a 700 ms lookup budget after startup. Initial negotiation can use the remainder of that two-second window. If you take longer to select a source, retry after sharing is ready.

Only one confident whole label may be marked. A weak second copy also blocks a marker. On missing or ambiguous evidence, the stream path suppresses the model's fallback marker. Opensky checks validity again after desktop waits. The original authorized provider image remains unchanged. A second screen share adds CPU and memory cost, particularly on animated desktops.

## Reproduce the comparison

Use a disposable 960×540, scale 1, single-output Sway session with nothing personal on screen. This is a developer benchmark that calls the Linux screenshot driver directly. It requires grim, swaymsg, Electron, GTK 3, PyGObject and DejaVu Sans. The live run also requires the OpenFly portal and PipeWire stack. Keep the environment variable above set. Only select the test monitor in the portal.

```sh
export OPENSKY_DISPOSABLE_SWAY=1
node scripts/start.js scripts/openfly-bench.js --stream
node scripts/start.js scripts/openfly-bench.js --stock --stream
node scripts/start.js scripts/openfly-bench.js --flash
node scripts/start.js scripts/openfly-bench.js --flash --stream
```

The first two runs compare the three readers using the same typed pointing pipeline on styled controls and standard GTK dialogs. Each takes two startup readings, then rotates order for five rounds. Each mode independently captures with grim, converts to JPEG through Electron, parses the request, reads labels and dispatches the resulting marker. A local socket double supplies a fixed off-target tool response. An unchanged provider suggestion counts as abstention. A hit must land inside GTK's actual allocation. A duplicate, absent or partial target requires abstention. Null reads are reported separately. A mismatched JPEG or a focus change invalidates the pair. No screen images, recognized words or provider requests are saved.

The original `--flash` run measures crop evidence only. Twelve distinct labels replace a single button's text for 350 ms each. The screenshot path starts after GTK's paint notification. The stream is already observing the fixture. Both timings begin with the same request to change the label. A live match needs the expected word, confidence and location. This single-word experiment only measures detection. A crop cannot establish full-screen uniqueness. It is never used to dispatch a marker or input in the application.

The `--flash --stream` comparison times two concurrent, verified command-to-marker paths from the same GTK change. Repeat both flash runs three times. The styled suite also changes the scene between recognition and dispatch and asserts that moving, removing or duplicating the target blocks the marker. Omit `--stream` on the static suites for the original two-way screenshot comparison.

See the [measurements and known misses](https://github.com/tjspinks/openfly/blob/90c6f4e422dcf9e04c4a8080e2d4f85d58981227/docs/linux-opensky.md) for results, environment details and limits.
