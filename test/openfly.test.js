const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { OpenFlyWorker, parseWords } = require("../app/openfly");
const { LabelPool, matchLabel, createLabelPool } = require("../app/pointing");

const save = "5\t1\t1\t1\t1\t1\t10\t20\t20\t10\t96.1\tSave\n";
const file = "/test/ocr_worker";
function fake() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    kill(signal) {
      this.killed = signal;
    },
  });
  const worker = new OpenFlyWorker(file, (path, args, options) => {
    assert.equal(path, file);
    assert.deepEqual(args, ["--ui"]);
    assert.deepEqual(options.env, { OMP_THREAD_LIMIT: "1" });
    assert.equal(options.stdio[2], "ignore");
    return child;
  });
  return { child, worker };
}
function reply(body) {
  const header = Buffer.alloc(4);
  header.writeUInt32LE(Buffer.byteLength(body));
  return Buffer.concat([header, Buffer.from(body)]);
}

test("TSV preserves line boundaries, confidence and full-image coordinates", () => {
  const second = "5\t1\t1\t1\t1\t2\t32\t20\t18\t10\t91\tall\n";
  const find = (body, target) =>
    matchLabel(parseWords(body, 100, 50), target, 100, 50);
  assert.deepEqual(find(save + second, "Save all"), { x: 300, y: 500 });
  assert.equal(find(save + second, "Save"), null);
  assert.equal(find(save + save.replace("5\t1\t1", "5\t1\t2"), "Save"), null);
  assert.equal(find(save.replace("96.1", "77.9"), "Save"), null);
  for (const row of [
    "bad",
    save.replace("96.1", "NaN"),
    save.replace("10\t20", "99\t20"),
  ])
    assert.throws(() => parseWords(save + row, 100, 50));
});

test("native worker sends packed RGB and assembles split and empty replies", () => {
  const { child, worker } = fake();
  const received = [];
  worker.on("message", (m) => received.push(m));
  worker.postMessage({
    id: 4,
    width: 1,
    height: 1,
    data: Buffer.from([1, 2, 3, 255]),
  });
  assert.deepEqual([...child.stdin.read()], [1, 0, 0, 0, 1, 0, 0, 0, 3, 2, 1]);
  child.stdout.write(reply(""));
  worker.postMessage({
    id: 5,
    width: 100,
    height: 50,
    data: Buffer.alloc(20000),
  });
  for (const byte of reply(save)) child.stdout.write(Buffer.from([byte]));
  assert.deepEqual(
    received.map(({ id, words }) => [id, words.length]),
    [
      [4, 0],
      [5, 1],
    ],
  );
  worker.terminate();
  assert.equal(child.killed, "SIGKILL");
});

function setup(t, timeout = 1000) {
  const children = [];
  const pool = new LabelPool({
    timeout,
    decode: () => ({ width: 100, height: 50, data: Buffer.alloc(20000) }),
    createWorker: () => {
      const { child, worker } = fake();
      children.push(child);
      return worker;
    },
  });
  t.after(() => pool.close());
  return { pool, children };
}

test("Stop discards old bytes and the next frame starts a clean process", async (t) => {
  const { pool, children } = setup(t);
  const abort = new AbortController();
  const one = pool.read("before", abort.signal);
  const two = pool.read("after");
  children[0].stdout.write(reply(save).subarray(0, 7));
  abort.abort();
  assert.equal(await one, null);
  assert.equal(children[0].killed, "SIGKILL");
  children[0].emit("exit", 1);
  children[1].stdout.write(reply(""));
  assert.deepEqual((await two).words, []);
  pool.close();
  assert.equal(children[1].killed, "SIGKILL");
});

test("oversize, truncated or malformed replies cannot resolve a later request", async (t) => {
  const { pool, children } = setup(t);
  for (const body of [
    Buffer.alloc(4, 255),
    reply("invalid"),
    reply(save).subarray(0, 6),
  ]) {
    const read = pool.read("image");
    const child = children.at(-1);
    child.stdout.end(body);
    assert.equal(await read, null);
    assert.equal(child.killed, "SIGKILL");
  }
  assert.equal(children.length, 3);
});

test("deadline kills native OCR, missing or relative paths give no match", async (t) => {
  const { pool, children } = setup(t, 15);
  assert.equal(await pool.read("image"), null);
  assert.equal(children[0].killed, "SIGKILL");
  if (process.platform !== "linux") return;
  for (const file of ["relative", "/nonexistent/opensky/openfly/ocr_worker"]) {
    const p = createLabelPool(file);
    p.decode = pool.decode;
    assert.equal(await p.read("image"), null);
    p.close();
  }
});

const { createHash } = require("node:crypto");
const { OpenFlyStream } = require("../app/openfly-stream");

function fixture(t) {
  let time = 0;
  const bitmap = Buffer.alloc(100 * 50 * 4, 255);
  const image = {
    getSize: () => ({ width: 100, height: 50 }),
    toBitmap: () => bitmap,
  };
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    exitCode: null,
    kill(signal) {
      this.killed = signal;
      queueMicrotask(() => this.emit("close"));
    },
  });
  const stream = new OpenFlyStream(
    file,
    () => child,
    () => time,
  );
  t.after(() => stream.close());
  const bind = (v = 3) => stream.bind(image, "same JPEG", v);
  const digest = createHash("sha256").update(bitmap).digest("hex");
  const send = (event) => {
    const s = JSON.stringify(event) + "\n";
    child.stdout.write(s.slice(0, 4));
    child.stdout.write(s.slice(4));
  };
  const change = (frame = 1, hash = digest, generation = 1) =>
    send({ type: "change", frame, digest: hash, generation, size: [100, 50] });
  const result = (frame = 1, tsv = save) =>
    send({ type: "result", frame, tsv });
  const controller = new AbortController();
  const read = () => stream.read("same JPEG", 3, controller.signal);
  bind();
  return {
    stream,
    child,
    bind,
    change,
    result,
    controller,
    read,
    bitmap,
    tick: (n) => (time += n),
  };
}

test("stream binds native pixels, version and age, including idle recaptures", async (t) => {
  const { bind, stream, change, result, read, bitmap, tick, controller } =
    fixture(t);
  change();
  const pending = read();
  result();
  const response = await pending;
  assert.equal(response.valid(), true);
  assert.deepEqual(
    matchLabel(response.words, "Save", response.width, response.height),
    { x: 200, y: 500 },
  );
  assert.equal(await stream.read("different JPEG", 3, controller.signal), null);
  assert.equal(await stream.read("same JPEG", 4, controller.signal), null);
  tick(1800);
  bind();
  assert.equal(response.valid(), true);
  tick(201);
  assert.equal(response.valid(), false);
  const renewed = await read();
  assert.equal(renewed.valid(), true);
  bitmap[0] = 0;
  bind();
  assert.equal(renewed.valid(), false);
  const mismatch = read();
  result(2);
  assert.equal(await mismatch, null);
});

test("motion invalidates an in-flight read and cannot revive an old marker", async (t) => {
  const { read, change, result, bind } = fixture(t);
  change();
  const pending = read();
  change(2, "b".repeat(64));
  assert.equal(await pending, null);
  change(3);
  result(3);
  assert.equal(await read(), null);
  bind();
  const lease = await read();
  assert.equal(lease.valid(), true);
  change(4, "f".repeat(64), 2);
  assert.equal(lease.valid(), false);
});

test("abort, portal closure, failed parsing and out-of-order events fail closed", async (t) => {
  for (const kind of [
    "abort",
    "exit",
    "stop",
    "malformed",
    "older",
    "mismatch",
  ]) {
    const { read, stream, child, change, result, controller } = fixture(t);
    change(5);
    const pending = read();
    if (kind === "abort") controller.abort();
    if (kind === "exit") child.emit("exit");
    if (kind === "stop") stream.close();
    if (kind === "malformed") result(5, "broken");
    if (kind === "older") change(4);
    if (kind === "mismatch") result(4);
    assert.equal(await pending, null);
    assert.equal(stream.waiters.size, 0);
    if (kind !== "abort") assert.equal(child.killed, "SIGTERM");
  }
});

test("a second matching line blocks a confident target even below threshold", () => {
  const second = save.replace("5\t1\t1", "5\t1\t2").replace("96.1", "43");
  for (const text of [save + second, second + save])
    assert.equal(matchLabel(parseWords(text, 100, 50), "Save", 100, 50), null);
});
