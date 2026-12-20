import React, { useMemo, useCallback } from 'react'
import { View, Text, Platform, KeyboardAvoidingView, TouchableOpacity, FlatList, ActivityIndicator, Pressable } from 'react-native'
import { palette } from '@/theme'
import { ScaledSheet } from 'react-native-size-matters'
import NotFoundExam from '@/components/NotFoundExam'
import ServerTimeLockBanner from '@/components/ServerTimeLockBanner'
import useTextbook from './hooks/useTextbook'
import { ScrollType } from './config/types'
import TextbookQuestionGroup from './components/TextbookQuestionGroup'
import FloatingActionButton from '@/components/Button/FloatingActionButton'
import RestartPageDialog from '../Textbook/components/Dialog/RestartPageDialog'
import { ConfirmDialog } from '@/components/ModalBase/ConfirmDialog'
import { isAllQuestionsAnswered } from './config/helpers'
import useAlarmTextbook from './hooks/useAlarmTextbook'
import useDrawer from './hooks/useDrawer'
import { ExamStatus } from '@/utils/enums'
import LastIcon from '@/assets/iconJSX/last'
import NextIcon from '@/assets/iconJSX/next'
import ArrowDown from '@/assets/iconJSX/arrowDown'
import ArrowRight from '@/assets/iconJSX/arrowRight'
import TimerDropDown from '@/layouts/components/TimerDropDown'
import SelectAnswerSheet from './components/SelectAnswerSheet'
import MuteIcon from '@/assets/iconJSX/mute'
import { Ionicons } from '@expo/vector-icons'
import AudioGuideModal from '@/layouts/components/AudioGuideModal'
import TextbookDrawer from '../Textbook/components/Dialog/TextbookDrawer'
import { navigate } from '@/navigators/NavigationHelpers'
import { Routes } from '@/navigators/RouteName'

type Props = {
  textbookId: string
  page?: string
  reqTime?: string
  restart?: boolean
  questionId?: number
  redirectTopPage?: boolean
}

const DoTextbook = ({ textbookId, page, reqTime, restart, questionId, redirectTopPage }: Props) => {
  const handleCloseAudioGuideRef = React.useRef<(() => void) | undefined>(undefined)
  const { isOpenDialog, handleCloseDialog, handleOpenDialog } = useDrawer()

  const handleOpenDrawer = useCallback(() => {
    handleOpenDialog()
    handleCloseAudioGuideRef.current?.()
  }, [handleOpenDialog])

  const {
    t,
    isLoadingWithoutOverlay,
    textbook,
    questionRefs,
    questionList,
    questionGroupList,
    scrollViewRef,
    isNotFoundTextbook,
    updateQuestionAnswer,
    updateQuestionStar,
    updateQuestionConfidence,
    formattedTime,
    remainTime,
    remainTimeString,
    totalTasks,
    speaker,
    openExpiredQuestionDialog,
    handleCloseExpiredQuestionDialog,
    handleOpenExpiredQuestionDialog,
    disabledSpeaker,
    openTimerDialog,
    handleOpenAnswerSheet,
    handleTimerDialogToggle,
    alarmClockProps,
    audioGuideModalProps,
    isAlarmRunning,
    isTimerRunning,
    studyTimerProps,
    openTextbookResultDialog,
    handleCloseTextbookResultDialog,
    handleOpenTextbookResultDialog,
    timeUpdateDialogProps,
    handleToggleSpeaker,
    handleStartSelectedSubjectAlarm,
    currentQuestionId,
    startPageOptions,
    scrollToQuestion,
    scrollToFirstUnansweredQuestion,
    completedTasks,
    openAnswerSheet,
    questionStarList,
    handleNextStar,
    handlePrevStar,
    openLeaveDialog,
    handleCloseLeaveDialog,
    handleOpenLeaveDialog,
    handleCloseAnswerSheet,
    onFinishedTextbook,
    isOpenConfirmDialog,
    handleRestartTextbook,
    handleCloseConfirmDialog,
    handleOpenConfirmDialog,
    openRestartTextbookDialog,
    handleCloseRestartTextbookDialog,
    navigateToPageRange,
    handleOpenRestartTextbookDialog,
    handlePauseAndResumeTextbook,
    isLoadingQuestions,
    isMockTimeOut,
    isPaused,
    isLocalPaused,
    showResumeDialog,
    handleInteractionWhilePaused,
    handleConfirmResume,
    handleCancelResume,
    serverTimeLock
  } = useTextbook({
    textbookId,
    page,
    reqTime,
    handleOpenDrawer,
    restart,
    questionId,
    redirectTopPage
  })

  const { isOpenAudioGuide, handleOpenAudioGuide, handleCloseAudioGuide, handleStartTextbook } = useAlarmTextbook({
    onStartAudio: handleStartSelectedSubjectAlarm,
    handleCloseDialog,
  })
  handleCloseAudioGuideRef.current = handleCloseAudioGuide
  const disabled = textbook?.status === ExamStatus.Completed || isPaused || (remainTime !== undefined && remainTime <= 0)

  const currentQuestion = useMemo(
    () => questionList.find((q) => q.id === currentQuestionId),
    [questionList, currentQuestionId]
  )

  const groupedQuestions = useMemo(() => {
    return questionGroupList.map((group) => ({
      ...group,
      questions: questionList.filter((q) => q.questionGroupId === group.id)
    }))
  }, [questionGroupList, questionList])

  const initialGroupIndex = useMemo(() => {
    if (!currentQuestionId || !questionList.length || !groupedQuestions.length) return undefined;
    const currentQ = questionList.find((q) => q.id === currentQuestionId);
    if (!currentQ) return undefined;
    const idx = groupedQuestions.findIndex((g) => g.id === currentQ.questionGroupId);
    return idx > 0 ? idx : undefined;
  }, [currentQuestionId, questionList, groupedQuestions]);

  const renderQuestionGroup = useCallback(({ item }: { item: any }) => (
    <TextbookQuestionGroup
      t={t}
      data={item}
      questionRefs={questionRefs}
      type={textbook?.type}
      handleOpenExpiredQuestionDialog={handleOpenExpiredQuestionDialog}
      currentQuestionId={currentQuestionId}
      onOpenAnswerSheet={handleOpenAnswerSheet}
      isEnd={textbook?.status === ExamStatus.Completed || isMockTimeOut}
      isMock={textbook?.isMock}
      status={textbook?.isMock ? textbook?.status : isLocalPaused ? ExamStatus.Paused : textbook?.status}
      subjectType={textbook?.type}
      disabled={disabled}
    />
  ), [
    t,
    questionRefs,
    textbook?.type,
    textbook?.status,
    textbook?.isMock,
    isLocalPaused,
    handleOpenExpiredQuestionDialog,
    currentQuestionId,
    handleOpenAnswerSheet,
    isMockTimeOut,
    disabled
  ]);

  if (isNotFoundTextbook) {
    return <NotFoundExam title={t('textbook_not_found')} />
  }

  const audioTextbookProp = !textbook
    ? undefined
    : {
      ...textbook,
      createdAt: '',
      coverImage: '',
      limitedTimeInMinutes: 0,
      totalUses: 0
    }

  const handleStartTextbookFromGuideModal = (enable: boolean) => {
    if (!audioTextbookProp) return
    handleStartTextbook(enable, audioTextbookProp)
  }

  return (
    <View style={styles.container}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={100}
      >
        <View style={styles.header}>
          <View style={styles.headerSideLeft}>
            <TouchableOpacity
              disabled={isLoadingQuestions}
              onPress={isLoadingQuestions ? undefined : handleOpenLeaveDialog}
              style={{ opacity: isLoadingQuestions ? 0.3 : 1 }}
            >
              <View style={{ transform: 'rotate(180deg)' }}>
                <ArrowRight width={24} height={24} color={palette.grey[300]} />
              </View>
            </TouchableOpacity>
          </View>
          <View style={styles.titleContainer}>
            <Text style={[styles.subtitle, { color: isMockTimeOut ? palette.red[900] : (remainTime || 0) < 10 && textbook?.isMock ? palette.red[900] : palette.grey[400] }]}>
              {!textbook?.isMock ? formattedTime : isMockTimeOut ? t('completed') : remainTimeString}
            </Text>
            {!textbook?.isMock && (
              <View style={styles.timeContainer}>
                <Text style={styles.timeLeft}>
                  {completedTasks}/{totalTasks}
                </Text>
                <Text style={styles.totalTime}>
                  {totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0}%
                </Text>
              </View>
            )}
            {(isPaused && !isMockTimeOut) && (
              <View style={styles.pausedBadge}>
                <Text style={styles.pausedText}>
                  {t('paused')}
                </Text>
              </View>
            )}
          </View>
          <View style={styles.headerSideRight}>
            {(isTimerRunning || isAlarmRunning) && (
              <TouchableOpacity onPress={() => handleToggleSpeaker()}>
                {speaker ? <Ionicons name="volume-high" size={24} color={palette.grey[500]} /> : <MuteIcon />}
              </TouchableOpacity>
            )}
            <TimerDropDown
              speaker={speaker}
              isTextbook
              disabledSpeaker={disabledSpeaker}
              openTimerDialog={openTimerDialog}
              alarmClockProps={alarmClockProps}
              audioGuideModalProps={audioGuideModalProps}
              isAlarmRunning={isAlarmRunning}
              isTimerRunning={isTimerRunning}
              studyTimerProps={studyTimerProps}
              timeUpdateDialogProps={timeUpdateDialogProps}
              onToggleSpeaker={handleToggleSpeaker}
              onToggleTimerDialog={handleTimerDialogToggle}
            />
            <FloatingActionButton
              t={t}
              isOnlyRestart={isMockTimeOut}
              status={
                textbook?.isMock
                  ? textbook?.status
                  : isLocalPaused
                  ? ExamStatus.Paused
                  : textbook?.status
              }
              onTogglePauseResume={handlePauseAndResumeTextbook}
              onOpenConfirmDialog={textbook?.isMock ? handleOpenConfirmDialog : handleOpenRestartTextbookDialog}
              keys={{
                pause: 'pause_textbook',
                resume: 'resume_textbook',
                restart: 'restart_textbook'
              }}
              ariaLabel="textbook-actions"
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
          {isLocalPaused && !textbook?.isMock && (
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
            removeClippedSubviews={true}
            data={groupedQuestions}
            keyExtractor={(item) => `group-${item.id}`}
            ref={scrollViewRef}
            initialNumToRender={groupedQuestions.length || 50}
            maxToRenderPerBatch={50}
            windowSize={51}
            renderItem={renderQuestionGroup}
            ListEmptyComponent={
              isLoadingWithoutOverlay ? null : (
                <View style={{ paddingVertical: 60, alignItems: 'center', justifyContent: 'center' }}>
                  <ActivityIndicator size="large" color={palette.main[600]} />
                </View>
              )
            }
            ListFooterComponent={<View style={{ height: 300 }} />}
            onScrollToIndexFailed={(info) => {
              const offset = info.index * 400;
              scrollViewRef.current?.scrollToOffset({ offset, animated: true });
            }}
            contentContainerStyle={styles.scrollContainer}
            showsVerticalScrollIndicator={false}
          />
        </View>
      </KeyboardAvoidingView>

        <View style={styles.footer}>
          <View style={styles.footerTop}>
            <TouchableOpacity
              onPress={
                disabled
                  ? (textbook?.status === ExamStatus.Completed || isMockTimeOut)
                    ? handleOpenExpiredQuestionDialog
                    : undefined
                  : () => handleOpenAnswerSheet()
              }
              style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text style={styles.timeLeft}>
                  {t('number_question', {
                    number: currentQuestion?.parentQuestionId
                      ? `${(currentQuestion.parentQuestionOrder || 0) + 1}-(${currentQuestion.questionOrder + 1})`
                      : (currentQuestion?.questionOrder || 0) + 1
                  })}{' '}
                </Text>
                <Text style={styles.totalTime}>{t('return_to_question')}</Text>
              </View>
              <View style={{ transform: 'rotate(180deg)' }}>
                <ArrowDown color="#222222" />
              </View>
            </TouchableOpacity>
            <TouchableOpacity
              disabled={isLoadingQuestions}
              onPress={isLoadingQuestions ? undefined : handleOpenLeaveDialog}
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
          <View style={styles.navRow}>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <TouchableOpacity
                disabled={currentQuestion?.id === questionList[0]?.id}
                style={[
                  styles.navButton,
                  currentQuestion?.id === questionList[0]?.id && { borderColor: palette.grey[300] }
                ]}
                onPress={disabled
                  ? (textbook?.status === ExamStatus.Completed || isMockTimeOut)
                    ? handleOpenExpiredQuestionDialog
                    : undefined
                  : () => scrollToQuestion(ScrollType.FIRST)}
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
                onPress={disabled
                  ? (textbook?.status === ExamStatus.Completed || isMockTimeOut)
                    ? handleOpenExpiredQuestionDialog
                    : undefined
                  : () => scrollToQuestion(ScrollType.PREV)}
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
                onPress={disabled
                  ? (textbook?.status === ExamStatus.Completed || isMockTimeOut)
                    ? handleOpenExpiredQuestionDialog
                    : undefined
                  : () => scrollToQuestion(ScrollType.NEXT)}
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
                onPress={disabled
                  ? (textbook?.status === ExamStatus.Completed || isMockTimeOut)
                    ? handleOpenExpiredQuestionDialog
                    : undefined
                  : () => scrollToQuestion(ScrollType.LAST)}
              >
                <LastIcon
                  color={
                    currentQuestion?.id === questionList[questionList.length - 1]?.id ? palette.grey[300] : '#222222'
                  }
                />
              </TouchableOpacity>
            </View>
          </View>
        </View>

        <RestartPageDialog
          title={t('restart')}
          options={startPageOptions}
          t={t}
          onClose={handleCloseRestartTextbookDialog}
          open={openRestartTextbookDialog}
          onSubmit={handleOpenConfirmDialog}
        />
        <ConfirmDialog
          open={isOpenConfirmDialog}
          toggle={handleCloseConfirmDialog}
          text={t('are_you_sure_you_want_to_restart_the_textbook')}
          onConfirm={() => {
            if (textbook?.isMock) {
              handleCloseConfirmDialog()
              handleOpenAudioGuide()
            } else handleRestartTextbook()
          }}
        />
        {openTextbookResultDialog && (
          <TextbookDrawer
            isOpen={openTextbookResultDialog}
            onOpenAudioGuide={(startPage) => {
              if (startPage) {
                navigateToPageRange(startPage);
                handleCloseTextbookResultDialog();
              } else {
                audioGuideModalProps.onStart(true);
              }
            }}
            onClose={() => {
              navigate(Routes.Auth.Textbook)
              handleCloseTextbookResultDialog()
            }}
            textbookId={+textbookId}
          />
        )}
        <ConfirmDialog
          open={openLeaveDialog}
          title={textbook?.isMock ? t('exam_end') : undefined}
          toggle={handleCloseLeaveDialog}
          text={
            textbook?.isMock && !isAllQuestionsAnswered(questionList)
              ? t('there_are_still_unanswered_questions_do_you_want_to_end_the_exam')
              : textbook?.isMock
              ? t('do_you_want_to_quit_your_exam')
              : t('are_you_sure_you_want_to_leave')
          }
          okText={
            textbook?.isMock && !isAllQuestionsAnswered(questionList)
              ? t('go_to_unanswered_question')
              : t('confirm')
          }
          cancelText={t('cancel')}
          onConfirm={
            textbook?.isMock && !isAllQuestionsAnswered(questionList)
              ? () => {
                  handleCloseLeaveDialog()
                  scrollToFirstUnansweredQuestion()
                }
              : onFinishedTextbook
          }
        />
        <ConfirmDialog
          open={openExpiredQuestionDialog}
          toggle={handleCloseExpiredQuestionDialog}
          onCancel={() => navigate(Routes.Auth.Textbook)}
          text={t('expired_question_prompt')}
          onConfirm={handleOpenTextbookResultDialog}
        />
        {currentQuestion && openAnswerSheet && (
          <SelectAnswerSheet
            onFishedExam={handleOpenLeaveDialog}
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
        {audioTextbookProp && (
          <AudioGuideModal
            open={isOpenAudioGuide}
            audioUrls={audioTextbookProp.subject?.audioUrls ?? []}
            onClose={handleCloseAudioGuide}
            onStart={handleStartTextbookFromGuideModal}
          />
        )}
        {audioGuideModalProps.open && (
          <AudioGuideModal
            open={audioGuideModalProps.open}
            audioUrls={audioGuideModalProps.audioUrls}
            onClose={audioGuideModalProps.onClose}
            onStart={audioGuideModalProps.onStart}
          />
        )}
        <ConfirmDialog
          open={showResumeDialog}
          toggle={handleCancelResume}
          text={t('do_you_want_to_continue_the_exam')}
          cancelText={t('cancel')}
          okText={t('confirm')}
          onConfirm={handleConfirmResume}
        />
    </View>
  )
}

const styles = ScaledSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFF',
    overflow: 'hidden'
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: '12@ms',
    alignItems: 'center',
    paddingHorizontal: '20@ms',
    borderBottomWidth: '1@ms',
    zIndex: 10,
    borderColor: palette.grey[100],
    backgroundColor: '#FFF',
    minHeight: '56@ms',
    elevation: '5@ms'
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
  title: {
    fontSize: '16@ms',
    color: '#222222',
    fontWeight: '600'
  },
  subtitle: {
    fontSize: '14@ms',
    lineHeight: '18@ms',
    fontWeight: '500',
    color: palette.grey[400],
    textAlign: 'center',
  },
  currentQuestion: {
    fontWeight: 'bold',
    fontSize: '14@ms',
    color: palette.grey[900]
  },
  scrollContainer: {
    marginTop: '20@ms',
    paddingHorizontal: '24@ms',
    paddingBottom: '200@ms',
    gap: '24@ms'
  },
  footer: {
    borderTopRightRadius: '12@ms',
    borderTopLeftRadius: '12@ms',
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    gap: '20@ms',
    backgroundColor: '#FFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: '-6@ms' },
    shadowOpacity: 0.1,
    shadowRadius: '14@ms',
    elevation: '10@ms',
    zIndex: 20
  },
  footerTop: {
    paddingVertical: '14@ms',
    paddingHorizontal: '20@ms',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center'
  },
  finishText: {
    color: '#222222',
    fontWeight: '500',
    fontSize: '14@ms'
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
    paddingVertical: '12@ms',
    paddingHorizontal: '20@ms',
    paddingBottom: '54@ms',
    gap: '8@ms',
    flexDirection: 'row',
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
    paddingVertical: '7@ms',
    paddingHorizontal: '12@ms',
    borderRadius: '26@ms',
    borderWidth: '1@ms',
    borderColor: '#222222'
  }
})

export default DoTextbook
