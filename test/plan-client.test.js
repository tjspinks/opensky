const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const {
  exchange,
  planRequest,
  login,
  environment,
} = require("../app/plan-client");
const { plans, serviceName } = require("../app/ai");
const { defaults, saveConfig, readKey } = require("../app/providers");
const { verifyOllama } = require("../app/local-services");
const LocalVision = require("../app/local-vision");
const image = "data:image/jpeg;base64,YWJj";
const messages = [
  {
    role: "user",
    content: [
      { type: "image_url", image_url: { url: image } },
      { type: "text", text: "describe" },
    ],
  },
];
test("Subscriptions have fixed models, distinct storage and no API key access", async () => {
  for (const [id, p] of Object.entries(plans)) {
    assert.equal(defaults[id], p.model);
    const config = saveConfig(
      { provider: "api", secret: "old", reviewMode: "never", autoListen: true },
      { provider: id, model: p.model, preferences: "" },
      null,
      {},
    );
    assert.equal(config.reviewMode, "matters");
    assert.equal(config.autoListen, false);
    assert.equal(serviceName(id), p.name);
    assert.equal(readKey(id, config, null, { OPENAI_API_KEY: "unused" }), null);
    assert.throws(() =>
      saveConfig(
        {},
        { provider: id, model: "unlisted", preferences: "" },
        null,
        {},
      ),
    );
  }
  assert.deepEqual(Object.keys(environment("/tmp")).sort(), [
    "COPILOT_PROVIDERS_CONFIG",
    "HOME",
    "LANG",
    "PATH",
    "TMPDIR",
  ]);
  await assert.rejects(login("__proto__"));
  await assert.rejects(planRequest("constructor"));
});
function pair() {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.workspace = "/empty";
  const requests = [];
  child.stdin.on("data", (bytes) => requests.push(JSON.parse(bytes)));
  child.kill = () => {
    child.killed = true;
  };
  const abort = new AbortController();
  const result = exchange(child, "copilot", messages, abort.signal);
  const write = (m) =>
    child.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
  const reply = (id, result) => write({ id, result });
  const update = (update, sessionId = "s") =>
    write({ method: "session/update", params: { sessionId, update } });
  const text = (text, id) =>
    update(
      { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
      id,
    );
  return {
    child,
    requests,
    result,
    abort,
    write,
    reply,
    text,
    update,
    start() {
      reply(1, {
        protocolVersion: 1,
        agentCapabilities: { promptCapabilities: { image: true } },
      });
      reply(2, { sessionId: "s" });
    },
  };
}
test("The ACP bridge accepts only image-capable sessions and joins their text", async () => {
  const c = pair();
  c.start();
  assert.deepEqual(
    c.requests.map((m) => m.method),
    ["initialize", "session/new", "session/prompt"],
  );
  assert.deepEqual(c.requests[1].params, { cwd: "/empty", mcpServers: [] });
  assert.deepEqual(c.requests[2].params.prompt[1], {
    type: "image",
    mimeType: "image/jpeg",
    data: "YWJj",
  });
  c.text("wrong", "other");
  c.text("blue");
  c.text(" square");
  c.reply(3, { stopReason: "end_turn" });
  assert.equal(await c.result, "blue square");
  assert(c.child.killed);
});
test("ACP closes without returning partial actions on missing vision, tools, permissions, cancellation and failures", async () => {
  for (const action of [
    "audio",
    "permission",
    "tool",
    "exit",
    "abort",
    "truncated",
  ]) {
    const c = pair();
    if (action === "audio")
      c.reply(1, { protocolVersion: 1, agentCapabilities: {} });
    else {
      c.start();
      c.text('{"steps":[]}');
      if (action === "permission")
        c.write({ id: 4, method: "session/request_permission" });
      if (action === "tool") c.update({ sessionUpdate: "tool_call" });
      if (action === "abort") c.abort.abort();
      if (action === "exit") c.child.emit("exit", 1);
      if (action === "truncated") c.reply(3, { stopReason: "max_tokens" });
    }
    await assert.rejects(c.result, /sign-in/);
    assert(c.child.killed);
  }
});
test("Ollama Cloud checks the daemon and keeps cloud models out of local mode", async () => {
  const model = plans.ollamacloud.model;
  const calls = [];
  const request = async (url, init) => {
    const body = JSON.parse(init.body);
    assert.equal(body.model, model);
    assert.equal(init.redirect, "error");
    assert.deepEqual(Object.keys(init.headers), ["Content-Type"]);
    calls.push(url);
    if (url.endsWith("show"))
      return Response.json({
        remote_host: "https://ollama.com:443",
        capabilities: ["vision"],
      });
    assert.deepEqual(body.messages.at(-1).images, ["YWJj"]);
    return Response.json({
      done: true,
      done_reason: "stop",
      message: { content: JSON.stringify({ steps: [], answer: "blue" }) },
    });
  };
  const seen = [];
  const client = new LocalVision(
    null,
    {
      provider: "ollamacloud",
      model,
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => image,
      act: assert.fail,
      done: (v) => seen.push(v),
      error: assert.fail,
    },
    request,
  );
  await client.ask("describe");
  client.close();
  assert.deepEqual(seen, ["blue"]);
  assert.deepEqual(calls, [
    "http://127.0.0.1:11434/api/show",
    "http://127.0.0.1:11434/api/chat",
  ]);
  await assert.rejects(verifyOllama(model, assert.fail));
  await assert.rejects(
    planRequest("ollamacloud", null, null, async () =>
      Response.json({
        capabilities: ["vision"],
        remote_host: "https://other.example",
      }),
    ),
  );
});
