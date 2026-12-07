// setTimeout fires at once for delays it can't represent, so those mean no timeout.
const MAX_DELAY = 2147483647;

// A signal that aborts when `signal` does or after `ms`; call clear() once the request settles.
function withTimeout(signal, ms) {
  const controller = new AbortController();
  const timer = ms > 0 && ms <= MAX_DELAY ? setTimeout(() => controller.abort(), ms) : null;
  const onAbort = () => controller.abort(signal.reason);
  if (signal?.aborted) onAbort();
  else signal?.addEventListener("abort", onAbort, { once: true });
  return {
    signal: controller.signal,
    clear() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    },
  };
}

export { withTimeout };
