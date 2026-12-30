// Diagnostic only. The isolated scene contains exactly one word. A crop
// cannot prove uniqueness elsewhere on a real desktop.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { join, dirname } = require("node:path");
const { createInterface } = require("node:readline");
const { setTimeout: wait } = require("node:timers/promises");
const { matchLabel } = require("../app/pointing");

async function flash({ draw, check, point, score, verified }) {
  const labels = [
    "Export",
    "Archive",
    "Search",
    "Save",
    "Cancel",
    "Replace",
    "Print",
    "Close",
    "Open",
    "Reply",
    "Retry",
    "Paste",
  ];
  const layout = await draw("Ready", false);
  await check();
  await point("Ready");
  await point("Ready");
  if (verified) {
    // Both paths now include an independent host screenshot and the complete
    // command-to-marker path. Run concurrently on each 350 ms transition.
    const ready = await verified("Ready");
    console.log(
      JSON.stringify({
        startupMs: +ready.ms.toFixed(2),
        ready: score(ready.point, layout, false) === "hit",
      }),
    );
    for (const name of labels) {
      await check();
      const start = performance.now();
      const next = await draw(name, true);
      assert.deepEqual(next, layout);
      const paintMs = performance.now() - start;
      const timed = async (run) => {
        const { point: marker } = await run(name);
        return score(marker, layout, false) === "hit"
          ? +(performance.now() - start).toFixed(2)
          : null;
      };
      const [wasm, stream] = await Promise.all([timed(point), timed(verified)]);
      await wait(Math.max(0, start + paintMs + 720 - performance.now()));
      console.log(
        JSON.stringify({ name, paintMs: +paintMs.toFixed(2), wasm, stream }),
      );
    }
    return;
  }
  const capture = join(
    dirname(process.env.OPENSKY_OPENFLY_WORKER),
    "..",
    "wayland_capture.py",
  );
  const child = spawn("/usr/bin/python3", [capture, "--ui"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const stopped = once(child, "close");
  let start, current, observed;
  const reader = createInterface({ input: child.stdout });
  const initial = once(reader, "line", { signal: AbortSignal.timeout(145000) });
  reader.on("line", (line) => {
    if (!current || observed) return;
    const {
      words,
      size: [w, h],
    } = JSON.parse(line);
    if (words.length !== 1 || w !== layout.size[0] || h !== layout.size[1])
      return;
    const [
      {
        text,
        confidence,
        region: [left, top, width, height],
      },
    ] = words;
    const mark = matchLabel(
      [
        {
          text,
          confidence: confidence / 100,
          flags: 2,
          rect: { left, top, right: left + width, bottom: top + height },
        },
      ],
      current,
      w,
      h,
    );
    if (score(mark, layout, false) === "hit")
      observed = +(performance.now() - start).toFixed(2);
  });
  try {
    const [first] = await Promise.race([
      initial,
      stopped.then(() => {
        throw Error("OpenFly stopped before first frame");
      }),
    ]);
    assert.ok(
      JSON.parse(first).words.some((w) => w.text === "Ready"),
      "Select the fixture output",
    );
    for (const name of labels) {
      assert.equal(child.exitCode, null);
      await check();
      current = name;
      observed = null;
      start = performance.now();
      const next = await draw(name, true);
      assert.deepEqual(next, layout);
      const shown = performance.now();
      const { point: marker } = await point(name);
      const wasm =
        score(marker, layout, false) === "hit"
          ? +(performance.now() - start).toFixed(2)
          : null;
      await wait(Math.max(0, shown + 720 - performance.now()));
      current = null;
      console.log(
        JSON.stringify({
          name,
          paintMs: +(shown - start).toFixed(2),
          wasm,
          stream: observed,
        }),
      );
    }
  } finally {
    const end = performance.now();
    child.kill("SIGINT");
    const timer = setTimeout(() => child.kill("SIGKILL"), 2000);
    const [code] = await stopped;
    clearTimeout(timer);
    assert.equal(code, 0);
    console.log(
      JSON.stringify({ stopMs: +(performance.now() - end).toFixed(2) }),
    );
  }
}

module.exports = { flash };
