import React, { FC, useRef } from 'react'
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, Text, TouchableOpacity, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import GuestIcon from '../components/GuestIcon'
import { ScaledSheet } from 'react-native-size-matters'
import { useAnnounce } from '@/hooks/useAnnounce'
import { palette } from '@/theme'
import TextField, { KeyboardType } from '@/components/Input/TextField'
import CustomSelect from '@/components/Select/CustomSelect'
import Checkbox from '@/components/Button/Checkbox'
import { ConfirmDialog } from '@/components/ModalBase/ConfirmDialog'
import { retakeText } from '@/utils/retakeText'
import SchoolSearchSelect from '@/components/Select/SchoolSearchSelect'
import GuestPolicyViewer from '../components/GuestPolicyViewer'
import useGuestInfo from '../hooks/useGuestInfo'
import { GuestInfoFormValues } from '../configs/types'

type FieldLabelProps = { label: string; required?: boolean }

const FieldLabel: FC<FieldLabelProps> = ({ label, required }) => (
  <View style={styles.labelRow}>
    <Text style={styles.label}>{label}</Text>
    {required && <Text style={styles.required}> *</Text>}
  </View>
)

const GuestInfo = () => {
  const {
    t,
    exam,
    academy,
    formik,
    gradeOptions,
    submitError,
    retakeOffer,
    confirmRetake,
    cancelRetake,
    isWaiting,
    isConsentOpen,
    openConsent,
    closeConsent,
    goToCode,
    isResumeCard,
    isContinuing,
    maskedFullName,
    continueResume,
    declineResume
  } = useGuestInfo()
  useAnnounce(submitError)

  const getError = (field: keyof GuestInfoFormValues) =>
    formik.submitCount > 0 || formik.touched[field] ? (formik.errors[field] as string | undefined) : undefined

  const setField = (field: keyof GuestInfoFormValues) => (value: string | number | boolean) => {
    formik.setFieldValue(field, value)
    formik.setFieldTouched(field, true, false)
  }

  const scrollRef = useRef<ScrollView>(null)
  const fieldYRef = useRef<Record<string, number>>({})

  const scrollToField = (field: string) => {
    // Wait briefly for the keyboard / KeyboardAvoidingView resize pass before scrolling.
    setTimeout(() => {
      const y = fieldYRef.current[field]
      if (y !== undefined) {
        scrollRef.current?.scrollTo({ y: Math.max(0, y - 24), animated: true })
      }
    }, 120)
  }

  const isBusy = formik.isSubmitting || isWaiting

  if (!exam) return <SafeAreaView style={styles.safeArea} />

  // Reconnect confirm: academy, exam summary and the masked name (never phone, school or grade).
  if (isResumeCard) {
    const isResumeBusy = isContinuing || isWaiting
    const hasQuestions = exam.totalQuestions > 0
    const hasMinutes = exam.durationMinutes > 0
    const hasChips = !!exam.subjectName || hasQuestions || hasMinutes
    const resumeAcademy = academy?.isLearningSpace ? t('my_study_space') : exam.academyName || academy?.name
    return (
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <TouchableOpacity
            onPress={goToCode}
            style={styles.backButton}
            accessibilityRole="button"
            accessibilityLabel={t('guest_resume_not_me')}
          >
            <GuestIcon name="arrow-back" size={24} color={palette.grey[900]} />
          </TouchableOpacity>
          <View style={styles.backButton} />
        </View>
        <ScrollView contentContainerStyle={styles.resumeContent}>
          <View style={styles.iconDisc}>
            <GuestIcon name="time-outline" size={28} color={palette.main[600]} />
          </View>
          <View>
            <Text style={[styles.title, styles.resumeTitle]}>{t('guest_resume_title')}</Text>
            <Text style={styles.subtitle}>{t('guest_resume_subtitle')}</Text>
          </View>
          <View style={styles.examCard}>
            {!!resumeAcademy && <Text style={styles.overline}>{resumeAcademy}</Text>}
            <Text style={styles.resumeExamTitle}>{exam.examTitle}</Text>
            {hasChips && (
              <View style={styles.chipRow}>
                {!!exam.subjectName && (
                  <View style={styles.chip}>
                    <Text style={styles.chipText}>{exam.subjectName}</Text>
                  </View>
                )}
                {hasQuestions && (
                  <View style={styles.chip}>
                    <Text style={styles.chipText}>{t('guest_resume_questions', { count: exam.totalQuestions })}</Text>
                  </View>
                )}
                {hasMinutes && (
                  <View style={styles.chip}>
                    <Text style={styles.chipText}>{t('guest_resume_minutes', { count: exam.durationMinutes })}</Text>
                  </View>
                )}
              </View>
            )}
          </View>
          {!!maskedFullName && (
            <View style={styles.identityRow}>
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{Array.from(maskedFullName)[0]}</Text>
              </View>
              <View style={styles.identityText}>
                <Text style={styles.identityCaption}>{t('guest_resume_is_this_you')}</Text>
                <Text style={styles.identityName}>{maskedFullName}</Text>
              </View>
            </View>
          )}
          {!!submitError && (
            <Text style={styles.submitError} accessibilityRole="alert">
              {submitError}
            </Text>
          )}
          {isWaiting ? (
            <View style={styles.waiting} accessibilityLiveRegion="polite">
              <ActivityIndicator color={palette.main[600]} />
              <Text style={styles.waitingText}>{t('guest_exam_not_started')}</Text>
            </View>
          ) : (
            <TouchableOpacity
              style={[styles.start, styles.continueButton, isResumeBusy && styles.startDisabled]}
              disabled={isResumeBusy}
              onPress={continueResume}
              accessibilityRole="button"
              accessibilityLabel={t('guest_resume_continue')}
              accessibilityState={{ disabled: isResumeBusy, busy: isContinuing }}
            >
              {isContinuing ? (
                <ActivityIndicator color={palette.grey[0]} />
              ) : (
                <Text style={styles.startText}>{t('guest_resume_continue')}</Text>
              )}
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={[styles.notMe, isContinuing && styles.notMeDisabled]}
            disabled={isContinuing}
            onPress={declineResume}
            accessibilityRole="button"
            accessibilityState={{ disabled: isContinuing, busy: isContinuing }}
          >
            <Text style={styles.notMeText}>{t('guest_resume_not_me')}</Text>
          </TouchableOpacity>
          <Text style={styles.resumeHint}>{t('guest_resume_hint')}</Text>
        </ScrollView>
      </SafeAreaView>
    )
  }

  const examRows = [
    { label: t('academy'), value: academy?.isLearningSpace ? t('my_study_space') : exam.academyName || academy?.name },
    { label: t('exam'), value: exam.examTitle },
    { label: t('subject'), value: exam.subjectName },
    { label: t('number_of_questions'), value: `${exam.totalQuestions}` },
    { label: t('guest_time_limit'), value: `${exam.durationMinutes}${t('minutes')}` }
  ].filter(row => !!row.value)

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        // The dialog is not a native modal: keep the screen reader out of what it covers.
        importantForAccessibility={retakeOffer ? 'no-hide-descendants' : 'auto'}
        accessibilityElementsHidden={!!retakeOffer}
      >
        <View style={styles.header}>
          <TouchableOpacity onPress={goToCode} style={styles.backButton} accessibilityLabel={t('guest_reenter_code')}>
            <GuestIcon name="arrow-back" size={24} color={palette.grey[900]} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>{t('guest_code_checked', { code: exam.code })}</Text>
          <View style={styles.backButton} />
        </View>
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
        >
          <View style={styles.examCard}>
            {examRows.map(row => (
              <View key={row.label} style={styles.examRow}>
                <Text style={styles.examLabel}>{row.label}</Text>
                <Text style={styles.examValue} numberOfLines={2}>
                  {row.value}
                </Text>
              </View>
            ))}
          </View>
          <Text style={styles.note}>{t('guest_paper_note')}</Text>

          <Text style={styles.title}>{t('guest_info_title')}</Text>
          <View onLayout={(e) => { fieldYRef.current.fullName = e.nativeEvent.layout.y }}>
            <FieldLabel label={t('full_name')} required />
            <TextField
              value={formik.values.fullName}
              onChangeText={setField('fullName')}
              onFocus={() => scrollToField('fullName')}
              error={getError('fullName')}
              disabled={isBusy}
              autoCorrect={false}
              maxLength={100}
            />
          </View>
          <View>
            <FieldLabel label={t('grade')} required />
            <CustomSelect
              value={formik.values.grade}
              options={gradeOptions}
              placeholder={t('grade')}
              disabled={isBusy}
              onValueChange={value => setField('grade')(value)}
            />
            {!!getError('grade') && <Text style={styles.fieldError}>{getError('grade')}</Text>}
          </View>
          {/* School search (public NEIS lookup, no auth) with an "use as entered" fallback for any school. */}
          <View pointerEvents={isBusy ? 'none' : 'auto'}>
            <FieldLabel label={t('school')} required />
            <SchoolSearchSelect
              value={formik.values.schoolName}
              onValueChange={value => setField('schoolName')(value)}
              placeholder={t('school_name')}
            />
            {!!getError('schoolName') && <Text style={styles.fieldError}>{getError('schoolName')}</Text>}
          </View>
          <View onLayout={(e) => { fieldYRef.current.parentPhone = e.nativeEvent.layout.y }}>
            <FieldLabel label={t('parent_phone')} required />
            <TextField
              value={formik.values.parentPhone}
              onChangeText={setField('parentPhone')}
              onFocus={() => scrollToField('parentPhone')}
              error={getError('parentPhone')}
              disabled={isBusy}
              keyboardType={KeyboardType.phonePad as 'phone-pad'}
              placeholder={t('guest_phone_placeholder')}
            />
          </View>
          <View onLayout={(e) => { fieldYRef.current.studentPhone = e.nativeEvent.layout.y }}>
            <FieldLabel label={t('student_phone_optional')} />
            <TextField
              value={formik.values.studentPhone}
              onChangeText={setField('studentPhone')}
              onFocus={() => scrollToField('studentPhone')}
              error={getError('studentPhone')}
              disabled={isBusy}
              keyboardType={KeyboardType.phonePad as 'phone-pad'}
            />
          </View>

          <View style={styles.consentRow}>
            <TouchableOpacity
              style={styles.consentToggle}
              disabled={isBusy}
              onPress={() => setField('consent')(!formik.values.consent)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: formik.values.consent }}
            >
              <Checkbox checked={formik.values.consent} />
              <Text style={styles.consentText}>{t('guest_consent')}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={openConsent}>
              <Text style={styles.link}>{t('view')}</Text>
            </TouchableOpacity>
          </View>
          {!!getError('consent') && <Text style={styles.fieldError}>{getError('consent')}</Text>}

          <Text style={styles.hint}>{t('guest_resume_hint')}</Text>
          {!!submitError && <Text style={styles.submitError}>{submitError}</Text>}

          {isWaiting ? (
            <View style={styles.waiting}>
              <ActivityIndicator color={palette.main[600]} />
              <Text style={styles.waitingText}>{t('guest_exam_not_started')}</Text>
            </View>
          ) : (
            <TouchableOpacity
              style={[styles.start, isBusy && styles.startDisabled]}
              disabled={isBusy}
              onPress={() => formik.handleSubmit()}
            >
              {formik.isSubmitting ? (
                <ActivityIndicator color={palette.grey[0]} />
              ) : (
                <Text style={styles.startText}>{t('start_exam')}</Text>
              )}
            </TouchableOpacity>
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      <GuestPolicyViewer open={isConsentOpen} onClose={closeConsent} />
      {!!retakeOffer && (
        <ConfirmDialog
          open
          title={t('guest_retake_confirm_title')}
          text={retakeText(t, t('guest_retake_confirm_body', { attempt: retakeOffer.attemptNumber }), {
            isPopQuiz: retakeOffer.isPopQuiz,
            isInProgress: false
          })}
          okText={t('guest_retake')}
          onConfirm={confirmRetake}
          toggle={cancelRetake}
        />
      )}
    </SafeAreaView>
  )
}

export default GuestInfo

const styles = ScaledSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: palette.grey[0]
  },
  flex: {
    flex: 1
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: '16@ms',
    paddingVertical: '8@ms'
  },
  backButton: {
    width: '44@ms',
    height: '44@ms',
    justifyContent: 'center'
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: '15@ms',
    fontWeight: '600',
    color: palette.main[600]
  },
  content: {
    paddingHorizontal: '24@ms',
    paddingBottom: '32@ms',
    gap: '14@ms'
  },
  examCard: {
    padding: '16@ms',
    borderRadius: '14@ms',
    backgroundColor: palette.grey[50],
    gap: '8@ms'
  },
  examRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: '12@ms'
  },
  examLabel: {
    fontSize: '14@ms',
    color: palette.grey[500]
  },
  examValue: {
    flexShrink: 1,
    textAlign: 'right',
    fontSize: '14@ms',
    fontWeight: '600',
    color: palette.grey[900]
  },
  note: {
    fontSize: '13@ms',
    lineHeight: '19@ms',
    color: palette.main[600]
  },
  title: {
    marginTop: '8@ms',
    fontSize: '20@ms',
    fontWeight: '700',
    color: palette.grey[900]
  },
  labelRow: {
    flexDirection: 'row',
    marginBottom: '6@ms'
  },
  label: {
    fontSize: '14@ms',
    fontWeight: '500',
    color: palette.grey[900]
  },
  required: {
    fontSize: '14@ms',
    color: palette.red[900]
  },
  fieldError: {
    marginTop: '4@ms',
    fontSize: '12@ms',
    color: palette.red[900]
  },
  consentRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: '8@ms'
  },
  consentToggle: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: '10@ms'
  },
  consentText: {
    flex: 1,
    fontSize: '14@ms',
    lineHeight: '20@ms',
    color: palette.grey[800]
  },
  link: {
    fontSize: '14@ms',
    fontWeight: '600',
    color: palette.main[600],
    textDecorationLine: 'underline'
  },
  hint: {
    fontSize: '13@ms',
    color: palette.grey[500]
  },
  submitError: {
    fontSize: '14@ms',
    color: palette.red[900],
    textAlign: 'center'
  },
  start: {
    height: '52@ms',
    borderRadius: '14@ms',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: palette.main[600]
  },
  startDisabled: {
    backgroundColor: palette.main[100]
  },
  startText: {
    fontSize: '16@ms',
    fontWeight: '600',
    color: palette.grey[0]
  },
  resumeContent: {
    paddingHorizontal: '24@ms',
    paddingBottom: '24@ms',
    gap: '14@ms',
    alignItems: 'stretch'
  },
  iconDisc: {
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    width: '56@ms',
    height: '56@ms',
    borderRadius: '28@ms',
    backgroundColor: palette.main[50]
  },
  resumeTitle: {
    marginTop: 0,
    textAlign: 'center'
  },
  subtitle: {
    marginTop: '4@ms',
    textAlign: 'center',
    fontSize: '14@ms',
    color: palette.grey[500]
  },
  overline: {
    fontSize: '12@ms',
    fontWeight: '600',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    color: palette.main[600]
  },
  resumeExamTitle: {
    fontSize: '18@ms',
    fontWeight: '700',
    color: palette.grey[900]
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: '6@ms'
  },
  chip: {
    paddingHorizontal: '10@ms',
    paddingVertical: '3@ms',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: palette.main[100],
    backgroundColor: palette.grey[0]
  },
  chipText: {
    fontSize: '12@ms',
    fontWeight: '600',
    color: palette.main[700]
  },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: '12@ms',
    padding: '12@ms',
    borderRadius: '14@ms',
    borderWidth: 1,
    borderColor: palette.grey[200]
  },
  avatar: {
    width: '40@ms',
    height: '40@ms',
    borderRadius: '20@ms',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: palette.main[600]
  },
  avatarText: {
    fontSize: '16@ms',
    fontWeight: '700',
    color: palette.grey[0]
  },
  identityText: {
    flex: 1
  },
  identityCaption: {
    fontSize: '12@ms',
    color: palette.grey[600]
  },
  identityName: {
    fontSize: '15@ms',
    fontWeight: '700',
    color: palette.grey[900]
  },
  continueButton: {
    marginTop: '6@ms'
  },
  notMe: {
    height: '48@ms',
    borderRadius: '14@ms',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: palette.main[500],
    backgroundColor: palette.grey[0]
  },
  notMeDisabled: {
    opacity: 0.5
  },
  notMeText: {
    fontSize: '16@ms',
    fontWeight: '600',
    color: palette.main[600]
  },
  resumeHint: {
    fontSize: '13@ms',
    textAlign: 'center',
    color: palette.grey[500]
  },
  waiting: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '10@ms',
    padding: '16@ms',
    borderRadius: '14@ms',
    backgroundColor: palette.main[50]
  },
  waitingText: {
    flexShrink: 1,
    fontSize: '14@ms',
    fontWeight: '500',
    color: palette.main[600]
  }
})
