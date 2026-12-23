# Opensky Hybrid for Apple silicon

This experimental fork offers two connections for voice and screen sharing. **ChatGPT** uses your signed-in Codex plan for both the realtime session and the GPT-6.1 Terra desktop planner. It needs no API key and never falls back to API billing. Plan limits and any account credit settings still apply. **Use an API key** is a separate, metered option for both services.

## First run

1. Open **Opensky Hybrid**. Enable the microphone for voice, Screen Recording for display capture and Accessibility for desktop control. If macOS asks you to reopen the app, do so.
2. Select **Use a subscription → ChatGPT**. Sign in through Codex if needed. **Continue** selects a standard vision model. **Use live voice and screen** selects the experimental live mode when your account offers the Terra planner. You can also change modes later in **Settings → Your AI**. For another account, choose **Switch → Subscription**.
3. Start with one display or pin the display in Settings. Close private windows. For a first test, choose **Ask before → Every click and keystroke**. Use a blank TextEdit document.
4. Click the microphone and wait for the listening waveform. Ask “What app is visible?” Then ask “Point at the File menu.” Check the mark before trying “Click the File menu.”
5. Press **Stop** or **Esc** to end sharing. The microphone and display stay shared during silence. Typing a request with voice off uses on-demand images only.

## Subscription choices

The Mac Hybrid build has four plan connections. Opensky never asks you to paste a key for them. Use the vendor client with the account and plan you intend to use. Provider limits, extra usage settings, credit charges and client logging may apply. Opensky cannot verify a remaining balance or prevent provider-side overages. If the chosen connection fails, it stops.

| Choose | Sign-in and requirements | Screen input |
|---|---|---|
| ChatGPT | Opensky uses or installs Codex. Complete sign-in in the browser if prompted. | On-demand screenshots, or experimental voice and video with screenshot-based planning |
| [GitHub Copilot](https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server) | Install Copilot CLI with image-capable ACP support. Sign in with your GitHub account. | Screenshots through the CLI |
| [Google Antigravity](https://antigravity.google/docs/ide/extensions/acp/) | Install a current Antigravity CLI with `agy acp --login` and choose a personal Google AI plan. Older clients without ACP must be updated. | Screenshots through the CLI |
| [Ollama Cloud](https://docs.ollama.com/quickstart) | Start the Ollama app on its default port. Sign in and make [Gemma 4 Cloud](https://ollama.com/library/gemma4%3Acloud) available. | Screenshots through the local daemon to Ollama Cloud |

For the last three options, choose **Sign in via Terminal** to run the displayed command in the official client. After sign-in, click **Connect**. If already signed in, try **Connect** first. The check requests an image-capable session or cloud model metadata. It does not send a screenshot or verify inference quota. Speech is transcribed on the Mac. These providers use individual images, with a fresh check after each requested action. Use the local Ollama option separately for offline models.

These options cover compatible vendor clients in this Mac build. [Anthropic’s authentication rules](https://code.claude.com/docs/en/legal-and-compliance) restrict offering Claude.ai subscriber login for third-party inference. The API and gateway choices remain separate. An OAuth flow that issues a metered API key is not a subscription connection.

## What the two models see

The ChatGPT connection uses experimental Codex app-server realtime v3 over WebRTC. It was tested with CLI 0.167.0. Availability can change by plan and CLI version. The app requests `gpt-live-1.2`. The realtime handshake does not confirm the serving model. Video negotiation and a spoken answer after a screenshot check do not prove video-only recognition. The app keeps a separate temporary Codex thread for desktop requests, declines desktop tools on the voice thread and uses the signed-in account for both. The API connection instead calls Live sessions and Responses directly.

The bar sends cloned microphone and display tracks to [GPT-Live over WebRTC](https://developers.openai.com/api/docs/guides/voice-webrtc). The main process authenticates the offer. It returns only the SDP answer. The renderer never receives a saved API key. A session stays on its initial display and requires a manual start.

The app asks the voice session to answer visual questions directly. In testing the subscription connection delegated them instead. A [client delegation](https://developers.openai.com/api/docs/guides/live-delegation) carries metadata. The client pairs it with recent user transcript fragments and waits 500 ms for a late fragment. Transcript timing is approximate. Short corrections and ambiguous references can be missed. Name the target explicitly. Use Stop for immediate cancellation.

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

## Test video independently of screenshots

The following opt-in checks use ChatGPT plan capacity. They use randomized synthetic video and Mac-generated speech. Neither the microphone nor desktop is captured. The diagnostic discards delegations, blocks planner turns and has no path to submit screenshots. It checks the voice transcript against two targets chosen after the connection starts.

```sh
node scripts/start.js scripts/check-live-video.js --chatgpt-synthetic
node scripts/start.js scripts/check-live-video.js --chatgpt-synthetic --shapes
```

On the tested Mac, WebRTC sent 457 H.264 frames and received remote feedback. The session delegated both word prompts and both color-and-shape prompts. It named zero of four targets. The earlier successful spoken answer followed a separate screenshot check. Treat the subscription connection as voice plus screenshot assistance until a video-only test passes. Exit status 0 means both targets matched, 1 means the recognition test failed, and 2 indicates an incomplete test.
