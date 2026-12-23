# Opensky Hybrid for Apple silicon

This experimental fork adds GPT-Live 1.2 for voice and screen sharing. The action planner uses GPT-6.1 Terra with fresh screenshots. Both use your OpenAI API account and incur separate charges. A ChatGPT subscription alone won't start this mode.

## First run

1. Open **Opensky Hybrid**. Enable the microphone for voice, Screen Recording for display capture and Accessibility for desktop control. If macOS asks you to reopen the app, do so.
2. Choose **Use an API key**, enter an OpenAI project key in the app and select **GPT-Live 1.2 · Hybrid**. If you already connected OpenAI, use **Settings → Your AI**. The setup check verifies the Live model. The first delegated request also needs access to GPT-6.1 Terra.
3. Start with one display or pin the display in Settings. Close private windows. For a first test, choose **Ask before → Every click and keystroke**. Use a blank TextEdit document.
4. Click the microphone and wait for the listening waveform. Ask “What app is visible?” Then ask “Point at the File menu.” Check the mark before trying “Click the File menu.”
5. Press **Stop** or **Esc** to end sharing. The microphone and display stay shared during silence. Typing a request with voice off uses on-demand images only.

## What the two models see

The bar sends cloned microphone and display tracks to [GPT-Live over WebRTC](https://developers.openai.com/api/docs/guides/voice-webrtc). The main process authenticates the offer. It returns only the SDP answer. The renderer never receives a saved API key. A session stays on its initial display and requires a manual start.

GPT-Live can answer questions about the live view. A [client delegation](https://developers.openai.com/api/docs/guides/live-delegation) carries metadata. The client pairs it with recent user transcript fragments and waits 500 ms for a late fragment. Transcript timing is approximate. Short corrections and ambiguous references can be missed. Name the target explicitly. Use Stop for immediate cancellation.

The Responses planner gets the request text and a fresh image for each action round. The existing local guard binds an action to its observation, rechecks the target and handles approvals. During a review the bar disables the outgoing audio and video copies and keeps the local screen available. Use a click or keyboard shortcut to approve. Earlier frames may remain in provider context. The planner sends its result back to the voice session for a short spoken reply.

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

The loopback test uses a synthetic microphone and video canvas with two local peers. Unit tests simulate OpenAI responses. These tests don't measure public endpoint latency or prove account access.
