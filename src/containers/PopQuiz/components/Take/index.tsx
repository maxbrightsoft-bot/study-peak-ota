import React, { useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, SafeAreaView, ScrollView, ActivityIndicator, KeyboardAvoidingView, Platform, BackHandler } from 'react-native';
import { palette } from '@/theme';
import { Ionicons } from '@expo/vector-icons';
import { ScaledSheet } from 'react-native-size-matters';
import { Routes } from '@/navigators/RouteName';

import { answerRefusedMessage, isInvalidAnswerRequest, toast, checkIsPureParent} from '@/utils/helpers';
import { ExamStatus, QuestionAnswerType } from '@/utils/enums';
import MathRichInput from '@/components/Input/MathRichInput';
import { isBlankTextAnswer } from '@/utils/helpers/html';
import usePopQuizTake from './hooks/usePopQuizTake';
import { blocksNextOnBlankBox, hasBlankTextBox, nonBlankTextAnswers, popQuizChoiceMode, removeTextBox } from './popQuizSheet';
import { navigate } from '@/navigators/NavigationHelpers';
import { ConfirmDialog } from '@/components/ModalBase/ConfirmDialog';
import { navigateToPopQuizList } from '../../helpers';

const PopQuizTake = () => {
  const {
    t,
    quizId,
    code,
    studentExamSessionId,
    loading,
    nextLoading,
    questions,
    currentQuestionIndex,
    answers,
    textAnswers,
    elapsedTime,
    formatTime,
    changeSelected,
    changeTextual,
    getTextAnswers,
    sendCurrent,
    resyncWithServer,
    finishQuiz,
    trackVisit,
    isAway,
    setNextLoading,
    setCurrentQuestionIndex,
    setQuestions,
    setSessionStartTime,
    setInitialRunningTime,
    setStudentExamSessionId,
    rowVersion,
    setRowVersion,
    user,
    quizInfo,
    isEditingMode,
    setIsEditingMode,
    editAnswers,
    setEditAnswers,
    editTextAnswers,
    setEditTextAnswers,
    saveLoading,
    handleSaveAnswers,
  } = usePopQuizTake();

  const [isOpenConfirmExit, setIsOpenConfirmExit] = useState(false);
  /** Bumped when a box is removed, so the editors remount with the remaining boxes' content. */
  const [boxEpoch, setBoxEpoch] = useState(0);
  /** The question whose blank boxes are marked red: set when Next was refused for a blank box. */
  const [markedQuestionId, setMarkedQuestionId] = useState<number>();

  useEffect(() => {
    const onBackPress = () => {
      setIsOpenConfirmExit(true);
      return true;
    };
    const subscription = BackHandler.addEventListener('hardwareBackPress', onBackPress);
    return () => subscription.remove();
  }, []);

  if (loading) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator size="large" color={palette.main[500]} />
      </View>
    );
  }

  if (questions.length === 0) {
    return (
      <View style={[styles.container, styles.center]}>
        <Text style={styles.errorText}>{t('no_questions_found')}</Text>
        <TouchableOpacity onPress={navigateToPopQuizList} style={styles.backBtn}>
          <Text style={styles.backBtnText}>{t('go_back')}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const currentQuestion = questions[currentQuestionIndex];
  const selectedOptions = answers[currentQuestion.id] || [];

  const choiceMode = popQuizChoiceMode(currentQuestion?.questionAnswerType);
  const isShortAnswer = choiceMode === 'text';
  const isMultiple = choiceMode === 'multiple';
  const isSingleChoice = choiceMode === 'single';

  const optionCount = currentQuestion.answerCount || currentQuestion.numberOfAnswers || 5;
  const options = Array.from({ length: optionCount }, (_, i) => i + 1);

  const progressPercent = questions.length > 0 ? ((currentQuestionIndex + 1) / questions.length) * 100 : 0;

  const getHeaderTag = () => {
    if (isShortAnswer) return t('shortanswer') || 'Câu trả lời ngắn';
    if (isMultiple) return t('multiplechoice') || 'Chọn nhiều đáp án';
    return t('singlechoice') || 'Chọn 1 đáp án';
  };

  const getHeaderSubtitle = () => {
    if (isShortAnswer) return t('enter_answer') || 'Nhập câu trả lời';
    if (isMultiple) return t('select_multiple_answers') || 'Chọn tất cả đáp án đúng';
    return t('select_one_answer') || 'Chọn 1 đáp án đúng';
  };

  const isPreviewMode = !code && !!quizId;

  const shownTextAnswers: string[] =
    textAnswers[currentQuestion.id] ||
    Array.from({ length: currentQuestion.numberOfAnswers || currentQuestion.correctTextualAnswers?.length || 1 }, () => '');

  const handleSelectOption = (opt: number) => {
    changeSelected(currentQuestion, currentList => {
      // Single Choice — replace
      if (!isMultiple) return [opt];
      if (currentList.includes(opt)) return currentList.filter(o => o !== opt);
      const kept = currentList.length + 1 >= optionCount ? currentList.slice(1) : currentList;
      return [...kept, opt].sort((a, b) => a - b);
    });
  };

  const handleTextAnswerChange = (text: string, idx: number) => {
    changeTextual(currentQuestion, current => {
      const currentList = [...current];
      currentList[idx] = text;
      return currentList;
    });
  };

  const handleNext = async () => {
    if (!currentQuestion) return;

    const latestTextAnswers = getTextAnswers(currentQuestion.id) ?? shownTextAnswers;
    if (blocksNextOnBlankBox(isPreviewMode, isShortAnswer, latestTextAnswers)) {
      setMarkedQuestionId(currentQuestion.id);
      toast.error(t('fill_or_delete_empty_box'));
      return;
    }

    if (code) {
      const isSameVisit = trackVisit();
      const isLastQuestion = currentQuestionIndex === questions.length - 1;
      try {
        setNextLoading(true);
        const { res, sheet, isQuizEnded } = await sendCurrent(currentQuestion);
        if (!isSameVisit()) {
          // The student tapped Finish, then left. Not after a reopening or a restart: that would finish the new attempt.
          if (isLastQuestion && !isQuizEnded && res.data?.status !== 0 && isAway())
            await finishQuiz();
          return;
        }
        if (res.data?.data?.rowVersion) {
          setRowVersion(res.data.data.rowVersion);
        }

        if (res.data?.status === 0) {
          const message = res.data?.message || '';
          if (isInvalidAnswerRequest(message)) {
            // The app's saved answers and times are stale: take the server's, keep the screen, the next tap sends again.
            await resyncWithServer();
            if (!isSameVisit()) return;
            toast.error(answerRefusedMessage(t, message));
            return;
          }
          throw new Error(message || 'API Validation Error');
        }

        // Update local questions state with the new durations and answer times so future submissions have correct base values
        setQuestions((prev: any[]) => prev.map(q => {
          const sent = sheet.questions.find(item => item.id === q.id);
          return sent
            ? { ...q, ...sent, isUnsent: false, answerTime: sent.answerTime > 0 ? new Date(sent.answerTime).toISOString() : undefined }
            : q;
        }));

        // Lock in the new running time
        setInitialRunningTime(sheet.runningTime);
        setSessionStartTime(sheet.lastAnswerTime);

        if (isQuizEnded) {
          navigate(Routes.Auth.PopQuizResult, { quizId, code, studentExamSessionId, refreshAt: Date.now() });
        } else if (isLastQuestion) {
          const finished = await finishQuiz();
          if (!isSameVisit()) return;
          // The student stays and can tap Finish again.
          if (!finished) {
            toast.error(t('failed_to_save_answer'));
            return;
          }
          if (finished.studentExamSessionId) setStudentExamSessionId(finished.studentExamSessionId);
          navigate(Routes.Auth.PopQuizResult, { code, studentExamSessionId: finished.studentExamSessionId });
        } else {
          setCurrentQuestionIndex(prev => prev + 1);
        }

      } catch (err: any) {
        if (!isSameVisit()) return;
        console.error('Failed to submit answer', err?.response?.data || err);
        const errMsg =
          err?.response?.data?.detail || err?.response?.data?.message || err?.message || t('failed_to_save_answer') || '답변 저장에 실패했습니다';
        
        if (err?.response?.status === 420 || (err?.response?.status === 400 && String(errMsg).toLowerCase().includes('finish'))) {
          // toast.info(t('exam_has_been_finished_by_teacher'));
          navigate(Routes.Auth.PopQuizResult, { quizId, code, studentExamSessionId, refreshAt: Date.now() });
        } else {
          toast.error(err?.code === 'ECONNABORTED' ? t('failed_to_save_answer') : answerRefusedMessage(t, String(errMsg)));
        }
      } finally {
        if (isSameVisit()) setNextLoading(false);
      }
    } else if (quizId) {
      // Preview mode
      if (currentQuestionIndex === questions.length - 1) {
        toast.success(t('preview_finished') || '팝퀴즈 미리보기를 완료했습니다!');
        navigateToPopQuizList();
      } else {
        setCurrentQuestionIndex(prev => prev + 1);
      }
    }
  };

  const isPopQuizCompleted =
    quizInfo?.popQuizStatus === ExamStatus.Completed ||
    quizInfo?.popQuizStatus === 'Completed' ||
    quizInfo?.status === ExamStatus.Completed ||
    quizInfo?.status === 'Completed';

  // change-correct-answer is refused to a pure Parent (403).
  const isCreator = !isPopQuizCompleted && quizInfo && !checkIsPureParent() &&
    (quizInfo.createdById === user?.superId || quizInfo.createdBy?.id === user?.superId || quizInfo.createdBy?.superId === user?.superId);

  const canProceed = isPreviewMode || (isShortAnswer
    ? nonBlankTextAnswers(textAnswers[currentQuestion.id] || []).length > 0
    : selectedOptions.length > 0);

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <SafeAreaView style={{ backgroundColor: palette.main[500] }} />

      {/* ── Header ── */}
      <View style={styles.header}>
        <View style={styles.headerTop}>
          <TouchableOpacity onPress={() => setIsOpenConfirmExit(true)} style={styles.closeButton}>
            <Ionicons name="close" size={24} color="#FFF" />
          </TouchableOpacity>
          <View style={styles.progressBarBg}>
            <View style={[styles.progressBarFill, { width: `${progressPercent}%` }]} />
          </View>
          <Text style={styles.progressText}>{currentQuestionIndex + 1}/{questions.length}</Text>
        </View>
        <View style={styles.headerTagRow}>
          <Text style={styles.headerTag}>{getHeaderTag()}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            {!!isCreator && (
              <TouchableOpacity
                onPress={() => setIsEditingMode(!isEditingMode)}
                style={styles.editModeToggleBtn}
                activeOpacity={0.7}
              >
                <Ionicons name={isEditingMode ? "close-circle" : "create-outline"} size={14} color="#FFF" style={{ marginRight: 4 }} />
                <Text style={styles.editModeToggleText}>
                  {isEditingMode ? t('cancel_edit') : t('edit_answer')}
                </Text>
              </TouchableOpacity>
            )}
            {!!code && (
              <View style={styles.timerBadge}>
                <Ionicons name="time-outline" size={14} color="#FFF" style={{ marginRight: 4 }} />
                <Text style={styles.timerText}>{formatTime(elapsedTime)}</Text>
              </View>
            )}
          </View>
        </View>
        <Text style={styles.headerTitle}>{t('question') || '질문'} {currentQuestionIndex + 1}</Text>
        <Text style={styles.headerSubtitle}>{getHeaderSubtitle()}</Text>
      </View>

      <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
        {isEditingMode ? (
          isShortAnswer ? (
            /* ── Short Answer Edit Mode ── */
            <View style={styles.answersContainer}>
              {editTextAnswers.map((ans, idx) => (
                <View key={`edit-${currentQuestion.id}-${idx}`} style={styles.answerItem}>
                  <Text style={styles.answerLabel}>
                    {t('enter_correct_answers')} {idx + 1}
                  </Text>
                  <View style={styles.answerInputContainer}>
                    <MathRichInput
                      key={`edit-math-input-${currentQuestion.id}-${idx}`}
                      style={styles.mathInput}
                      initialValue={ans}
                      onChange={(text) => {
                        setEditTextAnswers(prev => {
                          const currentList = [...prev];
                          currentList[idx] = text;
                          return currentList;
                        });
                      }}
                    />
                  </View>
                </View>
              ))}

              <TouchableOpacity
                style={styles.addTextAnswerBtn}
                onPress={() => setEditTextAnswers(prev => [...prev, ''])}
              >
                <Ionicons name="add" size={14} color={palette.main[500]} />
                <Text style={styles.addTextAnswerBtnText}>{t('add_answer_field')}</Text>
              </TouchableOpacity>
              {editTextAnswers.length > 1 && (
                <TouchableOpacity
                  style={[styles.addTextAnswerBtn, { borderColor: '#EF4444', marginTop: 8 }]}
                  onPress={() => setEditTextAnswers(prev => prev.slice(0, -1))}
                >
                  <Ionicons name="trash-outline" size={14} color="#EF4444" />
                  <Text style={[styles.addTextAnswerBtnText, { color: '#EF4444' }]}>{t('delete') || 'Xoá'}</Text>
                </TouchableOpacity>
              )}
            </View>
          ) : (
            /* ── Choice Edit Mode ── */
            options.map((opt) => {
              const isSelectedCorrect = editAnswers.includes(opt);
              return (
                <TouchableOpacity
                  key={`edit-opt-${opt}`}
                  style={[
                    styles.optionCard,
                    isSelectedCorrect && { borderColor: '#10B981', borderWidth: 2, backgroundColor: '#ECFDF5' }
                  ]}
                  onPress={() => {
                    if (isMultiple) {
                      setEditAnswers(prev => {
                        if (prev.includes(opt)) {
                          return prev.filter(o => o !== opt);
                        } else {
                          if (prev.length + 1 >= optionCount) {
                            return [...prev.slice(1), opt].sort((a, b) => a - b);
                          }
                          return [...prev, opt].sort((a, b) => a - b);
                        }
                      });
                    } else {
                      setEditAnswers([opt]);
                    }
                  }}
                  activeOpacity={0.7}
                >
                  {/* Number badge */}
                  <View style={[
                    styles.optionNumber,
                    isSelectedCorrect && { backgroundColor: '#10B981' }
                  ]}>
                    <Text style={[
                      styles.optionNumberText,
                      isSelectedCorrect && { color: '#FFF' }
                    ]}>
                      {opt}
                    </Text>
                  </View>

                  {/* Label */}
                  <Text style={[
                    styles.optionText,
                    isSelectedCorrect && { color: '#10B981' }
                  ]}>
                    {t('option_number', { number: opt })} {isSelectedCorrect && `(${t('correct') || 'Đúng'})`}
                  </Text>

                  {/* Indicator */}
                  <View style={styles.indicatorWrapper}>
                    {isSingleChoice ? (
                      <View style={[styles.radioOuter, isSelectedCorrect && { borderColor: '#10B981' }]}>
                        {isSelectedCorrect && <View style={[styles.radioDot, { backgroundColor: '#10B981' }]} />}
                      </View>
                    ) : (
                      <View style={[styles.checkboxOuter, isSelectedCorrect && { borderColor: '#10B981', backgroundColor: '#10B981' }]}>
                        {isSelectedCorrect && <Ionicons name="checkmark" size={14} color="#FFF" />}
                      </View>
                    )}
                  </View>
                </TouchableOpacity>
              );
            })
          )
        ) : (
          /* ── Normal Solving Mode ── */
          isShortAnswer ? (
            <View style={styles.answersContainer}>
              {shownTextAnswers.map((ans, idx) => {
                const isMarked = markedQuestionId === currentQuestion.id && isBlankTextAnswer(ans);
                return (
                <View key={`${currentQuestion.id}-${idx}-${boxEpoch}`} style={styles.answerItem}>
                  <View style={styles.answerLabelRow}>
                    <Text style={styles.answerLabel}>
                      {t('answer') || 'Trả lời'} {idx + 1}
                    </Text>
                    {shownTextAnswers.length > 1 && (
                      <TouchableOpacity
                        onPress={() => {
                          changeTextual(currentQuestion, currentList => removeTextBox(currentList, idx));
                          setBoxEpoch(prev => prev + 1);
                        }}
                        hitSlop={8}
                      >
                        <Ionicons name="trash-outline" size={16} color="#EF4444" />
                      </TouchableOpacity>
                    )}
                  </View>
                  <View style={styles.answerInputContainer}>
                    <MathRichInput
                      key={`math-input-${currentQuestion.id}-${idx}-${boxEpoch}`}
                      style={[styles.mathInput, isMarked && styles.mathInputError]}
                      initialValue={ans}
                      onChange={(text) => handleTextAnswerChange(text, idx)}
                    />
                  </View>
                  {isMarked && <Text style={styles.blankBoxText}>{t('fill_or_delete_empty_box')}</Text>}
                </View>
                );
              })}

              <TouchableOpacity
                style={[styles.addTextAnswerBtn, hasBlankTextBox(shownTextAnswers) && { opacity: 0.4 }]}
                disabled={hasBlankTextBox(shownTextAnswers)}
                onPress={() => changeTextual(currentQuestion, currentList => [...currentList, ''])}
              >
                <Ionicons name="add" size={14} color={palette.main[500]} />
                <Text style={styles.addTextAnswerBtnText}>{t('add_answer_field')}</Text>
              </TouchableOpacity>
              
              {((textAnswers[currentQuestion.id] || []).length > 1 || (!textAnswers[currentQuestion.id] && currentQuestion.numberOfAnswers > 1)) && (
                <TouchableOpacity
                  style={[styles.addTextAnswerBtn, { borderColor: '#EF4444', marginTop: 8 }]}
                  onPress={() => changeTextual(currentQuestion, currentList => currentList.slice(0, -1))}
                >
                  <Ionicons name="trash-outline" size={14} color="#EF4444" />
                  <Text style={[styles.addTextAnswerBtnText, { color: '#EF4444' }]}>{t('delete')}</Text>
                </TouchableOpacity>
              )}
            </View>
          ) : (
            /* ── SingleChoice / MultipleChoice ── */
            options.map((opt) => {
              const isSelected = selectedOptions.includes(opt);
              return (
                <TouchableOpacity
                  key={opt}
                  style={[styles.optionCard, isSelected && styles.optionCardActive]}
                  onPress={() => handleSelectOption(opt)}
                  activeOpacity={0.7}
                >
                  {/* Number badge */}
                  <View style={[styles.optionNumber, isSelected && styles.optionNumberActive]}>
                    <Text style={[styles.optionNumberText, isSelected && styles.optionNumberTextActive]}>
                      {opt}
                    </Text>
                  </View>

                  {/* Label */}
                  <Text style={[styles.optionText, isSelected && styles.optionTextActive]}>
                    {t('option_number', { number: opt })}
                  </Text>

                  {/* Right indicator: radio circle (Single) or checkbox square (Multiple) */}
                  <View style={styles.indicatorWrapper}>
                    {isSingleChoice ? (
                      <View style={[styles.radioOuter, isSelected && styles.radioOuterActive]}>
                        {isSelected && <View style={styles.radioDot} />}
                      </View>
                    ) : (
                      <View style={[styles.checkboxOuter, isSelected && styles.checkboxOuterActive]}>
                        {isSelected && <Ionicons name="checkmark" size={14} color="#FFF" />}
                      </View>
                    )}
                  </View>
                </TouchableOpacity>
              );
            })
          )
        )}

        <Text style={styles.footerHint}>
          {isEditingMode
            ? t('editing_correct_answer_hint')
            : isShortAnswer
            ? (t('type_your_answer_hint') || 'Nhập câu trả lời vào ô trên')
            : (t('look_at_paper_and_select') || '시험지를 보고 여기서 답을 선택하세요')}
        </Text>
      </ScrollView>

      {isEditingMode ? (
        <View style={styles.footer}>
          <TouchableOpacity
            style={[styles.nextBtn, { backgroundColor: '#10B981' }]}
            onPress={handleSaveAnswers}
            disabled={saveLoading}
          >
            {saveLoading ? (
              <ActivityIndicator size="small" color="#FFF" />
            ) : (
              <Text style={styles.nextBtnText}>{t('save_answer')}</Text>
            )}
          </TouchableOpacity>
        </View>
      ) : (
        (canProceed || currentQuestionIndex > 0) && (
          <View style={[styles.footer, { flexDirection: 'row', gap: 12 }]}>
            {currentQuestionIndex > 0 && (
              <TouchableOpacity
                style={[styles.prevBtn, { flex: 1 }]}
                onPress={() => setCurrentQuestionIndex(prev => prev - 1)}
                disabled={nextLoading}
              >
                <Text style={styles.prevBtnText}>{t('previous')}</Text>
              </TouchableOpacity>
            )}
            {canProceed && (
              <TouchableOpacity
                style={[styles.nextBtn, { flex: 1 }]}
                onPress={handleNext}
                disabled={nextLoading}
              >
                {nextLoading ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text style={styles.nextBtnText}>
                    {currentQuestionIndex === questions.length - 1 ? (t('finish')) : (t('next'))}
                  </Text>
                )}
              </TouchableOpacity>
            )}
          </View>
        )
      )}

      <ConfirmDialog
        open={isOpenConfirmExit}
        toggle={() => setIsOpenConfirmExit(false)}
        onConfirm={() => {
          setIsOpenConfirmExit(false);
          navigateToPopQuizList();
        }}
        text={t('confirm_exit_quiz')}
        title={t('confirmation')}
        okText={t('yes')}
        cancelText={t('no')}
      />
    </KeyboardAvoidingView>
  );
};

export default PopQuizTake;

const styles = ScaledSheet.create({
  container: { flex: 1, backgroundColor: '#F8F9FA' },
  center: { justifyContent: 'center', alignItems: 'center' },
  editModeToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.2)',
    paddingHorizontal: '8@ms',
    paddingVertical: '4@ms',
    borderRadius: '12@ms',
    marginRight: '8@ms',
  },
  editModeToggleText: { color: '#FFF', fontSize: '12@ms', fontWeight: 'bold' },
  addTextAnswerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: palette.main[500],
    borderStyle: 'dashed',
    borderRadius: '8@ms',
    paddingVertical: '12@ms',
    backgroundColor: '#FFF',
  },
  addTextAnswerBtnText: {
    color: palette.main[500],
    fontWeight: 'bold',
    fontSize: '14@ms',
    marginLeft: '6@ms',
  },
  header: {
    backgroundColor: palette.main[500],
    paddingHorizontal: '20@ms',
    paddingBottom: '24@ms',
    paddingTop: '12@ms',
    borderBottomLeftRadius: '24@ms',
    borderBottomRightRadius: '24@ms',
  },
  headerTop: { flexDirection: 'row', alignItems: 'center', marginBottom: '24@ms' },
  closeButton: {
    width: '32@ms',
    height: '32@ms',
    borderRadius: '16@ms',
    backgroundColor: 'rgba(255,255,255,0.2)',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: '16@ms',
  },
  progressBarBg: {
    flex: 1,
    height: '6@ms',
    backgroundColor: 'rgba(255,255,255,0.2)',
    borderRadius: '3@ms',
    marginRight: '12@ms',
  },
  progressBarFill: { height: '100%', backgroundColor: '#FFF', borderRadius: '3@ms' },
  progressText: { color: '#FFF', fontWeight: 'bold', fontSize: '12@ms' },
  headerTagRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '8@ms',
  },
  headerTag: {
    color: '#FFF',
    fontSize: '12@ms',
    fontWeight: 'bold',
    backgroundColor: 'rgba(255,255,255,0.2)',
    paddingHorizontal: '10@ms',
    paddingVertical: '3@ms',
    borderRadius: '10@ms',
    overflow: 'hidden',
  },
  timerBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.2)',
    paddingHorizontal: '8@ms',
    paddingVertical: '4@ms',
    borderRadius: '12@ms',
  },
  timerText: { color: '#FFF', fontSize: '12@ms', fontWeight: 'bold' },
  headerTitle: { color: '#FFF', fontSize: '28@ms', fontWeight: 'bold', marginBottom: '8@ms' },
  headerSubtitle: { color: 'rgba(255,255,255,0.8)', fontSize: '13@ms' },
  body: { flex: 1 },
  bodyContent: { padding: '20@ms' },
  optionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFF',
    borderRadius: '12@ms',
    padding: '16@ms',
    marginBottom: '12@ms',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 1,
  },
  optionCardActive: { borderColor: palette.main[500], borderWidth: 2, backgroundColor: '#F9F5FF' },
  optionNumber: {
    width: '32@ms',
    height: '32@ms',
    borderRadius: '8@ms',
    backgroundColor: '#F3E8FF',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: '12@ms',
  },
  optionNumberActive: { backgroundColor: palette.main[500] },
  optionNumberText: { color: palette.main[500], fontWeight: 'bold', fontSize: '15@ms' },
  optionNumberTextActive: { color: '#FFF' },
  optionText: { flex: 1, fontSize: '15@ms', fontWeight: '600', color: '#374151' },
  optionTextActive: { color: palette.main[500] },
  indicatorWrapper: { marginLeft: '8@ms' },
  radioOuter: {
    width: '20@ms',
    height: '20@ms',
    borderRadius: '10@ms',
    borderWidth: 2,
    borderColor: '#D1D5DB',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#FFF',
  },
  radioOuterActive: { borderColor: palette.main[500] },
  radioDot: {
    width: '10@ms',
    height: '10@ms',
    borderRadius: '5@ms',
    backgroundColor: palette.main[500],
  },
  checkboxOuter: {
    width: '20@ms',
    height: '20@ms',
    borderRadius: '4@ms',
    borderWidth: 2,
    borderColor: '#D1D5DB',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#FFF',
  },
  checkboxOuterActive: { borderColor: palette.main[500], backgroundColor: palette.main[500] },
  answersContainer: { marginBottom: '16@ms' },
  answerItem: { marginBottom: '20@ms' },
  answerLabelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  answerLabel: { fontSize: '13@ms', fontWeight: '600', color: '#374151', marginBottom: '8@ms' },
  answerInputContainer: { flexDirection: 'row', alignItems: 'center' },
  mathInput: {
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: '8@ms',
    flex: 1,
    backgroundColor: '#FFF',
    minHeight: '100@ms',
  },
  mathInputError: { borderColor: palette.error.main },
  blankBoxText: { color: palette.error.main, fontSize: '12@ms', fontWeight: '500', marginTop: '4@ms' },
  footerHint: {
    textAlign: 'center',
    color: palette.grey[400],
    fontSize: '12@ms',
    marginTop: '16@ms',
    marginBottom: '8@ms',
  },
  errorText: { color: palette.grey[600], fontSize: '16@ms', fontWeight: 'bold', marginBottom: '16@ms' },
  backBtn: {
    backgroundColor: palette.main[500],
    borderRadius: '20@ms',
    paddingHorizontal: '20@ms',
    paddingVertical: '10@ms',
  },
  backBtnText: { color: '#FFF', fontWeight: 'bold' },
  footer: { padding: '20@ms', backgroundColor: '#F8F9FA' },
  nextBtn: {
    backgroundColor: palette.main[500],
    borderRadius: '24@ms',
    paddingVertical: '16@ms',
    alignItems: 'center',
  },
  nextBtnText: { color: '#FFF', fontSize: '16@ms', fontWeight: 'bold' },
  prevBtn: {
    borderWidth: 1.5,
    borderColor: palette.main[500],
    borderRadius: '24@ms',
    paddingVertical: '16@ms',
    alignItems: 'center',
    backgroundColor: '#FFF',
  },
  prevBtnText: { color: palette.main[500], fontSize: '16@ms', fontWeight: 'bold' },
});
