export function createRefreshTask(run: () => Promise<void>) {
  let running: Promise<void> | null = null;
  let again = false;
  return () => {
    if (running) { again = true; return running; }
    running = (async () => {
      do { again = false; await run(); } while (again);
    })().finally(() => { running = null; });
    return running;
  };
}
