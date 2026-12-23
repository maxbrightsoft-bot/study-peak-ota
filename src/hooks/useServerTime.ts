import NetInfo, { NetInfoState } from '@react-native-community/netinfo';
import moment from 'moment';
import { useState, useEffect } from 'react';
import { AppState, AppStateStatus, NativeEventSubscription } from 'react-native';
import { getGuestSession, onGuestSessionSaved } from '@/containers/GuestExam/utils/guestSession';
import { getTimeServerApi } from '@/services/api/timeService';
import { ACADEMY_DOMAIN, ACCESS_TOKEN } from '@/utils/constants';
import { getDataStorage } from '@/utils/storage';

const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000];
const REQUEST_TIMEOUT_MS = 5000;
// Before the first sync a slow network may still give a usable answer; once synced the 5 s rule applies.
const FIRST_SYNC_TIMEOUT_MS = 30 * 1000;
const RESYNC_INTERVAL_MS = 5 * 60 * 1000;
const FRESH_SYNC_MS = 30 * 1000;
const CLOCK_CHECK_MS = 5000;
const DRIFT_LIMIT_MS = 2000;
// After a run that ran out of retries, the clock check waits this long before it tries again.
const FAILED_RUN_BACKOFF_MS = 60 * 1000;
// An answer can be off by half its round trip. Slower than this (e.g. a busy app start): sync again at the next clock
// check, at most MAX_ROUGH_RESYNCS times, because a network that stays slow gives no better time.
const ROUGH_ROUND_TRIP_MS = 2000;
const MAX_ROUGH_RESYNCS = 3;

// The server time at the last sync. From there the clock runs on performance.now(), so a device clock change can't
// move the time sent to the server.
let lastSync: { serverTime: number; perf: number; wall: number; roundTrip: number } | undefined;
// Syncs started because the last one was rough, since the last good one.
let roughResyncs = 0;
// True once a sync finished (with or without success, or with no session to sync for): timers then run on the device
// clock instead of waiting forever.
let globalSyncAttempted = false;
let pendingSync: Promise<void> | null = null;
// An auth/time request is awaited now (false during the waits between tries and the failed-run backoff).
let requestInFlight = false;
let retryNotBefore = 0;
// Ends the current retry wait at once (network back while it never synced).
let wakeRetry: (() => void) | undefined;

const listeners = new Set<() => void>();
let resyncInterval: ReturnType<typeof setInterval> | undefined;
let clockInterval: ReturnType<typeof setInterval> | undefined;
let appStateSub: NativeEventSubscription | undefined;
let netInfoUnsub: (() => void) | undefined;
let appState: AppStateStatus = AppState.currentState;
// The app was out of the active state since the last clock check: only then can the device have slept.
let wasAway = true;
// The device clock and performance.now() moved apart, and no sync has succeeded since.
let needsResync = false;

export const getServerNow = (): number =>
  Math.floor(lastSync ? lastSync.serverTime + performance.now() - lastSync.perf : Date.now());

/** The server's "now" in the device time zone. */
export const serverMoment = () => moment(getServerNow());

/** auth/time needs a tenant: a signed-in user, a guest session or a chosen academy. Without one it is not called. */
export async function canSyncServerTime(): Promise<boolean> {
  if (getGuestSession()) return true;
  const [token, domain] = await Promise.all([getDataStorage(ACCESS_TOKEN), getDataStorage(ACADEMY_DOMAIN)]);
  return !!token || !!domain;
}

const notify = () => listeners.forEach((listener) => listener());

const requestServerTime = async () => {
  // Both clocks before the request: a sleep while it is in flight then shows up as drift.
  const perf = performance.now();
  const wall = Date.now();
  const timeoutMs = lastSync ? REQUEST_TIMEOUT_MS : FIRST_SYNC_TIMEOUT_MS;
  requestInFlight = true;
  notify();
  let res: Awaited<ReturnType<typeof getTimeServerApi>>;
  try {
    res = await getTimeServerApi(timeoutMs);
  } finally {
    requestInFlight = false;
    notify();
  }
  const serverTime = Number(res.data?.serverTime);
  if (!Number.isFinite(serverTime) || serverTime <= 0) throw new Error('Invalid server time');
  const roundTrip = performance.now() - perf;
  const wallRoundTrip = Date.now() - wall;
  // A suspended app can't run its timeout, and a sleep in flight (performance.now() stopped while the wall clock
  // went on) would be counted again by rebaseAfterSleep: the answer is too old to tell the time.
  if (roundTrip > timeoutMs || wallRoundTrip - roundTrip > DRIFT_LIMIT_MS)
    throw new Error('Server time arrived too late');
  lastSync = { serverTime: serverTime - roundTrip / 2, perf, wall, roundTrip };
  if (roundTrip <= ROUGH_ROUND_TRIP_MS) roughResyncs = 0;
  needsResync = false;
};

const waitForRetry = (delay: number) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      wakeRetry = undefined;
      resolve();
    };
    const timer = setTimeout(done, delay);
    wakeRetry = done;
  });

const runSync = async () => {
  if (!(await canSyncServerTime())) {
    globalSyncAttempted = true;
    // The clock check waits too; a mount, the foreground and a saved guest session still sync at once.
    retryNotBefore = performance.now() + FAILED_RUN_BACKOFF_MS;
    return;
  }
  for (let attempt = 0; ; attempt++) {
    try {
      await requestServerTime();
      globalSyncAttempted = true;
      retryNotBefore = 0;
      return;
    } catch {
      if (attempt >= RETRY_DELAYS_MS.length) break;
      await waitForRetry(RETRY_DELAYS_MS[attempt]);
    }
  }
  // Out of retries: keep running on the last sync (synced stays true once it succeeded).
  globalSyncAttempted = true;
  retryNotBefore = performance.now() + FAILED_RUN_BACKOFF_MS;
};

/** One sync at a time for the whole app; every mounted useServerTime gets the result. */
export function doSync(): Promise<void> {
  if (!pendingSync) {
    pendingSync = runSync().finally(() => {
      pendingSync = null;
      notify();
    });
  }
  return pendingSync;
}

/** Sync now on the student's request: ends a retry wait or the failed-run backoff, never sends a second request. */
export function retryNow(): Promise<void> {
  if (wakeRetry && pendingSync) {
    wakeRetry();
    return pendingSync;
  }
  if (pendingSync) return pendingSync;
  retryNotBefore = 0;
  return doSync();
}

// The device clock and performance.now() moved apart: the device clock changed, or the device slept and
// performance.now() stopped (Android). Either way the caller must sync (needsResync).
// Ahead after the app was away: counted as a sleep, so the time stays right even if the sync fails (offline). A clock
// set ahead in the meantime looks the same; the sync corrects it.
// Otherwise the clock was changed: performance.now() stays right, and only the new device time is noted, so a later
// sleep is measured from it.
const checkDrift = () => {
  const mayHaveSlept = wasAway || appState !== 'active';
  wasAway = appState !== 'active';
  if (!lastSync) return;
  const wallElapsed = Date.now() - lastSync.wall;
  const perfElapsed = performance.now() - lastSync.perf;
  const drift = wallElapsed - perfElapsed;
  if (Math.abs(drift) <= DRIFT_LIMIT_MS) return;
  needsResync = true;
  lastSync =
    drift > 0 && mayHaveSlept
      ? { ...lastSync, serverTime: lastSync.serverTime + wallElapsed, perf: performance.now(), wall: Date.now() }
      : { ...lastSync, wall: lastSync.wall + drift };
};

const syncUnlessFresh = () => {
  checkDrift();
  const isFresh = !!lastSync && performance.now() - lastSync.perf < FRESH_SYNC_MS;
  if (needsResync || !isFresh) void doSync();
};

const checkClock = () => {
  checkDrift();
  if (pendingSync || performance.now() < retryNotBefore) return;
  // Never synced (e.g. offline at start): retry here too, after the failed-run backoff.
  if (needsResync || !lastSync) void doSync();
  else if (lastSync.roundTrip > ROUGH_ROUND_TRIP_MS && roughResyncs < MAX_ROUGH_RESYNCS) {
    roughResyncs++;
    void doSync();
  }
};

const handleAppStateChange = (state: AppStateStatus) => {
  const wasActive = appState === 'active';
  // A clock changed just before leaving must not look like a sleep on return.
  if (wasActive && state !== 'active') checkDrift();
  appState = state;
  if (state !== 'active') wasAway = true;
  else if (!wasActive) syncUnlessFresh();
};

/** The device clock jumped and the server has not confirmed the time since: it may be wrong. */
const isClockUnsure = () => needsResync;

/**
 * Sync again now (e.g. an answer was refused for its time). Rejects when the time is still not confirmed. Someone with no
 * tenant has no time to read: resolves, or a genuine refusal would be tried again for ever.
 */
export const resyncServerTime = async (): Promise<void> => {
  await doSync();
  if (isClockUnsure() || (!lastSync && (await canSyncServerTime()))) throw new Error('Server time not confirmed');
};

// Only while the time is not known (never synced, or the device clock jumped): back online, sync at once instead of
// waiting for the next retry.
const handleNetInfo = (state: NetInfoState) => {
  if ((lastSync && !needsResync) || !state.isConnected) return;
  if (wakeRetry) wakeRetry();
  else void doSync();
};

const subscribeServerClock = (listener: () => void) => {
  if (listeners.size === 0) {
    resyncInterval = setInterval(() => void doSync(), RESYNC_INTERVAL_MS);
    clockInterval = setInterval(checkClock, CLOCK_CHECK_MS);
    appState = AppState.currentState;
    wasAway = true;
    appStateSub = AppState.addEventListener('change', handleAppStateChange);
    netInfoUnsub = NetInfo.addEventListener(handleNetInfo);
    onGuestSessionSaved(() => void doSync());
  }
  listeners.add(listener);

  syncUnlessFresh();

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearInterval(resyncInterval);
      clearInterval(clockInterval);
      appStateSub?.remove();
      appStateSub = undefined;
      netInfoUnsub?.();
      netInfoUnsub = undefined;
      onGuestSessionSaved(undefined);
    }
  };
};

const readState = () => ({
  synced: !!lastSync,
  syncAttempted: globalSyncAttempted,
  syncing: requestInFlight,
  // serverNow − Date.now() at the last update (0 before the first sync).
  offset: lastSync ? getServerNow() - Date.now() : 0,
});

const useServerTime = () => {
  const [state, setState] = useState(readState);

  useEffect(() => subscribeServerClock(() => setState(readState())), []);

  return {
    getServerNow,
    synced: state.synced,
    syncAttempted: state.syncAttempted,
    syncing: state.syncing,
    offset: state.offset,
    isClockUnsure,
    resync: resyncServerTime,
    retryNow,
  };
};

export default useServerTime;
