import React, { useEffect, useCallback, useRef, useState } from 'react'
import { View, Text, TouchableOpacity, Alert, AppState } from 'react-native'
import axios from 'axios'
import { Ionicons } from '@expo/vector-icons'
import { useTranslation } from 'react-i18next'
import { ScaledSheet } from 'react-native-size-matters'
import { useNavigation, useRoute, CommonActions, useFocusEffect } from '@react-navigation/native'
import { palette, TYPO } from '@/theme'
import { Routes, MainRoutes } from '@/navigators/RouteName'
import { toast, getMessageFromError, checkIsParent } from '@/utils/helpers'
import { errorSummary } from '@/utils/helpers/errorSummary'
import { currentRoute, navigationRef, resetToHome } from '@/navigators/NavigationHelpers'
import Navbar from '../components/Navbar'
import LinkedStateCard from '../components/LinkedStateCard'
import ExpiryProgressBar from '../components/ExpiryProgressBar'
import {
  rejectLinkAccountApi,
  getAccountLinkDetailApi,
  deleteLinkApi,
  getParentPendingAcademiesApi,
  AcademySimpleResponse
} from '../apiClients'
import { resolvePendingLink } from '../utils/pendingLinkState'
import { openConvertForApprovedLink } from '../utils/openConvertForApprovedLink'
import { AccountLinkMethod, AccountLinkStatus } from '@/utils/enums'
import useAccountLinkingStore from '@/store/useAccountLinkingStore'
import useAuthStore from '@/store/useAuthStore'

const ParentWaitingApproval = () => {
  const { t } = useTranslation()
  const navigation = useNavigation<any>()
  const route = useRoute<any>()
  const setLoading = useAuthStore((state) => state.setLoading)
  const linkedStudents = useAuthStore((state) => state.linkedStudents)
  const syncParentLinkedStudents = useAuthStore((state) => state.syncParentLinkedStudents)
  const linkData = route.params?.linkData
  // An accepted link left over from another child must not make this request look approved.
  const isThisLink = (id?: number | null) => Boolean(id) && (!linkData?.id || Number(id) === Number(linkData.id))
  const isThisLinkRef = useRef(isThisLink)
  isThisLinkRef.current = isThisLink
  const storedLinkData = useAccountLinkingStore((state) => state.acceptedLinkData)
  const acceptedLinkData = isThisLink(storedLinkData?.id) ? storedLinkData : null
  const isShareLink = Boolean(
    (acceptedLinkData?.linkMethod ?? linkData?.linkMethod) === AccountLinkMethod.ShareLink
  );
  const storedLinkId = useAccountLinkingStore((state) => state.acceptedLinkId)
  const acceptedLinkId = isThisLink(storedLinkId) ? storedLinkId : null
  const setAcceptedLinkData = useAccountLinkingStore((state) => state.setAcceptedLinkData)
  const setAcceptedLinkId = useAccountLinkingStore((state) => state.setAcceptedLinkId)
  const setStudentEmail = useAccountLinkingStore((state) => state.setStudentEmail)
  const isApproved = Boolean(acceptedLinkData || route.params?.approved)
  const clearLinkData = useAccountLinkingStore((state) => state.clearLinkData)
  const pendingRedirectUrl = route.params?.redirectUrl || useAuthStore((state) => state.pendingRedirectUrl)
  const pendingRedirectParams = route.params?.redirectParams || useAuthStore((state) => state.pendingRedirectParams)
  const clearRedirectUrl = useAuthStore((state) => state.clearRedirectUrl)
  const [pendingAcademies, setPendingAcademies] = useState<AcademySimpleResponse[]>([])
  const [checkFailed, setCheckFailed] = useState(false)
  const isExpiredRef = useRef(false)
  const checkControllerRef = useRef<AbortController | null>(null)
  const targetLinkId = acceptedLinkData?.id || acceptedLinkId || linkData?.id

  const idSuperStudent = route.params?.redirectParams?.idSuperStudent

  const isStudentLinked = Boolean(
    idSuperStudent &&
    linkedStudents?.some(
      (s) => s.studentSuperId === Number(idSuperStudent)
    )
  )

  const linkStateRef = useRef({
    isApproved,
    isCancelled: false,
    linkId: linkData?.id
  })
  linkStateRef.current.isApproved = isApproved
  linkStateRef.current.linkId = linkData?.id

  useEffect(() => {
    if (acceptedLinkData) {
      setStudentEmail(null)
    }
  }, [acceptedLinkData])

  useEffect(() => {
    const controller = new AbortController()
    if (acceptedLinkId) {
      getAccountLinkDetailApi(acceptedLinkId, controller.signal)
        .then((res) => {
          if (res.data?.data) {
            const linkDetail = res.data.data
            setAcceptedLinkData(linkDetail)
            if(checkIsParent()) syncParentLinkedStudents(controller.signal)
          }
        })
        .catch((err) => {
          if (err.name !== 'CanceledError' && err.message !== 'canceled') {
            toast.error(getMessageFromError(t, err))
          }
        })
    }
    return () => controller.abort()
  }, [acceptedLinkId, t])

  useFocusEffect(
    useCallback(() => {
      const linkId = targetLinkId
      if (linkId && isApproved) {
        const controller = new AbortController()
        getParentPendingAcademiesApi(linkId, controller.signal)
          .then((res) => {
            const data = res.data?.data
            const list = data?.convertAcademies ?? (Array.isArray(data) ? data : [])
            setPendingAcademies(list)
          })
          .catch((err) => {
            if (err.name !== 'CanceledError' && err.message !== 'canceled') {
              console.error('[ParentWaitingApproval] Refresh pending academies error:', errorSummary(err))
            }
          })
        return () => controller.abort()
      }
    }, [targetLinkId, isApproved])
  )

  useEffect(() => {
    return () => {
      checkControllerRef.current?.abort()
      const { isCancelledByStudent, isStudentAccepted, acceptedLinkId: completedLinkId } =
        useAccountLinkingStore.getState()
      const isAccepted = linkStateRef.current.isApproved || isThisLink(completedLinkId)
      clearLinkData()
      if (isAccepted) {
        useAuthStore.getState().clearRedirectUrl()
      }
      const { isCancelled, linkId } = linkStateRef.current
      if (!isAccepted && !isCancelled && !isCancelledByStudent && !isStudentAccepted && linkId) {
        rejectLinkAccountApi(linkId, { onlyPending: true }).catch((err) => {
          if (__DEV__) console.log('[ParentWaitingApproval] Auto cancel on unmount failed:', errorSummary(err))
        })
      }
    }
  }, [])

  const leaveEndedRequest = (isClosed: boolean) => {
    if (isClosed) linkStateRef.current.isCancelled = true
    toast.info(t(isExpiredRef.current ? 'link_request_expired' : 'student_cancelled_request'))
    if (isShareLink) resetToHome()
    else handleBack()
  }

  // The student's answer may have been pushed while this phone was in the background or offline: ask the server before
  // giving up on the request. A failed read decides nothing, the parent can try again.
  const checkLink = async () => {
    const { linkId, isApproved: isDone, isCancelled } = linkStateRef.current
    // Not focused: the convert screen is on top, the approval is already being handled.
    if (!linkId || isDone || isCancelled || !navigation.isFocused()) return
    checkControllerRef.current?.abort()
    const controller = new AbortController()
    checkControllerRef.current = controller
    setCheckFailed(false)
    try {
      const res = await getAccountLinkDetailApi(linkId, controller.signal)
      // Cancelled, approved by the push or left while this was read.
      if (
        controller.signal.aborted ||
        linkStateRef.current.isApproved ||
        linkStateRef.current.isCancelled ||
        !navigation.isFocused()
      ) {
        return
      }
      const link = res.data?.data
      if (!link) {
        setCheckFailed(true)
        return
      }
      const state = resolvePendingLink(link.status)
      if (state === 'approved') {
        // Already completed (e.g. on the web): nothing left to choose, show the linked state.
        if (link.status === AccountLinkStatus.Accept) {
          setAcceptedLinkData(link)
          setAcceptedLinkId(link.id)
          return
        }
        // The convert screen clears this when it closes; it may be opened a second time from here.
        if (isShareLink) useAccountLinkingStore.getState().setIsFromShareLink(true)
        if (openConvertForApprovedLink(link)) toast.info(t('student_accepted_request'))
        return
      }
      if (state === 'pending' && !isExpiredRef.current) return
      leaveEndedRequest(state === 'closed')
    } catch (error) {
      if (controller.signal.aborted) return
      if (axios.isAxiosError(error) && error.response?.status === 404) {
        if (navigation.isFocused() && !linkStateRef.current.isCancelled) leaveEndedRequest(true)
        return
      }
      if (__DEV__) console.warn('[ParentWaitingApproval] Check link failed:', errorSummary(error))
      setCheckFailed(true)
    }
  }
  const checkLinkRef = useRef(checkLink)
  checkLinkRef.current = checkLink

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') checkLinkRef.current()
    })
    return () => subscription.remove()
  }, [])

  // Back from the convert screen without completing: the link stays approved and can be finished later from Setting.
  // Reading it again here would open the convert screen again, so the user could never leave with the system back.
  const leaveApprovedLink = () => {
    if (useAccountLinkingStore.getState().isCancelledByStudent) return
    linkStateRef.current.isCancelled = true // Not waiting any more: nothing to cancel when this screen closes
    if (isShareLink) handleBack()
    else resetToHome()
  }
  const leaveApprovedLinkRef = useRef(leaveApprovedLink)
  leaveApprovedLinkRef.current = leaveApprovedLink

  const hasFocusedRef = useRef(false)
  const wasConvertingRef = useRef(false)
  const isApprovedOnOpenRef = useRef(linkData?.status === AccountLinkStatus.StudentApproval)
  useFocusEffect(
    useCallback(() => {
      const isCompleted = linkStateRef.current.isApproved || isThisLinkRef.current(useAccountLinkingStore.getState().acceptedLinkId)
      if (wasConvertingRef.current && !isCompleted) leaveApprovedLinkRef.current()
      // Back from any other screen: the answer may have been missed meanwhile. Opened again for a link the student
      // already approved (share link): no push will come any more.
      else if (hasFocusedRef.current || isApprovedOnOpenRef.current) checkLinkRef.current()
      hasFocusedRef.current = true
      return () => {
        const next = currentRoute()
        wasConvertingRef.current =
          next?.name === Routes.Auth.ConvertParentRole && Number(next.params?.linkId) === Number(linkStateRef.current.linkId)
      }
    }, [])
  )

  const handleExpire = () => {
    isExpiredRef.current = true
    checkLinkRef.current()
  }

  const handleBack = () => {
    if (navigation.canGoBack()) {
      navigation.goBack()
    } else {
      resetToHome()
    }
  }

  const handleRedirectToExamResult = () => {
    const url = pendingRedirectUrl
    const params = pendingRedirectParams
    clearRedirectUrl()

    if (url) {
      navigationRef.current?.dispatch(
        CommonActions.reset({
          index: 0,
          routes: [
            {
              name: MainRoutes.AuthStack,
              state: {
                routes: [
                  {
                    name: Routes.Auth.MainTabs,
                    state: {
                      routes: [
                        {
                          name: url,
                          params,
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
  }

  const handleOpenConvertScreen = () => {
    if (targetLinkId) {
      navigation.navigate(Routes.Auth.ConvertParentRole, {
        linkId: targetLinkId,
        redirectUrl: pendingRedirectUrl,
        redirectParams: pendingRedirectParams,
      })
    }
  }

  const handleCancelRequest = () => {
    Alert.alert(
      t('confirm_cancel_request'),
      t('confirm_cancel_request_desc'),
      [
        { text: t('no'), style: 'cancel' },
        {
          text: t('yes'),
          style: 'destructive',
          onPress: async () => {
            // Approved while this alert was open: the convert screen has taken over.
            if (!navigation.isFocused() || useAccountLinkingStore.getState().isStudentAccepted) return
            try {
              linkStateRef.current.isCancelled = true
              useAccountLinkingStore.getState().setIsManualCancelling(true)
              setLoading(true)
              const linkId = linkData?.id
              if (linkId) {
                await rejectLinkAccountApi(linkId)
              }
              toast.success(t('cancel_request_success'))
            } catch (error: any) {
              linkStateRef.current.isCancelled = false
              useAccountLinkingStore.getState().setIsManualCancelling(false)
              toast.error(getMessageFromError(t, error))
            } finally {
              navigation.goBack()
              setLoading(false)
            }
          }
        }
      ]
    )
  }

  const handleUnlink = () => {
    Alert.alert(
      t('confirm_unlink'),
      t('confirm_unlink_desc'),
      [
        { text: t('no'), style: 'cancel' },
        {
          text: t('yes'),
          style: 'destructive',
          onPress: async () => {
            try {
              setLoading(true)
              const id = acceptedLinkData?.id || acceptedLinkId || linkData?.id
              if (id) {
                await deleteLinkApi(id)
              }
              toast.success(t('unlink_success'))
              if (isShareLink) {
                resetToHome()
              } else if (navigation.canGoBack()) {
                navigation.goBack()
              } else {
                resetToHome()
              }
            } catch (error: any) {
              toast.error(getMessageFromError(t, error))
            } finally {
              setLoading(false)
            }
          }
        }
      ]
    )
  }

  return (
    <View style={styles.container}>
      {/* Navbar đầu trang */}
      <Navbar
        title={isApproved ? t('our_child') : t('link_child')}
        showBack={false}
        showHome={isApproved}
        onBackPress={handleBack}
      />

      <View style={styles.content}>
        {isApproved ? (
          <LinkedStateCard
            data={acceptedLinkData}
            isParentView
            onUnlink={handleUnlink}
          />
        ) : (
          /* Giao diện B9: 자녀 승인 대기 */
          <View style={styles.reqCard}>
            {/* Vòng tròn Icon Đồng hồ */}
            <View style={styles.iconCircle}>
              <Ionicons name="time-outline" size={32} color="#5F30AA" />
            </View>

            {/* Tiêu đề */}
            <Text style={styles.titleText}>
              {t('waiting_for_child_approval')}
            </Text>

            {/* Mô tả chi tiết */}
            <Text style={styles.descText}>
              {t('link_waiting_instruction')}
            </Text>

            {/* Thanh tiến trình tải giả lập cao cấp & bộ đếm ngược (không cần khi liên kết bằng share link) */}
            {!isShareLink && (
              <ExpiryProgressBar
                expiredTime={linkData?.expiredTime}
                onExpire={handleExpire}
              />
            )}

            {checkFailed && (
              <>
                <Text style={styles.checkFailedText}>{t('link_status_check_failed')}</Text>
                <TouchableOpacity style={styles.retryButton} onPress={checkLink} activeOpacity={0.8}>
                  <Text style={styles.retryText}>{t('retry')}</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        )}
      </View>

      {/* Nút bấm hành động chân trang */}
      <View style={styles.ctaWrapper}>
        {isApproved ? (
          <>
            {Boolean(isShareLink && pendingRedirectUrl && isStudentLinked) && (
              <TouchableOpacity
                style={styles.redirectButton}
                onPress={handleRedirectToExamResult}
                activeOpacity={0.8}
              >
                <Ionicons name="document-text-outline" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
                <Text style={styles.redirectButtonText}>
                  {t('view_results')}
                </Text>
              </TouchableOpacity>
            )}

            {pendingAcademies.length > 0 && (
              <TouchableOpacity
                style={styles.convertRoleButton}
                onPress={handleOpenConvertScreen}
                activeOpacity={0.8}
              >
                <Ionicons name="swap-horizontal" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
                <Text style={styles.convertRoleButtonText}>
                  {isShareLink
                    ? t('convert_parent_role_to_view_results')
                    : t('convert_parent_role_other_academies')}
                </Text>
              </TouchableOpacity>
            )}

            {/* Khớp <!-- B10 ghost button --> */}
            <TouchableOpacity
              style={styles.linkMoreButton}
              onPress={() => {
                navigation.reset({
                  index: 0,
                  routes: [{ name: Routes.Auth.ParentLinkRequest }],
                })
              }}
              activeOpacity={0.8}
            >
              <Ionicons name="link-outline" size={18} color="#5F30AA" style={{ marginRight: 6 }} />
              <Text style={styles.linkMoreText}>
                {t('link_another_child')}
              </Text>
            </TouchableOpacity>
          </>
        ) : (
          /* Khớp <!-- B9 cancel button --> */
          <TouchableOpacity
            style={styles.cancelButton}
            onPress={handleCancelRequest}
            activeOpacity={0.8}
          >
            <Text style={styles.cancelText}>{t('cancel_request')}</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  )
}

export default ParentWaitingApproval

const styles = ScaledSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FAFAFB'
  },
  content: {
    flex: 1,
    paddingHorizontal: '24@ms',
    alignItems: 'center',
  },
  reqCard: {
    marginTop: '50@ms',
    backgroundColor: '#FFF',
    borderRadius: '20@ms',
    padding: '24@ms',
    alignItems: 'center',
    width: '100%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 3
  },
  iconCircle: {
    width: '64@ms',
    height: '64@ms',
    borderRadius: '32@ms',
    backgroundColor: '#F4F0FA', // --brand-soft
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: '18@ms'
  },
  titleText: {
    ...TYPO.heading2,
    fontSize: '19@ms',
    fontWeight: '800',
    color: palette.grey[900],
    textAlign: 'center',
    marginBottom: '10@ms'
  },
  descText: {
    ...TYPO.body2,
    fontSize: '13@ms',
    color: palette.grey[500],
    textAlign: 'center',
    lineHeight: '20@ms',
    paddingHorizontal: '12@ms',
    marginBottom: '24@ms'
  },
  checkFailedText: {
    ...TYPO.body2,
    fontSize: '13@ms',
    color: palette.grey[700],
    textAlign: 'center',
    marginTop: '14@ms'
  },
  retryButton: {
    marginTop: '10@ms',
    paddingHorizontal: '20@ms',
    paddingVertical: '10@ms',
    borderRadius: '8@ms',
    backgroundColor: palette.main[500]
  },
  retryText: {
    fontSize: '14@ms',
    fontWeight: '600',
    color: palette.common.white
  },
  progressContainer: {
    width: '100%',
    height: '6@ms',
    borderRadius: '3@ms',
    backgroundColor: palette.grey[100] || '#DFDFE0',
    overflow: 'hidden',
    marginBottom: '14@ms'
  },
  progressBar: {
    height: '100%',
    backgroundColor: '#5F30AA', // --brand
    borderRadius: '3@ms'
  },
  countdownText: {
    fontSize: '12@ms',
    color: palette.grey[400] || '#C7C7C8',
    fontWeight: '600'
  },
  ctaWrapper: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: '24@ms',
    paddingBottom: '28@ms',
    paddingTop: '10@ms',
    backgroundColor: 'transparent'
  },
  cancelButton: {
    height: '50@ms',
    borderRadius: '14@ms',
    backgroundColor: '#F7F7F7',
    borderWidth: 1,
    borderColor: '#EAEAEA',
    alignItems: 'center',
    justifyContent: 'center'
  },
  cancelText: {
    color: palette.grey[700] || '#5D5D5B',
    fontSize: '15@ms',
    fontWeight: '700'
  },
  /* Styles mới cho B10 Complete */
  completeContainer: {
    width: '100%',
    alignItems: 'center'
  },
  successRing: {
    width: '72@ms',
    height: '72@ms',
    borderRadius: '36@ms',
    backgroundColor: '#EAFDF3',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: '12@ms',
    marginTop: '10@ms'
  },
  completeTitleText: {
    ...TYPO.heading2,
    fontSize: '18@ms',
    fontWeight: '800',
    color: palette.grey[900],
    textAlign: 'center',
    marginBottom: '4@ms'
  },
  emailText: {
    fontSize: '13@ms',
    color: palette.grey[500],
    textAlign: 'center',
    marginBottom: '20@ms'
  },
  childCard: {
    backgroundColor: '#FFF',
    borderRadius: '16@ms',
    width: '100%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 2,
    marginBottom: '16@ms',
    overflow: 'hidden'
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: '16@ms',
    borderBottomWidth: 1,
    borderBottomColor: '#F2F2F2'
  },
  avatarCircle: {
    width: '44@ms',
    height: '44@ms',
    borderRadius: '22@ms',
    backgroundColor: '#5F30AA',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: '12@ms'
  },
  avatarLetter: {
    color: '#FFF',
    fontSize: '16@ms',
    fontWeight: '700'
  },
  headerInfo: {
    flex: 1
  },
  childName: {
    fontSize: '15@ms',
    fontWeight: '800',
    color: palette.grey[900]
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: '2@ms'
  },
  greenDot: {
    width: '6@ms',
    height: '6@ms',
    borderRadius: '3@ms',
    backgroundColor: '#2ECC71',
    marginRight: '6@ms'
  },
  statusText: {
    fontSize: '12@ms',
    color: palette.grey[500]
  },
  badgeContainer: {
    flexDirection: 'row',
    paddingHorizontal: '18@ms',
    paddingTop: '10@ms',
    paddingBottom: '14@ms',
    flexWrap: 'wrap',
    gap: '6@ms'
  },
  badge: {
    backgroundColor: '#F4F0FA',
    paddingHorizontal: '12@ms',
    paddingVertical: '6@ms',
    borderRadius: '8@ms'
  },
  badgeText: {
    color: '#5F30AA',
    fontSize: '12@ms',
    fontWeight: '700'
  },
  cardActions: {
    flexDirection: 'row',
    gap: '10@ms',
    width: '100%'
  },
  actionBtn: {
    height: '44@ms',
    borderRadius: '12@ms',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '6@ms'
  },
  primaryBtn: {
    flex: 1.4,
    backgroundColor: '#5F30AA'
  },
  primaryBtnText: {
    color: '#FFF',
    fontSize: '13@ms',
    fontWeight: '700'
  },
  dangerBtn: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: '#FDEDEC',
    backgroundColor: '#FFF'
  },
  dangerBtnText: {
    color: '#E74C3C',
    fontSize: '13@ms',
    fontWeight: '700'
  },
  linkMoreButton: {
    height: '50@ms',
    borderRadius: '14@ms',
    backgroundColor: '#F4F0FA',
    borderWidth: 1,
    borderColor: '#DFD8EF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center'
  },
  linkMoreText: {
    color: '#5F30AA',
    fontSize: '15@ms',
    fontWeight: '700'
  },
  redirectButton: {
    height: '50@ms',
    borderRadius: '14@ms',
    backgroundColor: '#5F30AA',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: '10@ms'
  },
  redirectButtonText: {
    color: '#FFF',
    fontSize: '15@ms',
    fontWeight: '700'
  },
  convertRoleButton: {
    height: '50@ms',
    borderRadius: '14@ms',
    backgroundColor: '#5F30AA',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: '10@ms'
  },
  convertRoleButtonText: {
    color: '#FFF',
    fontSize: '15@ms',
    fontWeight: '700'
  }
})
