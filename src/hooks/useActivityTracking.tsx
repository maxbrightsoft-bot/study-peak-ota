import { createActivyityBulkApi } from "@/services/api/activityService";
import { ActivityAction, ActivityResource, AppScreen } from "@/utils/enums";
import { CreateActivityRequest } from "@/utils/types/activity";
import DeviceInfo from 'react-native-device-info'
import { useEffect, useCallback } from "react";
import useServerTime from "./useServerTime";
import useAuthStore from "@/store/useAuthStore";
import useAppStore from "@/store/useAppStore";
import { isSessionSwitching } from "@/services/api/sessionGuard";
import { AcademyHeaders, NoAcademyHeaders } from "@/utils/constants";
import NetInfo from "@react-native-community/netinfo";

// Events kept per student while they can not be sent (the send failed, or the student signed out)
const MAX_QUEUE = 30;
// After a sign-in, send what the student left behind once the new session has settled
const SIGN_IN_FLUSH_DELAY_MS = 1000;

type TrackingOwner = { id?: number | string; academyDomain?: string | null; isLearningSpace?: boolean };

/** Who the events belong to: the same id in another academy or in study space is another student. Null = signed out */
export const ownerKey = (user?: TrackingOwner | null): string | null =>
  user ? `${user.isLearningSpace ? "ls" : "ac"}|${user.academyDomain ?? ""}|${user.id}` : null;

type OwnerQueue = { academyDomain: string; isLearningSpace: boolean; events: CreateActivityRequest[] };

/** Over the limit, the oldest error events go first, so the student's work (answers, submit) is kept */
const trimQueue = (events: CreateActivityRequest[]): CreateActivityRequest[] => {
  const kept = [...events];
  while (kept.length > MAX_QUEUE) {
    const oldestError = kept.findIndex(e => e.action === ActivityAction.Error);
    kept.splice(oldestError >= 0 ? oldestError : 0, 1);
  }
  return kept;
};

const academyHeadersOf = ({ academyDomain, isLearningSpace }: OwnerQueue): Record<string, string> => {
  if (isLearningSpace) return { [NoAcademyHeaders]: "true" };
  return academyDomain ? { [AcademyHeaders]: academyDomain } : {};
};

export class TrackingManager {
  // One list per student, so one student's events are never sent with another student's sign-in
  private queues = new Map<string, OwnerQueue>();
  private timer: any = null;
  private isProcessing = false;
  private unwatch?: () => void;
  private unwatchNetwork?: () => void;

  /** The owner is whoever is signed in when the event is made. Nobody signed in (a guest too): not tracked */
  async add(event: CreateActivityRequest, owner: TrackingOwner | null = useAuthStore.getState()?.user) {
    const key = ownerKey(owner);
    if (!owner || !key) return;
    const queue = this.queues.get(key) ?? {
      academyDomain: owner.academyDomain ?? "",
      isLearningSpace: !!owner.isLearningSpace,
      events: []
    };
    queue.events = trimQueue([...queue.events, event]);
    this.queues.set(key, queue);
    if (queue.events.length >= 10 && !this.isProcessing) {
      await this.flush();
    } else if (!this.timer && !this.isProcessing) {
      this.timer = setTimeout(() => this.flush(), 5000);
    }
  }

  /** Sends the events of the student signed in now */
  async flush() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const key = ownerKey(useAuthStore.getState().user);
    const queue = key ? this.queues.get(key) : undefined;
    if (!key || !queue?.events.length) return;
    // During an account switch the token and the signed-in student may not match yet. Skipped: try again later,
    // so the kept events don't wait for the next event
    if (this.isProcessing || isSessionSwitching()) {
      this.timer = setTimeout(() => this.flush(), 5000);
      return;
    }

    this.isProcessing = true;
    const eventsToSend = queue.events;
    queue.events = [];

    try {
      await createActivyityBulkApi(eventsToSend, academyHeadersOf(queue));
    } catch (err: any) {
      const status = err?.response?.status;
      if (status !== 409 && status !== 400 && status !== 512) {
        // 401: the session ended meanwhile; not an error, the events wait for this student's next sign-in
        if (status !== 401) console.error("Bulk track failed:", err);
        // Back to the student they were sent for, even if someone else signed in while waiting
        queue.events = trimQueue([...eventsToSend, ...queue.events]);
      }
    } finally {
      this.isProcessing = false;
    }
  }

  /** Once: when a student signs in, send what they left behind without waiting for a new event */
  watchSignIn() {
    // A store without subscribe (some test mocks) leaves only the 5 s timer
    if (this.unwatch || typeof useAuthStore.subscribe !== "function") return;
    let lastKey = ownerKey(useAuthStore.getState()?.user);
    this.unwatch = useAuthStore.subscribe((state: any) => {
      const key = ownerKey(state?.user);
      if (key === lastKey) return;
      lastKey = key;
      if (key) setTimeout(() => this.flush(), SIGN_IN_FLUSH_DELAY_MS);
    });
  }

  /** Once: when the network comes back, send what was kept while offline without waiting for a new event */
  watchNetwork(): () => void {
    if (!this.unwatchNetwork) {
      let wasOnline: boolean | undefined;
      const stop = NetInfo.addEventListener(state => {
        const isOnline = !!state.isConnected && state.isInternetReachable !== false;
        // The first report is the state on subscribing, not a change (same rule as useOnReconnect)
        if (wasOnline === false && isOnline) this.flush();
        wasOnline = isOnline;
      });
      this.unwatchNetwork = () => {
        stop();
        this.unwatchNetwork = undefined;
      };
    }
    return this.unwatchNetwork;
  }
}

const trackingManager = new TrackingManager();
trackingManager.watchSignIn();
trackingManager.watchNetwork();

type Props = {
  screen?: AppScreen;
}

let cachedDeviceInfo: any = null;

const getDeviceInfo = async () => {
  if (cachedDeviceInfo) return cachedDeviceInfo;
  try {
    const deviceId = await DeviceInfo.getUniqueId();
    const platform = DeviceInfo.getSystemName();
    const osVersion = DeviceInfo.getSystemVersion();
    const appVersion = DeviceInfo.getVersion();
    const deviceModel = DeviceInfo.getModel();

    let timezone = 'UTC';
    try {
      timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      const offset = -new Date().getTimezoneOffset();
      const sign = offset >= 0 ? '+' : '-';
      const h = String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0');
      const m = String(Math.abs(offset) % 60).padStart(2, '0');
      timezone = `UTC${sign}${h}:${m}`;
    }

    cachedDeviceInfo = { deviceId, platform, osVersion, appVersion, deviceModel, timezone };
  } catch (e) {
    console.error("getDeviceInfo error:", e);
    return {
      deviceId: 'unknown',
      platform: 'unknown',
      osVersion: 'unknown',
      appVersion: 'unknown',
      deviceModel: 'unknown',
      timezone: 'UTC',
    };
  }
  return cachedDeviceInfo;
};

export const useActivityTracking = (props?: Props) => {
  const screen = props?.screen;
  const { getServerNow } = useServerTime();
  const bundleVersion = useAppStore((state) => state.bundleVersion)

  const track = useCallback(async ({
    action,
    metaData = {},
    resourceType,
    resourceId,
    triggeredAt
  }: {
    action: ActivityAction;
    metaData?: any;
    resourceType?: ActivityResource;
    resourceId?: string;
    triggeredAt?: string;
  }) => {
    const user = useAuthStore.getState().user;
    const deviceInfo = await getDeviceInfo();
    const serverTime = new Date(getServerNow()).toISOString();
    const buildNumber = DeviceInfo?.getBuildNumber();
    const event: CreateActivityRequest = {
      action,
      metaData: JSON.stringify({
        ...metaData,
        buildNumber,
        user: user ? { id: user.id, email: user.email, name: user.fullName } : null
     , bundleVersion }),
      screen,
      resourceType,
      resourceId,
      triggeredAt: triggeredAt ?? new Date(serverTime).toISOString(),
      ...deviceInfo,
    };

    console.log("track event", event)
    // The student signed in when the event happened, not when it is queued
    await trackingManager.add(event, user);
  }, [screen]);

  const trackError = useCallback((error: any, context?: any) => {
    const buildNumber = DeviceInfo?.getBuildNumber();
    track({
      action: ActivityAction.Error,
      resourceType: context?.resourceType,
      resourceId: context?.resourceId,
      triggeredAt: context?.triggeredAt,
      // track() already JSON.stringify's metaData; passing a string here would be spread char-by-char
      metaData: {
        ...context?.metaData,
        message: error?.message || String(error),
        buildNumber,
        bundleVersion
      },

    });
  }, [track]);

  useEffect(() => {
    return () => {
      trackingManager.flush();
    };
  }, []);

  return { track, trackError, flush: () => trackingManager.flush() };
};

export const trackErrorStandalone = async (error: any, context?: {
  screen?: AppScreen
  resourceType?: ActivityResource
  resourceId?: string
  metaData?: Record<string, any>
}) => {
  // A request that got no response (offline): the server saw nothing, and offline it fills the queue
  if (error?.config && !error?.response) return;
  try {
    const user = useAuthStore.getState().user;
    const deviceInfo = await getDeviceInfo()
    const buildNumber = DeviceInfo?.getBuildNumber()
    const event: CreateActivityRequest = {
      action: ActivityAction.Error,
      screen: context?.screen,
      resourceType: context?.resourceType,
      resourceId: context?.resourceId,
      triggeredAt: new Date().toISOString(),
      metaData: JSON.stringify({
        ...(context?.metaData ?? {}),
        message: error?.message || String(error),
        status: error?.response?.status,
        url: error?.config?.url,
        method: error?.config?.method,
        buildNumber,
        bundleVersion: useAppStore.getState().bundleVersion,
        user: user ? { id: user.id, email: user.email, name: user.fullName } : null
      }),
      ...deviceInfo,
    }
    await trackingManager.add(event, user)
  } catch {
    // Silently ignore tracking failures
  }
}
