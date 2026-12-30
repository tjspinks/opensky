// Optional Linux backend for LabelPool. Use the complete request image, never
// an unrelated "latest" crop, to preserve the whole-screen uniqueness check.
const { spawn } = require("node:child_process");
const { EventEmitter } = require("node:events");
const { endianness } = require("node:os");
const { isAbsolute } = require("node:path");

const MAX_REPLY = 1024 * 1024;

function parseWords(tsv, width, height) {
  const words = [];
  let line;
  for (const row of tsv.split("\n")) {
    if (!row) continue;
    const fields = row.split("\t");
    if (fields.length !== 12 || !/^[1-5]$/.test(fields[0]))
      throw Error("Invalid OpenFly row");
    if (fields[0] !== "5") continue;
    const key = fields.slice(1, 5).join("/");
    const [left, top, w, h, confidence] = fields.slice(6, 11).map(Number);
    if (
      !fields[11].trim() ||
      ![left, top, w, h].every(Number.isSafeInteger) ||
      left < 0 ||
      top < 0 ||
      w <= 0 ||
      h <= 0 ||
      left + w > width ||
      top + h > height ||
      !(confidence >= 0 && confidence <= 100)
    )
      throw Error("Invalid OpenFly word");
    if (line === key) words.at(-1).flags = 0;
    line = key;
    words.push({
      text: fields[11],
      confidence: confidence / 100,
      flags: 2,
      rect: { left, top, right: left + w, bottom: top + h },
    });
  }
  return words;
}

// OpenFly's native ocr_worker takes native-endian uint32 dimensions followed
// by packed RGB. There is one outstanding job per process. LabelPool destroys
// the process on cancellation, so late bytes cannot satisfy the next request.
class OpenFlyWorker extends EventEmitter {
  constructor(file, launch = spawn) {
    super();
    if (!isAbsolute(file) || endianness() !== "LE")
      throw Error("Expected a local OpenFly worker on little-endian Linux");
    this.child = launch(file, ["--ui"], {
      stdio: ["pipe", "pipe", "ignore"],
      env: { OMP_THREAD_LIMIT: "1" },
    });
    const fail = () => {
      if (this.closed) return;
      this.terminate();
      this.emit("exit");
    };
    this.child.on("error", fail);
    this.child.on("exit", fail);
    this.child.stdin.on("error", fail);
    this.child.stdout.on("error", fail);
    this.child.stdout.on("end", fail);
    this.child.stdout.on("data", (chunk) => {
      try {
        this.receive(chunk);
      } catch {
        fail();
      }
    });
  }

  postMessage({ id, width, height, data }) {
    if (this.closed || this.job || data.length !== width * height * 4)
      throw Error("Invalid OpenFly job");
    this.job = { id, width, height };
    this.reply = Buffer.alloc(4);
    this.offset = 0;
    this.header = true;
    const request = Buffer.allocUnsafe(8 + width * height * 3);
    request.writeUInt32LE(width);
    request.writeUInt32LE(height, 4);
    for (let i = 0, k = 8; i < data.length; i += 4) {
      request[k++] = data[i + 2];
      request[k++] = data[i + 1];
      request[k++] = data[i];
    }
    this.child.stdin.write(request);
  }

  receive(chunk) {
    if (!this.job) throw Error("Unexpected OpenFly reply");
    if (this.header) {
      const count = chunk.copy(this.reply, this.offset);
      this.offset += count;
      if (this.offset < 4) return;
      chunk = chunk.subarray(count);
      const length = this.reply.readUInt32LE();
      if (length > MAX_REPLY) throw Error("OpenFly reply too large");
      this.header = false;
      this.offset = 0;
      this.reply = Buffer.allocUnsafe(length);
    }
    if (this.offset + chunk.length > this.reply.length)
      throw Error("Extra OpenFly reply");
    this.offset += chunk.copy(this.reply, this.offset);
    if (this.offset !== this.reply.length) return;
    const { id, width, height } = this.job;
    const words = parseWords(this.reply.toString("utf8"), width, height);
    this.reply = this.job = null;
    this.emit("message", { id, words });
  }

  terminate() {
    if (this.closed) return;
    this.closed = true;
    this.job = this.reply = null;
    this.child.stdin.destroy();
    this.child.stdout.destroy();
    this.child.kill("SIGKILL");
  }
}

module.exports = { OpenFlyWorker, parseWords };
