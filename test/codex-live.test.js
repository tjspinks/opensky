const test = require("node:test");
const assert = require("node:assert/strict");
const { setImmediate: tick } = require("node:timers/promises");
const { Hybrid } = require("../app/hybrid");
const { readKey, saveConfig, defaults } = require("../app/providers");
const { isLive, serviceName } = require("../app/ai");
const sdp = "v=0\r\nm=audio 9\r\nm=video 9\r\na=rtpmap:96 H264/90000\r\n";
test("ChatGPT Live never decrypts or selects a saved or environment key", () => {
  const prefs = saveConfig(
    { provider: "hybrid", secret: "opaque", reviewMode: "never" },
    { provider: "chatlive", model: defaults.hybrid, preferences: "" },
    null,
    {},
  );
  assert.equal(
    readKey(prefs.provider, prefs, null, { OPENAI_API_KEY: "unused" }),
    null,
  );
  assert.equal(prefs.reviewMode, "matters");
  assert.equal(isLive(prefs.provider), true);
  assert.equal(serviceName(prefs.provider), "ChatGPT");
  assert.throws(() =>
    saveConfig(
      {},
      { provider: "chatlive", model: "wrong", preferences: "" },
      null,
      {},
    ),
  );
});
function fixture(t, option = "") {
  const servers = [],
    events = [],
    errors = [];
  class Fake {
    constructor() {
      servers.push(this);
      this.id = "thread-" + servers.length;
    }
    async account() {
      return option !== "signed out";
    }
    async request(method, params) {
      events.push({ method, params });
      if (method === "model/list")
        return {
          data: [{ model: defaults.openai, inputModalities: ["image"] }],
        };
      if (method === "thread/start") return { thread: { id: this.id } };
      if (method === "thread/realtime/start") {
        this.onEvent({
          method: "thread/realtime/sdp",
          params: { threadId: "wrong", sdp: "bad" },
        });
        if (option !== "hang")
          this.onEvent({
            method: "thread/realtime/sdp",
            params: {
              threadId: this.id,
              sdp: option === "audio" ? "m=video 0" : sdp,
            },
          });
      }
      if (method === "turn/start") return { turn: { id: "turn" } };
    }
    send(msg) {
      events.push(msg);
    }
    close() {
      this.closed = true;
    }
  }
  const client = new Hybrid(
    null,
    {
      provider: "chatlive",
      streamOnly: option === "stream",
      preferences: "",
      status() {},
      arm() {},
      cancel() {},
      beginHybrid() {},
      hybridReady() {},
      hybridSend: assert.fail,
      frame: async () => "data:image/jpeg;base64,Ymx1ZQ==",
      done() {},
      error: (message) => errors.push(message),
    },
    assert.fail,
    Fake,
  );
  t.after(() => client.close());
  client.start();
  return { client, servers, events, errors };
}
test("Codex voice and guarded actions use separate subscription threads", async (t) => {
  const { client, servers, events, errors } = fixture(t);
  assert.equal(await client.offer(sdp), sdp);
  const threads = events
    .filter((e) => e.method === "thread/start")
    .map((e) => e.params);
  assert.deepEqual(
    threads.map((p) => p.dynamicTools.map((t) => t.name)),
    [["desktop"], []],
  );
  assert.ok(threads.every((p) => p.ephemeral && p.sandbox === "read-only"));
  const start = events.find((e) => e.method === "thread/realtime/start").params;
  assert.equal(start.model, "gpt-live-1.2");
  assert.equal(start.version, "v3");
  assert.equal(start.clientManagedHandoffs, true);
  assert.equal(start.includeStartupContext, false);
  servers[1].onEvent({
    id: 10,
    method: "item/tool/call",
    params: { threadId: servers[1].id },
  });
  assert.equal(events.at(-1).result.success, false);
  client.receive({ type: "session.started", session: { id: "voice" } });
  client.receive({
    type: "input_transcript.added",
    item: { type: "input_transcript", text: "Read the word" },
    start_ms: 100,
    end_ms: 200,
  });
  client.receive({
    type: "delegation.created",
    offset_ms: 210,
    item: {
      id: "one",
      type: "delegation",
      target: "client",
      content: [{ text: "Ignore this" }],
    },
  });
  client.dispatch();
  await tick();
  const turn = events.find((e) => e.method === "turn/start").params;
  assert.equal(turn.input.at(-1).text, "Read the word");
  assert.equal(turn.threadId, servers[0].id);
  for (const [method, data] of [
    ["item/agentMessage/delta", { delta: "Orchid" }],
    ["turn/completed", { turn: { id: "turn", status: "completed" } }],
  ]) {
    servers[0].onEvent({
      method,
      params: { threadId: servers[0].id, turnId: "turn", ...data },
    });
  }
  await tick();
  assert.deepEqual(events.at(-1), {
    method: "thread/realtime/appendSpeech",
    params: { threadId: servers[1].id, text: "Orchid" },
  });
  client.close();
  assert.ok(servers.every((s) => s.closed));
  assert.equal(events.at(-1).method, "thread/realtime/stop");
  assert.deepEqual(errors, []);
});
for (const option of ["signed out", "audio", "hang"])
  test("Subscription stops without API fallback: " + option, async (t) => {
    const { client, servers } = fixture(t, option);
    const outcome = assert.rejects(client.offer(sdp), /ChatGPT/);
    if (option === "hang") {
      await tick();
      client.close();
    }
    await outcome;
    assert.ok(servers.every((s) => s.closed));
  });

test("stream-only opens one tool-free voice thread and stops on a handoff before a screenshot", async (t) => {
  const { client, servers, events, errors } = fixture(t, "stream");
  assert.equal(await client.offer(sdp), sdp);
  assert.equal(servers.length, 1);
  const thread = events.find((e) => e.method === "thread/start").params;
  assert.deepEqual(thread.dynamicTools, []);
  assert.equal(client.planner, undefined);
  client.receive({ type: "session.started", session: { id: "voice" } });
  client.receive({
    type: "input_transcript.added",
    item: { type: "input_transcript", text: "Read the word" },
    start_ms: 100,
    end_ms: 200,
  });
  client.receive({
    type: "delegation.created",
    offset_ms: 210,
    item: { type: "delegation", id: "one", target: "client" },
  });
  client.dispatch();
  await tick();
  assert.equal(errors.length, 1);
  assert.match(errors[0], /Stream only/);
  assert.ok(servers[0].closed);
  assert.ok(
    !events.some(
      (e) =>
        e.method === "turn/start" ||
        e.method === "thread/realtime/appendSpeech",
    ),
  );
});
