# Opensky Hybrid for Apple silicon

**Stream only** is on by default for live voice on both Mac Hybrid connections. This sends microphone audio and display video over WebRTC. It disables the screenshot planner and all voice-driven actions. If the voice model delegates, sharing stops. A model can also guess. **The tested ChatGPT connection failed to identify changing video targets.**

**ChatGPT** uses the signed-in Codex plan. It needs no API key and never falls back to API billing. Plan limits and account credit settings apply. **Use an API key** is a separate, metered option.

## First run

1. Open **Opensky Hybrid**. Enable the microphone for voice, Screen Recording for display capture and Accessibility for desktop control. If macOS asks you to reopen the app, do so.
2. Select **Use a subscription → ChatGPT**. Sign in through Codex if needed. **Continue** selects a standard vision model. **Use live voice and screen** selects the experimental live mode when your account offers the Terra planner. You can also change modes later in **Settings → Your AI**. For another account, choose **Switch → Subscription**.
3. Start with one display or pin the display in Settings. Close private windows. For a first test, choose **Ask before → Every click and keystroke**. Use a blank TextEdit document.
4. In **Settings → Your AI**, leave **Stream only** on to test voice without sending screenshots. Click the microphone and wait for the waveform. Treat screen descriptions as unverified. You can test on synthetic video first using the commands below.
5. To allow screenshot-assisted answers and desktop actions, turn **Stream only** off. Changing this setting stops the current session. Start a new one and ask “Point at the File menu.” Check the mark before trying “Click the File menu.”
6. Press **Stop** or **Esc** to end sharing. The microphone and display stay shared during silence. **Typing with voice off is a separate path that can send screenshots**, regardless of the voice setting.

## Subscription choices

The Mac Hybrid build has four plan connections. Opensky never asks you to paste a key for them. Use the vendor client with the account and plan you intend to use. Provider limits, extra usage settings, credit charges and client logging may apply. Opensky cannot verify a remaining balance or prevent provider-side overages. If the chosen connection fails, it stops.

| Choose | Sign-in and requirements | Screen input |
|---|---|---|
| ChatGPT | Opensky uses or installs Codex. Complete sign-in in the browser if prompted. | Live voice and video, optional screenshot planner, or on-demand screenshots for typing |
| [GitHub Copilot](https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server) | Install Copilot CLI with image-capable ACP support. Sign in with your GitHub account. | Screenshots through the CLI |
| [Google Antigravity](https://antigravity.google/docs/ide/extensions/acp/) | Install a current Antigravity CLI with `agy acp --login` and choose a personal Google AI plan. Older clients without ACP must be updated. | Screenshots through the CLI |
| [Ollama Cloud](https://docs.ollama.com/quickstart) | Start the Ollama app on its default port. Sign in and make [Gemma 4 Cloud](https://ollama.com/library/gemma4%3Acloud) available. | Screenshots through the local daemon to Ollama Cloud |

For the last three options, choose **Sign in via Terminal** to run the displayed command in the official client. After sign-in, click **Connect**. If already signed in, try **Connect** first. The check requests an image-capable session or cloud model metadata. It does not send a screenshot or verify inference quota. Speech is transcribed on the Mac. These providers use individual images, with a fresh check after each requested action. Use the local Ollama option separately for offline models.

These options cover compatible vendor clients in this Mac build. [Anthropic’s authentication rules](https://code.claude.com/docs/en/legal-and-compliance) restrict offering Claude.ai subscriber login for third-party inference. The API and gateway choices remain separate. An OAuth flow that issues a metered API key is not a subscription connection.

## Why the subscription delegates

[OpenAI describes Skydive](https://openai.com/index/meet-skydive/) as streaming the desktop throughout a task, even during actions. [Its system card](https://deploymentsafety.openai.com/gpt-6-1-terra/introducing-skydive) identifies GPT-6.1 Terra. Selecting Terra for an ordinary Codex turn does not reproduce that video interface. [Public Terra inputs](https://developers.openai.com/api/docs/models/gpt-6.1-terra) include images and exclude video.

Hybrid requests `gpt-live-1.2` through experimental Codex app-server realtime v3. [Codex 0.167.0 forwards the requested model](https://github.com/openai/codex/blob/rust-v0.167.0/codex-rs/core/src/realtime_conversation.rs#L1614-L1654) and [configures client delegation](https://github.com/openai/codex/blob/rust-v0.167.0/codex-rs/codex-api/src/endpoint/realtime_websocket/methods_frameless_bidi.rs#L52-L75). The handshake did not identify the serving model or confirm that it consumes video. Client-managed handoffs let Opensky handle a delegation. They do not turn delegation off. The separate API connection uses [Live sessions](https://developers.openai.com/api/docs/guides/voice-webrtc) directly.

Both modes negotiate H.264 and attach the display track after the session starts. The main process authenticates the offer and returns only the SDP answer. The renderer never receives an API key. Each session requires manual start and stays on one display.

OpenAI's [client delegation](https://developers.openai.com/api/docs/guides/live-delegation) supplies metadata without the video. In Stream only, the voice thread has no desktop tools, and Opensky ends the session on a delegation. With Stream only off, Hybrid pairs the delegation with recent speech, waits 500 ms for late text and asks the planner about **every** matched request, including questions. Transcript timing is approximate. Name the target explicitly.

The optional GPT-6.1 Terra planner uses a separate Codex thread or the selected API connection. It receives text and a fresh screenshot per action round. The guard binds actions to observations, rechecks targets and handles approvals. During a review the bar pauses both outgoing tracks and keeps the local screen available. Approve with a click or keyboard shortcut. Earlier frames may remain in provider context. The planner sends short results to the voice session.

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

The following opt-in checks use ChatGPT plan capacity. They use randomized synthetic video and Mac-generated speech. Neither the microphone nor desktop is captured. The diagnostic discards delegations, blocks planner turns and has no path to submit screenshots. It asks for a spoken control word over a blank canvas, then checks two random targets chosen after the connection starts. The diagnostic counts and discards handoffs to complete both trials. The app stops on the first handoff.

```sh
node scripts/start.js scripts/check-live-video.js --chatgpt-synthetic
node scripts/start.js scripts/check-live-video.js --chatgpt-synthetic --shapes
node scripts/start.js scripts/check-live-video.js --chatgpt-synthetic --shapes --planner-prompt
```

The optional `--planner-prompt` uses the desktop-capable instructions while still blocking all planner turns. Exit 0 requires direct transcript matches on both trials, the audio control, H.264 transmission and remote feedback. Exit 1 means a recognition failure. Exit 2 means an incomplete test, including failed controls. Review the transcript for paraphrases and repeat with new targets before drawing conclusions.

### Mac test results

On macOS 15.6.1, the original subscription test delegated two word prompts and two shape prompts. It recognized 0/4. In a separate test, stronger instructions and an explicit camera context suppressed handoffs but produced two incorrect descriptions. With the ChatGPT app’s bundled Codex 0.180.0-alpha.5 and a moving target the model reported no picture twice.

With Stream only and Codex 0.167.0 the audio control passed directly. During the two visual questions, WebRTC reported 119 and 113 H.264 frames sent with receiver feedback. Both questions were delegated, with zero correct direct answers. A local WebRTC receiver independently verified red, black during pause and blue after resuming. These tests establish that the sender works. They do not establish where the remote service loses or ignores visual context. No metered API comparison was run for these trials.
