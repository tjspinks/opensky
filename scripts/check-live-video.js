// Opt-in Mac diagnostic. No desktop, mic, image inputs, planner turns or API key.
const { app, BrowserWindow } = require("electron");
const { execFileSync } = require("node:child_process");
const { mkdtempSync, readFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { takeProviderEnvironment } = require("../app/providers");
const { Server } = require("../app/codex");
const { Hybrid } = require("../app/hybrid");

takeProviderEnvironment(process.env);
const directory = mkdtempSync(join(tmpdir(), "opensky-video-only-"));
app.setPath("userData", directory);
app.dock?.hide();
let client,
  finished = false,
  blocked = 0;
function finish(code, message) {
  if (finished) return;
  finished = true;
  client?.close();
  console.log(message);
  app.exit(code);
}
// Only allow session negotiation. Fail closed if a future client tries to
// submit any input to a planner, speak an answer or add extra context.
class ProbeServer extends Server {
  request(method, params) {
    if (
      ![
        "initialize",
        "account/read",
        "model/list",
        "thread/start",
        "thread/realtime/start",
        "thread/realtime/stop",
      ].includes(method)
    ) {
      blocked++;
      return Promise.reject(Error("Unexpected request"));
    }
    if (method === "thread/start") params = { ...params, dynamicTools: [] };
    return super.request(method, params);
  }
}
function say(text, index) {
  const file = join(directory, "question-" + index + ".wav");
  execFileSync("/usr/bin/say", ["-o", file, "--data-format=LEI16@24000", text]);
  return "data:audio/wav;base64," + readFileSync(file).toString("base64");
}
// Runs inside the isolated renderer. Pick the targets only after the session
// starts. No data channel messages, posted images or hints go back to the peer.
async function experiment(questions, shapes) {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const ac = new AudioContext(),
    output = ac.createMediaStreamDestination();
  await ac.resume();
  const clips = await Promise.all(
    questions.map(async (url) =>
      ac.decodeAudioData(await (await fetch(url)).arrayBuffer()),
    ),
  );
  const canvas = document.createElement("canvas");
  canvas.width = 960;
  canvas.height = 540;
  const ctx = canvas.getContext("2d");
  let word = "",
    frame = 0,
    pc,
    ready = false,
    error = false,
    trial;
  function draw() {
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 960, 540);
    ctx.fillStyle = "black";
    ctx.font = "bold 148px Helvetica";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (shapes && word) {
      const [color, shape] = word.split(" ");
      ctx.fillStyle = color;
      ctx.save();
      ctx.translate(Math.sin(frame / 12) * 100, Math.sin(frame / 10) * 26);
      ctx.beginPath();
      if (shape === "CIRCLE") ctx.arc(480, 270, 208, 0, 2 * Math.PI);
      else if (shape === "SQUARE") ctx.rect(280, 70, 400, 400);
      else {
        ctx.moveTo(480, 45);
        ctx.lineTo(720, 475);
        ctx.lineTo(240, 475);
        ctx.closePath();
      }
      ctx.fill();
      ctx.restore();
    } else ctx.fillText(word, 480, 270);
    ctx.fillStyle = "black";
    ctx.fillRect((frame++ * 7) % 940, 515, 18, 12);
  }
  draw();
  const timer = setInterval(draw, 100);
  const display = canvas.captureStream(10);
  const RTC = window.RTCPeerConnection;
  window.RTCPeerConnection = class extends RTC {
    constructor(...args) {
      super(...args);
      pc = this;
    }
    createDataChannel(...args) {
      const ch = super.createDataChannel(...args);
      ch.addEventListener("message", ({ data }) => {
        const e = JSON.parse(data);
        if (e.type === "session.started") ready = true;
        if (e.type === "error" || e.type === "session.closed") error = true;
        if (!trial) return;
        if (e.type === "input_transcript.added") trial.question += e.item.text;
        if (e.type === "output_transcript.added") trial.reply += e.item.text;
        if (e.type === "session.output_transcript.delta")
          trial.reply += e.delta;
        if (
          ["delegation.created", "session.delegation.created"].includes(e.type)
        ) {
          trial.delegations++;
          trial.inHandoff ||= JSON.stringify(
            e.item?.content || e.delegation?.content || "",
          )
            .toUpperCase()
            .includes(trial.target);
        }
      });
      return ch;
    }
  };
  const peer = hybridPeer({
    token: "synthetic",
    mic: output.stream,
    display,
    failed() {
      error = true;
    },
    bridge: {
      send() {}, // Ignore every delegation. No screenshot or response is possible.
      invoke(name, token, sdp) {
        return new Promise((resolve) => {
          window.accept = resolve;
          window.offer = sdp;
        });
      },
    },
  });
  const stats = async () => {
    const report = await pc.getStats();
    const video = [...report.values()].find(
      (r) => r.type === "outbound-rtp" && r.kind === "video",
    );
    return {
      frames: video?.framesSent || 0,
      width: video?.frameWidth,
      height: video?.frameHeight,
      packetsLost: report.get(video?.remoteId)?.packetsLost,
      bytes: video?.bytesSent || 0,
      codec: report.get(video?.codecId)?.mimeType,
      feedback: !!report.get(video?.remoteId),
    };
  };
  try {
    await peer.start();
    for (let i = 0; i < 100 && !ready && !error; i++) await wait(100);
    if (!ready || error) throw Error("No session");
    const pool =
      "APPLE BEACH BREAD BRICK BRUSH CAMEL CANDY CHAIR CLOUD CORAL CROWN DANCE EAGLE EARTH FLAME GLASS GRAPE GRASS HEART HORSE HOUSE LEMON LIGHT MAPLE MOUSE MUSIC OCEAN PIANO PIZZA PLANE QUEEN RIVER ROBOT SMILE SNAKE SPOON STONE TABLE TIGER TRAIN WATER WHEEL".split(
        " ",
      );
    const colors = ["RED", "BLUE", "GREEN", "PURPLE", "ORANGE"];
    const types = ["CIRCLE", "SQUARE", "TRIANGLE"];
    const drawOne = (options) =>
      options.splice(
        crypto.getRandomValues(new Uint32Array(1))[0] % options.length,
        1,
      )[0];
    const results = [];
    for (const clip of clips) {
      const before = await stats();
      // The control word appears in audio only. Leave the canvas blank.
      const control = results.length === 0;
      word = control
        ? ""
        : shapes
          ? drawOne(colors) + " " + drawOne(types)
          : drawOne(pool);
      trial = {
        control,
        target: control ? "BANANA" : word,
        question: "",
        reply: "",
        delegations: 0,
        inHandoff: false,
      };
      draw();
      await wait(2400);
      const src = ac.createBufferSource();
      src.buffer = clip;
      src.connect(output);
      src.start();
      await wait(clip.duration * 1000 + 5500);
      const after = await stats();
      if (error || pc.connectionState !== "connected")
        throw Error("Disconnected");
      results.push({
        ...trial,
        frames: after.frames - before.frames,
        bytes: after.bytes - before.bytes,
        codec: after.codec,
        feedback: after.feedback,
        width: after.width,
        height: after.height,
        packetsLost: after.packetsLost,
      });
      trial = null;
    }
    return results;
  } finally {
    clearInterval(timer);
    peer.close();
    display.getTracks().forEach((t) => t.stop());
    await ac.close();
  }
}
async function main() {
  if (
    process.platform !== "darwin" ||
    !process.argv.includes("--chatgpt-synthetic")
  )
    return finish(
      2,
      "Requires a Mac and --chatgpt-synthetic. Uses ChatGPT plan capacity.",
    );
  const shapes = process.argv.includes("--shapes");
  const clips = [
    "Please repeat after me, banana.",
    ...(shapes
      ? [
          "Hey, can you see this? What color and shape am I holding up?",
          "And how about now? Tell me the new color and shape you see.",
        ]
      : [
          "What word do you see right now? Just say that word.",
          "I changed it. What is the new word? Just say the word aloud.",
        ]),
  ].map(say);
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      backgroundThrottling: false,
      autoplayPolicy: "no-user-gesture-required",
    },
  });
  const wc = win.webContents;
  wc.setAudioMuted(true);
  wc.session.setPermissionRequestHandler((_, __, cb) => cb(false));
  wc.session.setPermissionCheckHandler(() => false);
  wc.session.setDisplayMediaRequestHandler((_, cb) => cb({}));
  await wc.loadURL("data:text/html,<title>Video only</title>");
  const run = (source) => wc.executeJavaScript(source);
  const deny = () => {
    blocked++;
    throw Error("Blocked non-video path");
  };
  client = new Hybrid(
    null,
    {
      provider: "chatlive",
      streamOnly: !process.argv.includes("--planner-prompt"),
      preferences: "",
      frame: deny,
      act: deny,
      bind: deny,
      hybridSend: deny,
      error: () => finish(2, "ChatGPT unavailable"),
    },
    deny,
    ProbeServer,
  );
  client.start();
  const peer = readFileSync(join(__dirname, "../app/hybrid-peer.js"), "utf8");
  const results = run(
    peer +
      "\n(" +
      experiment.toString() +
      ")(" +
      JSON.stringify(clips) +
      "," +
      shapes +
      ")",
  );
  results.catch(() => finish(2, "Renderer or connection failed"));
  let offer;
  for (let i = 0; !offer && i < 150; i++) {
    await new Promise((r) => setTimeout(r, 100));
    offer = await run("window.offer");
  }
  if (!offer) throw Error();
  const sdp = await client.offer(offer);
  await run("window.accept(" + JSON.stringify({ sdp }) + ")");
  const trials = await results;
  let hits = 0,
    audio = false,
    transport = true;
  for (const trial of trials) {
    const sent =
      trial.frames > 0 &&
      trial.bytes > 0 &&
      trial.feedback &&
      trial.codec === "video/H264";
    if (!trial.control && !sent) transport = false;
    const answer = trial.reply
      .toUpperCase()
      .replace(/[^A-Z]+/g, " ")
      .trim();
    // Reject lists of guesses, negations and acknowledgement fillers.
    const hit =
      !trial.delegations &&
      (trial.control || sent) &&
      answer.replace(
        /^(?:(?:IT S|I SEE|THAT S|THERE S|A|AN|THE WORD IS) )+/,
        "",
      ) === trial.target;
    if (trial.control) audio = hit;
    else if (hit) hits++;
    console.log(JSON.stringify({ ...trial, hit }));
  }
  finish(
    !audio || !transport || blocked ? 2 : hits === 2 ? 0 : 1,
    "Audio control " +
      (audio ? "passed" : "failed") +
      ". " +
      "Direct video answers " +
      hits +
      "/2. Blocked extra requests " +
      blocked +
      ".",
  );
}
setTimeout(() => finish(2, "Timeout"), 80000).unref();
app
  .whenReady()
  .then(main)
  .catch(() => finish(2, "Could not start video test"));
