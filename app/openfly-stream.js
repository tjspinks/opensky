// One local portal session per opted-in Gemini session. No screen pixels or
// OCR text from this process are forwarded to the provider.
const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const { dirname, isAbsolute, join } = require("node:path");
const { parseWords } = require("./openfly");

function start(file) {
  const env = {};
  for (const key of [
    "DBUS_SESSION_BUS_ADDRESS",
    "XDG_RUNTIME_DIR",
    "PIPEWIRE_CONFIG_DIR",
    "PIPEWIRE_MODULE_DIR",
  ])
    if (process.env[key]) env[key] = process.env[key];
  return spawn(
    "/usr/bin/python3",
    [join(dirname(file), "..", "wayland_capture.py"), "--host"],
    {
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...env, OPENBLAS_NUM_THREADS: "1", PYTHONNOUSERSITE: "1" },
    },
  );
}

class OpenFlyStream {
  constructor(file, launch = start, now = () => performance.now()) {
    this.file = file;
    this.launch = launch;
    this.now = now;
    this.buffer = "";
    this.waiters = new Set();
  }

  // Bind the original opaque bitmap before JPEG resizing or compression.
  // Rechecking these pixels permits reuse even after a long static interval.
  bind(image, frame, version) {
    if (this.closed) return;
    try {
      const { width, height } = image.getSize();
      if (
        !width ||
        !height ||
        width * height > 4_000_000 ||
        !isAbsolute(this.file)
      )
        return this.close();
      const digest = createHash("sha256")
        .update(image.toBitmap())
        .digest("hex");
      const old = this.binding;
      if (
        old &&
        old.frame === frame &&
        old.digest === digest &&
        old.version === version &&
        old.width === width &&
        old.height === height
      ) {
        // A background sample of the same desktop must not restart a lookup.
        old.at = this.now();
        return;
      }
      this.binding = { width, height, frame, digest, version, at: this.now() };
      this.notify();
      if (this.child) return;
      const child = (this.child = this.launch(this.file));
      child.on("error", () => this.close());
      child.on("exit", () => this.close());
      child.stdout.on("error", () => this.close());
      child.stdout.on("end", () => this.close());
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        if (this.closed) return;
        try {
          this.buffer += chunk;
          // TSV is bounded at 1 MiB before JSON escaping.
          if (this.buffer.length > 7 * 1024 * 1024) return this.close();
          let end;
          while ((end = this.buffer.indexOf("\n")) >= 0) {
            const event = JSON.parse(this.buffer.slice(0, end));
            this.buffer = this.buffer.slice(end + 1);
            this.receive(event);
          }
        } catch {
          this.close();
        }
      });
    } catch {
      this.close();
    }
  }

  receive({ type, frame, generation, digest, size, tsv }) {
    const state = this.state;
    if (type === "change") {
      const [width, height] = size;
      if (
        ![width, height, generation, frame].every(
          (n) => Number.isSafeInteger(n) && n > 0,
        ) ||
        width * height > 4_000_000 ||
        !/^[0-9a-f]{64}$/.test(digest) ||
        (state && (frame <= state.frame || generation < state.generation))
      )
        throw Error("Invalid frame");
      if (state && this.binding?.digest === state.digest) this.binding = null;
      this.state = { frame, generation, width, height, digest };
    } else if (
      type === "result" &&
      state &&
      frame === state.frame &&
      !state.words &&
      typeof tsv === "string" &&
      tsv.length <= 1024 * 1024
    ) {
      state.words = parseWords(tsv, state.width, state.height);
    } else throw Error("Unexpected observation");
    this.notify();
  }

  notify() {
    for (const check of this.waiters) check();
  }

  read(frame, version, signal) {
    const binding = this.binding;
    if (
      !binding ||
      binding.frame !== frame ||
      binding.version !== version ||
      signal.aborted
    )
      return Promise.resolve(null);
    return new Promise((resolve) => {
      let candidate;
      const expires = binding.at + 2000;
      const fresh = () =>
        this.binding === binding && !signal.aborted && this.now() < expires;
      const finish = (value) => {
        clearTimeout(timer);
        this.waiters.delete(check);
        signal.removeEventListener("abort", check);
        resolve(value);
      };
      const check = () => {
        const state = this.state;
        if (!fresh() || (candidate && state !== candidate)) return finish(null);
        if (
          !state ||
          state.digest !== binding.digest ||
          state.width !== binding.width ||
          state.height !== binding.height
        )
          return;
        candidate = state;
        if (state.words)
          finish({
            words: state.words,
            width: state.width,
            height: state.height,
            valid: () => fresh() && this.state === state,
          });
      };
      // Portal negotiation and the first engine load can exceed the normal
      // read budget. Never wait beyond the age limit on the host sample.
      const remaining = Math.max(0, expires - this.now());
      const timer = setTimeout(
        () => finish(null),
        this.state ? Math.min(700, remaining) : remaining,
      );
      this.waiters.add(check);
      signal.addEventListener("abort", check, { once: true });
      check();
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.binding = this.state = null;
    this.buffer = "";
    this.notify();
    const child = this.child;
    this.child = null;
    if (!child || child.exitCode !== null || child.signalCode) return;
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 2000);
    timer.unref();
    child.once("close", () => clearTimeout(timer));
  }
}

module.exports = { OpenFlyStream };
