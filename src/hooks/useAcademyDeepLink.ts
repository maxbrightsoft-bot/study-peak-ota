import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import useAuthStore from "@/store/useAuthStore"
import useAccountLinkingStore from "@/store/useAccountLinkingStore"
import useLogin from "@/containers/Login/hooks/useLogin"
import { getUserAcademies } from "@/layouts/apiClients/academyServices"
import { AccountLinkResponse, getStudentApprovedLinkRequestsApi } from "@/containers/AccountLinking/apiClients"
import { isAcademySwitchInFlight, performAcademySwitch } from "@/layouts/hooks/academySwitch"
import { getSessionEpoch } from "@/services/auth/sessionEpoch"
import { AcademyResponse } from "@/utils/types"
import { getDataStorage, removeDataStorage } from "@/utils/storage"
import { getErrorMessage, toast, getCurrentRole } from "@/utils/helpers"
import { errorSummary } from "@/utils/helpers/errorSummary"
import { setDemoMode } from "@/demoData/mockInterceptor"
import { useFocusEffect, useRoute, CommonActions } from "@react-navigation/native";
import { reset, resetToHome, navigationRef } from "@/navigators/NavigationHelpers"
import { MainRoutes, Routes } from "@/navigators/RouteName"
import { Role } from "@/utils/enums"
import { DEMO_MODE_STORAGE_KEY, DEMO_SESSION_BACKUP_STORAGE_KEY, DemoSessionBackup, restorePreviousSession } from "@/containers/Setting/hooks/useSetting"

export const useAcademyDeepLink = (targetRoute: string, targetDomain?: string) => {
  const { t } = useTranslation()
  const route = useRoute<any>()
  const user = useAuthStore(state => state.user)
  const setLoadingWithoutOverlay = useAuthStore(state => state.setLoadingWithoutOverlay)
  const { handleLoginAccessToken } = useLogin()
  const isSwitchingAcademy = useRef<boolean>(false)
  const isCheckLinkAccountParam =
    route?.params?.isCheckLinkAccount === 'true' || route?.params?.isCheckLinkAccount === true
  const paramIdSuperStudent = route?.params?.idSuperStudent || route?.params?.studentId
  const parentViewMode = useAuthStore(state => state.parentViewMode)
  const syncScopeKey = targetDomain
    ? `${targetDomain}|${isCheckLinkAccountParam ? 1 : 0}|${paramIdSuperStudent ?? ''}`
    : ''
  const [settledSyncKey, setSettledSyncKey] = useState<string>('')
  const needsAcademyOrStudentSync = Boolean(
    targetDomain &&
    (user?.academyDomain !== targetDomain ||
      (isCheckLinkAccountParam &&
        !!paramIdSuperStudent &&
        (!parentViewMode?.isActive ||
          !parentViewMode?.linkId ||
          parentViewMode?.studentSuperId !== Number(paramIdSuperStudent) ||
          parentViewMode?.studentAcademyDomain !== targetDomain)))
  )
  const [isReady, setIsReady] = useState<boolean>(!targetDomain)

  useEffect(() => {
    if (isCheckLinkAccountParam) {
      useAccountLinkingStore.getState().clearLinkData()
    }
  }, [isCheckLinkAccountParam, syncScopeKey])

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

  // Same path as the header switch: revokes the old refresh token, epoch-guarded, rolls the child back on failure.
  // Resolves false when the switch failed (the error is already shown).
  const handleSwitchAcademy = async (
    targetAcademy: AcademyResponse,
    shouldRedirect: boolean = true,
    roleOverride?: Role,
    targetStudentSuperId?: number | null
  ): Promise<boolean> => {
    setLoadingWithoutOverlay(true)
    try {
      const userRole = roleOverride || getCurrentRole(targetAcademy.roles || user?.roles || [])
      // The sign-in below reopens the route: keep what the link carried (attempt, code, merged exams)
      if (shouldRedirect && targetRoute) {
        useAuthStore.getState().setPendingRedirectUrl(targetRoute, route?.params)
      }
      return await performAcademySwitch(
        {
          isLearningSpace: false,
          selectedAcademy: targetAcademy,
          targetRole: userRole,
          // No child given: keep the current one.
          targetChild: {
            studentSuperId:
              targetStudentSuperId !== undefined ? targetStudentSuperId : useAuthStore.getState().selectedStudentSuperId
          },
          redirectUrl: shouldRedirect ? targetRoute : undefined,
          skipRedirect: !shouldRedirect
        },
        { handleLoginAccessToken, onError: (error) => toast.error(getErrorMessage(t, error)) }
      )
    } finally {
      if (shouldRedirect && targetRoute) {
        useAuthStore.getState().setPendingRedirectUrl(null)
      }
      setLoadingWithoutOverlay(false)
    }
  }

  /** Back to where the user came from (Home when the deep link opened the app on this screen). */
  const leaveScreen = () => {
    if (navigationRef.current?.canGoBack?.()) navigationRef.current.goBack()
    else resetToHome()
  }

  const checkStudentLinked = async (superStudentId: number, isCancelled: () => boolean): Promise<boolean> => {
    let matchedStudent;
    try {
      const freshLinked = await useAuthStore.getState().syncParentLinkedStudents()
      matchedStudent = (freshLinked || []).find((s) => s.studentSuperId === superStudentId)
    } catch (error) {
      // Status or message only: the axios error carries the request headers (Authorization).
      console.error('[useAcademyDeepLink] syncParentLinkedStudents error:', errorSummary(error))
    }
    if (isCancelled()) return false

    if (matchedStudent) {
      const currentParentViewMode = useAuthStore.getState().parentViewMode
      if (currentParentViewMode?.linkId !== matchedStudent.id) {
        const currentUser = useAuthStore.getState().user
        useAuthStore.getState().setParentViewMode({
          isActive: true,
          linkId: matchedStudent.id,
          studentSuperId: matchedStudent.studentSuperId || null,
          studentName: matchedStudent.studentName || null,
          studentEmail: matchedStudent.studentEmail || null,
          studentAcademyDomain: targetDomain || currentUser?.academyDomain || null,
        })
      }
      return true
    }

    return false
  }

  useFocusEffect(
    useCallback(() => {
      const currentSyncKey = syncScopeKey
      // A newer run (params/domain changed) or blur sets this: every step after an await must stop then.
      let cancelled = false
      const isCancelled = () => cancelled

      const checkAndSwitchDomain = async () => {
        if (!targetDomain) {
          setIsReady(true)
          return
        }

        const isCheckLinkAccount =
          route?.params?.isCheckLinkAccount === 'true' || route?.params?.isCheckLinkAccount === true
        const idSuperStudent = route?.params?.idSuperStudent || route?.params?.studentId
        // Only for the Pusher channel on Confirm. Name / avatar from the link are never shown (they can be spoofed).
        const studentEmail = route?.params?.email || route?.params?.studentEmail

        const initialAuthState = useAuthStore.getState()
        const needsSyncNow =
          initialAuthState.user?.academyDomain !== targetDomain ||
          (isCheckLinkAccount &&
            !!idSuperStudent &&
            (!initialAuthState.parentViewMode?.isActive ||
              !initialAuthState.parentViewMode?.linkId ||
              initialAuthState.parentViewMode?.studentSuperId !== Number(idSuperStudent) ||
              initialAuthState.parentViewMode?.studentAcademyDomain !== targetDomain))

        if (needsSyncNow) {
          setIsReady(false)
        }

        const isDemo = (await getDataStorage(DEMO_MODE_STORAGE_KEY)) === 'true'
        if (cancelled) return
        if (isDemo) {
          await exitDemoMode()
          if (!cancelled) {
            setSettledSyncKey(currentSyncKey)
            setIsReady(true)
          }
          return
        }

        const redirectToConfirm = () => {
          if (__DEV__) console.log('[DeepLinkDebug] redirectToConfirm', { targetDomain, idSuperStudent })
          useAuthStore.getState().setPendingRedirectUrl(null, null)
          useAuthStore.getState().clearRedirectUrl()
          navigationRef.current?.dispatch(
            CommonActions.reset({
              index: 0,
              routes: [
                {
                  name: MainRoutes.AuthStack,
                  state: {
                    index: 1,
                    routes: [
                      {
                        name: Routes.Auth.MainTabs,
                        state: {
                          routes: [{ name: Routes.Auth.Home }],
                        },
                      },
                      {
                        name: Routes.Auth.AccountLinkingGroup,
                        state: {
                          index: 0,
                          routes: [
                            {
                              name: Routes.Auth.ParentShareLinkConfirm,
                              params: {
                                ...route?.params,
                                idSuperStudent: Number(idSuperStudent),
                                studentEmail,
                                domain: targetDomain,
                                redirectUrl: targetRoute,
                                redirectParams: route?.params,
                              },
                            },
                          ],
                        },
                      },
                    ],
                  },
                },
              ],
            })
          )
        }
        const redirectToConvertRole = (pendingConvertLink: AccountLinkResponse) => {
          if (__DEV__) console.log('[DeepLinkDebug] redirectToConvertRole', { linkId: pendingConvertLink.id, targetDomain })
          useAuthStore.getState().setPendingRedirectUrl(null, null)
          useAuthStore.getState().clearRedirectUrl()
          useAccountLinkingStore.getState().setIsFromShareLink(true)
          useAccountLinkingStore.getState().setTargetDomain(targetDomain || null)
          navigationRef.current?.dispatch(
            CommonActions.reset({
              index: 0,
              routes: [
                {
                  name: MainRoutes.AuthStack,
                  state: {
                    index: 1,
                    routes: [
                      {
                        name: Routes.Auth.MainTabs,
                        state: {
                          routes: [{ name: Routes.Auth.Home }],
                        },
                      },
                      {
                        name: Routes.Auth.AccountLinkingGroup,
                        state: {
                          index: 0,
                          routes: [
                            {
                              name: Routes.Auth.ConvertParentRole,
                              params: {
                                linkId: pendingConvertLink.id,
                                isLinkingFlow: true,
                                linkData: pendingConvertLink,
                                targetDomain,
                                redirectUrl: targetRoute,
                                redirectParams: route?.params,
                              },
                            },
                          ],
                        },
                      },
                    ],
                  },
                },
              ],
            })
          )
        }

        const checkPendingConvertOrConfirm = async () => {
          try {
            const approvedRes = await getStudentApprovedLinkRequestsApi()
            if (cancelled) return
            const approvedList = approvedRes.data?.data || []
            const matchedPendingLink = approvedList.find(
              (item) => item.studentId === Number(idSuperStudent)
            )
            if (matchedPendingLink) {
              redirectToConvertRole(matchedPendingLink)
              return
            }
          } catch (e) {
            console.error('[useAcademyDeepLink] getStudentApprovedLinkRequestsApi error:', errorSummary(e))
            if (cancelled) return
          }
          redirectToConfirm()
        }

        if (!user || isSwitchingAcademy.current) return

        let switchFailed = false
        // Initialize from the current epoch so failures before performAcademySwitch aren't treated as overtaken.
        let epochBeforeSwitch = getSessionEpoch()
        try {
          // BƯỚC 1: Lấy danh sách academies (nếu store đang rỗng, tự nạp để tránh false-negative)
          let currentAcademies: AcademyResponse[] = []
          let academiesSyncFailed = false
          const currentUser = useAuthStore.getState().user
          try {
            const res = await getUserAcademies()
            if (cancelled) return
            currentAcademies = res.data?.items || []
            if (__DEV__) console.log('[DeepLinkDebug] getUserAcademies ok', { count: currentAcademies.length, targetDomain, currentDomain: currentUser?.academyDomain })
            useAuthStore.getState().setAcademies(currentAcademies)
          } catch (e) {
            if (__DEV__) console.log('[DeepLinkDebug] getUserAcademies error', errorSummary(e))
            console.error('[useAcademyDeepLink] sync academies error:', errorSummary(e))
            academiesSyncFailed = true
            // Cannot switch academy or verify link state when offline/errored: report once and abort navigation.
            if (!cancelled && (currentUser?.academyDomain !== targetDomain || (isCheckLinkAccount && !!idSuperStudent))) {
              toast.error(getErrorMessage(t, e))
              switchFailed = true
              return
            }
          }
          if (cancelled || isSwitchingAcademy.current) return

          const targetAcademy = currentAcademies.find((a) => a.domain === targetDomain)

          if (isCheckLinkAccount && idSuperStudent) {
            // Trường hợp không tìm thấy targetAcademy trong danh sách -> kiểm tra bản ghi StudentApproval trước khi sang màn confirm
            if (!targetAcademy) {
              await checkPendingConvertOrConfirm()
              return
            }

            const targetRole = getCurrentRole(targetAcademy.roles)
            const isParentRole = targetRole === Role.Parent

            // TargetAcademy là role parent: kiểm tra trong mảng children có id khớp với idSuperStudent
            const isStudentLinked = Boolean(
              isParentRole &&
              idSuperStudent &&
              targetAcademy.children?.some(
                (c) => c.studentSuperId === Number(idSuperStudent)
              )
            )

            if (isStudentLinked) {
              // Trường hợp targetAcademy là role parent và học sinh đã liên kết:
              // chuyển academy nếu đang ở academy khác và kích hoạt parentViewMode (không redirect sang màn confirm)
              if (currentUser?.academyDomain !== targetDomain) {
                setIsReady(false)
                epochBeforeSwitch = getSessionEpoch()
                isSwitchingAcademy.current = true
                const isSwitched = await handleSwitchAcademy(targetAcademy, false, targetRole, Number(idSuperStudent))
                isSwitchingAcademy.current = false
                if (cancelled) return
                if (!isSwitched) {
                  switchFailed = true
                  return
                }
              }
              await checkStudentLinked(Number(idSuperStudent), isCancelled)
              return
            } else {
              // Các trường hợp cần xác nhận liên kết (hoặc chuyển sang màn ConvertParentRole nếu đã có bản ghi StudentApproval):
              // - Role parent nhưng chưa liên kết học sinh này
              // - Không phải role parent (ví dụ role Student)
              // The academy is NOT switched here: ParentShareLinkConfirm switches it on Connect, and Cancel changes nothing.
              await checkPendingConvertOrConfirm()
              return
            }
          } else {
            // Luồng thông thường (không có cờ isCheckLinkAccount hoặc không phải Parent)
            if (!academiesSyncFailed && !targetAcademy) {
              toast.error(t('academy_not_found'))
              epochBeforeSwitch = getSessionEpoch()
              switchFailed = true
              return
            }
            if (currentUser?.academyDomain !== targetDomain && targetAcademy) {
              setIsReady(false)
              // false = the switch failed and was already reported: stop here (it no longer throws).
              epochBeforeSwitch = getSessionEpoch()
              isSwitchingAcademy.current = true
              const isSwitched = await handleSwitchAcademy(targetAcademy, false)
              isSwitchingAcademy.current = false
              if (cancelled) return
              if (!isSwitched) {
                switchFailed = true
                return
              }
            }
          }
        } catch (error) {
          if (!cancelled) {
            toast.error(getErrorMessage(t, error))
            epochBeforeSwitch = getSessionEpoch()
            switchFailed = true
          }
        } finally {
          if (__DEV__) console.log('[DeepLinkDebug] finally', { switchFailed, cancelled, epochBeforeSwitch, currentEpoch: getSessionEpoch(), inFlight: isAcademySwitchInFlight() })
          if (switchFailed && !cancelled) {
            // The switch failed (already reported): the result belongs to the other academy, so never open it here.
            // Overtaken by a logout or another switch (running, or already done: the epoch moved past this switch's own
            // bump): that one navigates itself, so stay out of its way.
            const isOvertaken = isAcademySwitchInFlight() || getSessionEpoch() > epochBeforeSwitch + 1
            if (useAuthStore.getState().user && !isOvertaken) leaveScreen()
          } else if (!cancelled) {
            setSettledSyncKey(currentSyncKey)
            setIsReady(true)
          }
        }
      }

      checkAndSwitchDomain()
      return () => {
        cancelled = true
        setSettledSyncKey('')
      }
    }, [targetDomain, user?.academyDomain, route?.params, syncScopeKey])
  )

  const effectiveIsReady = !targetDomain
    ? true
    : isReady && (!needsAcademyOrStudentSync || settledSyncKey === syncScopeKey)

  return {
    isReady: effectiveIsReady,
    handleSwitchAcademy
  }
}

