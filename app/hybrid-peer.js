// Lives in the sandboxed bar. Only the main process can negotiate a session.
function hybridPeer({ token, mic, display, bridge, failed }) {
  const peer = new RTCPeerConnection();
  const channel = peer.createDataChannel("oai-events");
  const player = new Audio();
  const tracks = [];
  let closed = false,
    ready = false,
    video,
    attaching,
    stopGather;
  const deadline = setTimeout(() => fail("GPT-Live timed out."), 35000);
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(deadline);
    stopGather?.();
    for (const track of tracks) track.stop();
    player.srcObject = null;
    channel.close();
    peer.close();
  }
  function fail(reason = "GPT-Live disconnected.") {
    if (closed) return;
    close();
    failed(reason);
  }
  function send(event) {
    if (closed) return;
    if (!ready || channel.readyState !== "open") return fail();
    try {
      channel.send(JSON.stringify(event));
    } catch {
      fail();
    }
  }
  function pause(id) {
    if (closed) return;
    for (const track of tracks) track.enabled = !id;
    player.muted = !!id;
    if (id) bridge.send("hybridPaused", token, id);
  }
  peer.ontrack = ({ track }) => {
    if (closed || track.kind !== "audio") return;
    player.srcObject = new MediaStream([track]);
    player.play().catch(() => fail("GPT-Live couldn’t play audio."));
  };
  peer.onconnectionstatechange = () => {
    if (["failed", "disconnected", "closed"].includes(peer.connectionState))
      fail();
  };
  channel.onclose = channel.onerror = () => fail();
  channel.onmessage = async ({ data }) => {
    if (closed || typeof data !== "string") return;
    try {
      const event = JSON.parse(data);
      // Attach once, after session startup. Keep subsequent messages in
      // order while the sender is attaching, including any session errors.
      if (event.type === "session.started" && !attaching)
        attaching = video.sender.replaceTrack(tracks[1]);
      if (attaching && !ready) {
        await attaching;
        if (closed) return;
        clearTimeout(deadline);
        ready = true;
      }
      if (
        [
          "session.started",
          "session.closed",
          "input_transcript.added",
          "delegation.created",
          "session.input_transcript.delta",
          "session.delegation.created",
          "error",
        ].includes(event.type)
      )
        bridge.send("hybridEvent", token, event);
    } catch {
      fail();
    }
  };
  async function start() {
    try {
      // Independent copies let review mute both outgoing tracks without
      // freezing the local picture used to verify the pending action.
      for (const source of [
        mic.getAudioTracks()[0],
        display.getVideoTracks()[0],
      ]) {
        if (source?.readyState !== "live")
          throw Error("GPT-Live needs a screen and microphone.");
        const track = source.clone();
        tracks.push(track);
        track.onended = () => fail();
      }
      peer.addTrack(tracks[0]);
      video = peer.addTransceiver("video", { direction: "sendonly" });
      const offer = await peer.createOffer();
      if (closed) return;
      await peer.setLocalDescription(offer);
      if (closed) return;
      if (peer.iceGatheringState !== "complete")
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(
            () => reject(Error("GPT-Live network setup timed out.")),
            10000,
          );
          stopGather = () => {
            clearTimeout(timeout);
            peer.onicegatheringstatechange = null;
            resolve();
          };
          peer.onicegatheringstatechange = () => {
            if (peer.iceGatheringState === "complete") stopGather();
          };
          peer.onicegatheringstatechange();
        });
      if (closed) return;
      const answer = await bridge.invoke(
        "hybridOffer",
        token,
        peer.localDescription.sdp,
      );
      if (closed) return;
      if (!answer?.sdp)
        throw Error(answer?.error || "GPT-Live couldn’t connect.");
      await peer.setRemoteDescription({ type: "answer", sdp: answer.sdp });
      if (video.currentDirection !== "sendonly")
        fail("GPT-Live did not accept screen video.");
    } catch (error) {
      fail(
        error.message?.startsWith("GPT-Live") ||
          error.message?.startsWith("Check your OpenAI") ||
          error.message?.startsWith("OpenAI couldn")
          ? error.message
          : "GPT-Live couldn’t start screen sharing.",
      );
    }
  }
  return { token, start, pause, send, close };
}
if (typeof module !== "undefined") module.exports = { hybridPeer };
