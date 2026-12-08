/**
 * Repeatedly run `task` every `intervalMs` (after each run completes, so calls never
 * overlap). Stops when `task` resolves to { done: true } or when the returned stop()
 * is called. Errors are reported and polling continues (flaky mobile networks).
 */
export function poll(
  task: () => Promise<{ done: boolean }>,
  intervalMs: number,
  onError: (e: unknown) => void = () => {}
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const run = async () => {
    if (stopped) return;
    let done = false;
    try {
      done = (await task()).done;
    } catch (e) {
      onError(e);
    }
    if (!stopped && !done) timer = setTimeout(run, intervalMs);
  };
  void run();

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
