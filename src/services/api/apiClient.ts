import qs from 'qs'
import axios, { AxiosError, AxiosInstance } from 'axios'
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
import { isAcademySwitchInFlight } from '@/services/auth/academySwitchState';
import { recordTokenRotation } from '@/services/auth/tokenRotation';
import { discardRefreshTokenIfRestored } from '@/services/auth/deviceBinding';
import { ErrorMessageCodes } from '../../utils/constants/error'
import useAuthStore from '@/store/useAuthStore';
import useAppStore from '@/store/useAppStore';
import { applyMockAdapter } from '@/demoData/mockInterceptor';
import { trackErrorStandalone } from '@/hooks/useActivityTracking';
import { getGuestAcademyHeaders, getGuestSession, GuestSession, isGuestAcademyOnlyRoute, isGuestTokenRoute } from '@/containers/GuestExam/utils/guestSession';
import { expireGuestSession } from '@/containers/GuestExam/utils/guestNavigation';
import { applyVersionHeaders } from './versionHeaders';
import { isOwnApiUrl, isSessionSwitching, shouldExpireGuestOn401 } from './sessionGuard';
import { currentScreen, reset } from '@/navigators/NavigationHelpers';
import { Routes } from '@/navigators/RouteName';
import { Role } from '@/utils/enums';

declare module 'axios' {
  interface AxiosRequestConfig {
    /** Public guest route: never send Authorization; the caller sets the academy headers. */
    guestPublic?: boolean
    /** Guest session to use instead of the active one (a call made right before the session is cleared). */
    guestSession?: GuestSession
    /** A 401 on this guest call must not end the guest flow (e.g. the final `end` call). */
    guestIgnoreUnauthorized?: boolean
    /** Set by the interceptor when the request runs on the guest token. */
    isGuestRequest?: boolean
    /** Set by the interceptor on every request: the academy stored when it was sent (see readStoredAcademy). */
    __storedAcademy?: string
  }
}

/** The guest session for this request, if any: only with nobody signed in, and only on the guest-token routes. */
const resolveGuestSession = (config: { guestPublic?: boolean; guestSession?: GuestSession; url?: string }) => {
  if (config.guestPublic) return undefined
  const session = config.guestSession ?? getGuestSession()
  if (!session || useAuthStore.getState().user) return undefined
  if (!isOwnApiUrl(config.url, BASE_URL)) return undefined
  return isGuestTokenRoute(config.url, session.code) ? session : undefined
}

/** A guest (nobody signed in) calling a public route that needs only the guest's academy headers, never the token. */
const resolveGuestAcademyOnlySession = (config: { guestPublic?: boolean; guestSession?: GuestSession; url?: string }) => {
  if (config.guestPublic || !isGuestAcademyOnlyRoute(config.url)) return undefined
  const session = config.guestSession ?? getGuestSession()
  if (!session || useAuthStore.getState().user) return undefined
  return session
}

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
    // Captured first, so the catch below can tell whether the session changed while this refresh ran.
    const epoch = getSessionEpoch();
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

      // Another session's tokens were stored while this ran (an academy switch's login): never write the
      // previous session's rotated tokens over them. Not a rejection: nobody is logged out.
      if ((await getRefreshToken()) !== currentRefreshToken) {
        apiRevokeToken(newRefreshToken, requestDomain, requestIsLearningSpace).catch(() => {});
        const storedAccessToken = await getAccessToken();
        if (!storedAccessToken) throw new Error('Session changed during refresh');
        return storedAccessToken;
      }

      await setDataStorage(ACCESS_TOKEN, newAccessToken);
      await setDataStorage(REFRESH_TOKEN, newRefreshToken);
      recordTokenRotation({ accessToken: newAccessToken, refreshToken: newRefreshToken, replacedRefreshToken: currentRefreshToken });

      updateSocketToken(newAccessToken);

      return newAccessToken;
    } catch (refreshError: any) {
      const refreshStatus = refreshError?.response?.status;
      const sessionUnchanged = getSessionEpoch() === epoch && !isSessionSwitching();
      if (refreshStatus === 401 || refreshStatus === 403 || refreshStatus === 420) {
        // A rejection of the previous session's refresh token must not log out the session that replaced it.
        if (sessionUnchanged) await useAuthStore.getState().logout();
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

/**
 * Settles once the token refresh in flight (if any) has finished, whatever its outcome.
 * A session switch waits for it before bumping the epoch, so the rotated tokens are stored, not revoked.
 */
export const waitForPendingTokenRefresh = (): Promise<void> =>
  refreshPromise ? refreshPromise.then(() => {}, () => {}) : Promise.resolve();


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
      recordTokenRotation({ accessToken: currentAccessToken, refreshToken: newRefreshToken, replacedRefreshToken: null });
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

type ApiErrorBody = { errorKey?: unknown; title?: unknown; code?: unknown; message?: unknown; instance?: unknown }

/** The backend error code: `errorKey` first (problem+json), then the legacy fields. */
export const getApiErrorCode = (data: unknown): string | undefined => {
  if (typeof data === 'string') return data
  if (!data || typeof data !== 'object') return undefined
  const body = data as ApiErrorBody
  const code = [body.errorKey, body.title, body.code, body.message, body.instance].find(
    (value): value is string => typeof value === 'string' && value.length > 0
  )
  return code
}

/** `AccountLinkNotFound` on a request that ran as a linked child (it carried `idLinkAccount`): the child was unlinked. */
export function shouldHandleUnlinkedChild(error: AxiosError): boolean {
  const params = error.config?.params as { idLinkAccount?: unknown } | undefined
  if (params?.idLinkAccount == null) return false
  return getApiErrorCode(error.response?.data) === ErrorMessageCodes.AccountLinkNotFound
}

const RANKING_URL_PATTERN = /\/?ranking-data(\?|$)/

/**
 * A pure Parent called a parent-view endpoint without a usable child: 403 `ParentLinkRequired`, or 420 `RoleIsMissing`
 * on the ranking endpoints (they answer that instead, ruling R7).
 */
export function isParentLinkRequiredError(error: AxiosError): boolean {
  const code = getApiErrorCode(error.response?.data)
  if (code === ErrorMessageCodes.ParentLinkRequired) return true
  if (code !== ErrorMessageCodes.RoleIsMissing || error.response?.status !== 420) return false
  if (!RANKING_URL_PATTERN.test(error.config?.url ?? '')) return false
  return !!useAuthStore.getState().user?.roles?.includes(Role.Parent)
}

/** One recovery per burst: parallel `AccountLinkNotFound` errors share the same refresh and Home reset. */
let unlinkRecovery: Promise<void> | null = null
/** Every link that answered `AccountLinkNotFound` during the current burst. */
let unlinkedLinkIds = new Set<number>()

/** The study-space child picker keeps its own copy of the links: take the unlinked ones out of it too. */
const dropStudySpaceLinks = (linkIds: number[]) => {
  // Required lazily, as in useAuthStore: the store's api clients import this module.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { default: useAccountLinkingStore } = require('@/store/useAccountLinkingStore') as typeof import('@/store/useAccountLinkingStore')
  const { studySpaceLinkedStudents, studySpaceSelectedStudent, setStudySpaceLinkedStudents } = useAccountLinkingStore.getState()
  const isAffected =
    (!!studySpaceSelectedStudent && linkIds.includes(studySpaceSelectedStudent.id)) ||
    studySpaceLinkedStudents.some((item) => linkIds.includes(item.id))
  if (!isAffected) return
  // Clears the selected child too when it was one of the dropped links.
  setStudySpaceLinkedStudents(studySpaceLinkedStudents.filter((item) => !linkIds.includes(item.id)))
}

const recoverFromUnlinkedChild = (unlinkedLinkId: number | null): Promise<void> => {
  if (unlinkedLinkId !== null) unlinkedLinkIds.add(unlinkedLinkId)
  if (unlinkRecovery) return unlinkRecovery
  unlinkRecovery = (async () => {
    try {
      const epoch = getSessionEpoch()
      const currentUser = useAuthStore.getState().user
      if (currentUser) {
        // A failed refresh must not replace the original error: the caller still gets the axios error.
        try {
          await useAuthStore.getState().setUserCustom(currentUser, { background: true })
        } catch {}
      }
      // Logged out or switched account while refreshing: the reset belongs to a session that is gone.
      if (getSessionEpoch() !== epoch || !useAuthStore.getState().user) return
      // The list could not be reloaded, so setUserCustom kept the previous one: it still holds the unlinked child,
      // which would keep answering AccountLinkNotFound. Drop it (every link of the burst).
      const linkIds = [...unlinkedLinkIds]
      if (useAuthStore.getState().linkedStudentsLoadFailed && linkIds.length) {
        linkIds.forEach((linkId) => useAuthStore.getState().dropLinkedStudent(linkId))
        dropStudySpaceLinks(linkIds)
      }
      if (currentScreen() !== Routes.Auth.Home) {
        reset(Routes.Auth.Home)
      }
    } finally {
      unlinkRecovery = null
      unlinkedLinkIds = new Set<number>()
    }
  })()
  return unlinkRecovery
}

/** `ParentLinkRequired` refreshes the linked students at most once per window; no Home reset (a parent without children would loop). */
const PARENT_LINK_REFRESH_INTERVAL_MS = 30_000
// Per session: a logout or switch bumps the epoch, so the next session's first ParentLinkRequired refreshes at once.
let lastParentLinkRefresh: { at: number; epoch: number } | null = null

const refreshAfterParentLinkRequired = () => {
  const now = Date.now()
  const epoch = getSessionEpoch()
  if (lastParentLinkRefresh?.epoch === epoch && now - lastParentLinkRefresh.at < PARENT_LINK_REFRESH_INTERVAL_MS) return
  const currentUser = useAuthStore.getState().user
  if (!currentUser) return
  lastParentLinkRefresh = { at: now, epoch }
  useAuthStore.getState().setUserCustom(currentUser, { background: true }).catch(() => {})
}

/** The stored academy (domain and learning-space flag) as one comparable value. */
const toStoredAcademy = (academyDomain: string | null, learningSpace: string | null): string =>
  JSON.stringify([academyDomain || '', learningSpace || '']);

const readStoredAcademy = async (): Promise<string> =>
  toStoredAcademy(await getDataStorage(ACADEMY_DOMAIN), await getDataStorage(LEARNING_SPACE));

const isAcademyChanged = async (config: { __storedAcademy?: string }): Promise<boolean> =>
  config.__storedAcademy !== undefined && config.__storedAcademy !== (await readStoredAcademy());

/**
 * Replays a request after a 401 with the stored token. A request sent while another academy was stored (an academy
 * switch stored the next session meanwhile) is never replayed, whoever set its academy header (storage or the
 * caller, e.g. getInfo or the Pusher authorizer): the stored token now belongs to the next academy, and the body and
 * ids to the previous one. It fails silently instead (no toast, no logout, no recovery).
 */
const replayWithStoredSession = async (error: ApiError, accessToken: string) => {
  const originalRequest = error.config!;
  // Checked again here: an academy switch may have stored the next session while the refresh ran.
  if (await isAcademyChanged(originalRequest)) {
    error.isSilent = true;
    return Promise.reject(error);
  }
  originalRequest.headers.Authorization = `Bearer ${accessToken}`;
  return (originalRequest.__instance || api)(originalRequest);
};

type ApiError = AxiosError & {
  isSilent?: boolean
  config?: AxiosError['config'] & { _retry?: boolean; __epoch?: number; __instance?: AxiosInstance }
}

/** Response error handler shared by `api` and `apiUpload` (exported for tests). */
export const handleApiResponseError = async (error: ApiError): Promise<unknown> => {
  const status = error?.response?.status;
  const originalRequest = error?.config;
  const isGuestCall = !!(originalRequest?.isGuestRequest || originalRequest?.guestPublic)
  // A guest (nobody signed in) has no student session to refresh or log out of.
  const isGuestActive = !!getGuestSession() && !useAuthStore.getState().user

  if (status === 401 && originalRequest?.isGuestRequest && !originalRequest?.guestIgnoreUnauthorized) {
    // A late 401 from an earlier child's token must not clear the session that is active now.
    if (shouldExpireGuestOn401(originalRequest?.headers?.Authorization as string | undefined, getGuestSession()?.token)) {
      await expireGuestSession();
    }
  } else if (status === 401 && originalRequest && !isGuestCall && !isGuestActive) {
    // 401s sent with the revoked token while the account switches: no refresh (that would use the
    // previous account's refresh token) and no logout; the switch stores the new session itself.
    if (isSessionSwitching()) {
      return Promise.reject(error);
    }
    // Sent under an earlier session (switched or logged out since): never replay it with the new account's token.
    if (originalRequest.__epoch !== undefined && originalRequest.__epoch !== getSessionEpoch()) {
      return Promise.reject(error);
    }
    const currentUser = useAuthStore.getState().user;
    if (!currentUser) {
      return Promise.reject(error);
    }
    if (originalRequest._retry) {
      await useAuthStore.getState().logout();
      return Promise.reject(error);
    }

    originalRequest._retry = true;

    // Sent while another academy was stored: neither replayed nor refreshed (see replayWithStoredSession).
    if (await isAcademyChanged(originalRequest)) {
      error.isSilent = true;
      return Promise.reject(error);
    }

    // Skip refresh if another in-flight refresh already stored a newer token
    const sentAuth = originalRequest.headers?.Authorization as string | undefined;
    const sentToken = sentAuth?.startsWith('Bearer ') ? sentAuth.slice(7) : null;
    const latestToken = await getAccessToken();
    if (latestToken && latestToken !== sentToken) {
      return replayWithStoredSession(error, latestToken);
    }

    try {
      const newAccessToken = await executeTokenRefresh();
      return replayWithStoredSession(error, newAccessToken);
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

  // Sent under an earlier session, or answered while an academy switch is putting the next one in place: the
  // recovery would reload (and reset to Home) the session the user is leaving, over the one being stored.
  const isStaleForRecovery =
    (originalRequest?.__epoch !== undefined && originalRequest.__epoch !== getSessionEpoch()) || isAcademySwitchInFlight();

  if (isStaleForRecovery && (shouldHandleUnlinkedChild(error) || isParentLinkRequiredError(error))) {
    error.isSilent = true;
  } else if (shouldHandleUnlinkedChild(error)) {
    error.isSilent = true;
    const linkId = Number((error.config?.params as { idLinkAccount?: unknown } | undefined)?.idLinkAccount);
    await recoverFromUnlinkedChild(Number.isFinite(linkId) ? linkId : null);
  } else if (isParentLinkRequiredError(error)) {
    error.isSilent = true;
    refreshAfterParentLinkRequired();
  }

  if (status === 426) {
    const data = error?.response?.data as { code?: string; latestVersion?: string; title?: unknown; message?: unknown } | undefined;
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

    if (data) {
      data.title = undefined;
      data.message = undefined;
    }
    error.message = UPDATE_REQUIRED;
    return Promise.reject(error);
  }

  const skipStatuses = [401, 403, 404, 400, 422, 426, 512]
  if (status === undefined || !skipStatuses.includes(status)) {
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

;[api, apiUpload].forEach((i) =>
  i.interceptors.request.use(
    async (config: any) => {
      config.__instance = i;
      // The session this request belongs to: a 401 that arrives after a switch or logout is not retried under the new one.
      config.__epoch = getSessionEpoch();
      const language = await getDataStorage(LANGUAGE);
      const guestSession = resolveGuestSession(config)
      const guestAcademyOnlySession = guestSession ? undefined : resolveGuestAcademyOnlySession(config)

      if (config.guestPublic) {
        // Guest public routes: no token at all (a stale guest token gets 403), only the picked academy.
        delete config.headers.Authorization
      } else if (guestSession) {
        // Guest-token routes: the guest token and the guest's academy, never the student ones.
        config.isGuestRequest = true
        config.headers.Authorization = `Bearer ${guestSession.token}`
        delete config.headers[AcademyHeaders]
        delete config.headers[NoAcademyHeaders]
        Object.assign(config.headers, getGuestAcademyHeaders(guestSession.domain, guestSession.isLearningSpace))
      } else if (guestAcademyOnlySession) {
        // Guest on `auth/time`: the guest's academy only (the BE answers 400 without it), no token.
        delete config.headers.Authorization
        delete config.headers[AcademyHeaders]
        delete config.headers[NoAcademyHeaders]
        Object.assign(config.headers, getGuestAcademyHeaders(guestAcademyOnlySession.domain, guestAcademyOnlySession.isLearningSpace))
      } else {
        const token = await getAccessToken();
        // A guest on this device with nobody signed in: a token left in storage (e.g. a login that failed after
        // storing it) belongs to no one here and must never be sent.
        const guestOnly = !!getGuestSession() && !useAuthStore.getState().user;

        if (token && !config.headers.noAuth && !guestOnly) {
          config.headers.Authorization = `Bearer ${token}`
        }

        const academyDomain = await getDataStorage(ACADEMY_DOMAIN)
        const isLearningSpace = !academyDomain
        // Recorded whoever sets the academy headers: a 401 is never replayed once another academy is stored.
        config.__storedAcademy = toStoredAcademy(academyDomain, await getDataStorage(LEARNING_SPACE))

        if ((academyDomain && !isLearningSpace) && config.headers[AcademyHeaders] == undefined) config.headers[AcademyHeaders] = `${academyDomain}`
        if (isLearningSpace && config.headers[NoAcademyHeaders] == undefined) config.headers[NoAcademyHeaders] = `${isLearningSpace}`
      }
      if (config.__storedAcademy === undefined) config.__storedAcademy = await readStoredAcademy()
      if (language) config.headers[LanguageHeaders] = `${language}`

      applyVersionHeaders(config.headers);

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
      handleApiResponseError
    )
  )
