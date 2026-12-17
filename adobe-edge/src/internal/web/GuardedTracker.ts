/* eslint-disable @typescript-eslint/no-explicit-any */
import type { MediaTracker } from './Media';

/**
 * Wrap a legacy Alloy media tracker, so nothing runs on its session anymore once it is destroyed.
 *
 * Alloy's `destroy()` clears the tracker state but leaves the automatic ping timer of its session armed. The next
 * ping reads the cleared state and fails with `Cannot read properties of null (reading 'lastPlayhead')`, as an
 * unhandled rejection. Alloy only stops the timer on a confirmed session end, and offers no way to cancel it.
 *
 * Every event Alloy sends for a session, pings included, first chains on the promise returned by
 * `trackSessionStart`. Once the tracker is destroyed that chain never continues, so a leftover ping ends there: it
 * reads no state, sends no request and does not arm a next ping.
 */
export function guardTracker(tracker: MediaTracker): MediaTracker {
  let destroyed = false;
  return {
    trackSessionStart: (mediaObject, contextData) => {
      const session = tracker.trackSessionStart(mediaObject, contextData);
      if (typeof session?.then === 'function') {
        const then = session.then.bind(session);
        session.then = (onFulfilled: any, onRejected: any) => {
          if (destroyed) {
            return new Promise(() => {});
          }
          const chained = then(onFulfilled, onRejected);
          // Alloy does not handle the rejection of an automatic ping that fails; callers still observe it.
          chained.catch(() => {});
          return chained;
        };
      }
      return session;
    },
    trackPlay: () => tracker.trackPlay(),
    trackPause: () => tracker.trackPause(),
    trackSessionEnd: () => tracker.trackSessionEnd(),
    trackComplete: () => tracker.trackComplete(),
    trackError: (errorId) => tracker.trackError(errorId),
    trackEvent: (eventType, info, context) => tracker.trackEvent(eventType, info, context),
    updatePlayhead: (time) => tracker.updatePlayhead(time),
    updateQoEObject: (qoeObject) => tracker.updateQoEObject(qoeObject),
    destroy: () => {
      destroyed = true;
      tracker.destroy();
    },
  };
}
