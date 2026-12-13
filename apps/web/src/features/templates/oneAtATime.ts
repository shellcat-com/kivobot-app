/**
 * Runs one task at a time. A call made while another is still running does nothing and
 * resolves to false. Pressing Enter twice would otherwise make two bots: the busy state of
 * a component is not set yet when the second key press arrives.
 */
export function oneAtATime(): (task: () => Promise<void>) => Promise<boolean> {
  let running = false;
  return async (task) => {
    if (running) return false;
    running = true;
    try {
      await task();
      return true;
    } finally {
      running = false;
    }
  };
}
