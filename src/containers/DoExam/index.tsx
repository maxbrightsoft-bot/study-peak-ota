import React, { useMemo, useCallback } from 'react'
import { View, Text, Platform, KeyboardAvoidingView, TouchableOpacity, FlatList, ActivityIndicator, Pressable } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { palette } from '@/theme'
import { ScaledSheet } from 'react-native-size-matters'
import useExam from './hooks/useExam'
import NotFoundExam from '@/components/NotFoundExam'
import ServerTimeLockBanner from '@/components/ServerTimeLockBanner'
import Loading from '@/components/Loading'
import HangOnDialog from './components/HangOnDialog'
import LiveResultDialog from './components/LiveResultDialog'
import ExamResult from '../ExamResult/views'
import { ScrollType } from './config/types'
import ExamQuestionGroup from './components/ExamQuestionGroup'
import { navigate } from '@/navigators/NavigationHelpers'
import { Routes } from '@/navigators/RouteName'
import FloatingActionButton from '@/components/Button/FloatingActionButton'
import { ConfirmDialog } from '@/components/ModalBase/ConfirmDialog'
import { ExamSessionType, ExamStatus } from '@/utils/enums'
import { retakeText } from '@/utils/retakeText'
import LastIcon from '@/assets/iconJSX/last'
import NextIcon from '@/assets/iconJSX/next'
import ArrowDown from '@/assets/iconJSX/arrowDown'
import ArrowRight from '@/assets/iconJSX/arrowRight'
import SelectAnswerSheet from './components/SelectAnswerSheet'
import InfoExamCode from './components/InfoExamCode'
import TextTooltip from '@/components/Tooltip/TextTooltip'
import { shouldShowAttemptNumber } from './config/attempt'
import { GuestSession } from '@/containers/GuestExam/utils/guestSession'

type Props = {
  examCode: string
  reqTime?: any
  /** Runs the exam on a guest token (see useExam). */
  guest?: GuestSession
  onGuestExamEnded?: () => void
  onGuestExit?: () => void
}

const DoExam = ({ examCode, reqTime, guest, onGuestExamEnded, onGuestExit }: Props) => {
  const {
    t,
    isGuest,
    exam,
    isEnding,
    endExam,
    openLeaveDialog,
    handleOpenLeaveDialog,
    handleCloseLeaveDialog,
    openUnsolvedLeaveDialog,
    handleOpenUnsolvedLeaveDialog,
    handleCloseUnsolvedLeaveDialog,
    handleSolveItLater,
    questionListMapped,
    questionList,
    remainTime,
    remainTimeString,
    questionStarList,
    handleNextStar,
    handlePrevStar,
    isNotFoundExam,
    openAnswerSheet,
    examSession,
    openInfoExamDialog,
    handleOpenInfoExamDialog,
    handleCloseInfoExamDialog,
    isAllQuestionsAnswered,
    handleOpenAnswerSheet,
    handleCloseAnswerSheet,
    questionRefs,
    scrollViewRef,
    handleOpenFinishConfirmDialog,
    handleCloseFinishConfirmDialog,
    openConfirmFinishDialog,
    scrollToQuestion,
    scrollToFirstUnansweredQuestion,
    currentQuestionId,
    openResultDialog,
    liveResultDialog,
    handleConfirmLeave,
    handleRestartExam,
    updateQuestionAnswer,
    updateQuestionStar,
    updateQuestionConfidence,
    isOpenConfirmDialog,
    handleCloseConfirmDialog,
    handleOpenConfirmDialog,
    handlePauseAndResumeExam,
    handleExamEnd,
    handleDetailExamResult,
    hasPendingAnswers,
    handleCloseLiveResultDialog,
    handleFinishExam,
    isLoadingWithoutOverlay,
    isLoadingQuestions,
    showResumeDialog,
    handleInteractionWhilePaused,
    handleConfirmResume,
    handleCancelResume,
    serverTimeLock
  } = useExam({ examCode, reqTime, guest, onGuestExamEnded, onGuestExit })

  const currentQuestion = useMemo(
    () => questionList.find((q) => q.id === currentQuestionId),
    [questionList, currentQuestionId]
  )

  const groupedQuestions = useMemo(() => {
    return questionListMapped.map((group) => ({
      ...group,
      questions: questionList.filter((q) => q.questionGroupId === group.id)
    }))
  }, [questionListMapped, questionList])

  const disabled = (exam?.isLate
    ? exam?.lateStatus === ExamStatus.Paused || exam.lateStatus === ExamStatus.Completed
    : exam?.status === ExamStatus.Paused || exam?.status === ExamStatus.Completed) || (remainTime !== undefined && remainTime <= 0);

  const renderQuestionGroup = useCallback(({ item }: { item: any }) => (
    <ExamQuestionGroup
      t={t}
      type={exam?.type}
      onOpenAnswerSheet={handleOpenAnswerSheet}
      data={item}
      questionRefs={questionRefs}
      isEnd={exam?.isLate ? exam?.lateStatus === ExamStatus.Completed : exam?.status === ExamStatus.Completed}
      status={exam?.isLate ? exam.lateStatus : exam?.status}
      currentQuestionId={currentQuestionId}
      disabled={disabled}
    />
  ), [
    t,
    exam?.type,
    exam?.isLate,
    exam?.lateStatus,
    exam?.status,
    handleOpenAnswerSheet,
    questionRefs,
    currentQuestionId
  ])

  const insets = useSafeAreaInsets()

  if (isNotFoundExam)
    return (
      <NotFoundExam
        title={t('the_exam_code_you_are_looking_for_was_not_found')}
        onGoBack={isGuest ? onGuestExit : undefined}
      />
    )

  return (
    <View style={styles.container}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={80}
      >
        <View style={styles.header}>
          <View style={styles.headerSideLeft}>
            <TouchableOpacity
              disabled={isLoadingQuestions}
              onPress={() => {
                if (isLoadingQuestions) return;
                if (exam?.isLate && !isAllQuestionsAnswered(questionList)) {
                  handleOpenUnsolvedLeaveDialog()
                } else {
                  handleOpenFinishConfirmDialog()
                }
              }}
              style={{ opacity: isLoadingQuestions ? 0.3 : 1 }}
            >
              <View style={{ transform: 'rotate(180deg)' }}>
                <ArrowRight width={24} height={24} color={palette.grey[300]} />
              </View>
            </TouchableOpacity>
          </View>
          <View style={styles.titleContainer}>
            <Text style={styles.title} numberOfLines={1} ellipsizeMode="tail">
              {!exam?.isLate ? t('live_exam_in_progress') : (examSession?.title || exam?.title || t('do_exam'))}
            </Text>
            <Text style={[styles.subtitle, { color: (remainTime || 0) < 10 ? palette.red[900] : palette.grey[400] }]}>
              {remainTimeString || 0}
            </Text>
            {((exam?.isLate ? exam?.lateStatus : exam?.status) === ExamStatus.Paused) && (
              <View style={styles.pausedBadge}>
                <Text style={styles.pausedText}>
                  {t('paused')}
                </Text>
              </View>
            )}
          </View>
          <View style={styles.headerSideRight}>
            <FloatingActionButton
              t={t}
              status={exam?.isLate ? exam?.lateStatus : exam?.status}
              onTogglePauseResume={exam?.isLate ? handlePauseAndResumeExam : undefined}
              // Guests keep pause/resume and "solve it later" on their own late attempt; restart is student-only.
              onOpenConfirmDialog={exam?.isLate && !isGuest ? handleOpenConfirmDialog : undefined}
              // A guest has no account to come back to: no "Solve it later".
              onSolveItLater={exam?.isLate && !isGuest && !isLoadingQuestions && !isAllQuestionsAnswered(questionList) ? handleOpenUnsolvedLeaveDialog : undefined}
              onEndExam={!isLoadingQuestions && isAllQuestionsAnswered(questionList) ? handleOpenFinishConfirmDialog : undefined}
              keys={{
                pause: 'pause_exam',
                resume: 'resume_exam',
                restart: 'restart_exam',
                solveItLater: 'solve_it_later',
                endExam: 'exam_end'
              }}
              ariaLabel="exam-actions"
            />
          </View>
        </View>
        <ServerTimeLockBanner {...serverTimeLock} />
        {questionStarList.length > 0 && (
          <View
            style={{
              paddingHorizontal: 20,
              paddingVertical: 14,
              zIndex: 1,
              backgroundColor: palette.grey[500]
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ color: '#FFF' }}>{t('view_starred_questions')}</Text>
              <View style={{ flexDirection: 'row', gap: 12 }}>
                <TouchableOpacity onPress={handleNextStar}>
                  <ArrowDown />
                </TouchableOpacity>
                <TouchableOpacity onPress={handlePrevStar}>
                  <View style={{ transform: 'rotate(180deg)' }}>
                    <ArrowDown />
                  </View>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        )}

        <View style={{ flex: 1, position: 'relative', overflow: 'hidden' }}>
          {exam?.isLate && exam?.lateStatus === ExamStatus.Paused && (
            <Pressable
              onPress={handleInteractionWhilePaused}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                zIndex: 100,
                backgroundColor: 'rgba(0,0,0,0.01)'
              }}
            />
          )}

          <FlatList
            style={{ flex: 1 }}
            ref={scrollViewRef}
            data={groupedQuestions}
          keyExtractor={(item) => `group-${item.id}`}
          ListHeaderComponent={
            <View
              style={{
                borderWidth: 1,
                borderColor: '#EAEAEA',
                backgroundColor: '#FBFBF9',
                borderRadius: 10,
                marginTop: 20,
                flexDirection: 'row',
                paddingHorizontal: 14,
                paddingVertical: 8,
                justifyContent: 'space-between',
                alignItems: 'center'
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flex: 1, marginRight: 8 }}>
                <Text style={{ fontSize: 14, fontWeight: '600', color: '#171719', flexShrink: 1 }} numberOfLines={1}>{examSession?.subject || exam?.subject}</Text>
                <View style={{ backgroundColor: palette.grey[300], paddingVertical: 7, width: 2 }} />
                <View style={{ flex: 1, justifyContent: 'center' }}>
                  <TextTooltip
                    text={exam?.title || ''}
                    numberOfLines={1}
                    textStyle={{ fontSize: 12, fontWeight: '500', color: '#222222' }}
                    containerStyle={{ flexShrink: 1 }}
                  />
                </View>
                {shouldShowAttemptNumber(exam?.totalStudentAttemptNumber) && (
                  <View
                    style={[
                      styles.attemptBadge,
                      {
                        backgroundColor: exam?.isSelected ? palette.main[100] : palette.red[100]
                      }
                    ]}
                  >
                    <Text
                      style={[
                        styles.attemptText,
                        {
                          color: exam?.isSelected ? palette.main[700] : palette.red[900]
                        }
                      ]}
                    >
                      {`#${exam?.totalStudentAttemptNumber || 1}`}
                    </Text>
                  </View>
                )}
              </View>
              <TouchableOpacity onPress={handleOpenInfoExamDialog}>
                <Text style={{ color: palette.grey[300] }}>{t('see_more')}</Text>
              </TouchableOpacity>
            </View>
          }
          contentContainerStyle={[
            styles.scrollContainer,
            { paddingBottom: exam?.isLate === false ? Math.max(insets.bottom + 250, 300) : Math.max(insets.bottom + 180, 220) }
          ]}
          renderItem={renderQuestionGroup}
          initialNumToRender={3}
          maxToRenderPerBatch={3}
          windowSize={5}
          removeClippedSubviews={true}
          ListEmptyComponent={
            isLoadingWithoutOverlay ? null : (
              <View style={{ paddingVertical: 60, alignItems: 'center', justifyContent: 'center' }}>
                <ActivityIndicator size="large" color={palette.main[600]} />
              </View>
            )
          }
        />
        </View>

        <View style={styles.footer}>
          <View
            style={{
              paddingTop: 18,
              paddingHorizontal: 20,
              paddingBottom: exam?.isLate !== false ? (Platform.OS === 'android' ? Math.max(insets.bottom + 40, 70) : Math.max(insets.bottom + 30, 60)) : 14,
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center'
            }}
          >
            <TouchableOpacity
              onPress={
                disabled
                  ? (exam?.isLate && exam?.lateStatus === ExamStatus.Paused ? handleInteractionWhilePaused : undefined)
                  : () => handleOpenAnswerSheet()
              }
              style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 }}
            >
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', flexShrink: 1 }}>
                <Text style={styles.timeLeft}>
                  {t('question_number', {
                    number: currentQuestion?.parentQuestionId
                      ? `${(currentQuestion.parentQuestionOrder || 0) + 1}-(${currentQuestion.questionOrder + 1})`
                      : (currentQuestion?.questionOrder || 0) + 1
                  })}{' '}
                </Text>
                <Text style={styles.totalTime}>{openAnswerSheet ? t('return_to_question') : t('answer_sheet')}</Text>
              </View>
              <View style={{ transform: [{ rotate: openAnswerSheet ? '0deg' : '180deg' }] }}>
                <ArrowDown color="#222222" />
              </View>
            </TouchableOpacity>
            <TouchableOpacity
              disabled={isLoadingQuestions}
              onPress={isLoadingQuestions ? undefined : handleOpenFinishConfirmDialog}
              style={{
                paddingHorizontal: 10,
                justifyContent: 'center',
                alignItems: 'center',
                opacity: isLoadingQuestions ? 0.3 : 1
              }}
            >
              <Text style={{ color: isLoadingQuestions ? palette.grey[400] : 'red', fontWeight: '500', fontSize: 14 }}>{t('end_exam')}</Text>
            </TouchableOpacity>
          </View>
          {exam?.isLate === false && (
            <View
              style={[
                styles.navRow,
                { paddingBottom: Platform.OS === 'android' ? Math.max(insets.bottom, 48) : Math.max(insets.bottom, 24) }
              ]}
            >
              <View style={{ flexDirection: 'row', gap: 12 }}>
                <TouchableOpacity
                  disabled={currentQuestion?.id === questionList[0]?.id}
                  style={[
                    styles.navButton,
                    currentQuestion?.id === questionList[0]?.id && { borderColor: palette.grey[300] }
                  ]}
                  onPress={disabled ? undefined : () => scrollToQuestion(ScrollType.FIRST)}
                >
                  <View style={{ transform: 'rotate(180deg)' }}>
                    <LastIcon color={currentQuestion?.id === questionList[0]?.id ? palette.grey[300] : '#222222'} />
                  </View>
                </TouchableOpacity>

                <TouchableOpacity
                  disabled={currentQuestion?.id === questionList[0]?.id}
                  style={[
                    styles.navButton,
                    currentQuestion?.id === questionList[0]?.id && { borderColor: palette.grey[300] }
                  ]}
                  onPress={disabled ? undefined : () => scrollToQuestion(ScrollType.PREV)}
                >
                  <View style={{ transform: 'rotate(180deg)', padding: 4 }}>
                    <NextIcon color={currentQuestion?.id === questionList[0]?.id ? palette.grey[300] : '#222222'} />
                  </View>
                  <Text
                    style={[
                      styles.actionTitle,
                      currentQuestion?.id === questionList[0]?.id && { color: palette.grey[300] }
                    ]}
                  >
                    {t('previous_question')}
                  </Text>
                </TouchableOpacity>
              </View>
              <View style={{ flexDirection: 'row', gap: 12 }}>
                <TouchableOpacity
                  disabled={currentQuestion?.id === questionList[questionList.length - 1]?.id}
                  style={[
                    styles.navButton,
                    currentQuestion?.id === questionList[questionList.length - 1]?.id && {
                      borderColor: palette.grey[300]
                    }
                  ]}
                  onPress={disabled ? undefined : () => scrollToQuestion(ScrollType.NEXT)}
                >
                  <Text
                    style={[
                      styles.actionTitle,
                      currentQuestion?.id === questionList[questionList.length - 1]?.id && { color: palette.grey[300] }
                    ]}
                  >
                    {t('next_question')}
                  </Text>
                  <View style={{ padding: 4 }}>
                    <NextIcon
                      color={
                        currentQuestion?.id === questionList[questionList.length - 1]?.id ? palette.grey[300] : '#222222'
                      }
                    />
                  </View>
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={currentQuestion?.id === questionList[questionList.length - 1]?.id}
                  style={[
                    styles.navButton,
                    currentQuestion?.id === questionList[questionList.length - 1]?.id && {
                      borderColor: palette.grey[300]
                    }
                  ]}
                  onPress={disabled ? undefined : () => scrollToQuestion(ScrollType.LAST)}
                >
                  <LastIcon
                    color={
                      currentQuestion?.id === questionList[questionList.length - 1]?.id ? palette.grey[300] : '#222222'
                    }
                  />
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>
      </KeyboardAvoidingView>

        {!isEnding && (
          <HangOnDialog
            title={t('notification')}
            content={t('waiting_for_all_students_to_complete_the_exam')}
            open={!!endExam && !!exam && !exam.isLate && !liveResultDialog}
          />
        )}

        {!exam && remainTime !== undefined && remainTime < 0 && liveResultDialog && <Loading isOverlay={false} />}
        <ConfirmDialog
          open={isOpenConfirmDialog}
          toggle={handleCloseConfirmDialog}
          text={retakeText(t, t('are_you_sure_you_want_to_restart_the_exam'), {
            isPopQuiz: exam?.examSessionType === ExamSessionType.PopQuiz,
            isInProgress: true
          })}
          onConfirm={() => {
            handleCloseConfirmDialog()
            handleRestartExam()
          }}
        />
        <ConfirmDialog
          open={openConfirmFinishDialog}
          title={t('exam_end')}
          toggle={handleCloseFinishConfirmDialog}
          text={
            isAllQuestionsAnswered(questionList)
              ? t('do_you_want_to_quit_your_exam')
              : t('there_are_still_unanswered_questions_do_you_want_to_end_the_exam')
          }
          okText={isAllQuestionsAnswered(questionList) ? t('confirm') : t('go_to_unanswered_question')}
          cancelText={t('cancel')}
          onConfirm={
            isAllQuestionsAnswered(questionList)
              ? handleFinishExam
              : () => {
                  handleCloseFinishConfirmDialog()
                  scrollToFirstUnansweredQuestion()
                }
          }
        />
        <ConfirmDialog
          open={openLeaveDialog}
          toggle={handleCloseLeaveDialog}
          text={
            isAllQuestionsAnswered(questionList)
              ? t('are_you_sure_you_want_to_leave')
              : t('there_are_still_unanswered_questions_do_you_want_to_end_the_exam')
          }
          okText={isAllQuestionsAnswered(questionList) ? t('confirm') : t('go_to_unanswered_question')}
          cancelText={t('cancel')}
          onConfirm={
            isAllQuestionsAnswered(questionList)
              ? handleConfirmLeave
              : () => {
                  handleCloseLeaveDialog()
                  scrollToFirstUnansweredQuestion()
                }
          }
        />
        <ConfirmDialog
          open={openUnsolvedLeaveDialog}
          toggle={handleCloseUnsolvedLeaveDialog}
          title={t('notification')}
          text={t('unsolved_questions_exit_warning')}
          okText={t('solve_it_later')}
          cancelText={t('cancel')}
          onConfirm={handleSolveItLater}
          onCancel={handleCloseUnsolvedLeaveDialog}
        />
        <ConfirmDialog
          open={showResumeDialog}
          toggle={handleCancelResume}
          text={t('do_you_want_to_continue_the_exam')}
          cancelText={t('cancel')}
          okText={t('confirm')}
          onConfirm={handleConfirmResume}
        />
        <InfoExamCode open={openInfoExamDialog} onClose={handleCloseInfoExamDialog} examSession={examSession} />
        {currentQuestion && openAnswerSheet && (
          <SelectAnswerSheet
            onFishedExam={() => {
              handleCloseAnswerSheet()
              if (exam?.isLate && !isAllQuestionsAnswered(questionList)) {
                handleOpenUnsolvedLeaveDialog()
              } else {
                handleOpenFinishConfirmDialog()
              }
            }}
            visible={openAnswerSheet}
            onClose={handleCloseAnswerSheet}
            scrollToQuestion={scrollToQuestion}
            updateQuestionStar={updateQuestionStar}
            updateQuestionConfidence={updateQuestionConfidence}
            updateQuestionAnswer={updateQuestionAnswer}
            questionList={questionList}
            currentQuestion={currentQuestion}
            disabled={disabled}
          />
        )}
        {!isGuest && liveResultDialog && (
          <LiveResultDialog
            open={liveResultDialog}
            examCode={examCode}
            studentExamSessionId={exam?.studentExamSessionId}
            hasPendingAnswers={hasPendingAnswers}
            onClose={() => {
              handleCloseLiveResultDialog()
              navigate(Routes.Auth.Home)
            }}
            handleExamEnd={handleExamEnd}
            handleDetailExamResult={handleDetailExamResult}
          />
        )}
        {!isGuest && openResultDialog && (
          <ExamResult
            onClose={handleExamEnd}
            examCode={examCode}
            examSessionId={exam?.id}
            studentExamSessionId={exam?.studentExamSessionId}
          />
        )}
    </View>
  )
}

const styles = ScaledSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFF',
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: '12@ms',
    alignItems: 'center',
    paddingHorizontal: '20@ms',
    borderBottomWidth: '1@ms',
    borderColor: palette.grey[100],
    zIndex: 10,
    backgroundColor: '#FFF',
    minHeight: '56@ms',
  },
  headerSideLeft: {
    minWidth: '40@ms',
    justifyContent: 'center',
    alignItems: 'flex-start',
    zIndex: 10,
  },
  headerSideRight: {
    minWidth: '40@ms',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: '8@ms',
    zIndex: 10,
  },
  titleContainer: {
    flex: 1,
    marginHorizontal: '8@ms',
    gap: '3@ms',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pausedBadge: {
    backgroundColor: '#FF9800',
    paddingHorizontal: '8@ms',
    paddingVertical: '2@ms',
    borderRadius: '10@ms',
    alignSelf: 'center',
    marginTop: '2@ms',
  },
  pausedText: {
    color: '#FFFFFF',
    fontSize: '11@ms',
    lineHeight: '14@ms',
    fontWeight: '600',
  },
  attemptBadge: {
    paddingHorizontal: '8@ms',
    paddingVertical: '4@ms',
    borderRadius: '20@ms'
  },
  attemptText: {
    fontSize: '11@ms',
    fontWeight: '600'
  },
  title: {
    fontSize: '15@ms',
    lineHeight: '20@ms',
    color: '#222222',
    fontWeight: '600',
    textAlign: 'center'
  },
  subtitle: {
    fontSize: '13@ms',
    lineHeight: '17@ms',
    fontWeight: '500',
    textAlign: 'center',
    color: palette.grey[400]
  },
  scrollContainer: {
    paddingHorizontal: '24@ms',
    paddingBottom: '200@ms',
    gap: '24@ms'
  },
  footer: {
    borderTopRightRadius: '12@ms',
    borderTopLeftRadius: '12@ms',
    borderColor: '#eee',
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#FFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: '-6@ms' },
    shadowOpacity: 0.1,
    shadowRadius: '14@ms',
    elevation: 100,
    zIndex: 9999
  },
  timeContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: '8@ms'
  },
  timeLeft: {
    color: '#222222',
    fontWeight: '600',
    fontSize: '16@ms'
  },
  totalTime: {
    color: '#222222',
    fontSize: '16@ms',
    fontWeight: '600'
  },
  navRow: {
    paddingVertical: '10@ms',
    paddingHorizontal: '20@ms',
    flexDirection: 'row',
    paddingBottom: '16@ms',
    gap: '8@ms',
    justifyContent: 'space-between'
  },
  actionTitle: {
    fontSize: '14@ms',
    lineHeight: '22@ms',
    color: '#222222',
    fontWeight: '500'
  },
  navButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: '6@ms',
    paddingVertical: '7@ms',
    paddingHorizontal: '12@ms',
    borderRadius: '26@ms',
    borderWidth: '1@ms',
    borderColor: '#222222'
  }
})

export default DoExam
