import { areLateAnswersTold, forgetLateAnswers, lateAnswersHidden, noteLateAnswers, noteSavedAnswers, onLateAnswer, pickLateAnswers, takeLateAnswers } from '../lateAnswers'

const KEY = 'rc.1.AB12C.7'
const OTHER = 'rc.1.ZZ99Z.7'
const late = { questionId: 2, selectedAnswers: [3], answerTime: 500 }

afterEach(() => {
  jest.restoreAllMocks()
  ;[KEY, OTHER].forEach(forgetLateAnswers)
})

it('tells the same answer once, each attempt on its own', () => {
  noteLateAnswers(KEY, [late])
  noteLateAnswers(OTHER, [late])
  expect(takeLateAnswers(KEY)).toBe(true)
  noteLateAnswers(KEY, [late])
  expect(takeLateAnswers(KEY)).toBe(false)
  expect(areLateAnswersTold(KEY)).toBe(true)
  expect(takeLateAnswers(OTHER)).toBe(true)
})

it.each([
  ['the older answer of the sheet made in time', { selectedAnswers: [1], answerTime: 100 }, true],
  ['the same answer', { selectedAnswers: [3], answerTime: 100 }, false],
  ['a newer answer', { selectedAnswers: [1], answerTime: 600 }, false]
])('saved later: %s', (_, saved, isWaiting) => {
  noteLateAnswers(KEY, [late])
  noteSavedAnswers(KEY, [{ questionId: 2, ...saved }])
  expect(takeLateAnswers(KEY)).toBe(isWaiting)
})

it.each([
  [1000, true],
  [2500, false]
])('the app hides the message after %d ms: waits again %s', (ms, isWaiting) => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(10_000)
  noteLateAnswers(KEY, [late], true)
  now.mockReturnValue(10_000 + ms)
  lateAnswersHidden(KEY)
  expect(takeLateAnswers(KEY)).toBe(isWaiting)
})

it('calls the listener only when an answer waits', () => {
  const listener = jest.fn()
  const stop = onLateAnswer(listener)
  noteLateAnswers(KEY, [])
  noteLateAnswers(KEY, [late], true)
  expect(listener).not.toHaveBeenCalled()
  noteLateAnswers(KEY, [{ ...late, selectedAnswers: [4] }])
  expect(listener).toHaveBeenCalledTimes(1)
  stop()
})

it('picks the questions whose answer differs: not a star, a confidence or a time', () => {
  const inTime = [
    { id: 1, selectedAnswers: [1], answerTime: 1 },
    { id: 2, selectedAnswers: [], answerTime: 0 },
    { id: 3, textualAnswers: ['a'], answerTime: 2 }
  ]
  const refused = [
    { id: 1, selectedAnswers: [1], answerTime: 9, isStar: true, confidence: 2 },
    { id: 2, selectedAnswers: [3], answerTime: 8 },
    { id: 3, textualAnswers: ['ab'], answerTime: 7 }
  ]
  expect(pickLateAnswers(refused, inTime).map(answer => answer.questionId)).toEqual([2, 3])
})
