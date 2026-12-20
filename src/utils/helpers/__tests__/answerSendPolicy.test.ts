import { forgetSentTimes, sendWithRightClock, autoResendDelay, reconnectDelay, rejoinDelay, clampAnswerTimes, isFutureStampRefusal, isPermanentRefusal, isQuestionSetRefusal, isSelectionDropped, lowerSheetTimes, networkResendDelay, nextSendAt, slowResendDelay, overlaySheetAnswers, pickChangedQuestions, pickJitter, shouldReloadQuestions, shouldResendFull } from '../answerSendPolicy'

describe('shouldResendFull', () => {
  it('only for a partial send refused with QuestionIdsDoNotMatch', () => {
    expect(shouldResendFull(true, { status: 0, message: 'InvalidRequest: QuestionIdsDoNotMatch' })).toBe(true)
    expect(shouldResendFull(false, { status: 0, message: 'InvalidRequest: QuestionIdsDoNotMatch' })).toBe(false)
    expect(shouldResendFull(true, { status: 0, message: 'InvalidRequest: AnswerTimeIsInvalid' })).toBe(false)
    expect(shouldResendFull(true, { status: 1 })).toBe(false)
    expect(shouldResendFull(true, null)).toBe(false)
  })
})

describe('pickChangedQuestions', () => {
  it('keeps only changed ids in their order', () => {
    const questions = [{ questionId: 1 }, { questionId: 2 }, { questionId: 3 }]
    expect(pickChangedQuestions(questions, new Set([3, 1]))).toEqual([{ questionId: 1 }, { questionId: 3 }])
  })

  it('returns nothing when no id changed', () => {
    expect(pickChangedQuestions([{ questionId: 1 }], new Set())).toEqual([])
  })
})

describe('send pacing', () => {
  it('waits idle + jitter after the last change', () => {
    expect(nextSendAt(10_000, 10_000, 500)).toBe(12_500)
  })

  it('never waits past the max wait from the first unsent change', () => {
    expect(nextSendAt(14_000, 10_000, 2000)).toBe(15_000)
  })

  it('picks a jitter in 0..1999', () => {
    expect(pickJitter(() => 0)).toBe(0)
    expect(pickJitter(() => 0.9999)).toBe(1999)
  })
})

describe('shouldReloadQuestions', () => {
  it('ids equal -> no reload', () => {
    expect(shouldReloadQuestions([1, 2, 3], [3, 2, 1], false, true)).toBe(false)
  })

  it('server has a new id -> reload', () => {
    expect(shouldReloadQuestions([1, 2, 3, 4], [1, 2, 3], false, true)).toBe(true)
  })

  it('screen has a removed id -> reload', () => {
    expect(shouldReloadQuestions([1, 3], [1, 2, 3], false, true)).toBe(true)
  })

  it('ids present win over the flag', () => {
    expect(shouldReloadQuestions([1, 2], [1, 2], true, false)).toBe(false)
  })

  it('no field + partial ignores the flag', () => {
    expect(shouldReloadQuestions(undefined, [1, 2], true, true)).toBe(false)
  })

  it('no field + full uses the flag', () => {
    expect(shouldReloadQuestions(undefined, [1, 2], true, false)).toBe(true)
  })
})

describe('autoResendDelay', () => {
  it('waits 2, 3.5 and 5 s, 30% shorter or longer, then stops', () => {
    expect(autoResendDelay(0, false, false, () => 0)).toBe(1400)
    expect(autoResendDelay(1, false, false, () => 0.5)).toBe(3500)
    expect(autoResendDelay(2, false, false, () => 1)).toBe(6500)
    expect(autoResendDelay(3, false, false, () => 0)).toBeUndefined()
  })

  it('then every 21 to 39 s', () => {
    expect(slowResendDelay(() => 0)).toBe(21000)
    expect(slowResendDelay(() => 1)).toBe(39000)
  })

  it('is not for a network error or a pause', () => {
    expect(autoResendDelay(0, true, false)).toBeUndefined()
    expect(autoResendDelay(0, false, true)).toBeUndefined()
  })
})

describe('isFutureStampRefusal', () => {
  it('is only the refusal of a time ahead of the server clock', () => {
    expect(isFutureStampRefusal({ status: 0, message: 'InvalidRequest: LastAnswerTimeInFuture' })).toBe(true)
    expect(isFutureStampRefusal({ status: 0, message: 'InvalidRequest: LastAnswerTimeInFuture2' })).toBe(false)
    expect(isFutureStampRefusal({ status: 0, message: 'InvalidRequest: AnswerTimeIsInvalid' })).toBe(false)
    expect(isFutureStampRefusal({ status: 1, message: 'InvalidRequest: LastAnswerTimeInFuture' })).toBe(false)
    expect(isFutureStampRefusal({ status: 0 })).toBe(false)
    expect(isFutureStampRefusal(null)).toBe(false)
  })
})

describe('clampAnswerTimes', () => {
  it('lowers the sheet time to now, and the question times to it', () => {
    const sheet = { lastAnswerTime: 900, runningTime: 5, questions: [{ id: 1, answerTime: 100 }, { id: 2, answerTime: 900 }, { id: 3 }] }
    expect(clampAnswerTimes(sheet, 500)).toEqual({ lastAnswerTime: 500, runningTime: 5, questions: [{ id: 1, answerTime: 100 }, { id: 2, answerTime: 500 }, { id: 3 }] })
    expect(sheet.lastAnswerTime).toBe(900)
  })
  it('lowers a question time above a sheet time that is already right', () => {
    expect(clampAnswerTimes({ lastAnswerTime: 400, questions: [{ answerTime: 900 }] }, 500)).toEqual({ lastAnswerTime: 400, questions: [{ answerTime: 400 }] })
  })
  it('gives the same object when nothing changes', () => {
    const sheet = { lastAnswerTime: 400, questions: [{ answerTime: 400 }, {}] }
    expect(clampAnswerTimes(sheet, 500)).toBe(sheet)
  })
})

describe('isSelectionDropped', () => {
  const sent = [{ questionId: 1, selectedAnswers: [2, 5] }]

  it('same choices, in any order: no', () => {
    expect(isSelectionDropped(sent, [{ questionId: 1, answers: ['5', '2'] }])).toBe(false)
  })
  it('returned empty: yes', () => {
    expect(isSelectionDropped(sent, [{ questionId: 1, answers: [] }])).toBe(true)
  })
  it('one of two choices missing: yes', () => {
    expect(isSelectionDropped(sent, [{ questionId: 1, answers: ['2'] }])).toBe(true)
  })
  it('question or list not in the response: no', () => {
    expect(isSelectionDropped(sent, [{ questionId: 2, answers: [] }])).toBe(false)
    expect(isSelectionDropped(sent, undefined)).toBe(false)
  })
  it('a text answer or no choice: no', () => {
    const returned = [{ questionId: 1, answers: [] }]
    expect(isSelectionDropped([{ questionId: 1, selectedAnswers: [2], textualAnswers: ['x'] }], returned)).toBe(false)
    expect(isSelectionDropped([{ questionId: 1 }], returned)).toBe(false)
  })
})

describe('networkResendDelay', () => {
  it('waits 5, 10, 20 s, then 30 s for every later attempt, 30% shorter or longer', () => {
    expect([0, 1, 2, 3, 4].map(attempt => networkResendDelay(attempt, () => 0.5))).toEqual([5000, 10000, 20000, 30000, 30000])
    expect([networkResendDelay(3, () => 0), networkResendDelay(3, () => 1)]).toEqual([21000, 39000])
  })
})

describe('reconnectDelay', () => {
  it('spreads a class that comes back together over 3 s', () => {
    expect([0, 0.5, 1].map(x => reconnectDelay(() => x))).toEqual([0, 1500, 3000])
  })
})

describe('rejoinDelay', () => {
  it('waits 2 to 3 s', () => {
    expect([0, 1].map(x => rejoinDelay(() => x))).toEqual([2000, 3000])
  })
})

describe('isPermanentRefusal', () => {
  it('is a 4xx that does not pass by waiting', () => {
    expect([400, 403, 426].map(isPermanentRefusal)).toEqual([true, true, true])
    expect([undefined, 401, 408, 409, 423, 425, 429, 500, 503].some(isPermanentRefusal)).toBe(false)
  })
})

describe('isQuestionSetRefusal', () => {
  const refused = { status: 0, message: 'InvalidRequest: QuestionIdsDoNotMatch' }
  it('is a full send refused for question ids', () => {
    expect(isQuestionSetRefusal(false, refused)).toBe(true)
  })
  it('is not a partial send (that one is resent full) nor another refusal', () => {
    expect(isQuestionSetRefusal(true, refused)).toBe(false)
    expect(isQuestionSetRefusal(false, { status: 0, message: 'InvalidRequest: AnswerTimeIsInvalid' })).toBe(false)
    expect(isQuestionSetRefusal(false, { status: 1 })).toBe(false)
  })
})

describe('overlaySheetAnswers', () => {
  it('keeps sheet answers for questions still there, leaves new ones, drops deleted ones', () => {
    const reloaded = [
      { id: 2, selectedAnswers: [], duration: 0, answerTime: 0, isStar: false },
      { id: 3, selectedAnswers: [1], duration: 5, answerTime: 10, isStar: false },
      { id: 9, selectedAnswers: [], duration: 0, answerTime: 0, isStar: false }
    ]
    const sheet = [
      { questionId: 1, selectedAnswers: [4], duration: 1, answerTime: 50, isStar: false },
      { questionId: 2, selectedAnswers: [2], duration: 3, answerTime: 60, isStar: true, confidence: 1, isActivelyAnswered: true },
      { questionId: 3, selectedAnswers: [1], duration: 5, answerTime: 10, isStar: false }
    ]
    expect(overlaySheetAnswers(reloaded, sheet)).toEqual([
      { id: 2, selectedAnswers: [2], duration: 3, answerTime: 60, isStar: true, confidence: 1 },
      { id: 3, selectedAnswers: [1], duration: 5, answerTime: 10, isStar: false },
      { id: 9, selectedAnswers: [], duration: 0, answerTime: 0, isStar: false }
    ])
  })
})

describe('lowerSheetTimes', () => {
  it('takes the clock error out of the running time and the question that holds it', () => {
    const sheet = { lastAnswerTime: 3_700, runningTime: 3_650, questions: [{ answerTime: 40, duration: 30 }, { answerTime: 3_700, duration: 3_620 }] }
    expect(lowerSheetTimes({ lastAnswerTime: 3_700_000, runningTime: 3_650_000, questions: [{ answerTime: 40_000, duration: 30_000 }, { answerTime: 3_700_000, duration: 3_620_000 }] }, 100_000))
      .toEqual({ lastAnswerTime: 100_000, runningTime: 50_000, questions: [{ answerTime: 40_000, duration: 30_000 }, { answerTime: 100_000, duration: 20_000 }] })
  })
  it('leaves the durations when no new question holds the error: the server may have saved them', () => {
    const sheet = { lastAnswerTime: 103_000, runningTime: 90_000, questions: [{ answerTime: 40_000, duration: 60_000 }, { answerTime: 103_000, duration: 2_000 }] }
    expect(lowerSheetTimes(sheet, 100_000)).toEqual({ lastAnswerTime: 100_000, runningTime: 90_000, questions: [{ answerTime: 40_000, duration: 60_000 }, { answerTime: 100_000, duration: 2_000 }] })
  })
})

describe('sendWithRightClock beside what was sent before', () => {
  const NOW = 1_000_000
  const attempt = { key: 'rc.1.AB12C.7' }
  const sendOnce = (sheet: { lastAnswerTime: number; runningTime: number; questions: { questionId: number; answerTime: number; duration: number }[] }, send: jest.Mock) =>
    sendWithRightClock(sheet, send, () => Promise.resolve(), () => NOW, attempt)
  const lost = { lastAnswerTime: NOW + 30_000, runningTime: 42_000, questions: [{ questionId: 2, answerTime: NOW + 30_000, duration: 42_000 }] }
  const saved = () => jest.fn().mockResolvedValue({ data: { status: 1 } })
  beforeEach(() => forgetSentTimes(attempt.key))

  it('the running time covers an answer the server may hold and the sheet has no more', async () => {
    await expect(sendOnce(lost, jest.fn().mockRejectedValue(new Error('Network Error')))).rejects.toThrow()
    const send = saved()
    await sendOnce({ lastAnswerTime: NOW, runningTime: 44_000, questions: [{ questionId: 4, answerTime: NOW, duration: 4000 }] }, send)
    expect(send.mock.calls[0][0].runningTime).toBe(46_000)
  })

  it('refused as ahead or as older, it goes out just after the latest time the server may hold', async () => {
    await sendOnce({ ...lost, lastAnswerTime: NOW + 50_000 }, saved())
    // Sent with a clock further ahead than the server takes: not on the server.
    await expect(sendOnce({ ...lost, lastAnswerTime: NOW + 90_000 }, jest.fn().mockRejectedValue(new Error('Bad gateway')))).rejects.toThrow()
    for (const [lastAnswerTime, message] of [[NOW + 95_000, 'LastAnswerTimeInFuture'], [NOW, 'LastAnswerTimeMustBeGreaterThanOldLastAnswerTime']] as const) {
      const send = saved().mockResolvedValueOnce({ data: { status: 0, message: `InvalidRequest: ${message}` } })
      await sendOnce({ lastAnswerTime, runningTime: 99_000, questions: [{ questionId: 4, answerTime: lastAnswerTime, duration: 1000 }] }, send)
      expect(send.mock.calls[1][0].lastAnswerTime).toBeGreaterThan(NOW + 50_000)
      expect(send.mock.calls[1][0].lastAnswerTime).toBeLessThanOrEqual(NOW + 50_002)
    }
  })

  it('a sheet made after the correction has at least the running time sent before', async () => {
    await sendOnce({ ...lost, runningTime: 90_000 }, saved())
    const send = saved()
    await sendOnce({ lastAnswerTime: NOW + 59_000, runningTime: 10_000, questions: [{ questionId: 4, answerTime: NOW, duration: 1000 }] }, send)
    expect(send.mock.calls[0][0].runningTime).toBe(90_000)
  })

  it('after the correction an answer is not sent with a shorter duration than before; with a right clock it is', async () => {
    const sheetOf = (lastAnswerTime: number, duration: number) => ({ lastAnswerTime, runningTime: 90_000, questions: [{ questionId: 4, answerTime: NOW - 60_000, duration }] })
    await sendOnce(sheetOf(NOW - 2000, 30_000), saved())
    const send = saved()
    await sendOnce(sheetOf(NOW - 1000, 10_000), send)
    expect(send.mock.calls[0][0].questions[0].duration).toBe(10_000)
    send.mockResolvedValueOnce({ data: { status: 0, message: 'InvalidRequest: LastAnswerTimeInFuture' } })
    await sendOnce(sheetOf(NOW + 90_000, 10_000), send)
    await sendOnce(sheetOf(NOW + 1000, 11_000), send)
    expect(send.mock.calls.slice(2).map(([sheet]) => sheet.questions[0].duration)).toEqual([30_000, 30_000])
  })

  it('a sheet made by a right clock goes out as it is', async () => {
    const first = { lastAnswerTime: NOW - 5000, runningTime: 10_000, questions: [{ questionId: 2, answerTime: NOW - 5000, duration: 10_000 }] }
    const next = { lastAnswerTime: NOW, runningTime: 15_000, questions: [{ ...first.questions[0], duration: 12_000 }, { questionId: 4, answerTime: NOW, duration: 3000 }] }
    await sendOnce(first, saved())
    const send = saved()
    await sendOnce(next, send)
    expect(send.mock.calls).toHaveLength(1)
    expect(send.mock.calls[0][0]).toBe(next)
  })

  it('a refused sheet is not one the server may hold', async () => {
    await sendOnce(lost, jest.fn().mockResolvedValue({ data: { status: 0, message: 'InvalidRequest: QuestionAnswerIsInvalid' } }))
    const next = { lastAnswerTime: NOW, runningTime: 44_000, questions: [{ questionId: 4, answerTime: NOW, duration: 4000 }] }
    const send = jest.fn().mockResolvedValue({ data: { status: 0, message: 'InvalidRequest: LastAnswerTimeMustBeGreaterThanOldLastAnswerTime' } })
    await sendOnce(next, send)
    expect(send.mock.calls).toEqual([[next]])
  })
})
