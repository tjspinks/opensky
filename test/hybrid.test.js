const test = require("node:test");
const assert = require("node:assert/strict");
const { setImmediate: tick } = require("node:timers/promises");
const { Hybrid } = require("../app/hybrid");
const { Guard } = require("../app/controls/guard");
const { defaults, saveConfig } = require("../app/providers");
const sdp = "v=0\r\nm=audio 9\r\nm=video 9\r\na=rtpmap:96 H264/90000\r\n";
const started = { type: "session.started", session: { id: "live-test" } };
const words = (delta, start_ms = 100, end_ms = 200) => ({
  type: "session.input_transcript.delta",
  delta,
  start_ms,
  end_ms,
});
const task = (id = "test", offset_ms = 400) => ({
  type: "session.delegation.created",
  delegation: { id, target: "client" },
  offset_ms,
});
function response(item) {
  const event = {
    type: "response.completed",
    response: { status: "completed", output: [item] },
  };
  return new Response("data: " + JSON.stringify(event) + "\n\n", {
    headers: { "Content-Type": "text/event-stream" },
  });
}
const click = () =>
  response({
    type: "function_call",
    name: "desktop",
    call_id: "one",
    arguments: JSON.stringify({
      steps: [{ action: "click", effect: "none", x: 400, y: 200 }],
    }),
  });
const answer = () =>
  response({
    type: "message",
    role: "assistant",
    content: [{ type: "output_text", text: "Finished" }],
  });
const blue = "data:image/jpeg;base64,Ymx1ZQ==",
  red = "data:image/jpeg;base64,cmVk";
function setup(
  t,
  plan = answer,
  session = () =>
    Response.json({
      session: { id: "live-test" },
      transport: { sdp: "answer" },
    }),
  streamOnly = false,
) {
  let image = blue;
  const log = {
    calls: [],
    actions: [],
    sent: [],
    errors: [],
    answers: [],
    pauses: [],
    began: 0,
  };
  const guard = new Guard({
    bounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
    access: { close() {}, run: async () => ({ window: "test", controls: [] }) },
    reviewMode: () => "never",
    approve: assert.fail,
    read: async () => image,
    patchMatches: (a, b) => a === b,
  });
  const client = new Hybrid(
    "synthetic",
    {
      preferences: "",
      streamOnly,
      status() {},
      arm() {},
      cancel: () => guard.reset(),
      beginHybrid() {
        log.began++;
      },
      frame: async () => image,
      bind: (frame) =>
        guard.bind(frame, async ([step], check) => {
          const before = await guard.before(step, check);
          await guard.recheck(before, step);
          check();
          log.actions.push(step);
          image = red;
        }),
      observe: (frame) => guard.observe(frame, false),
      act: assert.fail,
      done: (result) => log.answers.push(result),
      error: (e) => log.errors.push(e),
      hybridSend: (token, event) => log.sent.push(event),
      hybridPause: (token, id) => log.pauses.push(id),
      hybridStop: () => client.close(),
    },
    async (url, init) => {
      log.calls.push({ url, body: JSON.parse(init.body), signal: init.signal });
      assert.equal(init.redirect, "error");
      assert.equal(init.headers.Authorization, "Bearer synthetic");
      if (url === "https://api.openai.com/v1/live/sessions") return session();
      assert.equal(url, "https://api.openai.com/v1/responses");
      return plan(log, () => {
        image = red;
      });
    },
  );
  t.after(() => client.close());
  client.start();
  return {
    client,
    log,
    connect: async () => {
      assert.equal(await client.offer(sdp), "answer");
      client.receive(started);
    },
  };
}
test("Hybrid shares only OpenAI's key slot and accepts only GPT-Live-1.2", () => {
  const options = {
    provider: "hybrid",
    model: defaults.hybrid,
    preferences: "",
  };
  const saved = saveConfig(
    { secret: "old", provider: "api", reviewMode: "never" },
    options,
    {},
    {},
  );
  assert.equal(saved.secret, "old");
  assert.equal(saved.reviewMode, "matters");
  assert.throws(() => saveConfig({}, { ...options, model: "other" }, {}, {}));
});
test("WebRTC uses Live sessions once and never exposes upstream errors", async (t) => {
  const { client, log, connect } = setup(t);
  await assert.rejects(client.offer("no audio or video"), /H.264/);
  assert.equal(log.calls.length, 0);
  await connect();
  const { session, transport } = log.calls[0].body;
  assert.equal(session.model, "gpt-live-1.2");
  assert.equal(session.delegation.type, "client");
  assert.deepEqual(transport, { type: "webrtc", sdp });
  await assert.rejects(client.offer(sdp));
  assert.equal(log.calls.length, 1);
  const bad = setup(t, answer, () => {
    throw Error("synthetic private data");
  });
  await assert.rejects(
    bad.client.offer(sdp),
    (e) => !e.message.includes("synthetic"),
  );
});
test("spoken delegation uses a bound fresh view before and after input, with no duplicate calls", async (t) => {
  const { client, log, connect } = setup(t, (log) =>
    log.actions.length ? answer() : click(),
  );
  await connect();
  client.receive(words("Click"));
  client.receive(task());
  client.receive(words(" Edit", 220, 360));
  client.receive(task());
  client.dispatch();
  await tick();
  await tick();
  assert.deepEqual(log.errors, []);
  assert.equal(log.actions.length, 1);
  assert.deepEqual(log.answers, ["Finished"]);
  const first = log.calls[1].body;
  assert.equal(first.model, "gpt-6.1-terra");
  assert.equal(first.store, false);
  assert.equal(first.input[0].content[0].text, "Click Edit");
  assert.equal(first.input[0].content[1].image_url, blue);
  assert.equal(log.calls[2].body.input.at(-1).content[1].image_url, red);
  assert.equal(log.sent.at(-1).delegation_id, "test");
  assert.equal(log.sent.at(-1).content, "Finished");
  client.receive(task("replay", 400));
  client.dispatch();
  assert.equal(log.began, 1);
});
test("moving the target between observation and dispatch prevents the click", async (t) => {
  const { client, log, connect } = setup(t, (_, move) => {
    move();
    return click();
  });
  await connect();
  client.receive(words("Click Edit"));
  client.receive(task());
  client.dispatch();
  await tick();
  await tick();
  assert.deepEqual(log.actions, []);
  assert.match(log.errors[0], /target changed/i);
});
test("no action from screen events, orphan delegations, old speech or transcript alone", async (t) => {
  const { client, log, connect } = setup(t);
  await connect();
  client.receive({
    type: "session.output_transcript.delta",
    delta: "Click Edit",
  });
  client.receive(task());
  client.dispatch();
  client.receive(words("Click", 600, 650));
  client.dispatch();
  client.receive(words("Click", 700, 750));
  client.receive(task("later", 5000));
  client.dispatch();
  assert.equal(log.began, 0);
  assert.equal(log.calls.length, 1);
});
test("review waits for the correct mute acknowledgement and ignores speech until resumed", async (t) => {
  const { client, log, connect } = setup(t);
  await connect();
  const paused = client.pauseForReview();
  client.confirmPause(log.pauses[0]);
  const resume = await paused;
  client.receive(words("Click Edit"));
  client.receive(task());
  client.dispatch();
  assert.equal(log.began, 0);
  resume();
  assert.equal(log.pauses.at(-1), null);
  const second = client.pauseForReview();
  client.confirmPause("wrong");
  await assert.rejects(second, /pause/);
});
test("Stop during a pending offer aborts the request and ignores the late answer", async (t) => {
  const pending = Promise.withResolvers();
  const { client, log } = setup(t, answer, () => pending.promise);
  const request = client.offer(sdp);
  client.close();
  assert(log.calls[0].signal.aborted);
  pending.resolve(
    Response.json({ session: { id: "late" }, transport: { sdp: "late" } }),
  );
  await assert.rejects(request);
  assert.equal(client.session, undefined);
});
test("Stop and new speech both cancel in-flight actions and discard late results", async (t) => {
  for (const stop of [true, false]) {
    const pending = Promise.withResolvers();
    const { client, log, connect } = setup(t, () => pending.promise);
    await connect();
    client.receive(words("Click Edit"));
    client.receive(task());
    client.dispatch();
    await tick();
    client.receive(words(stop ? "Stop" : "Wait", 500, 650));
    assert(log.calls[1].signal.aborted);
    pending.resolve(click());
    await tick();
    assert.deepEqual(log.actions, []);
    assert.equal(log.sent.length, 1);
    assert.equal(!!client.closed, stop);
  }
});

test("stream-only API voice never calls Responses or tries to act", async (t) => {
  const { client, log, connect } = setup(t, assert.fail, undefined, true);
  await connect();
  assert.equal(client.planner, undefined);
  client.interrupt();
  await assert.rejects(client.ask("Look"), /Stream only/);
  client.receive(words("Click Edit"));
  client.receive(task());
  client.dispatch();
  await tick();
  assert.equal(log.calls.length, 1);
  assert.equal(log.began, 0);
  assert.deepEqual(log.sent, []);
  assert.deepEqual(log.actions, []);
  assert.match(log.errors[0], /Stream only/);
  assert.ok(client.closed);
});
