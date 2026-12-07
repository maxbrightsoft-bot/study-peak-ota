import { create } from "zustand";
import { immer } from "zustand/middleware/immer";
import { persist, createJSONStorage, StateStorage } from "zustand/middleware";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  Pusher,
  PusherChannel,
  PusherEvent,
} from "@pusher/pusher-websocket-react-native";
import {
  AcademyHeaders,
  BASE_URL,
  NoAcademyHeaders,
  PUSHER_CONFIG,
  ACCESS_TOKEN,
  REFRESH_TOKEN,
  ACADEMY_DOMAIN,
  LEARNING_SPACE,
  REDIRECT_URL,
  APPLE_USER_KEY,
  DEMO_MODE_STORAGE_KEY,
  DEMO_SESSION_BACKUP_STORAGE_KEY,
} from "@/utils/constants";
import { getRefreshToken } from "@/utils/helpers";
import { bumpSessionEpoch } from "@/services/auth/sessionEpoch";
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

interface EventHandler<T = any> {
  eventName: string;
  handler: (data: T) => void;
}

const channelHandlersRegistry = new Map<string, Set<any>>();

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
}

interface StoreActions {
  setUser: (user: UserResponse | null) => void;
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

  initializePusher: (
    academyDomain: string,
    isLearningSpace: boolean
  ) => Promise<Pusher>;

  subscribeChannel: (
    pusher: Pusher,
    channelName: string,
    getEventHandlers: EventHandler[] | (() => EventHandler[])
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
}

type AuthStore = StoreState & StoreActions;

let logoutPromise: Promise<void> | null = null;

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

      setUser: (user) => {
        set((state) => {
          state.user = user;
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

      initializePusher: async (academyDomain, isLearningSpace) => {
        // Skip Pusher trong Demo Mode
        const { isDemoMode } = get();
        if (isDemoMode) {
          console.log('[Pusher] Skipped - Demo Mode');
          return undefined as any;
        }

        const { pusher } = get();
        if (pusher) return pusher;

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

        set((state) => {
          state.pusher = instance;
          state.pusherAcademyDomain = academyDomain;
        });

        return instance;
      },

      subscribeChannel: async (pusher, channelName, getEventHandlers) => {
        try {
          if (!channelHandlersRegistry.has(channelName)) {
            channelHandlersRegistry.set(channelName, new Set());
          }
          if (getEventHandlers) {
            channelHandlersRegistry.get(channelName)!.add(getEventHandlers);
          }

          const existing = pusher?.getChannel?.(channelName);
          if (existing) {
            return existing;
          }

          const channel = await pusher.subscribe({
            channelName,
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

          set((state) => {
            state.channel = channel;
          });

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
            await pusher.unsubscribe({ channelName });
          }
        } catch (err) {
          if (__DEV__) {
            console.warn("[Pusher] Unsubscribe failed:", err);
          }
        }
      },

      disconnectPusher: async (pusher, channel) => {
        try {
          channelHandlersRegistry.clear();
          if (pusher && channel?.channelName) {
            await pusher.unsubscribe({ channelName: channel.channelName });
          }
          // Closed on purpose (academy switch / logout): its DISCONNECTED must not auto-reconnect.
          setPusherDisconnectRequested(true);
          if (pusher) await pusher.disconnect();
        } finally {
          set((state) => {
            state.pusher = undefined;
            state.pusherAcademyDomain = undefined;
            state.channel = undefined;
          });
        }
      },

      logout: async () => {
        if (logoutPromise) {
          return logoutPromise;
        }

        logoutPromise = (async () => {
          bumpSessionEpoch();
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
          await AsyncStorage.multiRemove(keysToRemove);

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
          }));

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

          await GoogleSignin.signOut().catch(() => { });
          await disconnectPusher(pusher, channel).catch(() => { });
          disconnectSocket();
        })().finally(() => {
          logoutPromise = null;
        });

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
        language: state.language,
        hasConsented: state.hasConsented,
        hasSeenTutorial: state.hasSeenTutorial,
        isDemoMode: state.isDemoMode,
      }),
    }
  )
);

export default useAuthStore;
