import useAuthStore from '@/store/useAuthStore'
import { isPusherForOtherAcademy } from '@/utils/helpers/pusher'
import { errorSummary } from '@/utils/helpers/errorSummary'
import useAccountLinkingStore from '@/store/useAccountLinkingStore'
import { checkIsParent, checkIsStudent, getAccessToken, getMessageFromError, toast } from '@/utils/helpers'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getAcademyDetailApi, getUserAcademies } from '../apiClients/academyServices'
import { AcademyResponse } from '@/utils/types'
import useLogin from '@/containers/Login/hooks/useLogin'
import { getDataStorage } from '@/utils/storage'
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
import { HandleSwitchAcademy, performAcademySwitch } from './academySwitch'
import { createLinkedStudentsRetry } from './linkedStudentsRetry'
import { loadSessionInfo } from './loadSessionInfo'
import { joinExamAfterSwitch } from './joinExamAfterSwitch'

const useLayoutApp = () => {
  const { t } = useTranslation()
  const navigation = useNavigation();
  const user = useAuthStore(state => state.user)
  const academies = useAuthStore(state => state.academies)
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

  const loadInfo = () => loadSessionInfo({ userId: user?.id, logout, setUserCustom, setLoadingWithoutOverlay })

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
      // Status or message only: the axios error carries the request headers (Authorization).
      if (__DEV__) console.log('[Layout] academy detail failed', errorSummary(err))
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
    // The parent finished loading without children because `linked-students` failed: retry when the app is back.
    const subscription = AppState.addEventListener('change', createLinkedStudentsRetry(setUserCustom))
    return () => subscription.remove()
  }, [setUserCustom])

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
    // One foreground refresh at a time: iOS toggles inactive -> active (Face ID, Control Center) while one runs.
    let isRefreshing = false
    const subscription = AppState.addEventListener("change", async (nextAppState) => {
      const isForeground = !!appState.current.match(/inactive|background/) && nextAppState === "active"
      appState.current = nextAppState
      if (!isForeground || isRefreshing) return
      isRefreshing = true
      try {
        await ensureValidToken()
        await loadInfo()
      } catch (error) {
        // Message only: an axios error carries the request headers.
        if (__DEV__) console.warn('[foreground] refresh failed', (error as Error)?.message)
      } finally {
        isRefreshing = false
      }
    })

    return () => {
      subscription.remove()
    }
  }, [])

  const handleExamStart = async (data: any) => {
    const { code, academy } = data;

    if (currentScreen() === Routes.Auth.DoExam) return;
    await joinPusherExam(code, academy)
  };

  /** Pusher start/restart-exam: a failed academy switch (it showed its own error) joins nothing. */
  const joinPusherExam = async (code: string, academy: AcademyResponse) => {
    setLoadingWithoutOverlay(true)
    try {
      const joined = await joinExamAfterSwitch(code, academy, {
        currentDomain: user?.academyDomain,
        switchAcademy: (target) => handleSwitchAcademy(false, target, false),
        joinExam: (examCode) => apiJoinExam(examCode, true)
      })
      if (joined) navigate(Routes.Auth.DoExam, { examCode: code });
    } catch (error: any) {
      toast.error(getMessageFromError(t, error));
    }
    setLoadingWithoutOverlay(false)
  };

  const handleExamReStart = async (data: any) => {
    const item = typeof data === 'string' ? JSON.parse(data) : data;

    const { code, academy } = item;

    if (currentScreen() === Routes.Auth.DoExam) return;
    await joinPusherExam(code, academy)
  };

  // Stable identity, so the layout's HeaderActionsContext value stays memoized; the login and t are read at call time.
  const switchDepsRef = useRef({ handleLoginAccessToken, t })
  switchDepsRef.current = { handleLoginAccessToken, t }
  const handleSwitchAcademy = useCallback<HandleSwitchAcademy>(
    async (isLearningSpace, selectedAcademy, isLoading = true, targetRole, targetChild, redirectUrlProp, skipRedirect) => {
      isLoading && setLoadingWithoutOverlay(true)
      try {
        return await performAcademySwitch(
          { isLearningSpace, selectedAcademy, targetRole, targetChild, redirectUrl: redirectUrlProp, skipRedirect },
          {
            handleLoginAccessToken: (...args) => switchDepsRef.current.handleLoginAccessToken(...args),
            onError: (error) => toast.error(getMessageFromError(switchDepsRef.current.t, error))
          }
        )
      } finally {
        isLoading && setLoadingWithoutOverlay(false)
      }
    },
    [setLoadingWithoutOverlay]
  )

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
      console.error("General subscription failed", errorSummary(err));
    }
  };

  useEffect(() => {
    handleGeneralListener();
  }, [pusher, superId, user?.academyDomain]);

  const cleanupPusherChannels = () => {
    if (!pusher) return;
    const channels = Array.from(pusher.channels.values());

    channels.forEach(channel => disconnectPusher(pusher, channel))
  };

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
      handleSwitchAcademy
    }
  }
}

export default useLayoutApp
