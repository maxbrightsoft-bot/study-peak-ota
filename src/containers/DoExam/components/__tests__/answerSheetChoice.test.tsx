import React from 'react'
import { TouchableOpacity } from 'react-native'
import { act, create } from 'react-test-renderer'
import ExamAnswer from '../ExamAnswer'
import TextbookAnswer from '../../../DoTextbook/components/TextbookAnswer'
import { ConfidenceLevel, QuestionAnswerType } from '@/utils/enums'

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
jest.mock('@/store/useAppStore', () => ({
  __esModule: true,
  default: (pick: (state: object) => unknown) => pick({ isAutoNextQuestion: true })
}))
jest.mock('@/utils/helpers', () => ({
  hasAnyTextualAnswer: () => false,
  hasBlankTextAnswer: () => false,
  isTextualAnswerEmpty: () => false,
  toast: { error: jest.fn() }
}))
jest.mock('../AnswerContent', () => ({ __esModule: true, default: () => null }))
jest.mock('../../../DoTextbook/components/AnswerContent', () => ({ __esModule: true, default: () => null }))

// The renderer's types here don't cover the tree: describe only what these tests use.
type Button = { props: { onPress: () => void; children: { props: { children: unknown; style: { color: string } } } } }
type Tree = { root: { findAllByType: (type: unknown) => Button[] }; update: (element: unknown) => void }

const onAnswer = jest.fn()
const onConfidence = jest.fn()
const onClose = jest.fn()
beforeEach(() => jest.clearAllMocks())

describe.each([
  ['exam', ExamAnswer],
  ['textbook', TextbookAnswer]
])('%s answer sheet', (_name, Component) => {
  const Sheet = Component as unknown as React.ComponentType<Record<string, unknown>>
  const element = (selectedAnswers: number[] | undefined, type: QuestionAnswerType, isLastQuestion: boolean, confidence = ConfidenceLevel.Sure) => (
    <Sheet
      t={(key: string) => key}
      question={{ id: 1, questionAnswerType: type, answerCount: 5, selectedAnswers, textualAnswers: [], confidence }}
      isLastQuestion={isLastQuestion}
      updateQuestionAnswer={onAnswer}
      updateQuestionConfidence={onConfidence}
      onClose={onClose}
    />
  )
  const open = (selectedAnswers: number[] | undefined, type = QuestionAnswerType.SingleChoice, isLastQuestion = false) => {
    let tree!: Tree
    act(() => {
      tree = create(element(selectedAnswers, type, isLastQuestion)) as unknown as Tree
    })
    const levels = () => tree.root.findAllByType(TouchableOpacity).filter(i => String(i.props.children?.props?.children).includes('confidence_'))
    const choices = () => tree.root.findAllByType(TouchableOpacity).filter(i => typeof i.props.children?.props?.children === 'number')
    return {
      tap: (num: number) => act(() => choices()[num - 1].props.onPress()),
      tapLevel: (name: string) => act(() => levels().find(i => String(i.props.children.props.children).includes(name))!.props.onPress()),
      showLevel: (level: ConfidenceLevel) => act(() => tree.update(element(selectedAnswers, type, isLastQuestion, level))),
      levels: () => levels().filter(i => i.props.children.props.style.color !== '#4B5563').map(i => String(i.props.children.props.children).split('confidence_')[1]),
      show: (next: number[] | undefined) => act(() => tree.update(element(next, type, isLastQuestion))),
      highlighted: () => choices().filter(i => i.props.children.props.style.color === '#FFF').map(i => i.props.children.props.children)
    }
  }

  it.each([
    ['a choice the server dropped', [5], []],
    ['a question that was reset', [5], undefined],
    ['a recovered choice', [], [3]],
    ['a rolled back choice', [4], [2]]
  ])('shows %s while it is open', (_case, before, after) => {
    const sheet = open(before)
    expect(sheet.highlighted()).toEqual(before)
    sheet.show(after)
    expect(sheet.highlighted()).toEqual(after ?? [])
  })

  it('does not highlight a tap the exam refused', () => {
    const sheet = open([2])
    sheet.tap(4)
    expect(onAnswer).toHaveBeenCalledWith({ questionId: 1, answer: 4 })
    expect(sheet.highlighted()).toEqual([2])
  })

  it('highlights a tap at once, and shows the question again when the tap is settled', async () => {
    let settle: () => void = () => {}
    onAnswer.mockImplementationOnce(() => new Promise<void>(resolve => { settle = resolve }))
    const sheet = open([2])
    sheet.tap(4)
    expect(sheet.highlighted()).toEqual([4])
    // The server's list comes first, then the tap settles.
    sheet.show([])
    await act(async () => settle())
    expect(sheet.highlighted()).toEqual([])
  })

  it('does not highlight a confidence the exam refused', () => {
    const sheet = open([2])
    sheet.tapLevel('unsure')
    expect(onConfidence).toHaveBeenCalledWith(1, ConfidenceLevel.Unsure)
    expect(sheet.levels()).toEqual(['sure'])
  })

  it('highlights a tapped confidence at once, and shows the question again when the tap is settled', async () => {
    const settles: (() => void)[] = []
    onConfidence.mockImplementation(() => new Promise<void>(resolve => { settles.push(resolve) }))
    const sheet = open([2])
    sheet.tapLevel('unsure')
    sheet.tapLevel('random')
    expect(sheet.levels()).toEqual(['random'])
    await act(async () => settles[0]())
    expect(sheet.levels()).toEqual(['random'])
    sheet.showLevel(ConfidenceLevel.Random)
    await act(async () => settles[1]())
    expect(sheet.levels()).toEqual(['random'])
    // Kept nowhere: the question's own is shown again.
    sheet.tapLevel('unsure')
    await act(async () => settles[2]())
    expect(sheet.levels()).toEqual(['random'])
    onConfidence.mockReset()
  })

  it('an older tap that settles does not undo a newer one', async () => {
    const settles: (() => void)[] = []
    onAnswer.mockImplementation(() => new Promise<void>(resolve => { settles.push(resolve) }))
    const sheet = open([], QuestionAnswerType.MultipleChoice)
    sheet.tap(1)
    sheet.tap(3)
    expect(sheet.highlighted()).toEqual([1, 3])
    sheet.show([1])
    await act(async () => settles[0]())
    expect(sheet.highlighted()).toEqual([1, 3])
    sheet.show([1, 3])
    await act(async () => settles[1]())
    expect(sheet.highlighted()).toEqual([1, 3])
    onAnswer.mockReset()
  })

  it('keeps the latest of several quick multiple choice taps', () => {
    const sheet = open([], QuestionAnswerType.MultipleChoice)
    sheet.tap(1)
    sheet.show([1])
    sheet.tap(3)
    sheet.show([1])
    sheet.show([1, 3])
    expect(sheet.highlighted()).toEqual([1, 3])
    expect(onAnswer.mock.calls.map(([call]) => call.answer)).toEqual([1, 3])
  })

  // The sheet closes itself only when the tap leaves the last question answered.
  it('counts the next multiple choice tap from the shown list', () => {
    const sheet = open([5], QuestionAnswerType.MultipleChoice, true)
    sheet.show([])
    sheet.tap(5)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
