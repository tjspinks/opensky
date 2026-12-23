// A real WebRTC call between two local peers. No microphone, screen or API.
const { app, BrowserWindow } = require("electron");
const { mkdtempSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
app.setPath("userData", mkdtempSync(join(tmpdir(), "opensky-rtc-")));
app.dock?.hide();
async function loopback() {
  const remote = new RTCPeerConnection();
  const audio = new AudioContext();
  const osc = audio.createOscillator(),
    output = audio.createMediaStreamDestination();
  osc.connect(output);
  osc.start();
  await audio.resume();
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 240;
  const ctx = canvas.getContext("2d");
  let color = "red";
  const draw = setInterval(() => {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 320, 240);
  }, 50);
  const display = canvas.captureStream(12);
  const view = document.createElement("video");
  view.muted = true;
  remote.ontrack = ({ track }) => {
    if (track.kind === "video") {
      view.srcObject = new MediaStream([track]);
      view.play();
    }
  };
  let started, ack, failure, incoming;
  remote.ondatachannel = ({ channel }) => {
    channel.onopen = () =>
      channel.send(
        JSON.stringify({ type: "session.started", session: { id: "test" } }),
      );
    channel.onmessage = ({ data }) => (incoming = JSON.parse(data));
  };
  const peer = hybridPeer({
    token: "local",
    mic: output.stream,
    display,
    failed: (reason) => (failure = reason),
    bridge: {
      send(name, token, data) {
        if (token !== "local") throw Error("Unexpected token");
        if (name === "hybridPaused") ack = data;
        if (name === "hybridEvent") started = data.type === "session.started";
      },
      async invoke(name, token, sdp) {
        if (
          name !== "hybridOffer" ||
          token !== "local" ||
          !/H264\/90000/i.test(sdp)
        )
          throw Error("GPT-Live requires H264");
        await remote.setRemoteDescription({ type: "offer", sdp });
        const video = remote
          .getTransceivers()
          .find((t) => t.receiver.track.kind === "video");
        video.setCodecPreferences(
          RTCRtpReceiver.getCapabilities("video").codecs.filter(
            (c) => c.mimeType === "video/H264",
          ),
        );
        await remote.setLocalDescription(await remote.createAnswer());
        await until(() => remote.iceGatheringState === "complete", "ICE");
        return { sdp: remote.localDescription.sdp };
      },
    },
  });
  const sample = document
    .createElement("canvas")
    .getContext("2d", { willReadFrequently: true });
  const pixel = () => {
    if (view.readyState < 2) return [-1, -1, -1];
    sample.drawImage(view, 0, 0);
    return sample.getImageData(5, 5, 1, 1).data;
  };
  async function until(check, label) {
    for (let i = 0; i < 180; i++) {
      if (failure) throw Error(failure);
      if (check()) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw Error("No " + label);
  }
  try {
    await peer.start();
    await until(() => started && pixel()[0] > 160, "first video");
    peer.send({ type: "session.thinking.append" });
    await until(
      () => incoming?.type === "session.thinking.append",
      "return event",
    );
    peer.pause("review");
    await until(
      () => ack === "review" && pixel()[0] === 0,
      "black frame during review",
    );
    color = "blue";
    peer.pause(null);
    await until(() => pixel()[2] > 160, "updated video");
    peer.close();
    if (!display.getVideoTracks()[0].enabled)
      throw Error("Local screen disabled");
    return "H.264 red → paused black → blue, bidirectional data channel, closed";
  } finally {
    clearInterval(draw);
    peer.close();
    remote.close();
    osc.stop();
    await audio.close();
    display.getTracks().forEach((t) => t.stop());
  }
}
app
  .whenReady()
  .then(async () => {
    const win = new BrowserWindow({
      show: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        backgroundThrottling: false,
      },
    });
    await win.loadURL("data:text/html,<title>Hybrid loopback</title>");
    const client = readFileSync(
      join(__dirname, "../app/hybrid-peer.js"),
      "utf8",
    );
    console.log(
      await win.webContents.executeJavaScript(
        client + "\n(" + loopback.toString() + ")()",
        true,
      ),
    );
    app.exit(0);
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
setTimeout(() => app.exit(1), 45000).unref();
