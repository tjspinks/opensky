// X11 doesn't count clicks or keys. It only says how long ago anyone used the
// mouse or keyboard, in whole seconds, rounded down. Opensky's own input counts
// too. So right after a click it can take up to a second to be sure.
function idleSince({ seconds, delay, now = () => performance.now() }) {
  // As of `at`, the last use was no later than `by`.
  let by = Infinity,
    at = -Infinity;
  return async (since, signal) => {
    for (let i = 0; i < 110; i++) {
      if (i) await delay(10);
      signal.throwIfAborted();
      const from = now(),
        idle = seconds() * 1000;
      const latest = now() - idle;
      // Without any use since the last answer, that one still holds.
      by = latest <= at ? Math.min(by, latest) : latest;
      at = from;
      if (by <= since) return true;
      // Rounded down, so it was less than a second more. Somebody did something.
      if (from - idle - 1000 >= since) return false;
    }
    return false;
  };
}
module.exports = { idleSince };
