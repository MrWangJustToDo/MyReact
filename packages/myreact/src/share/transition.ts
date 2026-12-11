import { currentScheduler, currentTransitionDepth } from "./env";

/**
 * @public
 */
export function startTransition(cb: () => void) {
  const scheduler = currentScheduler.current;

  if (!scheduler) {
    runInTransition(cb);
    return;
  }

  scheduler.yieldTask(function runTransitionTask() {
    runInTransition(cb);
  });
}

/**
 * Mark the callback as transition work so an update it schedules that suspends keeps the
 * already-committed content visible instead of swapping in a fallback.
 */
export function runInTransition(cb: () => void) {
  currentTransitionDepth.current = currentTransitionDepth.current + 1;

  try {
    cb();
  } finally {
    currentTransitionDepth.current = currentTransitionDepth.current - 1;
  }
}
