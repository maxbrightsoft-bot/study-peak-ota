import { create } from "zustand";
import { immer } from "zustand/middleware/immer";
import { persist, createJSONStorage, StateStorage } from "zustand/middleware";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  Pusher,
  PusherChannel,
  PusherEvent,
  PusherMember,
} from "@pusher/pusher-websocket-react-native";
import {
  BASE_URL,
  PUSHER_CONFIG,
  ACCESS_TOKEN,
  REFRESH_TOKEN,
  ACADEMY_DOMAIN,
  AcademyHeaders,
  LEARNING_SPACE,
  NoAcademyHeaders,
  REDIRECT_URL,
  APPLE_USER_KEY,
  DEMO_MODE_STORAGE_KEY,
  DEMO_SESSION_BACKUP_STORAGE_KEY,
  getBiometricStorageKey,
} from "@/utils/constants";
import { clearRecentBiometricAuth } from "@/utils/biometricSession";
import { getRefreshToken } from "@/utils/helpers";
import { bumpSessionEpoch, getSessionEpoch } from "@/services/auth/sessionEpoch";
import { trackLogout } from "@/services/auth/logoutState";
import { clearTokenRotationBefore } from "@/services/auth/tokenRotation";
import { isAcademySwitchInFlight } from "@/services/auth/academySwitchState";
import { discardRefreshTokenIfRestored } from "@/services/auth/deviceBinding";
import { apiRevokeToken } from "@/containers/Login/apiClients/authTokenService";
import {
  AcademyResponse,
  LanguageResponse,
  SubjectTimerResponse,
  UserResponse,
} from "@/utils/types";
import { AlarmResponse } from "@/utils/types/alarm";
import { api } from "@/services/api/apiClient";
import { autoReconnectPusher, setPusherDisconnectRequested } from "@/utils/helpers/pusher";
import { GoogleSignin } from "@react-native-google-signin/google-signin";
import { disconnectSocket } from "@/services/socket";
import { toast } from "@/utils/helpers";
import crashlytics from '@react-native-firebase/crashlytics'
import { ParentLinkResponse, getLinkedStudentsForParentApi } from "@/containers/AccountLinking/apiClients";
import { Role } from "@/utils/enums";
import { getDataStorage } from "@/utils/storage";

interface EventHandler<T = any> {
  eventName: string;
  handler: (data: T) => void;
}

const channelHandlersRegistry = new Map<string, Set<any>>();

export interface SubscribeOptions {
  onMemberRemoved?: (member: PusherMember) => void;
  onSubscriptionSucceeded?: (data?: any) => void;
}

export interface ParentViewModeState {
  isActive: boolean;
  linkId: number | null;
  studentSuperId?: number | null;
  studentName: string | null;
  studentEmail: string | null;
  studentAcademyDomain: string | null;
}

interface StoreState {
  isLoading: boolean;
  redirectUrl: string | null,
  redirectParams: any | null,
  pendingRedirectUrl: string | null,
  pendingRedirectParams: any | null,
  hasConsented: boolean,
  isLoadingWithoutOverlay: boolean;
  user: UserResponse | null;
  academies: AcademyResponse[];
  selectedAcademy: AcademyResponse | null;
  hasEnteredSelectAcademy: boolean
  language: LanguageResponse | null;
  timers: SubjectTimerResponse[];
  alarm: AlarmResponse | null;
  activeTimerId: number | undefined;
  activeTimerSeconds: number | undefined;
  isOpenTimerDialog: boolean;

  pusher?: Pusher;
  /** The academy the live Pusher connection was opened for (its authorizer sends this academy header). */
  pusherAcademyDomain?: string;
  channel?: PusherChannel;
  hasSeenTutorial: boolean;
  isDemoMode: boolean;
  isWeakPassword: boolean;
  activeEventHandlers: Record<string, EventHandler[]>;
  parentViewMode: ParentViewModeState | null;
  selectedStudentSuperId: number | null;
  linkedStudents: ParentLinkResponse[];
  isUserCustomLoaded: boolean;
  /** The last `linked-students` call failed: the parent runs without a child until a retry succeeds. */
  linkedStudentsLoadFailed: boolean;
  hasConfirmedWarning: boolean;
  isMustChangePasswordDismissed: boolean;
}

interface StoreActions {
  setUser: (user: UserResponse | null) => void;
  /**
   * Stores the user and (for a parent) reloads the linked children. The latest call wins over earlier ones still
   * loading. `background` (error recovery): writes the user that is current then, not the one passed in, is skipped if
   * a different user is signed in by then, and never wins over a foreground call (login, switch, retry).
   */
  setUserCustom: (user: UserResponse | null, opts?: { background?: boolean }) => Promise<void>;
  setParentViewMode: (viewMode: ParentViewModeState | null) => void;
  setSelectedStudentSuperId: (id: number | null) => void;
  setLinkedStudents: (students: ParentLinkResponse[]) => void;
  /** Removes an unlinked child (by link id) from the kept list; clears the selection if it pointed at it. */
  dropLinkedStudent: (linkId: number) => void;
  syncParentLinkedStudents: (signal?: AbortSignal) => Promise<ParentLinkResponse[]>;
  setHasConsented: (value: boolean) => void;
  setIsDemoMode: (value: boolean) => void;
  setAcademies: (academies: AcademyResponse[]) => void;
  setSelectAcademy: (academy?: AcademyResponse | null) => void;
  setHasEnteredSelectAcademy: (value: boolean) => void
  setLoading: (isLoading: boolean) => void;
  setLoadingWithoutOverlay: (isLoading: boolean) => void;
  setLanguage: (lang: LanguageResponse) => void;
  setRedirectUrl: (url: string, params?: any) => void
  clearRedirectUrl: () => void
  setPendingRedirectUrl: (url: string | null, params?: any) => void
  setCrashlyticsUser: (user?: any) => void
  clearCrashlyticsUser: () => void

  setTimers: (timers: SubjectTimerResponse[] | null) => void;
  setAlarm: (alarm: AlarmResponse | null) => void;
  setActiveTimerId: (id: number | undefined) => void;
  setActiveTimerSeconds: (seconds: number | undefined) => void;
  setIsOpenTimerDialog: (isOpen: boolean) => void;

  initializePusher: (academyDomain?: string, isLearningSpace?: boolean) => Promise<Pusher>;

  subscribeChannel: (
    pusher: Pusher,
    channelName: string,
    getEventHandlers: EventHandler[] | (() => EventHandler[]),
    options?: SubscribeOptions
  ) => Promise<PusherChannel>;

  unsubscribeChannelSafe: (
    pusher: Pusher,
    channelName: string,
    getEventHandlers?: EventHandler[] | (() => EventHandler[])
  ) => Promise<void>;

  disconnectPusher: (
    pusher?: Pusher,
    channel?: PusherChannel
  ) => Promise<void>;

  logout: () => Promise<void>;
  setHasSeenTutorial: (value: boolean) => void;
  setWeakPassword: (value: boolean) => void;
  setHasConfirmedWarning: (value: boolean) => void;
  setIsMustChangePasswordDismissed: (value: boolean) => void;
}

type AuthStore = StoreState & StoreActions;

let logoutPromise: Promise<void> | null = null;
let pusherLifecycleQueue: Promise<void> = Promise.resolve();
let isPusherConnected = false;
let isPusherDisconnecting = false;
let activePusherGeneration = 0;

// Serialize native Pusher init/disconnect calls so academy-switch cleanup never races the next connect on iOS.
const runPusherSerialized = <T>(task: () => Promise<T>): Promise<T> => {
  const run = pusherLifecycleQueue.then(task, task);
  pusherLifecycleQueue = run.then(() => undefined, () => undefined);
  return run;
};

// setUserCustom calls so far (all, and foreground only): a call writes only if no call that supersedes it started.
let setUserCustomCalls = 0;
let foregroundSetUserCustomCalls = 0;
const computeParentViewMode = (
  studentsList: ParentLinkResponse[],
  academyDomain?: string | null,
  selectedStudentSuperId?: number | null
): ParentViewModeState => {
  if (studentsList.length === 0) {
    return {
      isActive: true,
      linkId: null,
      studentSuperId: null,
      studentName: null,
      studentEmail: null,
      studentAcademyDomain: academyDomain || null,
    };
  }
  const matchedChild = selectedStudentSuperId
    ? studentsList.find((item) => item.studentSuperId === selectedStudentSuperId)
    : undefined;
  if (!matchedChild) {
    const firstChild = studentsList[0];
    return {
      isActive: true,
      linkId: firstChild.id,
      studentSuperId: firstChild.studentSuperId || null,
      studentName: firstChild.studentName || null,
      studentEmail: firstChild.studentEmail || null,
      studentAcademyDomain: academyDomain || null,
    };
  }

  return {
    isActive: true,
    linkId: matchedChild.id,
    studentSuperId: matchedChild.studentSuperId || null,
    studentName: matchedChild.studentName || null,
    studentEmail: matchedChild.studentEmail || null,
    studentAcademyDomain: academyDomain || null,
  };
};

const useAuthStore = create<AuthStore>()(
  persist(
    immer((set, get) => ({
      isLoading: false,
      isLoadingWithoutOverlay: false,
      user: null,
      academies: [],
      hasConsented: false,
      selectedAcademy: null,
      redirectUrl: null,
      redirectParams: null,
      pendingRedirectUrl: null,
      pendingRedirectParams: null,
      language: null,
      timers: [],
      alarm: null,
      activeTimerId: undefined,
      activeTimerSeconds: undefined,
      isOpenTimerDialog: false,
      hasEnteredSelectAcademy: true,
      pusher: undefined,
      channel: undefined,
      hasSeenTutorial: false,
      isDemoMode: false,
      isWeakPassword: false,
      activeEventHandlers: {},
      parentViewMode: null,
      selectedStudentSuperId: null,
      linkedStudents: [],
      isUserCustomLoaded: false,
      linkedStudentsLoadFailed: false,
      hasConfirmedWarning: false,
      isMustChangePasswordDismissed: false,

      setUser: (user) => {
        set((state) => {
          state.user = user;
          state.isUserCustomLoaded = true;
        });
      },

      setUserCustom: async (user, opts) => {
        const background = !!opts?.background;
        const call = ++setUserCustomCalls;
        const foregroundCall = background ? foregroundSetUserCustomCalls : ++foregroundSetUserCustomCalls;
        // A newer call started while this one loaded: its result is the one to keep.
        const isSuperseded = () =>
          foregroundCall !== foregroundSetUserCustomCalls || (background && call !== setUserCustomCalls);
        if (!user) {
          set((state) => {
            state.user = null;
            state.linkedStudents = [];
            state.parentViewMode = null;
            state.selectedStudentSuperId = null;
            state.isUserCustomLoaded = true;
            state.linkedStudentsLoadFailed = false;
          });
          return;
        }

        // The session this load belongs to: a logout or account switch while it awaits must not restore this user.
        const epoch = getSessionEpoch();
        let studentsList: ParentLinkResponse[] = [];
        let newParentViewMode: ParentViewModeState | null = null;
        const selectedStudentSuperId = get().selectedStudentSuperId;

        const isParent = user?.roles?.includes(Role.Parent);
        let linkedStudentsLoadFailed = false;
        if (isParent) {
          try {
            const response = await getLinkedStudentsForParentApi();
            studentsList = response.data?.data || [];
            newParentViewMode = computeParentViewMode(
              studentsList,
              user.academyDomain,
              selectedStudentSuperId
            );
          } catch (error) {
            // Status or message only: the axios error carries the request headers (Authorization).
            const e = error as { response?: { status?: number }; message?: string };
            console.error("Failed to fetch linked children:", e?.response?.status ?? e?.message);
            linkedStudentsLoadFailed = true;
            const previous = get();
            const isSameSession =
              previous.isUserCustomLoaded &&
              previous.user?.id === user.id &&
              (previous.user?.academyDomain || '') === (user.academyDomain || '') &&
              !!previous.user?.isLearningSpace === !!user.isLearningSpace;
            if (isSameSession) {
              // A refresh of a parent already on screen in the same academy: keep the list and child it shows;
              // only flag the failure. After an academy switch the old list does not apply: first-load branch.
              studentsList = previous.linkedStudents;
              // A child switch within this academy picked another child of the kept list: show that one.
              // A kept list without that child (e.g. empty after a failed first load) keeps the previous view mode.
              const isChildChanged =
                !!selectedStudentSuperId &&
                selectedStudentSuperId !== previous.parentViewMode?.studentSuperId &&
                previous.linkedStudents.some((s) => s.studentSuperId === selectedStudentSuperId);
              newParentViewMode = isChildChanged
                ? computeParentViewMode(previous.linkedStudents, user.academyDomain, selectedStudentSuperId)
                : previous.parentViewMode
                ? { ...previous.parentViewMode, studentAcademyDomain: user.academyDomain || null }
                : null;
            } else {
              // First load: never leave the parent on the loading overlay; finish without a child, retry later (useLayoutApp).
              studentsList = [];
              newParentViewMode = null;
            }
          }
        }

        // Stale: the session ended or changed while linked-students was in flight (success or failure).
        if (getSessionEpoch() !== epoch || isSuperseded()) return;
        // A background reload keeps whatever user is signed in now (never an object captured earlier).
        const latestUser = get().user;
        if (background && latestUser?.id !== user.id) return;
        const userToStore = background && latestUser ? latestUser : user;

        set((state) => {
          state.user = userToStore;
          if (isParent) {
            state.linkedStudents = studentsList;
            state.parentViewMode = newParentViewMode;
            // Keep the picked child across a failed load so the retry returns to the same child.
            if (!linkedStudentsLoadFailed) {
              state.selectedStudentSuperId = newParentViewMode?.studentSuperId || null;
            }
          } else {
            state.parentViewMode = null;
            state.selectedStudentSuperId = null;
          }
          state.linkedStudentsLoadFailed = linkedStudentsLoadFailed;
          state.isUserCustomLoaded = true;
        });
      },

      setLinkedStudents: (students) => {
        const currentUser = get().user;
        const selectedStudentSuperId = get().selectedStudentSuperId;
        const newParentViewMode = computeParentViewMode(
          students,
          currentUser?.academyDomain,
          selectedStudentSuperId
        );

        set((state) => {
          state.linkedStudents = students;
          state.parentViewMode = newParentViewMode;
          state.selectedStudentSuperId = newParentViewMode?.studentSuperId || null;
        });
      },

      dropLinkedStudent: (linkId) => {
        set((state) => {
          const remaining = state.linkedStudents.filter((item) => item.id !== linkId);
          state.linkedStudents = remaining;
          if (state.parentViewMode?.linkId === linkId) {
            // The shown child was unlinked: show the first child left, if any.
            const nextViewMode = remaining.length
              ? computeParentViewMode(remaining, state.user?.academyDomain, null)
              : null;
            state.parentViewMode = nextViewMode;
            state.selectedStudentSuperId = nextViewMode?.studentSuperId || null;
          }
        });
      },

      syncParentLinkedStudents: async (signal?: AbortSignal) => {
        const epoch = getSessionEpoch();
        const response = await getLinkedStudentsForParentApi(signal);
        // A logout or switch while this awaited: the list belongs to the session that is gone.
        if (getSessionEpoch() !== epoch) return [];
        const studentsList = response.data?.data || [];
        get().setLinkedStudents(studentsList);
        return studentsList;
      },

      setSelectedStudentSuperId: (id) => {
        set((state) => {
          state.selectedStudentSuperId = id;
        });
      },

      setParentViewMode: (viewMode) => {
        set((state) => {
          state.parentViewMode = viewMode;
          state.selectedStudentSuperId = viewMode?.studentSuperId || null;
        });
      },

      setHasConsented: (value) => {
        set((state) => {
          state.hasConsented = value
        })
      },

      setIsDemoMode: (value) => {
        set((state) => {
          state.isDemoMode = value
        })
      },

      setHasEnteredSelectAcademy: (value) => {
        set((state) => {
          state.hasEnteredSelectAcademy = value
        })
      },
      setHasSeenTutorial: (value) => {
        set((state) => {
          state.hasSeenTutorial = value
        })
      },
      setHasConfirmedWarning: (value) => {
        set((state) => {
          state.hasConfirmedWarning = value
        })
      },
      setIsMustChangePasswordDismissed: (value) => {
        set((state) => {
          state.isMustChangePasswordDismissed = value
        })
      },

      setWeakPassword: (value) => {
        set((state) => {
          state.isWeakPassword = value
        })
      },

      setCrashlyticsUser: async (user?: any) => {
        if (!user?.id) return

        crashlytics().setUserId(String(user.id))

        crashlytics().setAttributes({
          userId: String(user.id),
          academyDomain: user.academyDomain || '',
        })
      },
      clearCrashlyticsUser: () => {
        crashlytics().setUserId('')
      },

      setAcademies: (academies) => {
        set((state) => {
          state.academies = academies;
        });
      },

      setSelectAcademy: (academy = null) => {
        try {
          const useAccountLinkingStore = require('@/store/useAccountLinkingStore').default;
          useAccountLinkingStore?.getState()?.resetStudySpaceState?.(true);
        } catch {}
        set((state) => {
          state.selectedAcademy = academy;
        });
      },

      setLoading: (isLoading) => {
        set((state) => {
          state.isLoading = isLoading;
        });
      },

      setLoadingWithoutOverlay: (isLoading) => {
        set((state) => {
          state.isLoadingWithoutOverlay = isLoading;
        });
      },

      setLanguage: (lang) => {
        set((state) => {
          state.language = lang;
        });
      },

      setRedirectUrl: (url, params) => set({ redirectUrl: url, redirectParams: params }),
      clearRedirectUrl: () => set({ redirectUrl: null, redirectParams: null, pendingRedirectUrl: null, pendingRedirectParams: null }),
      setPendingRedirectUrl: (url, params) => set({ pendingRedirectUrl: url, pendingRedirectParams: params }),

      setTimers: (timers) => {
        set((state) => {
          state.timers = timers ? [...timers] : [];
        });
      },

      setAlarm: (alarm) => {
        set((state) => {
          state.alarm = alarm;
          if (__DEV__) console.log("[Alarm]", alarm);
        });
      },

      setActiveTimerId: (id) => {
        set((state) => {
          state.activeTimerId = id;
        });
      },
      setActiveTimerSeconds: (seconds) => {
        set((state) => {
          state.activeTimerSeconds = seconds;
        });
      },
      setIsOpenTimerDialog: (isOpen) => {
        set((state) => {
          state.isOpenTimerDialog = isOpen;
        });
      },

      initializePusher: async (academyDomain?: string, isLearningSpace?: boolean) => {
        // Skip Pusher trong Demo Mode
        const { isDemoMode } = get();
        if (isDemoMode) {
          console.log('[Pusher] Skipped - Demo Mode');
          return undefined as any;
        }

        return runPusherSerialized(async () => {
          const current = get();
          if (current.isDemoMode) {
            return undefined as any;
          }
          if (current.pusher && isPusherConnected) {
            return current.pusher;
          }

          const instance = Pusher.getInstance();

          await instance.init({
            apiKey: PUSHER_CONFIG.key,
            cluster: PUSHER_CONFIG.cluster,
            useTLS: true,

            onAuthorizer: async (channelName, socketId) => {
              try {
                const formData = new FormData();
                formData.append("socket_id", socketId);
                formData.append("channel_name", channelName);

                const state = get();
                const currentUser = state.user;
                const currentAcademyDomain = currentUser ? currentUser.academyDomain : academyDomain;
                const currentIsLearningSpace = currentUser ? !!currentUser.isLearningSpace : !!isLearningSpace;

                const headers: Record<string, string> = {
                  "Content-Type": "multipart/form-data",
                };

                if (currentIsLearningSpace) {
                  headers[NoAcademyHeaders] = "true";
                } else if (currentAcademyDomain) {
                  headers[AcademyHeaders] = `${currentAcademyDomain}`;
                }

                const res = await api.post(
                  `${BASE_URL}/api/auth/pusher`,
                  formData,
                  { headers }
                );

                return {
                  auth: res?.data?.auth || "",
                  channel_data: res?.data?.channel_data || "",
                };
              } catch (err) {
                // Status or message only: the axios error carries the request headers (Authorization).
                const e = err as { response?: { status?: number }; message?: string };
                console.error("[Pusher] Authorizer failed:", e?.response?.status ?? e?.message);
                return {
                  auth: "",
                  channel_data: "",
                };
              }
            },

            onConnectionStateChange: (state) => {
              // if (__DEV__) console.log("[Pusher] State:", state);
              if (state === "DISCONNECTED") {
                autoReconnectPusher(instance);
              }
            },

            onError: (error) => {
              console.error("[Pusher] Error:", error);
            },
          });

          // A new connection is wanted again: drops from now on may auto-reconnect.
          setPusherDisconnectRequested(false);
          await instance.connect();
          isPusherConnected = true;
          activePusherGeneration += 1;

          set((state) => {
            state.pusher = instance;
            state.pusherAcademyDomain = academyDomain;
          });

          return instance;
        });
      },

      subscribeChannel: async (pusher, channelName, getEventHandlers, options) => {
        if (!pusher || !isPusherConnected || isPusherDisconnecting) {
          return undefined as any;
        }
        const expectedGen = activePusherGeneration;
        try {
          if (!channelHandlersRegistry.has(channelName)) {
            channelHandlersRegistry.set(channelName, new Set());
          }
          if (getEventHandlers) {
            channelHandlersRegistry.get(channelName)!.add(getEventHandlers);
          }

          const existing = pusher?.getChannel?.(channelName);
          if (existing) {
            if (options?.onSubscriptionSucceeded) {
              existing.onSubscriptionSucceeded = options.onSubscriptionSucceeded;
              if (existing.members?.size > 0) {
                options.onSubscriptionSucceeded(existing);
              }
            }
            return existing;
          }

          const channel = await pusher.subscribe({
            channelName,
            ...options,
            onEvent: (event: PusherEvent) => {
              try {
                const handlerGetters = channelHandlersRegistry.get(channelName);
                if (!handlerGetters || handlerGetters.size === 0) return;

                let data: any = null;
                if (event.data) {
                  try {
                    data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
                  } catch {
                    data = event.data;
                  }
                }

                for (const getter of Array.from(handlerGetters)) {
                  try {
                    const eventHandlers = typeof getter === 'function' ? getter() : getter;
                    if (!Array.isArray(eventHandlers)) continue;
                    const matched = eventHandlers.find((e: any) => e.eventName === event.eventName);
                    if (matched) {
                      matched.handler(data);
                    }
                  } catch (handlerErr) {
                    console.error("[Pusher] Handler execution error:", handlerErr);
                  }
                }
              } catch (err) {
                console.error("[Pusher] Event parsing error:", err);
              }
            },
          });

          if (expectedGen === activePusherGeneration && isPusherConnected && !isPusherDisconnecting) {
            set((state) => {
              state.channel = channel;
            });
          }

          return channel;
        } catch (err) {
          const existing = pusher?.getChannel?.(channelName);
          if (existing) {
            return existing;
          }
          throw err;
        }
      },

      unsubscribeChannelSafe: async (
        pusher?: any,
        channelName?: string,
        getEventHandlers?: any
      ) => {
        if (!pusher || !channelName) return;

        try {
          const handlersSet = channelHandlersRegistry.get(channelName);
          if (handlersSet && getEventHandlers) {
            handlersSet.delete(getEventHandlers);
          }

          if (!getEventHandlers || !handlersSet || handlersSet.size === 0) {
            channelHandlersRegistry.delete(channelName);
            if (isPusherConnected && !isPusherDisconnecting) {
              await pusher.unsubscribe({ channelName });
            }
          }
        } catch (err) {
          if (__DEV__) {
            console.warn("[Pusher] Unsubscribe failed:", err);
          }
        }
      },

      disconnectPusher: async (pusher, channel) => {
        // Flip synchronously so sibling hook cleanups in the same commit skip native unsubscribe.
        isPusherDisconnecting = true;
        activePusherGeneration += 1;
        setPusherDisconnectRequested(true);

        return runPusherSerialized(async () => {
          const targetPusher = pusher ?? get().pusher;
          try {
            if (!isPusherConnected && !get().pusher) {
              return;
            }

            isPusherConnected = false;
            channelHandlersRegistry.clear();
            if (targetPusher && channel?.channelName) {
              await targetPusher.unsubscribe({ channelName: channel.channelName });
            }
            if (targetPusher) {
              await targetPusher.disconnect();
              targetPusher.channels?.clear?.();
            }
          } finally {
            isPusherDisconnecting = false;
            set((state) => {
              state.pusher = undefined;
              state.pusherAcademyDomain = undefined;
              state.channel = undefined;
            });
          }
        });
      },

      logout: async () => {
        if (logoutPromise) {
          return logoutPromise;
        }

        // Settles once storage is cleared and the user is gone, before the Google / Pusher teardown: what an overtaken
        // login or switch waits for (trackLogout below). From then on a new session may sign in, and its own logout
        // must run in full: this logout stops being "the logout in progress" (the teardown goes on alone).
        let thisLogout: Promise<void> | null = null;
        const releaseLogout = () => {
          if (logoutPromise === thisLogout) logoutPromise = null;
        };
        let markSessionCleared: () => void = () => {};
        const sessionCleared = new Promise<void>((resolve) => {
          markSessionCleared = () => {
            releaseLogout();
            resolve();
          };
        });
        thisLogout = logoutPromise = (async () => {
          // Rotations are kept per epoch: the bump hides this session's, which a switch overtaken by this logout
          // still reads (getTokenRotationsOfEpoch) to revoke the refresh tokens it rotated.
          const logoutEpoch = bumpSessionEpoch();
          await discardRefreshTokenIfRestored();
          const { pusher, channel, disconnectPusher, clearCrashlyticsUser, user } = get();

          // Capture refresh token (and any backed-up real session in demo mode) before clearing storage
          const prevDomain = user?.academyDomain;
          const prevIsLearningSpace = user?.isLearningSpace;
          const refreshToken = await getRefreshToken().catch(() => null);
          const demoBackupRaw = await AsyncStorage.getItem(DEMO_SESSION_BACKUP_STORAGE_KEY).catch(() => null);
          let demoBackupRefreshToken: string | null = null;
          let demoBackupDomain: string | undefined;
          let demoBackupIsLearningSpace: boolean | undefined;
          if (demoBackupRaw) {
            try {
              const parsed = JSON.parse(demoBackupRaw);
              demoBackupRefreshToken = parsed?.refreshToken ?? null;
              demoBackupDomain = parsed?.academyDomain ?? parsed?.user?.academyDomain;
              demoBackupIsLearningSpace = parsed?.learningSpace === 'true' || !!parsed?.user?.isLearningSpace;
            } catch { }
          }

          const keysToRemove = [
            ACCESS_TOKEN,
            REFRESH_TOKEN,
            ACADEMY_DOMAIN,
            LEARNING_SPACE,
            REDIRECT_URL,
            APPLE_USER_KEY,
            DEMO_MODE_STORAGE_KEY,
            DEMO_SESSION_BACKUP_STORAGE_KEY,
          ].filter((key): key is string => typeof key === 'string');
          const biometricKey = getBiometricStorageKey(user?.superId);
          if (biometricKey) keysToRemove.push(biometricKey);
          clearRecentBiometricAuth();
          await AsyncStorage.multiRemove(keysToRemove);
          try {
            const useAccountLinkingStore = require('@/store/useAccountLinkingStore').default;
            useAccountLinkingStore?.getState()?.reset?.();
          } catch {}
          set(() => ({
            isLoading: false,
            user: null,
            academies: [],
            selectedAcademy: null,
            timers: [],
            alarm: null,
            activeTimerId: undefined,
            activeTimerSeconds: undefined,
            pusher: undefined,
            channel: undefined,
            isDemoMode: false,
            hasConsented: false,
            parentViewMode: null,
            selectedStudentSuperId: null,
            linkedStudents: [],
            isUserCustomLoaded: false,
            linkedStudentsLoadFailed: false,
            hasConfirmedWarning: false,
            isMustChangePasswordDismissed: false,
          }));
          markSessionCleared();

          try {
            const { setDemoMode } = require('@/demoData/mockInterceptor');
            setDemoMode(false);
          } catch { }

          toast.dismiss();
          clearCrashlyticsUser();

          if (refreshToken) {
            apiRevokeToken(refreshToken, prevDomain, prevIsLearningSpace).catch((revokeErr: any) => {
              if (__DEV__) console.warn('[Logout] Revoke token failed:', revokeErr?.message || revokeErr?.response?.status);
            });
          }
          if (demoBackupRefreshToken && demoBackupRefreshToken !== refreshToken) {
            apiRevokeToken(demoBackupRefreshToken, demoBackupDomain, demoBackupIsLearningSpace).catch((revokeErr: any) => {
              if (__DEV__) console.warn('[Logout] Revoke demo backup token failed:', revokeErr?.message || revokeErr?.response?.status);
            });
          }

          // Needs no "signed in again" guard: nothing between markSessionCleared() and this call awaits, so the Google
          // sign-out is always started before any waiting flow (or a new sign-in) can resume. Keep it that way: an
          // await added above would let a new Google sign-in start first and be signed out here.
          await GoogleSignin.signOut().catch(() => { });
          // Signed in again during the teardown: the Pusher client (a singleton), the socket and the store's
          // connection state belong to the new session now. Checked right before each step.
          const isSignedInAgain = () => !!get().user;
          if (!isSignedInAgain()) await disconnectPusher(pusher, channel).catch(() => { });
          if (!isSignedInAgain()) disconnectSocket();
          // The signed-out session keeps no rotation history: only epochs before this logout's are dropped, so a new
          // session's rotations survive. A switch overtaken by this logout still reads it (and clears it itself after).
          if (!isAcademySwitchInFlight()) clearTokenRotationBefore(logoutEpoch);
        })().finally(() => {
          markSessionCleared();
          releaseLogout();
        });
        // A login or switch overtaken by this logout cleans up only once storage is cleared (useLogin, academySwitch).
        trackLogout(sessionCleared);

        return logoutPromise;
      },
    })),
    {
      name: "app-storage",
      storage: createJSONStorage(() => AsyncStorage as StateStorage),
      partialize: (state) => ({
        user: state.user,
        academies: state.academies,
        selectedAcademy: state.selectedAcademy,
        parentViewMode: state.parentViewMode,
        selectedStudentSuperId: state.selectedStudentSuperId,
        language: state.language,
        hasConsented: state.hasConsented,
        hasSeenTutorial: state.hasSeenTutorial,
        isDemoMode: state.isDemoMode
      }),
    }
  )
);

export default useAuthStore;
