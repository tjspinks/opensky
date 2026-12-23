# Opensky Hybrid for Apple silicon

This experimental fork offers two connections for voice and screen sharing. **ChatGPT** uses your signed-in Codex plan for both the realtime session and the GPT-6.1 Terra desktop planner. It needs no API key and never falls back to API billing. Plan limits and any account credit settings still apply. **Use an API key** is a separate, metered option for both services.

## First run

1. Open **Opensky Hybrid**. Enable the microphone for voice, Screen Recording for display capture and Accessibility for desktop control. If macOS asks you to reopen the app, do so.
2. Choose **Use ChatGPT** and sign in through Codex. In **Settings → Your AI**, select **GPT-Live 1.2 · ChatGPT**. If a different service is active, use **Switch → ChatGPT** first. Selecting **GPT-6.1 Terra** under ChatGPT returns to on-demand images with optional local transcription.
3. Start with one display or pin the display in Settings. Close private windows. For a first test, choose **Ask before → Every click and keystroke**. Use a blank TextEdit document.
4. Click the microphone and wait for the listening waveform. Ask “What app is visible?” Then ask “Point at the File menu.” Check the mark before trying “Click the File menu.”
5. Press **Stop** or **Esc** to end sharing. The microphone and display stay shared during silence. Typing a request with voice off uses on-demand images only.

## What the two models see

The ChatGPT connection uses experimental Codex app-server realtime v3 over WebRTC. It was tested with CLI 0.167.0. Availability can change by plan and CLI version. The app requests `gpt-live-1.2`. The realtime handshake does not confirm the serving model. Video negotiation and a spoken answer after a screenshot check do not prove video-only recognition. The app keeps a separate temporary Codex thread for desktop requests, declines desktop tools on the voice thread and uses the signed-in account for both. The API connection instead calls Live sessions and Responses directly.

The bar sends cloned microphone and display tracks to [GPT-Live over WebRTC](https://developers.openai.com/api/docs/guides/voice-webrtc). The main process authenticates the offer. It returns only the SDP answer. The renderer never receives a saved API key. A session stays on its initial display and requires a manual start.

GPT-Live can answer questions about the live view. A [client delegation](https://developers.openai.com/api/docs/guides/live-delegation) carries metadata. The client pairs it with recent user transcript fragments and waits 500 ms for a late fragment. Transcript timing is approximate. Short corrections and ambiguous references can be missed. Name the target explicitly. Use Stop for immediate cancellation.

The desktop planner gets the request text and a fresh image for each action round. The existing local guard binds an action to its observation, rechecks the target and handles approvals. During a review the bar disables the outgoing audio and video copies and keeps the local screen available. Use a click or keyboard shortcut to approve. Earlier frames may remain in provider context. The planner sends its result back to the voice session for a short spoken reply.

## Build and test

Use an Apple silicon Mac with Node, npm, Xcode command line tools and CMake. The native build downloads pinned sources and Whisper weights. The app uses a separate bundle identifier, local ad-hoc signing and a separate profile. Upstream updates are disabled in this build.

```sh
node scripts/check-lockfile.js
npm ci --ignore-scripts
npm run check
npm run smoke
node scripts/start.js scripts/check-hybrid.js
npm run servers
node scripts/pack-hybrid.js
codesign --verify --deep --strict "dist/mac-arm64/Opensky Hybrid.app"
```

The loopback test uses a synthetic microphone and video canvas with two local peers. Unit tests simulate Codex and API responses. These tests don't measure public endpoint latency or prove account access.
