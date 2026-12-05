import qs from 'qs'
import axios, { AxiosInstance } from 'axios'
import { Platform } from 'react-native'
import DeviceInfo from 'react-native-device-info'
import {
  ACADEMY_DOMAIN,
  ACCESS_TOKEN,
  REFRESH_TOKEN,
  AcademyHeaders,
  BASE_URL,
  LANGUAGE,
  LEARNING_SPACE,
  LanguageHeaders,
  NoAcademyHeaders,
  STORE_UPDATE_REQUIRED,
  OTA_UPDATE_REQUIRED,
  UPDATE_REQUIRED,
} from '../../utils/constants'
import { getDataStorage, setDataStorage } from '@/utils/storage';
import { decodeJwtPayload, getAccessToken, getRefreshToken } from '@/utils/helpers';
import { apiBootstrapRefreshToken, apiRefreshToken, apiRevokeToken } from '@/containers/Login/apiClients/authTokenService';
import { updateSocketToken } from '@/services/socket';
import { getSessionEpoch } from '@/services/auth/sessionEpoch';
import { discardRefreshTokenIfRestored } from '@/services/auth/deviceBinding';
import useAuthStore from '@/store/useAuthStore';
import useAppStore, { waitForAppStoreHydration } from '@/store/useAppStore';
import { applyMockAdapter } from '@/demoData/mockInterceptor';
import { trackErrorStandalone } from '@/hooks/useActivityTracking';

export const api: AxiosInstance = axios.create({
  baseURL: BASE_URL,
  timeout: 0,
  headers: {
    'Content-Type': 'application/json',
  },
  paramsSerializer: {
    serialize: params => qs.stringify(params, { arrayFormat: 'repeat' })
  }
})

export const apiUpload: AxiosInstance = axios.create({
  baseURL: BASE_URL,
  timeout: 60000,
  headers: {
    'Content-Type': 'multipart/form-data',
  },
})

let refreshPromise: Promise<string> | null = null;
let bootstrapPromise: Promise<string | null> | null = null;

export const executeTokenRefresh = async (): Promise<string> => {
  if (refreshPromise) {
    return refreshPromise;
  }

  refreshPromise = (async () => {
    try {
      await discardRefreshTokenIfRestored();
      const currentAccessToken = await getAccessToken();
      const currentRefreshToken = await getRefreshToken();

      if (!currentRefreshToken) {
        if (useAuthStore.getState().user) {
          await useAuthStore.getState().logout();
        }
        throw new Error('No refresh token available');
      }

      const currentUser = useAuthStore.getState().user;
      const requestDomain = currentUser?.academyDomain;
      const requestIsLearningSpace = currentUser?.isLearningSpace;
      const epoch = getSessionEpoch();
      const res = await apiRefreshToken(
        currentAccessToken || '',
        currentRefreshToken,
        requestDomain,
        requestIsLearningSpace
      );

      const { accessToken: newAccessToken, refreshToken: newRefreshToken } = res?.data || {};

      if (!newAccessToken || !newRefreshToken) {
        throw new Error('Invalid refresh token response');
      }

      // Logout happened while the refresh was in flight: do not resurrect the session.
      if (getSessionEpoch() !== epoch || !useAuthStore.getState().user) {
        apiRevokeToken(newRefreshToken, requestDomain, requestIsLearningSpace).catch(() => {});
        throw new Error('Session ended during refresh');
      }

      await setDataStorage(ACCESS_TOKEN, newAccessToken);
      await setDataStorage(REFRESH_TOKEN, newRefreshToken);

      updateSocketToken(newAccessToken);

      return newAccessToken;
    } catch (refreshError: any) {
      const refreshStatus = refreshError?.response?.status;
      if (refreshStatus === 401 || refreshStatus === 403 || refreshStatus === 420) {
        await useAuthStore.getState().logout();
      } else if (__DEV__) {
        console.warn('[API] Refresh token transient failure (network/5xx), preserving session:', refreshError?.message);
      }
      throw refreshError;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
};


const isAccessTokenValid = (accessToken: string | null): boolean => {
  if (!accessToken) return false;
  try {
    const payload = decodeJwtPayload<{ exp?: number }>(accessToken);
    if (typeof payload?.exp !== 'number') return false;
    return payload.exp > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
};

const bootstrapRefreshTokenIfNeeded = async (
  user: { id?: number | string; academyDomain?: string | null; isLearningSpace?: boolean },
  currentAccessToken: string | null
): Promise<string | null> => {
  if (bootstrapPromise) {
    return bootstrapPromise;
  }
  if (!user.academyDomain && !user.isLearningSpace) {
    return null;
  }
  if (!isAccessTokenValid(currentAccessToken)) {
    return null;
  }

  const expectedUserId = user.id;
  const expectedAcademyDomain = user.academyDomain || '';
  const expectedIsLearningSpace = !!user.isLearningSpace;
  bootstrapPromise = (async () => {
    try {
      const epoch = getSessionEpoch();
      const res = await apiBootstrapRefreshToken(
        currentAccessToken!,
        user.academyDomain,
        user.isLearningSpace
      );
      const newRefreshToken = res?.data?.refreshToken;
      const latestUser = useAuthStore.getState().user;
      const latestAccessToken = await getAccessToken();
      if (
        !newRefreshToken ||
        !latestUser?.id ||
        latestUser.id !== expectedUserId ||
        getSessionEpoch() !== epoch ||
        (latestUser.academyDomain || '') !== expectedAcademyDomain ||
        !!latestUser.isLearningSpace !== expectedIsLearningSpace ||
        latestAccessToken !== currentAccessToken
      ) {
        if (newRefreshToken) {
          apiRevokeToken(
            newRefreshToken,
            expectedAcademyDomain || undefined,
            expectedIsLearningSpace
          ).catch(() => {});
        }
        return null;
      }

      await setDataStorage(REFRESH_TOKEN, newRefreshToken);
      return newRefreshToken;
    } catch (err: any) {
      if (__DEV__) {
        console.warn('[API] Bootstrap refresh token failed (preserving session):', err?.message);
      }
      return null;
    } finally {
      bootstrapPromise = null;
    }
  })();

  return bootstrapPromise;
};

/**
 * Proactive token refresh: call when opening the app or returning from background.
 * Also bootstraps a missing refresh token for legacy sessions whose access token is still valid.
 * Never logs out on network/transient failures.
 */
export const ensureValidToken = async (thresholdSeconds = 300): Promise<string | null> => {
  const authState = useAuthStore.getState();
  const user = authState.user;
  if (!user?.id || authState.isDemoMode) return null;

  await discardRefreshTokenIfRestored();

  const currentAccessToken = await getAccessToken();
  let currentRefreshToken = await getRefreshToken();

  if (!currentRefreshToken) {
    currentRefreshToken = await bootstrapRefreshTokenIfNeeded(user, currentAccessToken);
    if (!currentRefreshToken) {
      return null;
    }
  }

  let shouldRefresh = false;
  if (!currentAccessToken) {
    shouldRefresh = true;
  } else {
    try {
      const payload = decodeJwtPayload<{ exp?: number }>(currentAccessToken);
      if (payload?.exp) {
        const nowInSeconds = Math.floor(Date.now() / 1000);
        if (payload.exp - nowInSeconds <= thresholdSeconds) {
          shouldRefresh = true;
        }
      }
    } catch {
      shouldRefresh = true;
    }
  }

  if (shouldRefresh) {
    try {
      return await executeTokenRefresh();
    } catch (err: any) {
      if (__DEV__) console.warn('[API] Proactive token refresh failed (network/transient):', err?.message || err?.response?.status);
      return null;
    }
  }

  return currentAccessToken;
};

;[api, apiUpload].forEach((i) =>
  i.interceptors.request.use(
    async (config: any) => {
      config.__instance = i;
      const token = await getAccessToken();
      const language = await getDataStorage(LANGUAGE);

      if (token && !config.headers.noAuth) {
        config.headers.Authorization = `Bearer ${token}`
      }

      const authState = useAuthStore.getState()
      const currentUser = authState.user
      const academyDomain = currentUser ? currentUser.academyDomain : await getDataStorage(ACADEMY_DOMAIN)
      const isLearningSpace = currentUser ? !!currentUser.isLearningSpace : !!(await getDataStorage(LEARNING_SPACE)) === true

      if ((academyDomain && !isLearningSpace) && config.headers[AcademyHeaders] == undefined) config.headers[AcademyHeaders] = `${academyDomain}`
      if (isLearningSpace && config.headers[NoAcademyHeaders] == undefined) config.headers[NoAcademyHeaders] = `${isLearningSpace}`
      if (language) config.headers[LanguageHeaders] = `${language}`

      config.headers['x-platform'] = Platform.OS;
      config.headers['x-app-version'] = DeviceInfo.getVersion();
      await waitForAppStoreHydration();
      config.headers['x-bundle-version'] = useAppStore.getState().bundleVersion;
      if (__DEV__) {
        config.headers['x-dev-mode'] = 'true';
      }

      if (__DEV__) {
        console.log('[API REQ]', config.method?.toUpperCase(), config.url, config.params);
      }
      await applyMockAdapter(config);

      return config
    },
    (error: any) => {
      return Promise.reject(error);
    }
  )
)
  ;[api, apiUpload].forEach((i) =>
    i.interceptors.response.use(
      (response: any) => {
        return response
      },
      async (error: any) => {
        const status = error?.response?.status;
        const originalRequest = error?.config;

        if (status === 401 && originalRequest) {
          const currentUser = useAuthStore.getState().user;
          if (!currentUser) {
            return Promise.reject(error);
          }
          if (originalRequest._retry) {
            await useAuthStore.getState().logout();
            return Promise.reject(error);
          }

          originalRequest._retry = true;

          // Skip refresh if another in-flight refresh already stored a newer token
          const sentAuth = originalRequest.headers?.Authorization as string | undefined;
          const sentToken = sentAuth?.startsWith('Bearer ') ? sentAuth.slice(7) : null;
          const latestToken = await getAccessToken();
          if (latestToken && latestToken !== sentToken) {
            originalRequest.headers.Authorization = `Bearer ${latestToken}`;
            return (originalRequest.__instance || api)(originalRequest);
          }

          try {
            const newAccessToken = await executeTokenRefresh();
            originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
            return (originalRequest.__instance || api)(originalRequest);
          } catch (refreshErr: any) {
            if (refreshErr?.config) {
              delete refreshErr.config.data;
              if (refreshErr.config.headers) {
                delete refreshErr.config.headers.Authorization;
              }
            }
            return Promise.reject(refreshErr);
          }
        }
        if (__DEV__) {
          console.log('[API ERR]', error?.config?.method?.toUpperCase(), error?.config?.url, status, error?.message);
        }

        if (status === 426) {
          const data = error?.response?.data;
          if (__DEV__) {
            console.log({ data });
          }

          if (data?.code === STORE_UPDATE_REQUIRED) {
            useAppStore.getState().setNeedsForceUpdate(true);
            useAppStore.getState().setLatestVersionName(data.latestVersion || '');
          } else if (data?.code === OTA_UPDATE_REQUIRED) {
            if (!useAppStore.getState().isUpdatingOta) {
              useAppStore.getState().triggerOtaCheck();
            }
          }

          if (error.response?.data) {
            error.response.data.title = undefined;
            error.response.data.message = undefined;
          }
          error.message = UPDATE_REQUIRED;
          return Promise.reject(error);
        }

        const skipStatuses = [401, 403, 404, 400, 422, 426, 512]
        if (!skipStatuses.includes(status)) {
          trackErrorStandalone(error, {
            metaData: {
              status,
              url: error?.config?.url,
              method: error?.config?.method,
            },
          })
        }

        return Promise.reject(error)
      }
    )
  )
