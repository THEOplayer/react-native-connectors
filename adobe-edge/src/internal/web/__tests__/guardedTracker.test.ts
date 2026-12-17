/* eslint-disable @typescript-eslint/no-explicit-any,@typescript-eslint/no-var-requires */
/**
 * Drives the real legacy media tracker of Alloy with a fake network, as the other suites mock Alloy and
 * therefore do not cover its automatic ping timer.
 */
jest.mock('@adobe/alloy', () => ({
  createInstance: jest.fn(() => mockAlloyClient),
}));

import { AdobeEdgeHandler } from '../AdobeEdgeHandler';
import { guardTracker } from '../GuardedTracker';
import type { MediaTracker } from '../Media';
import { mockAlloyClient, mockMedia, setupAlloyMocks } from './mocks/alloy';
import { makePlayer } from './mocks/player';
import { EventEmitter } from './utils/EventEmitter';

const createGetInstance = require('@adobe/alloy-core/components/MediaAnalyticsBridge/createGetInstance.js').default;
const createMediaEventManager = require('@adobe/alloy-core/components/StreamingMedia/createMediaEventManager.js').default;
const createMediaSessionCacheManager = require('@adobe/alloy-core/components/StreamingMedia/createMediaSessionCacheManager.js').default;
const createTrackMediaEvent = require('@adobe/alloy-core/components/StreamingMedia/createTrackMediaEvent.js').default;
const createTrackMediaSession = require('@adobe/alloy-core/components/StreamingMedia/createTrackMediaSession.js').default;

const PING_INTERVAL_SEC = 10;
const MEDIA = { sessionDetails: { name: 'x', length: 60, contentType: 'VOD' } };

type Network = (action: string) => Promise<unknown>;

function createAlloyTracker(network: Network): MediaTracker {
  const config = { streamingMedia: { playerName: 'p', channel: 'c', mainPingInterval: PING_INTERVAL_SEC, adPingInterval: PING_INTERVAL_SEC } };
  const createEvent = () => ({ setUserXdm() {}, mergeXdm() {}, finalize() {} });
  const eventManager = { createEvent, sendEvent: () => Promise.resolve({ sessionId: 's1' }) };
  const mediaSessionCacheManager = createMediaSessionCacheManager({ config });
  const mediaEventManager = createMediaEventManager({
    config,
    eventManager,
    consent: { awaitConsent: () => Promise.resolve() },
    setTimestamp() {},
    sendEdgeNetworkRequest: ({ request }: any) => network(request.getAction()),
  });
  const trackMediaEvent = createTrackMediaEvent({ mediaSessionCacheManager, mediaEventManager, config });
  const trackMediaSession = createTrackMediaSession({ config, mediaEventManager, mediaSessionCacheManager, legacy: true });
  return createGetInstance({ logger: { warn() {} }, trackMediaSession, trackMediaEvent, uuid: () => 'player-1' });
}

describe('guardTracker with the Alloy legacy media tracker', () => {
  let requests: string[];

  /**
   * Let the armed ping timer fire, and wait for what it rejects with: Jest fails the running test on an unhandled
   * rejection, which Node reports after the microtask queue was drained. Without the guard, the ping of a destroyed
   * tracker rejects with "Cannot read properties of null (reading 'lastPlayhead')".
   */
  async function runPings() {
    expect(jest.getTimerCount()).toBe(1);
    await jest.advanceTimersByTimeAsync(PING_INTERVAL_SEC * 1000 * 3);
    jest.useRealTimers();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  function network(respond: Network = () => Promise.resolve()): Network {
    return (action) => {
      requests.push(action);
      return respond(action);
    };
  }

  beforeEach(() => {
    jest.useFakeTimers();
    requests = [];
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('keeps pinging while the tracker is in use', async () => {
    const tracker = guardTracker(createAlloyTracker(network()));
    await tracker.trackSessionStart(MEDIA);
    await tracker.trackPlay();
    await jest.advanceTimersByTimeAsync(PING_INTERVAL_SEC * 1000 * 3);

    expect(requests).toEqual(['play', 'ping', 'ping', 'ping']);
  });

  it('stops the armed ping when the tracker is destroyed', async () => {
    const tracker = guardTracker(createAlloyTracker(network()));
    await tracker.trackSessionStart(MEDIA);
    await tracker.trackPlay();
    tracker.destroy();
    await runPings();

    expect(requests).toEqual(['play']);
  });

  it('stops the armed ping when the tracker is destroyed after a failed session end', async () => {
    const tracker = guardTracker(
      createAlloyTracker(network((action) => (action === 'sessionEnd' ? Promise.reject(new Error('network')) : Promise.resolve()))),
    );
    await tracker.trackSessionStart(MEDIA);
    await tracker.trackPlay();
    await tracker.trackSessionEnd().catch(() => {});
    tracker.destroy();
    await runPings();

    expect(requests).toEqual(['play', 'sessionEnd']);
  });

  it('stops the ping that a late ping response arms after a confirmed session end', async () => {
    let releasePing!: () => void;
    const tracker = guardTracker(
      createAlloyTracker(network((action) => (action === 'ping' ? new Promise<void>((resolve) => (releasePing = resolve)) : Promise.resolve()))),
    );
    await tracker.trackSessionStart(MEDIA);
    await tracker.trackPlay();
    await jest.advanceTimersByTimeAsync(PING_INTERVAL_SEC * 1000);
    await tracker.trackSessionEnd();
    releasePing();
    await jest.advanceTimersByTimeAsync(0);
    tracker.destroy();
    await runPings();

    expect(requests).toEqual(['play', 'ping', 'sessionEnd']);
  });

  it('does not leave the rejection of a failed ping unhandled', async () => {
    const tracker = guardTracker(
      createAlloyTracker(network((action) => (action === 'ping' ? Promise.reject(new Error('network')) : Promise.resolve()))),
    );
    await tracker.trackSessionStart(MEDIA);
    await tracker.trackPlay();
    await runPings();

    expect(requests).toEqual(['play', 'ping']);
  });

  it('does not continue what is chained on the session once the tracker is destroyed', async () => {
    const tracker = guardTracker(createAlloyTracker(network()));
    const session = tracker.trackSessionStart(MEDIA);
    await session;
    tracker.destroy();
    const continued = jest.fn();
    session.then(continued, continued);
    await jest.advanceTimersByTimeAsync(0);

    expect(continued).not.toHaveBeenCalled();
  });

  it('still reports a failed event to its caller', async () => {
    const tracker = guardTracker(createAlloyTracker(network(() => Promise.reject(new Error('network')))));
    await tracker.trackSessionStart(MEDIA);

    await expect(tracker.trackPlay()).rejects.toThrow('network');
  });
});

describe('AdobeEdgeHandler with the Alloy legacy media tracker', () => {
  let handler: AdobeEdgeHandler;

  beforeEach(() => {
    jest.useFakeTimers();
    setupAlloyMocks();
    global.document = Object.assign(new EventEmitter(), { visibilityState: 'visible' }) as unknown as Document;
    global.window = new EventEmitter() as unknown as Window & typeof globalThis;
  });

  afterEach(() => {
    handler?.destroy();
    jest.useRealTimers();
    Reflect.deleteProperty(global, 'document');
  });

  it('stops the pings of a session that is retired after a long suspension', async () => {
    const requests: string[][] = [];
    mockMedia.getInstance.mockReset().mockImplementation((): any => {
      const sessionRequests: string[] = [];
      requests.push(sessionRequests);
      return createAlloyTracker((action) => {
        sessionRequests.push(action);
        return Promise.resolve();
      });
    });
    mockMedia.createMediaObject.mockReturnValue(MEDIA);
    const { player } = makePlayer();
    player.source = { metadata: { title: 'Game' } };
    player.duration = Infinity;
    player.paused = false;
    handler = new AdobeEdgeHandler(player, { datastreamId: 'guarded-tracker-test', orgId: 'org', edgeBasePath: 'ee' });
    await jest.advanceTimersByTimeAsync(0);
    player.emit('playing');
    await jest.advanceTimersByTimeAsync(0);
    expect(jest.getTimerCount()).toBe(1);

    const lifecycle = global.document as unknown as EventEmitter & { visibilityState: string };
    lifecycle.visibilityState = 'hidden';
    lifecycle.emit('visibilitychange');
    jest.setSystemTime(Date.now() + 11 * 60 * 1000);
    lifecycle.visibilityState = 'visible';
    lifecycle.emit('visibilitychange');
    await jest.advanceTimersByTimeAsync(PING_INTERVAL_SEC * 1000 * 2);
    jest.useRealTimers();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(requests).toEqual([['play'], ['play', 'ping', 'ping']]);
  });
});
