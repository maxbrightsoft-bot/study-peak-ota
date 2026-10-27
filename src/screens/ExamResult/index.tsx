import { useCallback, useEffect, useRef, useState } from "react"
import type { BottomTabScreenProps } from "@react-navigation/bottom-tabs"
import { useFocusEffect, useIsFocused } from "@react-navigation/native"
import type { ParamListBase } from "@react-navigation/native"
import ExamResult from "@/containers/ExamResult/views"
import { navigate, resetToHome } from "@/navigators/NavigationHelpers"
import { Routes } from "@/navigators/RouteName"
import withMultiStudentSessionExamResult from "@/containers/ExamResult/hocs/withMultiStudentSessionExamResult";
import { ExamStatusView } from "@/utils/enums";
const MultiSessionExamResult = withMultiStudentSessionExamResult(ExamResult);

type Props = BottomTabScreenProps<ParamListBase>

type ExamResultParams = {
  examCode?: string
  studentExamSessionId?: string
  examSessionId?: string
  initialTab?: ExamStatusView
  wrongNoteQuestionSuperId?: number | string
  wrongNoteNoteId?: number | string
  wrongNoteReadOnly?: boolean
  wrongNoteRejectReason?: string
  wrongNoteReviewerName?: string
  wrongNoteReviewedAt?: string
  returnTo?: string
}

const toNumber = (value: unknown) =>
  value !== undefined && value !== null && value !== ""
    ? Number(value)
    : undefined

// Tab screens keep their params: every My Wrong Note param is cleared once consumed and on blur.
const CLEARED_WRONG_NOTE_PARAMS = {
  wrongNoteQuestionSuperId: undefined,
  wrongNoteNoteId: undefined,
  wrongNoteReadOnly: undefined,
  wrongNoteRejectReason: undefined,
  wrongNoteReviewerName: undefined,
  wrongNoteReviewedAt: undefined,
  returnTo: undefined,
  returnParams: undefined
}

const ExamResultScreen = ({ route, navigation }: Props) => {
  const isFocused = useIsFocused()
  const params = route?.params as ExamResultParams | undefined
  const examCode = params?.examCode
  const studentExamSessionId = params?.studentExamSessionId
  const examSessionId = params?.examSessionId
  const initialTab = params?.initialTab
  const wrongNoteQuestionSuperId = toNumber(params?.wrongNoteQuestionSuperId)
  const wrongNoteNoteId = toNumber(params?.wrongNoteNoteId)
  const wrongNoteReadOnly = params?.wrongNoteReadOnly === true
  const wrongNoteRejectReason = params?.wrongNoteRejectReason
  const wrongNoteReviewerName = params?.wrongNoteReviewerName
  const wrongNoteReviewedAt = params?.wrongNoteReviewedAt

  // returnTo outlives the one-shot param clearing so onClose can still use it; dropped on blur.
  const returnToRef = useRef<string | undefined>(undefined)
  if (params?.returnTo) returnToRef.current = params.returnTo

  // A hub hand-over is in progress from the moment returnTo arrives until blur / close.
  const [isWrongNoteHandover, setWrongNoteHandover] = useState(false)
  useEffect(() => {
    if (params?.returnTo) setWrongNoteHandover(true)
  }, [params?.returnTo])

  const clearWrongNoteParams = useCallback(() => {
    try {
      navigation?.setParams?.(CLEARED_WRONG_NOTE_PARAMS as object)
    } catch (_e) {
      // screen may already be unmounting
    }
  }, [navigation])

  useFocusEffect(
    useCallback(
      () => () => {
        returnToRef.current = undefined
        setWrongNoteHandover(false)
        clearWrongNoteParams()
      },
      [clearWrongNoteParams]
    )
  )

  return (
    <MultiSessionExamResult
      route={route}
      examCode={examCode}
      studentExamSessionId={studentExamSessionId}
      examSessionId={examSessionId}
      initialTab={initialTab}
      wrongNoteQuestionSuperId={wrongNoteQuestionSuperId}
      wrongNoteNoteId={wrongNoteNoteId}
      wrongNoteReadOnly={wrongNoteReadOnly}
      wrongNoteRejectReason={wrongNoteRejectReason}
      wrongNoteReviewerName={wrongNoteReviewerName}
      wrongNoteReviewedAt={wrongNoteReviewedAt}
      isWrongNoteHandover={isWrongNoteHandover}
      isScreenFocused={isFocused}
      showPendingLoader
      onWrongNoteConsumed={clearWrongNoteParams}
      onClose={() => {
        const returnTo = returnToRef.current
        setWrongNoteHandover(false)
        if (returnTo) {
          // No returnParams: the hub tab stays mounted with its selection.
          returnToRef.current = undefined
          navigate(returnTo)
          return
        }
        const currentState = navigation?.getState?.()
        const parentState = navigation?.getParent?.()?.getState?.()
        const hasTabHistory =
          currentState?.type === "tab" &&
          Array.isArray(currentState.history) &&
          currentState.history.length > 1
        const hasParentStackHistory =
          parentState?.type === "stack" &&
          typeof parentState.index === "number" &&
          parentState.index > 0 &&
          Array.isArray(parentState.routes) &&
          parentState.routes.length > 1

        if ((hasTabHistory || hasParentStackHistory) && navigation?.canGoBack?.()) {
          navigation.goBack()
        } else {
          try {
            resetToHome({ refreshKey: Date.now() })
          } catch (_e) {
            navigate(Routes.Auth.Home)
          }
        }
      }}
    />
  )
}

export default ExamResultScreen
