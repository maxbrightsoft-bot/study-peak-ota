import React, { FC, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, View, ScrollView, Text, TouchableOpacity } from 'react-native'
import { OverallChartContainerProps } from './components/OverallChartContainer'
import { CategoriesOverallChartContainerProps } from './components/CategoriesOverallChartContainer'
import { OverallTimeChartContainerProps } from './components/OverallTimeChartContainer'
import { ExamSessionType, SubjectType } from '@/utils/enums'
import { ExamResult } from '@/utils/types'
import { useTranslation } from 'react-i18next'
import { palette, TYPO } from '@/theme'
import { ScaledSheet } from 'react-native-size-matters'
import { formatNumber, isValidTime, timeSpanToMinutes, utcToLocalTime } from '@/utils/helpers'
import ChartSlide from './components/ChartSlide'
import { useWindowDimensions } from 'react-native'
import { MaterialIcons } from '@expo/vector-icons'
import TextTooltip from '@/components/Tooltip/TextTooltip'
import TeacherCommentSection from '../ExamResult/components/TeacherCommentSection'
import BlankAttemptNotice from '@/components/BlankAttemptNotice'
import { LatestAttempt, showBlankAttemptNotice } from '@/utils/blankAttempt'

interface OverallTabProps {
  examCode: string
  resultData: ExamResult | undefined
  overallChartContainerProps: OverallChartContainerProps
  categoriesOverallChartContainerProps: CategoriesOverallChartContainerProps
  subcategoriesOverallChartContainerProps?: CategoriesOverallChartContainerProps
  overallTimeChartContainerProps: OverallTimeChartContainerProps
  questionTypesOverallChartContainerProps?: CategoriesOverallChartContainerProps
  isPrint?: boolean
  /** Set only while the student reads their own result (not for a teacher, a shared link or a print). */
  ownLatestAttempt?: LatestAttempt | null
  onRendered?: () => void
}

const MyOverall: FC<OverallTabProps> = React.memo(({
  examCode,
  resultData,
  categoriesOverallChartContainerProps,
  subcategoriesOverallChartContainerProps,
  questionTypesOverallChartContainerProps,
  overallChartContainerProps,
  overallTimeChartContainerProps,
  isPrint,
  ownLatestAttempt
}) => {
  const { width } = useWindowDimensions()
  const { t } = useTranslation()
  const scrollRef = useRef<ScrollView>(null)
  const [currentIndex, setCurrentIndex] = useState(0)
  const [chartsReady, setChartsReady] = useState(false)
  const [mountedSlides, setMountedSlides] = useState<Set<number>>(() => new Set([0]))

  useEffect(() => {
    const timer = setTimeout(() => {
      setChartsReady(true)
    }, 100)
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    setMountedSlides(prev => {
      if (prev.has(currentIndex)) return prev
      const next = new Set(prev)
      next.add(currentIndex)
      return next
    })
  }, [currentIndex])

  const handleNext = () => {
    if (currentIndex < slides.length - 1) {
      const nextIndex = currentIndex + 1
      scrollRef.current?.scrollTo({
        x: nextIndex * SLIDE_WIDTH,
        animated: true
      })
      setCurrentIndex(nextIndex)
    }
  }

  const handlePrev = () => {
    if (currentIndex > 0) {
      const prevIndex = currentIndex - 1
      scrollRef.current?.scrollTo({
        x: prevIndex * SLIDE_WIDTH,
        animated: true
      })
      setCurrentIndex(prevIndex)
    }
  }

  const SLIDE_WIDTH = width - 20

  const isPopQuiz =
    (resultData as any)?.examSessionType === ExamSessionType.PopQuiz ||
    (resultData as any)?.isPopQuiz

  const hasValidCategories = (categories?: any[]) =>
    Boolean(categories?.some((c: any) => c && String(c).trim() !== ''))

  const hasCategoryFromQuestions = Boolean(
    resultData?.questions?.some(
      q =>
        (q.category?.name && q.category.name.trim() !== '') ||
        q.questionTypeCategories?.some(
          qc => qc.category?.name && qc.category.name.trim() !== ''
        )
    )
  )
  const hasSubcategoryFromQuestions = Boolean(
    resultData?.questions?.some(q =>
      q.questionTypeCategories?.some(
        qc => qc.subcategory?.name && qc.subcategory.name.trim() !== ''
      )
    )
  )
  const hasQuestionTypeFromQuestions = Boolean(
    resultData?.questions?.some(q =>
      q.questionTypeCategories?.some(
        qc => qc.questionType?.name && qc.questionType.name.trim() !== ''
      )
    )
  )

  const hasCategory =
    hasCategoryFromQuestions ||
    hasValidCategories(categoriesOverallChartContainerProps?.categories)
  const hasSubcategory =
    hasSubcategoryFromQuestions ||
    hasValidCategories(subcategoriesOverallChartContainerProps?.categories)
  const hasQuestionType =
    hasQuestionTypeFromQuestions ||
    hasValidCategories(questionTypesOverallChartContainerProps?.categories)

  const isPopQuizWithoutCategories = isPopQuiz && !hasCategory && !hasSubcategory && !hasQuestionType

  const showOverallChart = !isPopQuizWithoutCategories
  const showCategoryChart = !isPopQuiz || hasCategory
  const showSubcategoryChart = !isPopQuiz || hasSubcategory
  const showQuestionTypeChart =
    (!isPopQuiz || hasQuestionType) &&
    Boolean(questionTypesOverallChartContainerProps?.categories?.length) &&
    Boolean(
      resultData &&
      (resultData.type === SubjectType.Math ||
        resultData.type === SubjectType.Korean)
    )

  const slides = useMemo(() => {
    const list: any[] = []
    if (showOverallChart) {
      list.push({
        key: 'overall',
        isTimeChart: false,
        title: t('today_s_data'),
        payload: { ...overallChartContainerProps, id: 'today-s-data', isPrint }
      })
    }
    if (showCategoryChart) {
      list.push({
        key: 'categories',
        isTimeChart: false,
        title: t('my_average_data'),
        payload: { ...categoriesOverallChartContainerProps, id: 'my-average-data', isPrint }
      })
    }
    if (showSubcategoryChart) {
      list.push({
        key: 'subcategories',
        isTimeChart: false,
        title: t('subcategories_data'),
        payload: { ...subcategoriesOverallChartContainerProps, id: 'subcategories-data', isPrint }
      })
    }
    if (showQuestionTypeChart) {
      list.push({
        key: 'questionTypes',
        isTimeChart: false,
        title: t('question_types_data'),
        payload: { ...questionTypesOverallChartContainerProps, id: 'question-types-data', isPrint }
      })
    }
    ;(overallTimeChartContainerProps?.categories ?? []).forEach((item, index) => {
      list.push({
        key: `time-${index}`,
        title: t('problem_solving_speed'),
        isTimeChart: true,
        payload: { ...item, isPrint }
      })
    })
    return list
  }, [
    t,
    showOverallChart,
    showCategoryChart,
    showSubcategoryChart,
    showQuestionTypeChart,
    overallChartContainerProps,
    categoriesOverallChartContainerProps,
    subcategoriesOverallChartContainerProps,
    questionTypesOverallChartContainerProps,
    overallTimeChartContainerProps,
    isPrint
  ])
  const examTime = useMemo(() => {
    const start = isValidTime(resultData?.studentStartTime)
      ? resultData?.studentStartTime
      : resultData?.startTime
    const finish = isValidTime(resultData?.studentFinishTime)
      ? resultData?.studentFinishTime
      : resultData?.finishTime
    return `${utcToLocalTime(start, 'HH:mm')} ~ ${utcToLocalTime(finish, 'HH:mm')}`
  }, [resultData?.startTime, resultData?.studentStartTime, resultData?.finishTime, resultData?.studentFinishTime])


  return (
    <ScrollView
      nestedScrollEnabled
      contentContainerStyle={{
        paddingBottom: 200
      }}
      style={[styles.container, isPrint && { marginTop: 230 }]}
    >
      <View
        style={{
          borderRadius: 6,
          justifyContent: 'center',
          alignItems: 'center',
          backgroundColor: '#FFF',
          paddingVertical: 8,
          marginBottom: 10
        }}
      >
        <Text style={{ color: palette.main[600], fontSize: 16, fontWeight: 600 }}>{t('my_overall')}</Text>
      </View>
      <TeacherCommentSection
        commonComment={resultData?.commonComment}
        specialComment={resultData?.specialComment}
        teacherName={resultData?.teacherName}
      />
      <View
        style={{
          borderRadius: 14,
          backgroundColor: '#FFFF',
          marginBottom: 22
        }}
      >
        <View
          style={{
            backgroundColor: palette.grey[50],
            borderTopRightRadius: 14,
            borderTopLeftRadius: 14,
            borderBottomWidth: 1,
            borderColor: palette.grey[200],
            paddingVertical: 8,
            width: '100%'
          }}
        >
          <Text style={{ color: '#222222', fontSize: 14, fontWeight: 600, textAlign: 'center' }}>
            {t('exam_overview')}
          </Text>
        </View>
        <View style={{ padding: 24, gap: 20 }}>
          <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'flex-start', alignItems: 'center' }}>
            <Text
              style={{
                fontSize: 12,
                fontWeight: 500,
                backgroundColor: '#222222',
                color: '#FFF',
                paddingVertical: 2,
                paddingHorizontal: 8,
                borderRadius: 43
              }}
            >
              {resultData?.subjectName}
            </Text>
            <TextTooltip
              text={(resultData?.title || '').trim()}
              numberOfLines={1}
              textStyle={{ fontSize: 14, fontWeight: '500', color: '#222222' }}
              containerStyle={{ flex: 1 }}
            />
            {(resultData?.studentTotalAttemptTime || 0) > 1 && (
              <View
                style={[
                  styles.attemptBadge,
                  {
                    backgroundColor: resultData?.isSelected ? palette.main[100] : palette.red[100]
                  }
                ]}
              >
                <Text
                  style={[
                    styles.attemptText,
                    {
                      color: resultData?.isSelected ? palette.main[700] : palette.red[900]
                    }
                  ]}
                >
                  {`#${(resultData?.studentAttemptNumber || 0) + 1}/${resultData?.studentTotalAttemptTime}`}
                </Text>
              </View>
            )}
          </View>
          {showBlankAttemptNotice(resultData, ownLatestAttempt) && <BlankAttemptNotice />}
          <View style={styles.overviewContainer}>
            <View style={styles.columnItem}>
              <Text style={styles.overviewLabel}>{t('exam_score')}</Text>
              <View style={styles.score}>
                <Text style={{ ...TYPO.heading1, color: palette.main[600] }}>
                  {t("score_format", {
                    score: formatNumber(resultData?.score || 0, 2)
                  })}
                </Text>
                <Text style={{ ...TYPO.heading1, color: palette.main[600] }}>
                  /{t("score_format", {
                    score: formatNumber(resultData?.totalScore || 0, 2)
                  })}
                </Text>
              </View>
            </View>

            <View style={{ gap: 8 }}>
              <View style={styles.columnItem}>
                <Text style={styles.overviewLabel}>{t('duration')}</Text>
                <Text style={styles.overviewValue}>
                  {t('mins_mins', {
                    mins: timeSpanToMinutes(resultData?.duration).toString().padStart(2, '0')
                  })}
                </Text>
              </View>
              <View style={styles.columnItem}>
                <Text style={styles.overviewLabel}>{t('percentage')}</Text>
                <Text style={styles.overviewValue}>
                  {(resultData?.totalCorrectRate || 0).toFixed(2)}%
                </Text>
              </View>
              <View style={styles.columnItem}>
                <Text style={styles.overviewLabel}>{t('problem_solving_efficiency')}</Text>
                <Text style={styles.overviewValue}>
                  {(
                    ((resultData?.score || 0) / (resultData?.totalScore || 1)) *
                    100
                  ).toFixed(2)}
                  %
                </Text>
              </View>
              <View style={styles.columnItem}>
                <Text style={styles.overviewLabel}>{t('average')}</Text>
                <Text style={styles.overviewValue}>
                  {t("score_format", {
                    score: formatNumber(resultData?.averageScores || 0, 2)
                  })}
                </Text>
              </View>
              <View style={styles.columnItem}>
                <Text style={styles.overviewLabel}>{t('exam_code')}</Text>
                <Text style={styles.overviewValue}>{examCode}</Text>
              </View>
              <View style={styles.columnItem}>
                <Text style={styles.overviewLabel}>{t('exam_date')}</Text>
                <Text style={styles.overviewValue}>
                  {utcToLocalTime(
                    isValidTime(resultData?.studentStartTime)
                      ? resultData?.studentStartTime
                      : resultData?.startTime,
                    t('date_format')
                  )}
                </Text>
              </View>
              <View style={styles.columnItem}>
                <Text style={styles.overviewLabel}>{t('exam_time')}</Text>
                <Text style={styles.overviewValue}>{examTime}</Text>
              </View>
              <View style={styles.columnItem}>
                <Text style={styles.overviewLabel}>{t('number_of_applicants')}</Text>
                <Text style={styles.overviewValue}>{t('number_people', { number: resultData?.totalStudent })}</Text>
              </View>
              <View style={styles.columnItem}>
                <Text style={styles.overviewLabel}>{t('total_number_of_problems')}</Text>
                <Text style={styles.overviewValue}>
                  {t('question_count_format', { number: resultData?.questions.length || 0 })}
                </Text>
              </View>

            </View>
          </View>
        </View>
      </View>
      {slides.length > 0 && (
        <View>
          <ScrollView
            horizontal
            ref={scrollRef}
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            decelerationRate="fast"
            snapToInterval={SLIDE_WIDTH}
            snapToAlignment="start"
            onMomentumScrollEnd={(e) => {
              const index = Math.round(e.nativeEvent.contentOffset.x / SLIDE_WIDTH)
              setCurrentIndex(index)
            }}
          >
            {slides.map((item, index) => (
              <View
                key={item.key}
                style={{
                  width: SLIDE_WIDTH
                }}
              >
                <View style={{
                  paddingLeft: index === 0 ? 0 : -20,
                  marginRight: index === slides.length - 1 ? 0 : 20
                }}>
                  {chartsReady && mountedSlides.has(index) ? (
                    <ChartSlide
                      title={item.title}
                      isTimeChart={item.isTimeChart}
                      payload={item.payload}
                    />
                  ) : (
                    <View
                      style={{
                        borderRadius: 14,
                        backgroundColor: '#FFFFFF',
                        marginBottom: 22,
                        overflow: 'hidden'
                      }}
                    >
                      <View
                        style={{
                          backgroundColor: palette.grey[50],
                          borderBottomWidth: 1,
                          borderColor: palette.grey[200],
                          paddingVertical: 8,
                          width: '100%'
                        }}
                      >
                        <Text style={{ color: '#222222', fontSize: 14, fontWeight: '600', textAlign: 'center' }}>
                          {item.title}
                        </Text>
                      </View>
                      <View style={{ height: 350, justifyContent: 'center', alignItems: 'center' }}>
                        <ActivityIndicator size="small" color={palette.main[600]} />
                      </View>
                    </View>
                  )}
                </View>
              </View>
            ))}
          </ScrollView>
          {currentIndex > 0 && <View style={{ position: 'absolute', left: 0, top: '35%' }}>
            <TouchableOpacity onPress={handlePrev}>
              <MaterialIcons name="arrow-back-ios-new" size={24} color={palette.grey[100]} />
            </TouchableOpacity>
          </View>}

          {currentIndex < slides.length - 1 && <View style={{ position: 'absolute', right: 5, top: '35%' }}>
            <TouchableOpacity onPress={handleNext}>
              <MaterialIcons name="arrow-forward-ios" size={24} color={palette.grey[100]} />
            </TouchableOpacity>
          </View>}
        </View>
      )}
    </ScrollView>
  )
})

const styles = ScaledSheet.create({
  container: {
    flexDirection: 'column'
  },
  printRow: {
    flexDirection: 'row'
  },
  fullRow: {
    flexDirection: 'column'
  },
  halfWidth: {
    width: '50%'
  },
  fullWidth: {
    width: '100%'
  },
  overviewContainer: {
    gap: '20@ms'
  },
  overviewLabel: {
    fontSize: '12@ms',
    fontWeight: 400,
    color: palette.grey[500]
  },
  overviewValue: {
    fontSize: '14@ms',
    fontWeight: 500,
    color: palette.grey[900]
  },
  // At a large font a value goes below its label, and the total below the score
  columnItem: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: '8@ms',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  score: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    flexShrink: 1,
    alignItems: 'center',
    gap: 4
  },
  attemptBadge: {
    paddingHorizontal: '8@ms',
    paddingVertical: '4@ms',
    borderRadius: '20@ms'
  },

  attemptText: {
    fontSize: '11@ms',
    fontWeight: '600'
  }
})

export default MyOverall
