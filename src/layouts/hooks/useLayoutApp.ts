import { getInfo, getSuperAdminInfoFromWeb } from '@/containers/Login/apiClients/accountService'
import { apiRevokeToken } from '@/containers/Login/apiClients/authTokenService'
import useAuthStore from '@/store/useAuthStore'
import { Role } from '@/utils/enums'
import { isPusherForOtherAcademy } from '@/utils/helpers/pusher'
import useAccountLinkingStore from '@/store/useAccountLinkingStore'
import { checkIsParent, checkIsStudent, getAcademyDomain, getAccessToken, getCurrentRole, getMessageFromError, getLearningSpace, toast, getRefreshToken } from '@/utils/helpers'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getAcademyDetailApi, getUserAcademies, switchAcademy } from '../apiClients/academyServices'
import { AcademyResponse, LoginAccessTokenRequest } from '@/utils/types'
import { ParentLinkResponse } from '@/containers/AccountLinking/apiClients'
import useLogin from '@/containers/Login/hooks/useLogin'
import { getDataStorage, removeDataStorage, setDataStorage } from '@/utils/storage'
import { ACADEMY_DOMAIN, LEARNING_SPACE } from '@/utils/constants'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import { AppState } from 'react-native'
import { currentScreen, navigate } from '@/navigators/NavigationHelpers'
import { MainRoutes, Routes, accountLinkingRoutes } from '@/navigators/RouteName'
import { apiJoinExam } from '@/containers/DoExam/apiClients'
import { PusherChannel } from '@pusher/pusher-websocket-react-native'
import useStudyTimerBadgeRefresh from '@/containers/StudyTimer/hooks/useStudyTimerBadgeRefresh'
import useStudyTimerGoalNotice from '@/containers/StudyTimer/hooks/useStudyTimerGoalNotice'
import useAnnouncementRealtime from '@/containers/Announcements/hooks/useAnnouncementRealtime'
import { ensureValidToken } from '@/services/api/apiClient'

const useLayoutApp = () => {
  const { t } = useTranslation()
  const navigation = useNavigation();
  const user = useAuthStore(state => state.user)
  const academies = useAuthStore(state => state.academies)
  const setUser = useAuthStore(state => state.setUser)
  const setUserCustom = useAuthStore(state => state.setUserCustom)
  const setLoadingWithoutOverlay = useAuthStore(state => state.setLoadingWithoutOverlay)
  const logout = useAuthStore(state => state.logout)
  const setAcademies = useAuthStore(state => state.setAcademies)
  const setSelectAcademy = useAuthStore(state => state.setSelectAcademy)
  const initializePusher = useAuthStore(state => state.initializePusher)
  const pusher = useAuthStore(state => state.pusher)
  const subscribeChannel = useAuthStore(state => state.subscribeChannel)
  const disconnectPusher = useAuthStore(state => state.disconnectPusher)
  const redirectUrl = useAuthStore(state => state.redirectUrl)
  const redirectParams = useAuthStore(state => state.redirectParams)
  const clearRedirectUrl = useAuthStore(state => state.clearRedirectUrl)
  const fetchWaitingApprovalRequestsApi = useAccountLinkingStore(state => state.fetchWaitingApprovalRequestsApi)
  const { handleLoginAccessToken } = useLogin()
  const superId = user?.superId
  const [userMenuVisible, setUserMenuVisible] = useState(false)
  const [openNoticeDialog, setOpenNoticeDialog] = useState<boolean>(false)
  const appState = useRef(AppState.currentState)
  const generalChannel = useRef<PusherChannel | undefined>(undefined);
  useStudyTimerBadgeRefresh()
  useStudyTimerGoalNotice()
  useAnnouncementRealtime()

  const handleOpenNoticeDialog = () => setOpenNoticeDialog(true)
  const handleCloseNoticeDialog = () => setOpenNoticeDialog(false)

  const openUserMenu = () => setUserMenuVisible(true)
  const closeUserMenu = () => setUserMenuVisible(false)

  const handleSignOut = async () => {
    await logout()
    closeUserMenu()
  }

  const loadInfo = async () => {
    const token = await getAccessToken()
    if (!token) {
      await logout()
      return
    }

    if (user?.id) return

    setLoadingWithoutOverlay(true)
    try {
      const isLearningSpace = await getLearningSpace()
      const isAcademy = !!(await getAcademyDomain())

      const info =
        isAcademy || isLearningSpace ? await getInfo(Role.Student, isLearningSpace) : await getSuperAdminInfoFromWeb()
      if (!info.data) {
        await logout()
        return
      }

      await setUserCustom(info.data)
    } catch (err: any) {
      if (err?.response?.status === 401) {
        await logout()
      } else {
        console.warn('loadInfo failed without 401, preserving session:', err)
      }
    }
    setLoadingWithoutOverlay(false)
  }

  const getAcademies = async (isLoading: boolean = true) => {
    if (!user) return
    isLoading && setLoadingWithoutOverlay(true)
    try {
      const res = await getUserAcademies()
      const items: AcademyResponse[] = res.data.items || []
      setAcademies(items)
    } catch (error) {
      toast.error(getMessageFromError(t, error))
    }
    isLoading && setLoadingWithoutOverlay(false)
  }

  const handleGetAcademyDetail = async () => {
    const academyDomain = await getDataStorage(ACADEMY_DOMAIN)
    if (!academyDomain) {
      setSelectAcademy(null)
      return
    }

    setLoadingWithoutOverlay(true)
    try {
      const info = await getAcademyDetailApi()
      if (info) {
        setSelectAcademy(info.data)
      }
    } catch (err) {
      console.log({ err })
      toast.error(getMessageFromError(t, err))
    }
    setLoadingWithoutOverlay(false)
  }

  useEffect(() => {
    if (academies.length) return
    getAcademies()
  }, [user?.academyDomain, user?.email])

  useEffect(() => {
    if (checkIsParent()) {
      setUserCustom(user)
    }
  }, [])

  useEffect(() => {
    if (checkIsStudent()) {
      fetchWaitingApprovalRequestsApi();
    }
  }, [user])


  useEffect(() => {
    if (redirectUrl) {
      if (currentScreen() === redirectUrl) {
        clearRedirectUrl()
        return
      }

      const timer = setTimeout(() => {
        if (accountLinkingRoutes.includes(redirectUrl)) {
          (navigation as any).navigate(MainRoutes.AuthStack, {
            screen: Routes.Auth.AccountLinkingGroup,
            params: {
              screen: redirectUrl,
              params: redirectParams,
            },
          })
        } else if (Object.values(Routes.Auth).includes(redirectUrl)) {
          (navigation as any).navigate(MainRoutes.AuthStack, {
            screen: Routes.Auth.MainTabs,
            params: {
              screen: redirectUrl,
              params: redirectParams,
            },
          })
        } else {
          (navigation as any).navigate(redirectUrl, redirectParams)
        }
        clearRedirectUrl()
      }, 50)

      return () => clearTimeout(timer)
    }
  }, [redirectUrl, redirectParams])

  useEffect(() => {
    // Wait until persisted user is rehydrated before proactive token check
    if (user?.id) {
      ensureValidToken()
    }
  }, [user?.id])

  useEffect(() => {
    const subscription = AppState.addEventListener("change", async (nextAppState) => {
      if (
        appState.current.match(/inactive|background/) &&
        nextAppState === "active"
      ) {
        await ensureValidToken()
        loadInfo()
      }

      appState.current = nextAppState
    })

    return () => {
      subscription.remove()
    }
  }, [])

  const handleExamStart = async (data: any) => {
    const { code, academy } = data;

    if (currentScreen() === Routes.Auth.DoExam) return;
    setLoadingWithoutOverlay(true)
    try {
      if (user?.academyDomain !== academy.domain)
        await handleSwitchAcademy(false, academy);
      await apiJoinExam(code, true);
      navigate(Routes.Auth.DoExam, { examCode: code });
    } catch (error: any) {
      toast.error(getMessageFromError(t, error));
    }
    setLoadingWithoutOverlay(false)
  };

  const handleExamReStart = async (data: any) => {
    const item = typeof data === 'string' ? JSON.parse(data) : data;

    const { code, academy } = item;

    if (currentScreen() === Routes.Auth.DoExam) return;
    setLoadingWithoutOverlay(true)
    try {
      if (user?.academyDomain !== academy.domain)
        await handleSwitchAcademy(false, academy);
      await apiJoinExam(code, true);
      navigate(Routes.Auth.DoExam, { examCode: code });
    } catch (error: any) {
      toast.error(getMessageFromError(t, error));
    }
    setLoadingWithoutOverlay(false)
  };

  const revokeStaleRefreshTokenAfterSwitch = async (
    oldRefreshToken: string | null,
    prevDomain?: string,
    prevIsLearningSpace?: boolean
  ) => {
    if (!oldRefreshToken) return;
    const currentRefreshToken = await getRefreshToken().catch(() => null);
    if (currentRefreshToken === oldRefreshToken) return;
    apiRevokeToken(oldRefreshToken, prevDomain, prevIsLearningSpace).catch(() => {});
  };

  const handleSwitchAcademy = async (
    isLearningSpace: boolean,
    selectedAcademy?: AcademyResponse,
    isLoading: boolean = true,
    targetRole?: Role,
    targetChild?: ParentLinkResponse | null,
    redirectUrlProp?: string
  ) => {
    useAuthStore.getState().setSelectedStudentSuperId(targetChild?.studentSuperId || null)

    // Demo Mode: chỉ cập nhật store, không gọi API thật
    const demoMode = await getDataStorage('DEMO_MODE');
    if (demoMode === 'true') {
      if (selectedAcademy) {
        await setDataStorage(ACADEMY_DOMAIN, selectedAcademy.domain);
        await removeDataStorage(LEARNING_SPACE);
        setUser({ ...user!, academyDomain: selectedAcademy.domain, isLearningSpace: false } as any);
        setSelectAcademy(selectedAcademy);
      } else {
        // "My study space" - xóa academyDomain → Footer hiển thị 3 tab
        await removeDataStorage(ACADEMY_DOMAIN);
        await setDataStorage(LEARNING_SPACE, 'true');
        setUser({ ...user!, academyDomain: '', isLearningSpace } as any);
        setSelectAcademy(null);
      }
      return;
    }

    isLoading && setLoadingWithoutOverlay(true)
    try {
      const prevDomain = user?.academyDomain
      const prevIsLearningSpace = user?.isLearningSpace
      const oldRefreshToken = await getRefreshToken().catch(() => null)
      const academyId = selectedAcademy ? selectedAcademy.id : 0
      const academyDomain = selectedAcademy
        ? selectedAcademy.domain
        : undefined
      const userRole = targetRole
        ? targetRole
        : selectedAcademy?.domain
        ? getCurrentRole(user?.roles || [])
        : Role.Student;

      const res = await switchAcademy(academyId, userRole, isLearningSpace)
      
      const data = res.data
      const requestBody: LoginAccessTokenRequest = {
        accessToken: data.accessToken,
        email: user?.email || "",
        role: userRole,
        isMobile: true
      }

      await handleLoginAccessToken(
        requestBody,
        isLearningSpace,
        academyDomain,
        false,
        redirectUrlProp
      )

      setSelectAcademy(selectedAcademy)
      void revokeStaleRefreshTokenAfterSwitch(oldRefreshToken, prevDomain, prevIsLearningSpace)
    } catch (error) {
      toast.error(getMessageFromError(t, error))
    }
    isLoading && setLoadingWithoutOverlay(false)
  }

  const isStudent = checkIsStudent()

  const generalHandlersRef = useRef<{ [event: string]: (data: any) => void }>({})

  generalHandlersRef.current = {
    "LOGOUT": logout,
    "start-exam": handleExamStart,
    "restart-exam": handleExamReStart,
    ...(isStudent ? {
      "link-requested": (data: any) => {
        const parentDisplayName = data?.parentName || data?.parentEmail
        const message = parentDisplayName
          ? `${parentDisplayName}: ${t('received_link_request')}`
          : t('received_link_request')
        toast.info(message)
        fetchWaitingApprovalRequestsApi()
      },
      "parent-link-cancelled": (data: any) => {
        fetchWaitingApprovalRequestsApi()
      }
    } : {})
  }

  const handleGeneralListener = async () => {
    try {
      if (!pusher || !superId) return;

      const channelName = `GENERAL-${superId}-CHANNEL`;

      generalChannel.current = await subscribeChannel(
        pusher,
        channelName,
        () => Object.entries(generalHandlersRef.current).map(([eventName, handler]) => ({
          eventName,
          handler,
        }))
      );
    } catch (err) {
      console.error("General subscription failed", err);
    }
  };

  useEffect(() => {
    handleGeneralListener();
  }, [pusher, superId, user?.academyDomain]);

  const handleLogOutAcademy = async (
    callback: any
  ) => {
    setLoadingWithoutOverlay(true)
    try {
      const prevDomain = user?.academyDomain
      const prevIsLearningSpace = user?.isLearningSpace
      const oldRefreshToken = await getRefreshToken().catch(() => null)
      const userRole = getCurrentRole(user?.roles || [])
      const res = await switchAcademy(0, userRole)
      const data = res.data
      const requestBody: LoginAccessTokenRequest = {
        accessToken: data.accessToken,
        email: user?.email || "",
        role: userRole,
        isMobile: true
      }

      await handleLoginAccessToken(
        requestBody,
        true,
        undefined,
        false
      )
      await revokeStaleRefreshTokenAfterSwitch(oldRefreshToken, prevDomain, prevIsLearningSpace)
    } catch (error) {
      toast.error(getMessageFromError(t, error))
    }
    setLoadingWithoutOverlay(false)
    callback()
  }

  useEffect(() => {
    if (pusher) {
      const { pusherAcademyDomain } = useAuthStore.getState();
      const switchedToLearningSpace = !!pusherAcademyDomain && !!user?.isLearningSpace;
      const switchedFromLearningSpace = !pusherAcademyDomain && !user?.isLearningSpace && !!user?.academyDomain;
      if (
        switchedToLearningSpace ||
        switchedFromLearningSpace ||
        isPusherForOtherAcademy(pusherAcademyDomain, user?.academyDomain)
      ) {
        void disconnectPusher(pusher, undefined)
      }
      return
    }
    let cancelled = false
    const setupPusher = async () => {
      const isLearningSpace = !!(await getDataStorage(LEARNING_SPACE)) || !!user?.isLearningSpace;
      const academyDomain = (await getDataStorage(ACADEMY_DOMAIN)) || user?.academyDomain;
      const token = await getAccessToken();
      if (cancelled || !token || (!academyDomain && !isLearningSpace)) return;
      await initializePusher(academyDomain || "", isLearningSpace);
    };

    setupPusher();

    return () => {
      cancelled = true
    };
  }, [pusher, user?.academyDomain, user?.isLearningSpace]);

  useEffect(() => {
    return () => {
      const activePusher = useAuthStore.getState().pusher
      if (activePusher) {
        void disconnectPusher(activePusher, undefined)
      }
    }
  }, [disconnectPusher])

  useFocusEffect(
    useCallback(() => {
      handleGetAcademyDetail()
      getAcademies(false)
    }, [user?.academyDomain, user?.email])
  )



  return {
    headerProps: {
      openNoticeDialog,
      handleOpenNoticeDialog,
      handleCloseNoticeDialog,
      userMenuVisible,
      closeUserMenu,
      openUserMenu,
      handleSignOut,
      handleLogOutAcademy,
      handleSwitchAcademy
    }
  }
}

export default useLayoutApp
