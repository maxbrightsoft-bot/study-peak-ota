import React, { useCallback, useMemo, useState } from 'react'
import { AccessibilityInfo, Text, TouchableOpacity, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as WebBrowser from 'expo-web-browser'
import { Ionicons } from '@expo/vector-icons'
import { ScaledSheet, ms } from 'react-native-size-matters'
import { palette } from '@/theme'
import useAuthStore from '@/store/useAuthStore'
import { getErrorMessage, toast } from '@/utils/helpers'
import ExamResult from '@/containers/ExamResult/views'
import type { PublicResultLink } from '@/navigators/publicResultLink'
import { buildPublicResultWebUrl } from '../apiClients'
import type { PublicLinkError } from '../configs/publicLinkError'
import usePublicResult from '../hooks/usePublicResult'
import BottomSheet from '@/components/ModalBase/BottomSheet'
import PublicResultBanner from '../components/PublicResultBanner'
import PublicOtherStudentNotice from '../components/PublicOtherStudentNotice'
import PublicExamChips from '../components/PublicExamChips'
import PublicLinkInvalid from '../components/PublicLinkInvalid'
import PublicResultErrorState from '../components/PublicResultErrorState'
import PublicResultSkeleton from '../components/PublicResultSkeleton'

type PublicResultProps = {
  domain: string
  token: string
  /** Stack back exists (opened from inside the app): back arrow instead of close. */
  canGoBack: boolean
  onClose: () => void
  onStudentLogin: (domain: string) => void
}

const isInvalidLinkError = (error: PublicLinkError) =>
  error.kind === 'notFound' || error.kind === 'revoked' || error.kind === 'expired'

/**
 * Read-only exam results of a shared `/r/{domain}/{token}` link, signed in or out.
 * Only the anonymous public API is called; the signed-in session is never read for data nor changed.
 */
const PublicResult = ({ domain, token, canGoBack, onClose, onStudentLogin }: PublicResultProps) => {
  const { t } = useTranslation()
  const insets = useSafeAreaInsets()
  const user = useAuthStore(state => state.user)
  const isSignedIn = !!user?.id
  const link = useMemo<PublicResultLink>(() => ({ domain, token }), [domain, token])
  const [isInfoOpen, setIsInfoOpen] = useState(false)

  const {
    summary,
    selectedId,
    selectExam,
    error,
    reload,
    isLoading,
    resultError,
    unavailableIds,
    resultKey,
    errorSeq,
    handleResultError
  } = usePublicResult(link)

  const selectedExam = summary?.exams.find(exam => exam.studentExamSessionId === selectedId)
  const isReady = !!summary && !error
  const showOtherStudentNotice = isSignedIn && !!summary?.studentName && user?.fullName !== summary.studentName

  const handleSelectExam = useCallback(
    (studentExamSessionId: number) => {
      if (studentExamSessionId === selectedId) return
      selectExam(studentExamSessionId)
      const title = summary?.exams.find(exam => exam.studentExamSessionId === studentExamSessionId)?.title
      if (title) AccessibilityInfo.announceForAccessibility(t('public_result_exam_loaded', { title }))
    },
    [selectedId, selectExam, summary, t]
  )

  const handleSelectedResultError = useCallback(
    (shareError: PublicLinkError) => {
      if (selectedId) handleResultError(shareError, selectedId)
    },
    [handleResultError, selectedId]
  )

  // Linking.openURL would loop back into the app (verified App Link): open the system browser tab instead.
  const handlePrintOnWeb = async () => {
    toast.info(t('public_result_print_on_web_hint'))
    try {
      await WebBrowser.openBrowserAsync(buildPublicResultWebUrl(link))
    } catch (err) {
      toast.error(getErrorMessage(t, err))
    }
  }

  const renderResult = () => {
    if (!selectedExam) return null
    if (unavailableIds.includes(selectedExam.studentExamSessionId)) {
      return (
        <View style={styles.unavailableCard}>
          <Ionicons name="alert-circle-outline" size={ms(28)} color={palette.grey[500]} />
          <Text style={styles.unavailableText}>{t('public_result_exam_unavailable')}</Text>
        </View>
      )
    }
    if (resultError) {
      return (
        <PublicResultErrorState
          key={`result-error-${errorSeq}`}
          isRateLimited={resultError.kind === 'rateLimited'}
          onRetry={reload}
        />
      )
    }
    return (
      <ExamResult
        key={`${selectedExam.studentExamSessionId}-${resultKey}`}
        shareLink={link}
        onShareLinkError={handleSelectedResultError}
        examCode={selectedExam.examCode ?? ''}
        studentExamSessionId={String(selectedExam.studentExamSessionId)}
      />
    )
  }

  const renderContent = () => {
    if (error && isInvalidLinkError(error)) {
      return (
        <PublicLinkInvalid
          error={error}
          academyName={summary?.academyName}
          isSignedIn={isSignedIn}
          onClose={onClose}
          onStudentLogin={() => onStudentLogin(domain)}
        />
      )
    }
    if (error) {
      return (
        <PublicResultErrorState key={`error-${errorSeq}`} isRateLimited={error.kind === 'rateLimited'} onRetry={reload} />
      )
    }
    if (isLoading || !summary) return <PublicResultSkeleton />
    const hasTop = showOtherStudentNotice || summary.exams.length > 1
    return (
      <View style={styles.content}>
        {hasTop && (
          <View style={styles.top}>
            {showOtherStudentNotice && <PublicOtherStudentNotice studentName={summary.studentName} />}
            {summary.exams.length > 1 && (
              <PublicExamChips exams={summary.exams} selectedId={selectedId} onSelect={handleSelectExam} />
            )}
          </View>
        )}
        <View style={styles.result}>{renderResult()}</View>
      </View>
    )
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.iconButton}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={t('close')}
        >
          <Ionicons name={canGoBack ? 'chevron-back-outline' : 'close'} size={ms(24)} color={palette.grey[900]} />
        </TouchableOpacity>
        <View style={styles.iconButton} />
        <Text style={styles.headerTitle} numberOfLines={1} accessibilityRole="header">
          {t('public_result_page_title')}
        </Text>
        {isReady ? (
          <View style={styles.headerActions}>
            <TouchableOpacity
              style={styles.iconButton}
              onPress={() => setIsInfoOpen(true)}
              accessibilityRole="button"
              accessibilityLabel={t('public_result_link_info')}
            >
              <Ionicons name="information-circle-outline" size={ms(24)} color={palette.grey[900]} />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.iconButton}
              onPress={handlePrintOnWeb}
              accessibilityRole="button"
              accessibilityLabel={t('public_result_print_on_web')}
            >
              <Ionicons name="print-outline" size={ms(22)} color={palette.grey[900]} />
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.headerActions} />
        )}
      </View>
      {renderContent()}
      {summary ? (
        <BottomSheet isVisible={isInfoOpen} onClose={() => setIsInfoOpen(false)} title={t('public_result_link_info')}>
          <PublicResultBanner
            academyName={summary.academyName}
            academyLogo={summary.academyLogo}
            studentName={summary.studentName}
            examCount={summary.exams.length}
            expiresAt={summary.expiresAt}
            expiresInDays={summary.expiresInDays}
          />
        </BottomSheet>
      ) : null}
    </View>
  )
}

export default PublicResult

const styles = ScaledSheet.create({
  container: {
    flex: 1,
    backgroundColor: palette.bg[100]
  },
  header: {
    height: '52@ms',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: '8@ms',
    backgroundColor: palette.common.white,
    borderBottomWidth: 1,
    borderBottomColor: palette.grey[200]
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: '16@ms',
    fontWeight: '800',
    color: palette.grey[900]
  },
  headerActions: {
    flexDirection: 'row',
    width: '88@ms'
  },
  iconButton: {
    width: '44@ms',
    height: '44@ms',
    alignItems: 'center',
    justifyContent: 'center'
  },
  content: {
    flex: 1
  },
  top: {
    paddingHorizontal: '16@ms',
    paddingTop: '12@ms',
    paddingBottom: '8@ms',
    gap: '10@ms'
  },
  result: {
    flex: 1
  },
  unavailableCard: {
    margin: '16@ms',
    padding: '20@ms',
    gap: '10@ms',
    alignItems: 'center',
    backgroundColor: palette.common.white,
    borderRadius: '16@ms',
    borderWidth: 1,
    borderColor: palette.grey[200]
  },
  unavailableText: {
    fontSize: '14@ms',
    lineHeight: '22@ms',
    color: palette.grey[700],
    textAlign: 'center'
  }
})
