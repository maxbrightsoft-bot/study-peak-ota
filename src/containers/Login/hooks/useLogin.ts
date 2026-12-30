import { GoogleSignin, isErrorWithCode, isSuccessResponse, statusCodes } from '@react-native-google-signin/google-signin';
import { LoginAccessTokenRequest, LoginRequest, LoginResponse } from '@/utils/types';
import { Role } from '@/utils/enums';
import {
  APPLE_USER_KEY,
  ACADEMY_DOMAIN,
  ACCESS_TOKEN,
  REFRESH_TOKEN,
  LEARNING_SPACE,
  KEEP_LOGIN,
} from '@/utils/constants';
import { getDataStorage, removeDataStorage, setDataStorage } from '@/utils/storage';
import useAuthStore from '@/store/useAuthStore';
import { decodeJwtPayload, getAcademyDomain, getErrorMessage, toast } from '@/utils/helpers';
import {
  apiLoginApple,
  apiLoginGoogle,
  apiLoginGoogleSuperAdmin,
  apiLoginWithAccessToken,
} from '../apiClients/accountService';
import { apiRevokeToken } from '../apiClients/authTokenService';
import { useTranslation } from 'react-i18next';
import { Routes } from '@/navigators/RouteName';
import appleAuth from '@invertase/react-native-apple-authentication';
import { useState } from 'react';
import { Platform } from 'react-native';
import { discardRefreshTokenIfRestored } from '@/services/auth/deviceBinding';
import { waitForPendingTokenRefresh } from '@/services/api/apiClient';
import { getLogoutCount, waitForPendingLogout } from '@/services/auth/logoutState';
import { errorSummary } from '@/utils/helpers/errorSummary';
import { LoginAccountMode } from '../configs/types';

/** `isCurrent`: false once the caller (an academy switch) was overtaken by a logout or a newer switch. */
type LoginOptions = { isCurrent?: () => boolean };

const isStale = (opts?: LoginOptions) => !!opts?.isCurrent && !opts.isCurrent();

/** The session keys a logout removes (KEEP_LOGIN stays). */
const LOGOUT_CLEARED_KEYS = [ACCESS_TOKEN, REFRESH_TOKEN, ACADEMY_DOMAIN, LEARNING_SPACE];

const useLogin = () => {
  const { t } = useTranslation();
  const {
    setLoading,
    logout,
    setUserCustom,
    setHasEnteredSelectAcademy,
    setRedirectUrl,
  } = useAuthStore();
  const [openLoginAccountDialog, setOpenLoginAccountDialog] = useState(false)

  const [loginAccountMode, setLoginAccountMode] = useState<LoginAccountMode>(LoginAccountMode.Login)

  const handleOpenLoginAccountDialog = (mode: LoginAccountMode = LoginAccountMode.Login) => {
    setLoginAccountMode(mode)
    setOpenLoginAccountDialog(true)
  }
  const handleCloseLoginAccountDialog = () => {
    setOpenLoginAccountDialog(false)
  }

  /** Stores the new session; false (nothing more written, new refresh token revoked) once `opts.isCurrent` is false. */
  const handleRedirectAfterSuccess = async (
    data: any,
    token: string,
    redirectUrl?: string,
    redirectParams?: any,
    refreshToken?: string,
    opts?: LoginOptions
  ): Promise<boolean> => {
    const revokeNewRefreshToken = () => {
      if (refreshToken) apiRevokeToken(refreshToken, data.academyDomain, data.isLearningSpace).catch(() => {});
    };
    await discardRefreshTokenIfRestored();
    // A refresh already past its re-read of the stored refresh token writes its tokens next: let it finish first,
    // so it cannot write the previous session's tokens over these (a later refresh sees these and backs off).
    await waitForPendingTokenRefresh();
    const session: [string, string | null][] = [
      [ACCESS_TOKEN, token],
      [REFRESH_TOKEN, refreshToken || null],
      [ACADEMY_DOMAIN, data.academyDomain || null],
      [LEARNING_SPACE, data.isLearningSpace ? 'true' : null],
      [KEEP_LOGIN, 'true'],
    ];
    // A logout from here on overtakes this login (read by count: the user may sign in again before the clean-up).
    const logoutsBefore = getLogoutCount();
    const previous = await Promise.all(session.map(([key]) => getDataStorage(key)));
    // A logout or newer switch owns the storage from then on: never revive this session over it.
    if (isStale(opts)) {
      revokeNewRefreshToken();
      return false;
    }
    const restoreKey = (key: string, value: string | null) => (value ? setDataStorage(key, value) : removeDataStorage(key));
    for (let i = 0; i < session.length; i++) {
      await restoreKey(session[i][0], session[i][1]);
      if (isStale(opts)) {
        // Overtaken mid-write: put back every key written so far that still holds this login's value. A logout
        // cleared the session: once it is done, the keys it clears are removed instead (never write it back).
        await waitForPendingLogout();
        // Counted (the user may already have signed in again), or nobody is signed in.
        const loggedOut = getLogoutCount() !== logoutsBefore || !useAuthStore.getState().user;
        // Signed in again since the logout: that session owns every key now, write nothing.
        if (loggedOut && useAuthStore.getState().user) {
          revokeNewRefreshToken();
          return false;
        }
        for (let j = 0; j <= i; j++) {
          const [key, value] = session[j];
          const putBack = loggedOut && LOGOUT_CLEARED_KEYS.includes(key) ? null : previous[j];
          if ((await getDataStorage(key)) === value) await restoreKey(key, putBack);
        }
        revokeNewRefreshToken();
        return false;
      }
    }
    // setUserCustom drops its result itself when the session changes while it loads.
    await setUserCustom(data);
    if (redirectUrl) {
      setRedirectUrl(redirectUrl, redirectParams);
    }
    return true;
  };
  const handleLogin = async (
    apiLogin: () => Promise<LoginResponse>,
    isLogout = true,
    redirectUrlProp?: string,
    skipRedirect = false,
    opts?: LoginOptions
  ): Promise<boolean> => {
    setLoading(true);
    const academyDomain = await getAcademyDomain();

    try {
      const { isFirstLogin, token, user, loginMethod, refreshToken } = await apiLogin();
      if (isStale(opts)) {
        if (refreshToken) apiRevokeToken(refreshToken, user?.academyDomain, user?.isLearningSpace).catch(() => {});
        return false;
      }
      const isAcademy = !!user?.academyDomain || !!user?.isLearningSpace;

      let redirectUrl: string | undefined;
      let redirectParams: any;

      if (!skipRedirect) {
        const pendingRedirectUrl = useAuthStore.getState().pendingRedirectUrl;
        const pendingRedirectParams = useAuthStore.getState().pendingRedirectParams;

        if (pendingRedirectUrl) {
          redirectUrl = pendingRedirectUrl;
          redirectParams = pendingRedirectParams;
          useAuthStore.getState().setPendingRedirectUrl(null, null);
        } else if (isFirstLogin && isAcademy) {
          redirectUrl = Routes.Auth.Onboarding;
        } else if (redirectUrlProp) {
          redirectUrl = redirectUrlProp;
        } else if (isAcademy) {
          redirectUrl = Routes.Auth.Home;
        } else {
          setHasEnteredSelectAcademy(false);
          redirectUrl = Routes.Auth.SelectAcademy;
        }
      }

      return await handleRedirectAfterSuccess(
        { ...user, isNotEnoughStatements: isFirstLogin, loginMethod },
        token,
        redirectUrl,
        redirectParams,
        refreshToken,
        opts
      );
    } catch (error) {
      // Overtaken (logout, newer switch): the storage and the error belong to the session that replaced this one.
      if (isStale(opts)) return false;
      toast.error(getErrorMessage(t, error));
      academyDomain && (await removeDataStorage(ACADEMY_DOMAIN));
      await removeDataStorage(LEARNING_SPACE);
      isLogout && setTimeout(() => logout(), 1000);
      return false;
    } finally {
      // Overtaken: the loading state belongs to the logout or switch that took over.
      if (!isStale(opts)) setLoading(false);
    }
  };

  const handleAuthGoogle = async (data: LoginRequest) => {
    const academyDomain = await getAcademyDomain();
    let loginResponse = await apiLoginGoogle(data, !academyDomain, academyDomain);

    if (loginResponse.status === 204 && academyDomain) {
      await removeDataStorage(ACADEMY_DOMAIN);
      await removeDataStorage(LEARNING_SPACE);
      loginResponse = await apiLoginGoogleSuperAdmin(data);
    }

    return loginResponse.data;
  };

  const handleAuthApple = async (data: LoginRequest) => {
    const academyDomain = await getAcademyDomain();
    let loginResponse = await apiLoginApple(data, !academyDomain, academyDomain);

    return loginResponse.data;
  };

  const loginWithGoogle = async () => {
    try {
      setLoading(true);

      await GoogleSignin.hasPlayServices();
      const response = await GoogleSignin.signIn();
      if (isSuccessResponse(response)) {
        const userInfo = response.data
        const idToken = userInfo.idToken;
        if (!idToken) {
          throw new Error('NO_ID_TOKEN');
        }

        const payload = decodeJwtPayload<{
          name?: string
          email?: string
          picture?: string
          sub?: string
        }>(idToken);
        const isKeepMeLoggedIn = true;

        const fullName =
          userInfo.user?.name?.trim() ||
          [userInfo.user?.givenName, userInfo.user?.familyName].filter(Boolean).join(' ').trim() ||
          payload.name?.trim() ||
          '';

        const infoLogin: LoginRequest = {
          imageUrl: userInfo.user?.photo || payload.picture,
          fullName,
          email: userInfo.user?.email || payload.email || '',
          token: idToken,
          googleId: payload.sub,
          role: Role.Student,
          isMobile: true,
          isKeepMeLoggedIn,
        };

        await handleLogin(() => handleAuthGoogle(infoLogin));
        setHasEnteredSelectAcademy(false);
      }
    } catch (error) {
      // Status or message only: a whole error can carry request headers or account details.
      console.log('Google Sign-In Error Details:', errorSummary(error));
      if (isErrorWithCode(error)) {
        switch (error.code) {
          case statusCodes.IN_PROGRESS:
            console.log('Google sign-in already in progress');
            break;
          case statusCodes.PLAY_SERVICES_NOT_AVAILABLE:
            console.log('Play services not available');
            break;
          default:
            console.log('Google sign-in error code:', error.code);
        }
      } else {
        console.log('Google sign-in error:', errorSummary(error));
        toast.error(getErrorMessage(t, error || ''));
      }
    }
    setLoading(false);
  };

  const onAppleButtonPress = async () => {
    try {
      const appleAuthRequestResponse = await appleAuth.performRequest({
        requestedOperation: appleAuth.Operation.LOGIN,
        requestedScopes: [appleAuth.Scope.EMAIL, appleAuth.Scope.FULL_NAME],
      });

      const { identityToken, email, fullName, user } = appleAuthRequestResponse;

      if (!identityToken) {
        throw new Error('Apple Sign-In failed - no identity token returned');
      }

      const decoded = decodeJwtPayload<{ email?: string }>(identityToken);

      const finalEmail = email || decoded?.email || '';

      const nameFromResponse =
        fullName?.givenName || fullName?.familyName
          ? `${fullName.givenName || ''} ${fullName.familyName || ''}`.trim()
          : '';

      await setDataStorage(APPLE_USER_KEY, user);
      const isKeepMeLoggedIn = true;

      const infoLogin: LoginRequest = {
        fullName: nameFromResponse,
        email: finalEmail,
        token: identityToken,
        role: Role.Student,
        isMobile: true,
        isKeepMeLoggedIn,
      };

      await handleLogin(() => handleAuthApple(infoLogin));
      setHasEnteredSelectAcademy(false);

    } catch (error: any) {
      if (error?.code === appleAuth.Error.CANCELED || String(error?.code) === '1001') {
        return;
      }
      console.log('Apple login error:', errorSummary(error));
      toast.error(getErrorMessage(t, error || ''));
    }
  };

  const handleLoginAccessToken = async (
    data: LoginAccessTokenRequest,
    isLearningSpace?: boolean,
    domain?: string,
    isLogout = true,
    redirectUrlProps?: string,
    skipRedirect = false,
    opts?: LoginOptions
  ): Promise<boolean> => {
    // false = the login failed (handleLogin already showed the error) or was overtaken (`opts.isCurrent`).
    return handleLogin(
      async () => {
        const res = await apiLoginWithAccessToken(
          data,
          isLearningSpace,
          domain
        );
        return res.data;
      },
      isLogout,
      redirectUrlProps,
      skipRedirect,
      opts
    );
  };

  return {
    openLoginAccountDialog,
    loginAccountMode,
    handleOpenLoginAccountDialog,
    handleCloseLoginAccountDialog,
    onAppleButtonPress,
    loginWithGoogle,
    handleLoginAccessToken,
    handleLogin,
  };
};


export default useLogin;
