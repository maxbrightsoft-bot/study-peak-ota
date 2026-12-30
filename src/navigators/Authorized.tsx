import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import OnboardingScreen from '@/screens/Onboarding'
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import Footer from '@/layouts/Footer'
import LayoutApp from '@/layouts'
import TextbookScreen from '@/screens/Textbook'
import HomeScreen from '@/screens/Home'
import ExamResultScreen from '@/screens/ExamResult'
import DoExamScreen from '@/screens/DoExam'
import { hiddenTabBar, Routes } from './RouteName'
import { currentScreen, navigationRef } from './NavigationHelpers'
import useAuthStore from '@/store/useAuthStore'
import DoTextbookScreen from '@/screens/DoTextbook'
import ExamListScreen from '@/screens/ExamList'
import ExamResultListScreen from '@/screens/ExamResultList'
import StudyPerformanceScreen from '@/screens/StudyPerformance'
import StudyTimerScreen from '@/screens/StudyTimer'
import ProfileScreen from '@/screens/Profile'
import useLayoutApp from '@/layouts/hooks/useLayoutApp'
import QuestionScreen from '@/screens/Question'
import { StatusBar } from 'react-native'
import StudentExamHistoryScreen from '@/screens/StudentExamHistory'
import MyWrongNoteScreen from '@/screens/MyWrongNote'
import PopQuizScreen from '@/containers/PopQuiz'
import ParentLinkRequestScreen from '@/screens/AccountLinking/ParentLinkRequest'
import StudentLinkShareScreen from '@/screens/AccountLinking/StudentLinkShare'
import ParentQrScanScreen from '@/screens/AccountLinking/ParentQrScan'
import ParentWaitingApprovalScreen from '@/screens/AccountLinking/ParentWaitingApproval'
import StudentLinkApprovalScreen from '@/screens/AccountLinking/StudentLinkApproval'
import RoleSelectionScreen from '@/screens/AccountLinking/AccountLinkRoleSelection'
import PendingLinkRequestsScreen from '@/screens/AccountLinking/PendingLinkRequests'
import ParentShareLinkConfirmScreen from '@/screens/AccountLinking/ParentShareLinkConfirm'
import ConvertParentRoleScreen from '@/screens/AccountLinking/ConvertParentRole'
import ViewLinkedAccountsScreen from '@/screens/AccountLinking/ViewLinkedAccounts'
import useAccountLinkingPusher from '@/containers/AccountLinking/hooks/useAccountLinkingPusher'
import useAccountLinkingStore from '@/store/useAccountLinkingStore'
import ConsentScreen from '@/containers/Setting/components/ConsentScreen'
import { getConsentStatusApi, agreeConsentApi } from '@/containers/Setting/apiClients'
import Loading from '@/components/Loading'
import { toast, getErrorMessage, checkIsParent } from '@/utils/helpers'
import { useTranslation } from 'react-i18next'
import { CONSENT_POLICY_VERSION, FEATURE_STUDYTIMER, FEATURE_MYWRONGNOTE } from '@/utils/constants'
import { triggerOfflineSync } from '@/services/offlineSync'
import ChangePasswordDialog from '@/containers/Setting/components/ChangePasswordDialog'
import ResetPasswordWarningDialog from '@/containers/Setting/components/ResetPasswordWarningDialog'
import PopQuizCreateScreen from '@/screens/PopQuiz/Create'
import PopQuizIntroScreen from '@/screens/PopQuiz/Intro'
import PopQuizTakeScreen from '@/screens/PopQuiz/Take'
import PopQuizResultScreen from '@/screens/PopQuiz/Result'
import LinkedAccountsScreen from '@/containers/AccountLinks/views/LinkedAccounts'

const Tab = createBottomTabNavigator()

const getActiveRouteName = (state: any): string => {
  if (!state) return ''
  const route = state.routes[state.index]
  if (route?.state) {
    return getActiveRouteName(route.state)
  }
  return route?.name || ''
}
const AuthStack = createNativeStackNavigator()
const AccountLinkingStack = createNativeStackNavigator()

const AccountLinkingNavigator = () => {
  useAccountLinkingPusher()

  return (
    <AccountLinkingStack.Navigator
      screenOptions={{
        headerShown: false,
      }}
    >
      <AccountLinkingStack.Screen name={Routes.Auth.ParentLinkRequest} component={ParentLinkRequestScreen} />
      <AccountLinkingStack.Screen name={Routes.Auth.StudentLinkShare} component={StudentLinkShareScreen} />
      <AccountLinkingStack.Screen name={Routes.Auth.ParentQrScan} component={ParentQrScanScreen} />
      <AccountLinkingStack.Screen name={Routes.Auth.ParentWaitingApproval} component={ParentWaitingApprovalScreen} />
      <AccountLinkingStack.Screen name={Routes.Auth.StudentLinkApproval} component={StudentLinkApprovalScreen} />
      <AccountLinkingStack.Screen name={Routes.Auth.AccountLinkRoleSelection} component={RoleSelectionScreen} />
      <AccountLinkingStack.Screen name={Routes.Auth.PendingLinkRequests} component={PendingLinkRequestsScreen} />
      <AccountLinkingStack.Screen name={Routes.Auth.ParentShareLinkConfirm} component={ParentShareLinkConfirmScreen} />
      <AccountLinkingStack.Screen name={Routes.Auth.ConvertParentRole} component={ConvertParentRoleScreen} />
      <AccountLinkingStack.Screen name={Routes.Auth.ViewLinkedAccounts} component={ViewLinkedAccountsScreen} />
    </AccountLinkingStack.Navigator>
  )
}

const MainTabNavigator = () => {
  const isParentMode = !!useAuthStore((state) => state.parentViewMode?.isActive)
  const linkedStudents = useAuthStore((state) => state.linkedStudents)
  const isParent = checkIsParent()
  const isParentNoChildren = isParent && linkedStudents?.length === 0
  const user = useAuthStore(state => state.user)

  return (
    <Tab.Navigator
      backBehavior="fullHistory"
      screenOptions={({ route }) => ({
        header: () => <></>,
        tabBarStyle:
          hiddenTabBar.includes(route.name)
            ? { display: 'none', height: 0, position: 'absolute' }
            : undefined,
      })}
      tabBar={(props) => {
        if (isParentNoChildren && user?.academyDomain) {
          return null
        }

        const topRouteName = navigationRef?.current?.isReady?.()
          ? navigationRef?.current?.getCurrentRoute?.()?.name
          : undefined
        const currentTab = props.state.routes[props.state.index]
        const activeRouteName = topRouteName || currentTab?.name || currentScreen()

        if (hiddenTabBar.includes(activeRouteName)) {
          return null
        }
        return <Footer {...props} />
      }}
    >
      <Tab.Screen name={Routes.Auth.Home} component={HomeScreen} />
      <Tab.Screen name={Routes.Auth.Textbook} component={TextbookScreen} />
      {!isParentMode && (
        <>
          <Tab.Screen name={Routes.Auth.DoExam} component={DoExamScreen} />
          <Tab.Screen name={Routes.Auth.DoTextbook} component={DoTextbookScreen} />
        </>
      )}
        <Tab.Screen name={Routes.Auth.ExamList} component={ExamListScreen} />
        <Tab.Screen name={Routes.Auth.ExamResult} component={ExamResultScreen} />
        <Tab.Screen name={Routes.Auth.ExamResultList} component={ExamResultListScreen} />
        <Tab.Screen name={Routes.Auth.StudyPerformance} component={StudyPerformanceScreen} />
        {FEATURE_STUDYTIMER && <Tab.Screen name={Routes.Auth.StudyTimer} component={StudyTimerScreen} />}
        <Tab.Screen name={Routes.Auth.Profile} component={ProfileScreen} />
        <Tab.Screen name={Routes.Auth.Question} component={QuestionScreen} />
        <Tab.Screen name={Routes.Auth.StudentExamHistory} component={StudentExamHistoryScreen} />
        {FEATURE_MYWRONGNOTE && (
          <Tab.Screen name={Routes.Auth.MyWrongNote} component={MyWrongNoteScreen} />
        )}
        <Tab.Screen name={Routes.Auth.PopQuiz} component={PopQuizScreen} />
        <Tab.Screen name={Routes.Auth.PopQuizCreate} component={PopQuizCreateScreen} />
        <Tab.Screen name={Routes.Auth.PopQuizIntro} component={PopQuizIntroScreen} />
        <Tab.Screen name={Routes.Auth.PopQuizTake} component={PopQuizTakeScreen} />
        <Tab.Screen name={Routes.Auth.PopQuizResult} component={PopQuizResultScreen} />
        <Tab.Screen name={Routes.Auth.LinkedAccounts} component={LinkedAccountsScreen} />
    </Tab.Navigator>
  )
}

const Authorized = ({ route }: { route: any }) => {
  const user = useAuthStore(state => state.user)
  const setLoading = useAuthStore(state => state.setLoading)
  const hasConsented = useAuthStore(state => state.hasConsented)
  const setHasConsented = useAuthStore(state => state.setHasConsented)
  const [isCheckingConsent, setIsCheckingConsent] = useState(true)
  // The version the server asks for: agreeing to any other one brings the terms back at the next start.
  const consentVersionRef = useRef(CONSENT_POLICY_VERSION)
    const language = useAuthStore(state => state.language)
  const isDemo = useAuthStore(state => state.isDemoMode)
  const languageKey = isDemo ? language?.code : undefined
  const isUserCustomLoaded = useAuthStore(state => state.isUserCustomLoaded)
  const isParent = checkIsParent();

  const { headerProps } =
    useLayoutApp()
  const { t } = useTranslation()

  const mustChangePassword = !!user?.mustChangePassword
  const isWeakPassword = useAuthStore(state => state.isWeakPassword)
  const setWeakPassword = useAuthStore(state => state.setWeakPassword)
  const hasConfirmedWarning = useAuthStore(state => state.hasConfirmedWarning)
  const setHasConfirmedWarning = useAuthStore(state => state.setHasConfirmedWarning)
  const isMustChangePasswordDismissed = useAuthStore(state => state.isMustChangePasswordDismissed)
  const setIsMustChangePasswordDismissed = useAuthStore(state => state.setIsMustChangePasswordDismissed)

  useEffect(() => {
    if (mustChangePassword || isWeakPassword) {
      setHasConfirmedWarning(false)
      setIsMustChangePasswordDismissed(false)
    }
  }, [mustChangePassword, isWeakPassword])

  const handleClosePasswordModal = () => {
    setIsMustChangePasswordDismissed(true)
    setWeakPassword(false)
  }

  const isNotEnoughStatements = useMemo(
    () => user?.email && user?.isNotEnoughStatements,
    [user?.email, user?.isNotEnoughStatements]
  )

  // Login: send the signed-in student's offline backups now (the app-level flusher runs in RootNavigation).
  useEffect(() => {
    useAccountLinkingStore.getState().checkUnsyncedLinksApi();
    if (checkIsParent()) return
    triggerOfflineSync()
  }, [])


  useEffect(() => {
    let isMounted = true

    const checkConsent = async () => {
      try {
        const res = await getConsentStatusApi()
        if (!isMounted) return

        if (res.data) {
          const consented = !!res.data.privacyPolicyAgreed && !!res.data.termsOfServiceAgreed
          if (res.data.currentVersion) consentVersionRef.current = res.data.currentVersion
          setHasConsented(consented)
        } else {
          setHasConsented(false)
        }
      } catch (error) {
        if (isMounted) setHasConsented(true)
      } finally {
        if (isMounted) setIsCheckingConsent(false)
      }
    }
    checkConsent()

    return () => {
      isMounted = false
    }
  }, [setHasConsented])

  const handleConsentAgree = useCallback(async () => {
    try {
      setLoading(true)
      await agreeConsentApi(consentVersionRef.current)
      setHasConsented(true)
      toast.success(t('consent_saved'))
    } catch (error: any) {
      toast.error(getErrorMessage(t, error))
    } finally {
      setLoading(false)
    }
  }, [t, setLoading])

  if (isCheckingConsent || (isParent && !isUserCustomLoaded)) {
    return <Loading isOverlay />
  }

  if (hasConsented === false) {
    return <ConsentScreen onAgree={handleConsentAgree} />
  }

  return (
    <>
      <AuthStack.Navigator screenOptions={{ headerShown: false }}>
        {isNotEnoughStatements && !isParent ? (
          <AuthStack.Screen name={Routes.Auth.Onboarding} component={OnboardingScreen} />
        ) : (
          <>
            <AuthStack.Screen name={Routes.Auth.MainTabs}>
              {() => (
                <LayoutApp headerProps={headerProps} key={languageKey}>
                  <MainTabNavigator />
                </LayoutApp>
              )}
            </AuthStack.Screen>
            <AuthStack.Screen name={Routes.Auth.AccountLinkingGroup}>
              {() => (
                <LayoutApp headerProps={headerProps} hideHeader={true} key={languageKey}>
                  <StatusBar barStyle="dark-content" backgroundColor="#FAFAFB" animated />
                  <AccountLinkingNavigator />
                </LayoutApp>
              )}
            </AuthStack.Screen>
          </>
        )}
      </AuthStack.Navigator>
      {!(isNotEnoughStatements && !isParent) && (
        <>
          <ChangePasswordDialog
            visible={(mustChangePassword || isWeakPassword) && hasConfirmedWarning && !isMustChangePasswordDismissed}
            onClose={handleClosePasswordModal}
            cancelText={t('change_later')}
          />
          <ResetPasswordWarningDialog
            visible={
              !isMustChangePasswordDismissed &&
              !hasConfirmedWarning &&
              (mustChangePassword || isWeakPassword)
            }
            onClose={handleClosePasswordModal}
            onConfirm={() => setHasConfirmedWarning(true)}
            isMustChange={mustChangePassword}
          />
        </>
      )}
    </>
  )
}

export default Authorized


