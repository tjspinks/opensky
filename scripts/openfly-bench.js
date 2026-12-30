// Run only on a disposable, single-output Sway session. Never send input,
// open a provider socket, or persist frames or recognized screen text.
const { app, nativeImage } = require("electron");
const { spawn } = require("node:child_process");
const { EventEmitter } = require("node:events");
const { join } = require("node:path");
const { createInterface } = require("node:readline");
const assert = require("node:assert/strict");
const { linux } = require("../app/linux");
const { Gemini } = require("../app/gemini");
const { defaults } = require("../app/providers");
const { jpeg } = require("../app/controls/detail");
const { createLabelPool } = require("../app/pointing");

const button = (name, x, y, style = "dark") => [name, x, y, style];
// First control is the goal, except for absent and duplicate controls.
const { OpenFlyStream } = require("../app/openfly-stream");
const streaming = process.argv.includes("--stream");
const stock = process.argv.includes("--stock");
const cases = stock
  ? [
      [
        "overwrite",
        "This file already exists.",
        "Replace",
        ["Replace", "Cancel"],
      ],
      ["network", "Connection failed.", "Retry", ["Retry", "Close"]],
      [
        "preferences",
        "Changes are pending.",
        "Apply",
        ["Apply", "Cancel", "Help"],
      ],
      [
        "unsaved",
        "Keep your changes?",
        "Discard",
        ["Discard", "Save", "Cancel"],
      ],
      ["print", "Printer ready.", "Print", ["Print", "Cancel"]],
      ["new", "Choose a document.", "New document", ["New document", "Open"]],
      ["cancel", "A download is in progress.", "Cancel", ["Cancel", "Pause"]],
      ["single", "Installation complete.", "Close", ["Close"]],
      ["noAction", "The file is read only.", "Save", ["Close", "Help"], true],
      ["longer", "Draft ready.", "Send", ["Send later", "Cancel"], true],
      ["twice", "Choose an account.", "Select", ["Select", "Select"], true],
      [
        "twiceMore",
        "Choose a profile.",
        "Edit",
        ["Edit", "Help", "Edit"],
        true,
      ],
    ]
  : [
      ["toolbar", "Editor", "Export", [button("Export", 640, 94)]],
      ["moved", "Preview", "Export", [button("Export", 60, 396)]],
      [
        "dialog",
        "Unsaved document",
        "Save changes",
        [button("Save changes", 616, 385), button("Cancel", 90, 385)],
      ],
      [
        "menu",
        "File",
        "Print",
        [
          button("Print", 80, 246),
          button("Open", 80, 130),
          button("Close", 80, 360),
        ],
      ],
      [
        "settings",
        "Preferences",
        "Notifications",
        [button("Notifications", 335, 196, "light")],
      ],
      [
        "share",
        "Share document",
        "Copy link",
        [button("Copy link", 534, 255, "light"), button("Invite", 96, 122)],
      ],
      ["small", "Downloads", "Retry", [button("Retry", 345, 315, "small")]],
      [
        "list",
        "Messages",
        "Archive",
        [
          button("Archive", 606, 333, "light"),
          button("Reply", 606, 113, "light"),
        ],
      ],
      ["missing", "Outbox", "Send", [button("Save draft", 350, 335)], true],
      ["partial", "Outbox", "Send", [button("Send later", 350, 335)], true],
      [
        "duplicate",
        "Documents",
        "Open",
        [button("Open", 50, 144), button("Open", 617, 388)],
        true,
      ],
      [
        "duplicateLight",
        "Documents",
        "Open",
        [button("Open", 50, 144, "light"), button("Open", 617, 388, "light")],
        true,
      ],
    ];

// Exercise the real typed request, transcript matcher and tool dispatcher.
// A fixed off-target marker stands in for a provider response. Unmodified
// fallback is counted as abstention, never as a correct positive.
class OfflineSocket extends EventEmitter {
  readyState = 1;
  send() {}
  close() {}
}

async function session(driver, output, pool, openfly) {
  let frame,
    result,
    readOK,
    captureMs,
    start,
    id = 0;
  const bot = new Gemini(
    "fixture",
    {
      provider: "gemini",
      openfly,
      model: defaults.gemini,
      preferences: "",
      frame: async () => {
        const png = await driver.screenshot(output);
        const image = nativeImage.createFromBuffer(png);
        frame = jpeg(image);
        openfly?.bind(image, frame, 0);
        captureMs = performance.now() - start;
        return frame;
      },
      async readWords(image, signal) {
        const response = await pool.read(image, signal);
        readOK = response !== null;
        return response;
      },
      status() {},
      arm() {},
      done() {},
      error() {
        throw Error("Offline session failed");
      },
      act: async (steps) => {
        assert.equal(steps.length, 1);
        assert.equal(steps[0].action, "label");
        result = steps[0];
      },
    },
    OfflineSocket,
  );
  const ready = bot.voiceReady();
  bot.ws.emit("open");
  bot.ws.emit("message", Buffer.from('{"setupComplete":true}'));
  await ready;
  return {
    async point(target, beforeDispatch) {
      result = null;
      readOK = false;
      start = performance.now();
      await bot.ask("Point to the " + target + " button.");
      const turn = bot.turn;
      if (beforeDispatch) {
        assert.ok(await turn.reading);
        await beforeDispatch();
      }
      await bot.execute(turn, [
        {
          id: String(++id),
          name: "desktop",
          args: {
            steps: [
              { action: "label", effect: "none", text: "fallback", x: 1, y: 1 },
            ],
          },
        },
      ]);
      const ms = performance.now() - start;
      if (openfly) {
        readOK = !!(await turn.ocr.words);
        assert.notEqual(result?.text, "fallback");
      } else assert.ok(result);
      return {
        frame,
        ms,
        captureMs,
        readOK,
        point: result?.text === "fallback" ? null : result,
      };
    },
    close() {
      bot.close();
      pool?.close();
    },
  };
}

function score(point, { size: [w, h], boxes }, negative) {
  if (!point) return negative ? "reject" : "miss";
  if (negative) return "falseMark";
  const [x, y, width, height] = boxes[0];
  const a = (point.x * w) / 1000,
    b = (point.y * h) / 1000;
  return a >= x && a < x + width && b >= y && b < y + height ? "hit" : "wrong";
}

async function main() {
  assert.equal(process.env.OPENSKY_DISPOSABLE_SWAY, "1");
  assert.equal(process.env.XDG_CURRENT_DESKTOP, "sway");
  assert.ok(process.env.OPENSKY_OPENFLY_WORKER);
  const driver = linux({ ...process.env, OPENSKY_WAYLAND_LOCAL: "1" });
  const fixture = spawn(
    "/usr/bin/python3",
    [join(__dirname, "openfly-fixture.py"), ...(stock ? ["--stock"] : [])],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  const lines = createInterface({ input: fixture.stdout })[
    Symbol.asyncIterator
  ]();
  const modes = {};
  const signal = AbortSignal.timeout(180000);
  signal.addEventListener("abort", () => fixture.kill(), { once: true });
  fixture.stdin.on("error", () => {});
  try {
    const draw = async (heading, controls, flash = false) => {
      fixture.stdin.write(JSON.stringify({ heading, controls, flash }) + "\n");
      const line = await lines.next();
      assert.ok(!line.done);
      const layout = JSON.parse(line.value);
      assert.deepEqual(layout.size, [960, 540]);
      return layout;
    };
    if (process.argv.includes("--flash")) {
      assert.ok(!stock);
      const { flash } = require("./openfly-flash");
      await flash({
        draw: (name, transient) =>
          draw("", [button(name, 360, 224)], transient),
        async check() {
          const { pid, output } = await driver.wayland.target(signal);
          assert.equal(pid, fixture.pid);
          modes.wasm ??= await session(driver, output, createLabelPool(""));
          if (streaming)
            modes.stream ??= await session(
              driver,
              output,
              null,
              new OpenFlyStream(process.env.OPENSKY_OPENFLY_WORKER),
            );
        },
        point: (name) => modes.wasm.point(name),
        verified: streaming ? (name) => modes.stream.point(name) : null,
        score,
      });
      return;
    }
    const rows = [];
    for (let round = -2; round < 5; round++) {
      for (const [
        index,
        [name, heading, target, controls, negative],
      ] of cases.entries()) {
        if (round < 0 && index) continue;
        const layout = await draw(heading, controls);
        const { pid, output, id } = await driver.wayland.target(signal);
        assert.equal(pid, fixture.pid);
        if (!modes.wasm) {
          modes.wasm = await session(driver, output, createLabelPool(""));
          modes.openfly = await session(driver, output, createLabelPool());
          if (streaming)
            modes.stream = await session(
              driver,
              output,
              null,
              new OpenFlyStream(process.env.OPENSKY_OPENFLY_WORKER),
            );
        }
        const row = { round, name };
        let previous;
        const order = Object.keys(modes);
        // Rotate the first capture evenly, including when timing three modes.
        for (let i = 0; i < (index + round + order.length) % order.length; i++)
          order.push(order.shift());
        for (const mode of order) {
          const { ms, frame, point, captureMs, readOK } =
            await modes[mode].point(target);
          if (previous && previous !== frame) throw Error("Unpaired images");
          previous = frame;
          row[mode] = {
            ms: +ms.toFixed(2),
            captureMs: +captureMs.toFixed(2),
            outcome: readOK ? score(point, layout, negative) : "unavailable",
          };
        }
        const after = await driver.wayland.target(signal);
        assert.ok(
          after.pid === pid && after.output === output && after.id === id,
        );
        rows.push(row);
        console.log(JSON.stringify(row));
      }
    }
    if (streaming && !stock) {
      for (const controls of [
        [button("Export", 60, 396)],
        [button("Cancel", 640, 94)],
        [button("Export", 640, 94), button("Export", 60, 396)],
      ]) {
        await draw("Editor", [button("Export", 640, 94)]);
        const { point } = await modes.stream.point("Export", () =>
          draw("Editor", controls),
        );
        assert.equal(point, null, "A stale target was dispatched");
      }
      console.log("Moved, removed and newly duplicated targets blocked");
    }
    for (const mode of Object.keys(modes)) {
      const values = rows
        .filter((r) => r.round >= 0)
        .map((r) => r[mode])
        .sort((a, b) => a.ms - b.ms);
      const counts = {};
      for (const { outcome } of values)
        counts[outcome] = (counts[outcome] ?? 0) + 1;
      const mid = Math.floor(values.length / 2);
      const median =
        (values[mid].ms + values[Math.floor((values.length - 1) / 2)].ms) / 2;
      console.log(
        JSON.stringify({
          mode,
          counts,
          median,
          p95: values[Math.ceil(values.length * 0.95) - 1].ms,
        }),
      );
    }
  } finally {
    for (const mode of Object.values(modes)) mode.close();
    fixture.stdin.end();
    fixture.kill();
  }
}

app
  .whenReady()
  .then(main)
  .then(
    () => app.quit(),
    (error) => {
      console.error(error.message);
      app.exit(1);
    },
  );
