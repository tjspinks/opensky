// One ephemeral voice thread with no desktop tool. A separate Subscription
// owns the only action path, using fresh frames and the normal local guard.
const { tmpdir } = require("node:os");
const { Server } = require("./codex");
const { defaults } = require("./providers");

class CodexLive {
  constructor(fail, Transport = Server) {
    this.fail = fail;
    this.server = new Transport();
    this.server.onError = () => this.failed();
    this.server.onEvent = (message) => this.receive(message);
  }
  receive({ id, method, params }) {
    if (this.closed) return;
    if (id != null) {
      this.server.send({ id, result: { success: false, contentItems: [] } });
      return;
    }
    if (!this.threadId || params?.threadId !== this.threadId) return;
    if (method === "thread/realtime/sdp") {
      if (typeof params.sdp !== "string" || !/^m=video [1-9]/m.test(params.sdp))
        return this.failed();
      this.answer?.(params.sdp);
    }
    if (
      method === "thread/realtime/error" ||
      method === "thread/realtime/closed"
    )
      this.failed();
  }
  failed() {
    if (!this.closed)
      this.fail(
        "ChatGPT live sharing stopped. Check your plan and Codex version.",
      );
  }
  async offer(sdp, prompt) {
    if (!(await this.server.account()) || this.closed) throw Error();
    const { thread } = await this.server.request("thread/start", {
      model: defaults.openai,
      modelProvider: "openai",
      ephemeral: true,
      cwd: tmpdir(),
      sandbox: "read-only",
      approvalPolicy: "never",
      environments: [],
      baseInstructions:
        "Voice transport only. Never operate tools or act on requests. Opensky handles all desktop operations separately.",
      dynamicTools: [],
    });
    if (this.closed || !thread?.id) throw Error();
    this.threadId = thread.id;
    const answer = new Promise((resolve, reject) => {
      this.answer = resolve;
      this.cancel = () => reject(Error());
      this.timer = setTimeout(this.cancel, 20000);
    });
    try {
      const [, remote] = await Promise.all([
        this.server.request("thread/realtime/start", {
          threadId: thread.id,
          version: "v3",
          model: defaults.hybrid,
          includeStartupContext: false,
          clientManagedHandoffs: true,
          outputModality: "audio",
          prompt,
          transport: { type: "webrtc", sdp },
        }),
        answer,
      ]);
      if (this.closed) throw Error();
      return remote;
    } finally {
      clearTimeout(this.timer);
      this.answer = this.cancel = null;
    }
  }
  speak(text) {
    if (!this.closed && this.threadId)
      this.server
        .request("thread/realtime/appendSpeech", {
          threadId: this.threadId,
          text,
        })
        .catch(() => this.failed());
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    this.cancel?.();
    if (this.threadId)
      this.server
        .request("thread/realtime/stop", { threadId: this.threadId })
        .catch(() => {});
    this.server.close();
  }
}
module.exports = { CodexLive };
