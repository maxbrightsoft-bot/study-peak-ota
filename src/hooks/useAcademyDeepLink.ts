import { useCallback, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import useAuthStore from "@/store/useAuthStore"
import useLogin from "@/containers/Login/hooks/useLogin"
import { getUserAcademies, switchAcademy } from "@/layouts/apiClients/academyServices"
import { Role } from "@/utils/enums"
import { AcademyResponse, LoginAccessTokenRequest } from "@/utils/types"
import { getDataStorage, removeDataStorage, setDataStorage } from "@/utils/storage"
import { getErrorMessage, toast } from "@/utils/helpers"
import { setDemoMode } from "@/demoData/mockInterceptor"
import { useFocusEffect, useRoute } from "@react-navigation/native";
import { reset } from "@/navigators/NavigationHelpers"
import { Routes } from "@/navigators/RouteName"
import { DEMO_MODE_STORAGE_KEY, DEMO_SESSION_BACKUP_STORAGE_KEY, DemoSessionBackup, restorePreviousSession } from "@/containers/Setting/hooks/useSetting"

export const useAcademyDeepLink = (targetDomain?: string, targetRoute?: string) => {
  const { t } = useTranslation()
  const route = useRoute<any>()
  const user = useAuthStore(state => state.user)
  const academies = useAuthStore(state => state.academies)
  const setLoadingWithoutOverlay = useAuthStore(state => state.setLoadingWithoutOverlay)
  const setSelectAcademy = useAuthStore(state => state.setSelectAcademy)
  const { handleLoginAccessToken } = useLogin()
  const isSwitchingAcademy = useRef<boolean>(false)
  const [isReady, setIsReady] = useState<boolean>(!targetDomain)

  const exitDemoMode = async () => {
    const demoMode = await getDataStorage(DEMO_MODE_STORAGE_KEY)
    if (demoMode === 'true') {
      const backupRaw = await getDataStorage(DEMO_SESSION_BACKUP_STORAGE_KEY)
      setDemoMode(false)
      await removeDataStorage(DEMO_MODE_STORAGE_KEY)
      await removeDataStorage(DEMO_SESSION_BACKUP_STORAGE_KEY)

      if (backupRaw) {
        try {
          const backup = JSON.parse(backupRaw) as DemoSessionBackup
          await restorePreviousSession(backup)
        } catch (e) {
          useAuthStore.getState().setIsDemoMode(false)
        }
      } else {
        useAuthStore.getState().setIsDemoMode(false)
      }

      if (targetRoute) {
        reset(targetRoute, route?.params)
      }
    }
    return demoMode === 'true';
  }

  const handleSwitchAcademy = async (targetAcademy: AcademyResponse): Promise<boolean> => {
    setLoadingWithoutOverlay(true)
    try {
      const res = await switchAcademy(targetAcademy.id, Role.Student, false)
      const data = res.data
      const requestBody: LoginAccessTokenRequest = {
        accessToken: data.accessToken,
        email: user?.email || '',
        role: Role.Student,
        isMobile: true
      }

      // The sign-in below reopens the route: keep what the link carried (attempt, code, merged exams)
      if (targetRoute) useAuthStore.getState().setPendingRedirectUrl(targetRoute, route?.params)
      const isSwitched = await handleLoginAccessToken(
        requestBody,
        false,
        targetAcademy.domain,
        false,
        targetRoute
      )

      if (isSwitched) setSelectAcademy(targetAcademy)
      return isSwitched
    } catch (error) {
      toast.error(getErrorMessage(t, error))
      return false
    } finally {
      useAuthStore.getState().setPendingRedirectUrl(null)
      setLoadingWithoutOverlay(false)
    }
  }

  /** The stored list can be empty or old right after signing in: ask the server before giving up. */
  const findAcademy = async (): Promise<AcademyResponse | undefined> => {
    const stored = academies?.find(a => a.domain === targetDomain)
    if (stored) return stored
    const res = await getUserAcademies(Role.Student, !!user?.isLearningSpace)
    const items: AcademyResponse[] = res.data.items || []
    return items.find(a => a.domain === targetDomain)
  }

  const leaveLink = () => reset(user?.academyDomain || user?.isLearningSpace ? Routes.Auth.Home : Routes.Auth.SelectAcademy)

  useFocusEffect(
    useCallback(() => {
      let isActive = true
      const checkAndSwitchDomain = async () => {
        if (!targetDomain) {
          return
        }

        const isDemo = (await getDataStorage(DEMO_MODE_STORAGE_KEY)) === 'true'
        if (isDemo) {
          await exitDemoMode()
          return
        }
        if (user?.academyDomain === targetDomain) {
          setIsReady(true)
          return
        }
        setIsReady(false)
        if (!user || isSwitchingAcademy.current) return
        let targetAcademy: AcademyResponse | undefined
        try {
          targetAcademy = await findAcademy()
          if (!isActive || isSwitchingAcademy.current) return
          if (!targetAcademy) toast.error(t("academy_not_found"))
        } catch (error) {
          if (!isActive) return
          toast.error(getErrorMessage(t, error))
        }
        if (!targetAcademy) {
          leaveLink()
          return
        }
        isSwitchingAcademy.current = true
        const isSwitched = await handleSwitchAcademy(targetAcademy)
        isSwitchingAcademy.current = false
        // Never show the previous academy's list with this link's params
        if (isSwitched) setIsReady(true)
        else leaveLink()
      }
      checkAndSwitchDomain()
      return () => {
        isActive = false
      }
    }, [targetDomain, user?.academyDomain, academies])
  )

  return {
    isReady,
    handleSwitchAcademy
  }
}
