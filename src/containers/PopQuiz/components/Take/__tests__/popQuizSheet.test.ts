import { QuestionAnswerType } from '@/utils/enums'
import {
  buildPopQuizSheet,
  blocksNextOnBlankBox,
  hasBlankTextBox,
  isSameTextAnswer,
  nonBlankTextAnswers,
  popQuizChoiceMode,
  removeTextBox,
  restampRefused,
  toAnswerRequest
} from '../popQuizSheet'

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)

const timing = { now: 100_000, questionStartTime: 95_000, sessionStartTime: 90_000, initialRunningTime: 0 }
const q1 = { id: 1, questionAnswerType: QuestionAnswerType.SingleChoice }
const q2 = { id: 2, questionAnswerType: QuestionAnswerType.SingleChoice }

const sheet = (input: Partial<Parameters<typeof buildPopQuizSheet>[0]>) =>
  buildPopQuizSheet({ questions: [q1, q2], previous: null, questionId: 1, selected: [], textual: [], timing, ...input })

it('stamps the tapped question with the tap time', () => {
  const s = sheet({ questionId: 1, selected: [2] })
  expect(s.questions).toEqual([
    { id: 1, selectedAnswers: [2], duration: 5000, isStar: false, answerTime: 100_000 },
    { id: 2, selectedAnswers: [], duration: 0, isStar: false, answerTime: 0 }
  ])
  expect(s).toMatchObject({ lastAnswerTime: 100_000, runningTime: 10_000 })
})

it('keeps another unsent question and its own tap time', () => {
  const first = sheet({ questionId: 2, selected: [3] })
  const s = sheet({ previous: first, questionId: 1, selected: [1], timing: { ...timing, now: 104_000 } })
  expect(s.questions[1]).toEqual(first.questions[1])
  expect(s.questions[0].answerTime).toBe(104_000)
})

it('goes back to the saved value when the answer is emptied', () => {
  const questions = [{ ...q1, selectedAnswers: [4], duration: 3000, answerTime: new Date(80_000).toISOString() }, q2]
  const tapped = sheet({ questions, questionId: 1, selected: [1] })
  expect(sheet({ questions, previous: tapped, questionId: 1, selected: [] }).questions[0]).toMatchObject({
    selectedAnswers: [4],
    duration: 3000,
    answerTime: 80_000
  })
})

it('leaves an emptied, never saved question unanswered', () => {
  expect(sheet({ questionId: 1, selected: [] }).questions[0]).toMatchObject({ duration: 0, answerTime: 0 })
})

it('never makes the running time less than the answered time', () => {
  const questions = [{ ...q1, selectedAnswers: [4], duration: 60_000, answerTime: new Date(80_000).toISOString() }, q2]
  expect(sheet({ questions, questionId: 1, selected: [1] }).runningTime).toBe(65_000)
})

it('ignores an unsent sheet of another attempt', () => {
  const old = sheet({ questionId: 2, selected: [3], studentExamSessionId: 7 })
  const s = sheet({ previous: old, questionId: 1, selected: [1], studentExamSessionId: 8 })
  expect(s.questions[1].selectedAnswers).toEqual([])
})

it('gives refused answers a fresh time', () => {
  const refused = sheet({ questionId: 1, selected: [2], timing: { ...timing, now: 98_000 } })
  const s = restampRefused(refused, [q1, q2], 100_000)
  expect(s.questions[0]).toEqual({ ...refused.questions[0], answerTime: 100_000 })
  expect(s.questions[1].answerTime).toBe(0)
})

it('keeps the time of an answer the server already has', () => {
  const questions = [{ ...q1, selectedAnswers: [4], duration: 3000, answerTime: new Date(80_000).toISOString() }, q2]
  const refused = sheet({ questions, questionId: 2, selected: [1] })
  expect(restampRefused(refused, questions, 110_000).questions.map(q => q.answerTime)).toEqual([80_000, 110_000])
})

it('gives a restored answer a fresh time', () => {
  const refused = sheet({ questionId: 1, selected: [2], timing: { ...timing, now: 90_000, questionStartTime: 80_000 } })
  const restored = { ...q1, selectedAnswers: [2], answerTime: new Date(90_000).toISOString(), isUnsent: true }
  expect(restampRefused(refused, [restored, q2], 100_000).questions[0].answerTime).toBe(100_000)
})

it('takes the server answer of a question answered elsewhere after the refusal', () => {
  const refused = sheet({ questionId: 1, selected: [2] })
  const fromServer = { ...q2, selectedAnswers: [5], duration: 7000, answerTime: new Date(95_000).toISOString() }
  expect(restampRefused(refused, [q1, fromServer], 100_000).questions[1]).toEqual({ id: 2, selectedAnswers: [5], duration: 7000, isStar: false, answerTime: 95_000 })
})

it('raises a refused duration to the one the server saved', () => {
  const refused = sheet({ questionId: 1, selected: [2] })
  const fromServer = { ...q1, selectedAnswers: [3], duration: 60_000, answerTime: new Date(99_000).toISOString() }
  expect(restampRefused(refused, [fromServer, q2], 100_000).questions[0]).toMatchObject({ selectedAnswers: [2], duration: 60_000, answerTime: 100_000 })
})

it('sends the sheet times unchanged', () => {
  const body = toAnswerRequest(sheet({ questionId: 1, selected: [2] }))
  expect(body).toMatchObject({ lastAnswerTime: 100_000, runningTime: 10_000 })
  expect(body.questions[0]).toMatchObject({ questionId: 1, selectedAnswers: [2], answerTime: 100_000 })
})

it('keeps a text answer as text, and treats spaces as empty', () => {
  const questions = [{ id: 1, questionAnswerType: QuestionAnswerType.ShortAnswer }]
  const answered = sheet({ questions, questionId: 1, textual: ['abc'] }).questions[0]
  expect(answered).toMatchObject({ textualAnswers: ['abc'], answerTime: 100_000 })
  expect(answered.selectedAnswers).toBeUndefined()
  expect(sheet({ questions, questionId: 1, textual: ['  '] }).questions[0]).toMatchObject({ duration: 0, answerTime: 0 })
})

it.each([
  ['abc', '<p>abc</p>', true],
  ['a b', '<p>a&nbsp;b</p>', true],
  ['x<math>1</math>', '<p>x<math>1</math>\u200B</p>', true],
  ['', '<p></p>', true],
  ['<p>abc</p>', '<p>abd</p>', false],
  ['abc', '', false]
])('compares %s with %s', (a, b, same) => expect(isSameTextAnswer(a, b)).toBe(same))

describe('text answers (PQ-05) and choice mode (PQ-06)', () => {
  const text = { id: 1, questionAnswerType: QuestionAnswerType.ShortAnswer }

  it('sends only the filled text boxes', () => {
    const s = buildPopQuizSheet({ questions: [text], previous: null, questionId: 1, selected: [], textual: ['', 'abc'], timing })
    expect(s.questions[0].textualAnswers).toEqual(['abc'])
    expect(s.questions[0].answerTime).toBeGreaterThan(0)
  })

  it('treats an editor-empty box as empty', () => {
    expect(nonBlankTextAnswers(['<p></p>', '<p>&nbsp;</p>', '\u200B', 'x'])).toEqual(['x'])
  })

  it('keeps a math-only box', () => {
    expect(nonBlankTextAnswers(['<span class="math-chip" data-latex="x"></span>'])).toHaveLength(1)
  })

  it('does not count an all-blank text answer as answered', () => {
    const s = buildPopQuizSheet({ questions: [text], previous: null, questionId: 1, selected: [], textual: ['<p></p>', ' '], timing })
    expect(s.questions[0]).toMatchObject({ answerTime: 0, duration: 0 })
  })

  it('blocks Next while a text box is blank', () => {
    expect(hasBlankTextBox(['a', ''])).toBe(true)
    expect(hasBlankTextBox(['a', '<p>&nbsp;</p>'])).toBe(true)
    expect(hasBlankTextBox(['a', 'b'])).toBe(false)
    expect(hasBlankTextBox([])).toBe(false)
  })

  it('lets MultipleCorrectAnswers take several answers', () => {
    expect(popQuizChoiceMode(QuestionAnswerType.MultipleCorrectAnswers)).toBe('multiple')
    expect(popQuizChoiceMode(QuestionAnswerType.MultipleChoice)).toBe('multiple')
    expect(popQuizChoiceMode(QuestionAnswerType.SingleChoice)).toBe('single')
    expect(popQuizChoiceMode(QuestionAnswerType.ShortAnswer)).toBe('text')
  })
})

describe('fix round 1', () => {
  it('does not block a teacher preview on a blank box', () => {
    expect(blocksNextOnBlankBox(true, true, ['', 'a'])).toBe(false)
    expect(blocksNextOnBlankBox(false, true, ['', 'a'])).toBe(true)
    expect(blocksNextOnBlankBox(false, false, ['', 'a'])).toBe(false)
  })

  it('removes a box by position and keeps the others', () => {
    expect(removeTextBox(['', 'abc', 'x'], 0)).toEqual(['abc', 'x'])
    expect(removeTextBox(['a', 'b'], 1)).toEqual(['a'])
  })
})
