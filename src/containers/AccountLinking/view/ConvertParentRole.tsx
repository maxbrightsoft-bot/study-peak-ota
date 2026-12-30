import React, { useState, useEffect, useRef } from 'react'
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Image,
  Alert,
  ActivityIndicator
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useTranslation } from 'react-i18next'
import { useNavigation, useRoute, CommonActions } from '@react-navigation/native'
import { ScaledSheet } from 'react-native-size-matters'
import { palette, TYPO } from '@/theme'
import { Routes, MainRoutes } from '@/navigators/RouteName'
import { navigationRef, resetToHome } from '@/navigators/NavigationHelpers'
import Navbar from '../components/Navbar'
import usePreventBack from '@/hooks/usePreventBack'
import {
  AcademySimpleResponse,
  AccountLinkResponse,
  getAccountLinkDetailApi,
  getParentPendingAcademiesApi,
  submitConvertAcademiesApi,
  convertParentRoleAcademiesApi,
  rejectLinkAccountApi,
} from '../apiClients'
import { getSafeUrl, toast, getMessageFromError } from '@/utils/helpers'
import { errorSummary } from '@/utils/helpers/errorSummary'
import { revokeConvertedTokens, storeConvertedTokens } from '../utils/storeConvertedTokens'
import { ensureValidToken, waitForPendingTokenRefresh } from '@/services/api/apiClient'
import { beginSessionSwitch, endSessionSwitch } from '@/services/api/sessionGuard'
import { getSessionEpoch } from '@/services/auth/sessionEpoch'
import { disconnectSocket } from '@/services/socket'
import useAccountLinkingStore from '@/store/useAccountLinkingStore'
import useAuthStore from '@/store/useAuthStore'

const ConvertParentRole = () => {
  const { t } = useTranslation()
  const navigation = useNavigation<any>()
  const route = useRoute<any>()
  const setUserCustom = useAuthStore((state) => state.setUserCustom)
  const acceptedLinkData = useAccountLinkingStore((state) => state.acceptedLinkData)
  const acceptedLinkId = useAccountLinkingStore((state) => state.acceptedLinkId)
  const isFromShareLink = useAccountLinkingStore((state) => state.isFromShareLink)

  const linkId = route.params?.linkId
  // Opened later from Setting or the role selection to finish a link the student has already approved.
  const isResumed = Boolean(route.params?.isResumed)
  const storeTargetDomain = useAccountLinkingStore((state) => state.targetDomain)
  // A share link's target academy never applies to a resumed link.
  const targetDomain = isResumed ? null : storeTargetDomain
  const isLinkingFlow = Boolean(route.params?.isLinkingFlow)
  const linkData = route.params?.linkData
  // An accepted link left over from another child says nothing about this one.
  const isThisLink = (id?: number | null) => Boolean(id) && Number(id) === Number(linkId)
  const hasAcceptedId = isThisLink(acceptedLinkData?.id) || isThisLink(acceptedLinkId)

  const [academies, setAcademies] = useState<AcademySimpleResponse[]>([])
  const [studentInfo, setStudentInfo] = useState<AccountLinkResponse | null>(linkData || null)
  const [alreadyParentAcademies, setAlreadyParentAcademies] = useState<AcademySimpleResponse[]>([])
  const [autoAddAcademies, setAutoAddAcademies] = useState<AcademySimpleResponse[]>([])
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isAutoSubmitting, setIsAutoSubmitting] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [submitFailed, setSubmitFailed] = useState(false)
  // Synchronous: a second tap can come before isSubmitting is rendered.
  const isSubmittingRef = useRef(false)
  const [reloadKey, setReloadKey] = useState(0)
  const [isRejecting, setIsRejecting] = useState(false)
  const hasConvertAcademies = academies.length > 0
  const hasAlreadyParent = alreadyParentAcademies.length > 0
  const hasAutoAdd = autoAddAcademies.length > 0

  const targetAcademy = targetDomain ? academies.find((a) => a.domain === targetDomain) : undefined

  usePreventBack(() => {
    if (!isLinkingFlow) return false
    const store = useAccountLinkingStore.getState()
    // The student rejected the link, or the user logged out: nothing left to complete here.
    if (store.isCancelledByStudent || !useAuthStore.getState().user) return false
    // Completed: the submit itself navigates away before isSubmitting is cleared.
    if (isThisLink(store.acceptedLinkId) || isThisLink(store.acceptedLinkData?.id)) return false
    if (isSubmitting) return true
    return !(isResumed || isFromShareLink || loadFailed || submitFailed)
  })

  useEffect(() => {
    if (!linkId) {
      setIsLoading(false)
      return
    }

    const controller = new AbortController()
    setIsLoading(true)
    setLoadFailed(false)

    if (!linkData?.studentName && !linkData?.studentEmail) {
      getAccountLinkDetailApi(linkId, controller.signal)
        .then((res) => {
          if (res.data?.data) {
            setStudentInfo(res.data.data)
          }
        })
        .catch(() => {})
    } else {
      setStudentInfo(linkData)
    }

    getParentPendingAcademiesApi(linkId, controller.signal)
      .then((res) => {
        const data = res.data?.data
        const convertList = data?.convertAcademies ?? (Array.isArray(data) ? data : [])
        const alreadyList = data?.alreadyParentAcademies ?? []
        const autoList = data?.autoAddAcademies ?? []

        setAcademies(convertList)
        setAlreadyParentAcademies(alreadyList)
        setAutoAddAcademies(autoList)

        const matched = targetDomain ? convertList.find((a) => a.domain === targetDomain) : undefined

        // Trường hợp không có academy nào cần chuyển đổi,
        // hoặc có targetDomain nhưng không nằm trong convertList (tức đã thuộc alreadyParent hoặc autoAdd):
        // Tự động gọi handleSubmitNewFlow([]) để chuyển sang màn chờ duyệt
        // A resumed link waits for the user instead: they may want to decline it or go back.
        if (isLinkingFlow && !isResumed && (convertList.length === 0 || (targetDomain && !matched))) {
          setIsAutoSubmitting(true)
          handleSubmit([])
          return
        }

        if (targetDomain && matched) {
          setSelectedIds([matched.id])
        } else {
          setSelectedIds(isLinkingFlow ? convertList.map((a) => a.id) : [])
        }
      })
      .catch((err) => {
        if (err.name !== 'CanceledError' && err.message !== 'canceled') {
          console.error('[ConvertParentRole] Get pending academies error:', errorSummary(err))
          setLoadFailed(true)
          toast.error(getMessageFromError(t, err))
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false)
      })

    return () => controller.abort()
  }, [linkId, targetDomain, isLinkingFlow, reloadKey])

  const isAllSelected = academies.length > 0 && selectedIds.length === academies.length

  const handleToggleAll = () => {
    if (isAllSelected) {
      setSelectedIds(targetAcademy ? [targetAcademy.id] : [])
    } else {
      setSelectedIds(academies.map((a) => a.id))
    }
  }

  const handleToggleAcademy = (id: number) => {
    if (targetAcademy && id === targetAcademy.id) {
      return
    }

    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    )
  }

  useEffect(() => {
    return () => {
      const store = useAccountLinkingStore.getState()
      store.setIsFromShareLink(false)
      // Left without completing the link: the next request must not start as already approved.
      if (!isThisLink(store.acceptedLinkId) && !isThisLink(store.acceptedLinkData?.id)) store.setIsStudentAccepted(false)
    }
  }, [])

  const handleSubmit = async (academyIdsToSubmit: number[]) => {
    if (isSubmittingRef.current || isRejecting || !linkId) return
    isSubmittingRef.current = true

    // A logout or switch from here on owns the session: the result is dropped.
    const sessionUser = useAuthStore.getState().user
    let epoch = getSessionEpoch()
    const isStale = () => getSessionEpoch() !== epoch || !useAuthStore.getState().user
    let sessionSwitchBegun = false
    try {
      setIsSubmitting(true)
      setSubmitFailed(false)
      await waitForPendingTokenRefresh()
      await ensureValidToken()
      if (isStale()) return

      beginSessionSwitch()
      sessionSwitchBegun = true

      const res = isLinkingFlow
        ? await submitConvertAcademiesApi(linkId, {
            academyIds: academyIdsToSubmit
          })
        : await convertParentRoleAcademiesApi(linkId, {
            academyIds: academyIdsToSubmit
          })
      const { token, user: userData, refreshToken } = res?.data?.data || {}
      if (isStale()) {
        revokeConvertedTokens({ refreshToken }, sessionUser)
        return
      }
      if (token) {
        const newEpoch = await storeConvertedTokens({ token, refreshToken }, sessionUser)
        if (newEpoch === null) return
        epoch = newEpoch
        disconnectSocket()
      }
      if (userData) {
        await setUserCustom(userData)
        if (isStale()) return
      }
      toast.success(t('convert_role_success'))

      if (isLinkingFlow) {
        useAccountLinkingStore.getState().setAcceptedLinkData({ id: linkId, ...linkData } as any)
        useAccountLinkingStore.getState().setAcceptedLinkId(linkId)
      }
      useAccountLinkingStore.getState().fetchWaitingApprovalRequestsApi()
      useAccountLinkingStore.getState().checkUnsyncedLinksApi()

      if (isFromShareLink) {
        const pendingRedirectUrl = route.params?.redirectUrl || useAuthStore.getState().pendingRedirectUrl
        const pendingRedirectParams = route.params?.redirectParams || useAuthStore.getState().pendingRedirectParams
        useAuthStore.getState().clearRedirectUrl()

        if (pendingRedirectUrl) {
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
                              name: pendingRedirectUrl,
                              params: pendingRedirectParams,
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
          return
        }
      }

      if (isLinkingFlow) {
        const stateRoutes = navigation.getState?.()?.routes || []
        const previousRoute = stateRoutes.length >= 2 ? stateRoutes[stateRoutes.length - 2] : undefined
        if (previousRoute?.name === Routes.Auth.ParentWaitingApproval && navigation.canGoBack()) {
          navigation.goBack()
        } else {
          navigation.replace(Routes.Auth.ParentWaitingApproval, {
            approved: true,
            linkData: studentInfo || { id: linkId, ...linkData },
          })
        }
        return
      }

      navigation.goBack()
    } catch (error) {
      if (isStale()) return
      toast.error(getMessageFromError(t, error))
      setSubmitFailed(true)
      setIsAutoSubmitting(false)
    } finally {
      if (sessionSwitchBegun) endSessionSwitch()
      isSubmittingRef.current = false
      setIsSubmitting(false)
      if (isStale()) setIsAutoSubmitting(false)
    }
  }

  const handleSkip = () => {
    if (isResumed) {
      if (navigation.canGoBack()) navigation.goBack()
      else resetToHome()
      return
    }
    if (isFromShareLink) {
      navigation.pop(2)
      return
    }
    if ((loadFailed || submitFailed) && isLinkingFlow) {
      // The link stays approved: the parent can finish it later from Setting.
      resetToHome()
      return
    }
    navigation.goBack()
  }

  const handleReject = () => {
    Alert.alert(t('confirm_decline_request'), t('confirm_decline_request_desc'), [
      { text: t('no'), style: 'cancel' },
      {
        text: t('yes'),
        style: 'destructive',
        onPress: async () => {
          setIsRejecting(true)
          try {
            await rejectLinkAccountApi(linkId)
            toast.success(t('link_request_declined'))
            // Already gone back while the request ran: do not leave the next screen too.
            if (navigation.isFocused()) handleSkip()
          } catch (error) {
            toast.error(getMessageFromError(t, error))
          } finally {
            setIsRejecting(false)
          }
        },
      },
    ])
  }

  const renderRejectButton = () => (
    <TouchableOpacity
      style={[styles.skipButton, (isSubmitting || isRejecting) && styles.disabledButton]}
      onPress={handleReject}
      disabled={isSubmitting || isRejecting}
      activeOpacity={0.7}
    >
      <Text style={styles.skipButtonText}>{t('decline')}</Text>
    </TouchableOpacity>
  )

  const handleConfirm = async () => {
    // Nothing to choose from (e.g. the automatic submit failed): submitting again is the only way on.
    if(isLinkingFlow && hasConvertAcademies && alreadyParentAcademies.length === 0 && autoAddAcademies.length === 0 && selectedIds.length === 0){
      toast.warning(t('please_select_at_least_one_academy'))
      return
    }
    await handleSubmit(selectedIds)
  }

  const renderContent = () => {
    if (isLoading || isAutoSubmitting) {
      return (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#5F30AA" />
        </View>
      )
    }

    if (loadFailed) {
      return (
        <>
          <View style={styles.loadingContainer}>
            <Text style={styles.loadFailedText}>{t('convert_academies_load_failed')}</Text>
            <TouchableOpacity
              style={styles.retryButton}
              onPress={() => setReloadKey((prev) => prev + 1)}
              disabled={isRejecting}
              activeOpacity={0.8}
            >
              <Text style={styles.confirmButtonText}>{t('retry')}</Text>
            </TouchableOpacity>
          </View>
          {isResumed && <View style={styles.footer}>{renderRejectButton()}</View>}
        </>
      )
    }

    return (
      <>
        {/* Instruction Subtitle */}
        <Text style={styles.instructionText}>
          {hasConvertAcademies
            ? t('select_academies_to_convert')
            : t('no_academies_to_convert_desc')}
        </Text>

        {/* Student Info Card */}
        {studentInfo && (studentInfo.studentName || studentInfo.studentEmail) && (
          <View style={styles.studentCard}>
            {studentInfo.studentAvatar ? (
              <Image
                source={{ uri: getSafeUrl(studentInfo.studentAvatar) }}
                style={styles.studentAvatar}
              />
            ) : (
              <View style={styles.studentAvatarFallback}>
                <Text style={styles.studentAvatarText}>
                  {(studentInfo.studentName || studentInfo.studentEmail || 'S')
                    .charAt(0)
                    .toUpperCase()}
                </Text>
              </View>
            )}
            <View style={styles.studentInfoContent}>
              {!!studentInfo.studentName && (
                <Text style={styles.studentName} numberOfLines={1}>
                  {studentInfo.studentName}
                </Text>
              )}
              {!!studentInfo.studentEmail && (
                <Text style={styles.studentEmail} numberOfLines={1}>
                  {studentInfo.studentEmail}
                </Text>
              )}
            </View>
          </View>
        )}

        {/* Select all row */}
        {hasConvertAcademies && (
          <View style={styles.selectAllRow}>
            <TouchableOpacity
              style={styles.selectAllButton}
              onPress={handleToggleAll}
              activeOpacity={0.7}
              disabled={isSubmitting}
            >
              <View style={[styles.checkbox, isAllSelected && styles.checkboxActive]}>
                {isAllSelected && <Ionicons name="checkmark" size={14} color="#FFF" />}
              </View>
              <Text style={styles.selectAllText}>
                {isAllSelected ? t('deselect_all') : t('select_all')}
              </Text>
            </TouchableOpacity>
            <View style={styles.countBadge}>
              <Text style={styles.countBadgeText}>
                {t('selected_academies_count', { count: selectedIds.length })}
              </Text>
            </View>
          </View>
        )}

        {/* Academy list */}
        <ScrollView
          style={styles.listContainer}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={true}
        >
          {academies.map((academy) => {
            const isSelected = selectedIds.includes(academy.id)
            const isTargetAcademy = Boolean(targetDomain && academy.domain === targetDomain)

            return (
              <TouchableOpacity
                key={academy.id}
                style={[
                  styles.academyCard,
                  isSelected && styles.academyCardSelected,
                  isTargetAcademy && styles.academyCardTarget,
                ]}
                onPress={() => handleToggleAcademy(academy.id)}
                activeOpacity={0.7}
                disabled={isSubmitting || isTargetAcademy}
              >
                {/* Checkbox */}
                <View style={[styles.checkbox, isSelected && styles.checkboxActive]}>
                  {isSelected && <Ionicons name="checkmark" size={14} color="#FFF" />}
                </View>

                {/* Logo / Avatar */}
                {academy.image ? (
                  <Image
                    source={{ uri: getSafeUrl(academy.image) }}
                    style={styles.academyLogo}
                  />
                ) : (
                  <View style={styles.academyLogoFallback}>
                    <Ionicons name="business" size={20} color="#5F30AA" />
                  </View>
                )}

                {/* Info */}
                <View style={styles.academyInfo}>
                  <View style={styles.academyNameRow}>
                    <Text style={styles.academyName} numberOfLines={1}>
                      {academy.name}
                    </Text>
                    {isTargetAcademy && (
                      <View style={styles.targetBadge}>
                        <Text style={styles.targetBadgeText}>
                          {t('required_to_view_results')}
                        </Text>
                      </View>
                    )}
                  </View>
                </View>
              </TouchableOpacity>
            )
          })}

          {/* Nhóm học viện đã có sẵn vai trò Phụ huynh */}
          {hasAlreadyParent && (
            <View style={styles.sectionContainer}>
              <Text style={styles.sectionTitle}>
                {t('academies_already_parent_role')}
              </Text>
              <Text style={styles.sectionSubtitle}>
                {t('academies_already_parent_role_desc')}
              </Text>
              {alreadyParentAcademies.map((academy) => (
                <View key={`already-${academy.id}`} style={[styles.academyCard, styles.academyCardReadOnly]}>
                  <View style={styles.readOnlyIndicator}>
                    <Ionicons name="checkmark-circle" size={22} color="#10B981" />
                  </View>
                  {academy.image ? (
                    <Image
                      source={{ uri: getSafeUrl(academy.image) }}
                      style={styles.academyLogo}
                    />
                  ) : (
                    <View style={styles.academyLogoFallback}>
                      <Ionicons name="business" size={20} color="#5F30AA" />
                    </View>
                  )}
                  <View style={styles.academyInfo}>
                    <View style={styles.academyNameRow}>
                      <Text style={styles.academyName} numberOfLines={1}>
                        {!academy.domain ? t('my_study_space') : academy.name}
                      </Text>
                      <View style={styles.alreadyParentBadge}>
                        <Text style={styles.alreadyParentBadgeText}>
                          {t('already_has_parent_role')}
                        </Text>
                      </View>
                    </View>
                  </View>
                </View>
              ))}
            </View>
          )}

          {/* Nhóm học viện chưa tham gia (sẽ tự động thêm vai trò Phụ huynh) */}
          {hasAutoAdd && (
            <View style={styles.sectionContainer}>
              <Text style={styles.sectionTitle}>
                {t('academies_auto_add_parent_role')}
              </Text>
              <Text style={styles.sectionSubtitle}>
                {t('academies_auto_add_parent_role_desc')}
              </Text>
              {autoAddAcademies.map((academy) => (
                <View key={`auto-${academy.id}`} style={[styles.academyCard, styles.academyCardReadOnly]}>
                  <View style={styles.readOnlyIndicator}>
                    <Ionicons name="add-circle" size={22} color="#6366F1" />
                  </View>
                  {academy.image ? (
                    <Image
                      source={{ uri: getSafeUrl(academy.image) }}
                      style={styles.academyLogo}
                    />
                  ) : (
                    <View style={styles.academyLogoFallback}>
                      <Ionicons name="business" size={20} color="#5F30AA" />
                    </View>
                  )}
                  <View style={styles.academyInfo}>
                    <View style={styles.academyNameRow}>
                      <Text style={styles.academyName} numberOfLines={1}>
                        {academy.name}
                      </Text>
                      <View style={styles.autoAddBadge}>
                        <Text style={styles.autoAddBadgeText}>
                          {t('will_auto_add_role')}
                        </Text>
                      </View>
                    </View>
                  </View>
                </View>
              ))}
            </View>
          )}
        </ScrollView>

        {/* Footer Actions */}
        <View style={styles.footer}>
          {!isLinkingFlow && (
            <TouchableOpacity
              style={styles.skipButton}
              onPress={handleSkip}
              disabled={isSubmitting}
              activeOpacity={0.7}
            >
              <Text style={styles.skipButtonText}>{t('cancel')}</Text>
            </TouchableOpacity>
          )}
          {isResumed && renderRejectButton()}

          <TouchableOpacity
            style={[
              styles.confirmButton,
              isLinkingFlow && !isResumed && { flex: 1 },
              ((!isLinkingFlow && selectedIds.length === 0) || isSubmitting || isRejecting) && styles.disabledButton
            ]}
            onPress={handleConfirm}
            disabled={(!isLinkingFlow && selectedIds.length === 0) || isSubmitting || isRejecting}
            activeOpacity={0.8}
          >
            {isSubmitting ? (
              <ActivityIndicator size="small" color="#FFF" />
            ) : (
              <Text
                style={styles.confirmButtonText}
                numberOfLines={2}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
              >
                {isLinkingFlow ? t('continue_linking') : t('confirm_convert')}
              </Text>
            )}
          </TouchableOpacity>
        </View>
      </>
    )
  }

  return (
    <View style={styles.container}>
      <Navbar
        title={t('convert_parent_role_title')}
        showBack={
          !isAutoSubmitting &&
          (isResumed ? !isSubmitting : !isLinkingFlow || hasAcceptedId || (isFromShareLink && !isSubmitting) || loadFailed || submitFailed)
        }
        onBackPress={handleSkip}
      />
      <View style={styles.body}>{renderContent()}</View>
    </View>
  )
}

export default ConvertParentRole

const styles = ScaledSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FAFAFB'
  },
  body: {
    flex: 1,
    paddingHorizontal: '20@ms',
    paddingTop: '16@ms'
  },
  instructionText: {
    ...TYPO.body2,
    fontSize: '13@ms',
    lineHeight: '19@ms',
    color: palette.grey[600],
    marginBottom: '14@ms'
  },
  studentCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: '12@ms',
    marginBottom: '14@ms',
    borderRadius: '10@ms',
    backgroundColor: '#F8F5FD',
    borderWidth: 1,
    borderColor: '#E6DDF5',
    gap: '12@ms'
  },
  studentAvatar: {
    width: '38@ms',
    height: '38@ms',
    borderRadius: '19@ms',
    backgroundColor: '#F3F4F6'
  },
  studentAvatarFallback: {
    width: '38@ms',
    height: '38@ms',
    borderRadius: '19@ms',
    backgroundColor: '#5F30AA',
    alignItems: 'center',
    justifyContent: 'center'
  },
  studentAvatarText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: '15@ms'
  },
  studentInfoContent: {
    flex: 1,
    minWidth: 0
  },
  studentName: {
    fontSize: '14@ms',
    fontWeight: '700',
    color: '#1E1B2E'
  },
  studentEmail: {
    fontSize: '12@ms',
    color: palette.grey[600],
    marginTop: '2@ms'
  },
  selectAllRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: '10@ms',
    borderBottomWidth: 1,
    borderBottomColor: palette.grey[200],
    marginBottom: '12@ms'
  },
  selectAllButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: '8@ms'
  },
  selectAllText: {
    ...TYPO.body2,
    fontSize: '14@ms',
    fontWeight: '700',
    color: '#1C1917'
  },
  countBadge: {
    backgroundColor: '#F4F0FA',
    paddingHorizontal: '10@ms',
    paddingVertical: '4@ms',
    borderRadius: '12@ms'
  },
  countBadgeText: {
    fontSize: '12@ms',
    fontWeight: '700',
    color: '#5F30AA'
  },
  listContainer: {
    flex: 1
  },
  listContent: {
    paddingBottom: '20@ms',
    gap: '10@ms'
  },
  academyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: '12@ms',
    borderRadius: '14@ms',
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#EFEFEF',
    gap: '12@ms',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 3,
    elevation: 1
  },
  academyCardSelected: {
    borderColor: '#5F30AA',
    backgroundColor: '#FAF7FD'
  },
  academyCardTarget: {
    borderColor: '#7B2CBF',
    backgroundColor: '#FAF5FF',
    borderWidth: 2,
  },
  checkbox: {
    width: '20@ms',
    height: '20@ms',
    borderRadius: '6@ms',
    borderWidth: 1.5,
    borderColor: palette.grey[400],
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFF'
  },
  checkboxActive: {
    backgroundColor: '#5F30AA',
    borderColor: '#5F30AA'
  },
  academyLogo: {
    width: '40@ms',
    height: '40@ms',
    borderRadius: '10@ms',
    backgroundColor: palette.grey[100]
  },
  academyLogoFallback: {
    width: '40@ms',
    height: '40@ms',
    borderRadius: '10@ms',
    backgroundColor: '#F4F0FA',
    alignItems: 'center',
    justifyContent: 'center'
  },
  academyInfo: {
    flex: 1,
    justifyContent: 'center'
  },
  academyNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8@ms',
    marginBottom: '2@ms'
  },
  academyName: {
    ...TYPO.body1,
    fontSize: '14@ms',
    fontWeight: '700',
    color: palette.grey[900],
    flexShrink: 1,
  },
  targetBadge: {
    backgroundColor: '#EDE9FE',
    paddingHorizontal: '8@ms',
    paddingVertical: '2@ms',
    borderRadius: '8@ms',
    borderWidth: 1,
    borderColor: '#DDD6FE',
  },
  targetBadgeText: {
    fontSize: '10@ms',
    fontWeight: '700',
    color: '#6D28D9',
  },
  academyDomain: {
    ...TYPO.caption,
    fontSize: '12@ms',
    color: palette.grey[500]
  },
  sectionContainer: {
    marginTop: '14@ms',
    gap: '8@ms'
  },
  sectionTitle: {
    ...TYPO.body2,
    fontSize: '13@ms',
    fontWeight: '700',
    color: palette.grey[700],
    marginBottom: '2@ms'
  },
  sectionSubtitle: {
    fontSize: '11@ms',
    color: palette.grey[500],
    marginBottom: '8@ms',
    marginTop: '2@ms'
  },
  academyCardReadOnly: {
    backgroundColor: '#F8F9FA',
    borderColor: '#E9ECEF'
  },
  readOnlyIndicator: {
    width: '22@ms',
    height: '22@ms',
    alignItems: 'center',
    justifyContent: 'center'
  },
  alreadyParentBadge: {
    backgroundColor: '#D1FAE5',
    paddingHorizontal: '8@ms',
    paddingVertical: '2@ms',
    borderRadius: '8@ms',
    borderWidth: 1,
    borderColor: '#A7F3D0'
  },
  alreadyParentBadgeText: {
    fontSize: '10@ms',
    fontWeight: '700',
    color: '#065F46'
  },
  autoAddBadge: {
    backgroundColor: '#EEF2FF',
    paddingHorizontal: '8@ms',
    paddingVertical: '2@ms',
    borderRadius: '8@ms',
    borderWidth: 1,
    borderColor: '#E0E7FF'
  },
  autoAddBadgeText: {
    fontSize: '10@ms',
    fontWeight: '700',
    color: '#4338CA'
  },
  footer: {
    flexDirection: 'row',
    gap: '12@ms',
    paddingVertical: '16@ms',
    backgroundColor: '#FAFAFB',
    borderTopWidth: 1,
    borderTopColor: palette.grey[200]
  },
  skipButton: {
    flex: 1,
    height: '48@ms',
    borderRadius: '12@ms',
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: '#DFD8EF',
    alignItems: 'center',
    justifyContent: 'center'
  },
  skipButtonText: {
    fontSize: '14@ms',
    fontWeight: '700',
    color: '#5F30AA'
  },
  confirmButton: {
    flex: 1.5,
    height: '48@ms',
    borderRadius: '12@ms',
    backgroundColor: '#5F30AA',
    alignItems: 'center',
    justifyContent: 'center'
  },
  confirmButtonText: {
    fontSize: '14@ms',
    fontWeight: '700',
    color: '#FFF'
  },
  disabledButton: {
    opacity: 0.5
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: '12@ms'
  },
  loadFailedText: {
    ...TYPO.body2,
    fontSize: '14@ms',
    color: palette.grey[700],
    textAlign: 'center'
  },
  retryButton: {
    paddingHorizontal: '24@ms',
    paddingVertical: '12@ms',
    borderRadius: '12@ms',
    backgroundColor: palette.main[500]
  },
  loadingText: {
    ...TYPO.body2,
    fontSize: '13@ms',
    color: palette.grey[500]
  }
})
