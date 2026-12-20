import { AnswerSheet, getExamEndTime, keepEarlierSheets, MAX_EARLIER_CHARS, MAX_EARLIER_SHEETS, sheetBefore, TYPING_MERGE_MS } from '../answerBackupHistory'

// Same cases as the web copy (touchstudyfe TouchStudy.Student src/services/answerBackupHistory.ts): change both together.
const q = (id: number, answer: number[], time: number) => ({ id, selectedAnswers: answer, answerTime: time, duration: 1000 })
const sheet = (time: number, ...questions: ReturnType<typeof q>[]) => ({ lastAnswerTime: time, runningTime: time, questions })

const t1 = sheet(100, q(1, [2], 100), q(2, [], 0))
const t2 = keepEarlierSheets(t1, sheet(200, q(1, [3], 100), q(2, [], 0)))
const t3 = keepEarlierSheets(t2, sheet(300, q(1, [3], 100), q(2, [4], 300)))

describe('keepEarlierSheets', () => {
  it('holds only what each tap changed', () =>
    expect(t3.earlier).toEqual([
      { lastAnswerTime: 100, runningTime: 100, questions: [q(1, [2], 100)] },
      { lastAnswerTime: 200, runningTime: 200, questions: [q(2, [], 0)] }
    ]))

  it('keeps at most 500 taps, oldest dropped', () => {
    let s: AnswerSheet = sheet(1, q(1, [1], 1))
    for (let i = 2; i <= 600; i++) s = keepEarlierSheets(s, sheet(i, q(1, [i], 1)))
    expect(MAX_EARLIER_SHEETS).toBe(500)
    expect(s.earlier).toHaveLength(500)
    expect(s.earlier?.[0].lastAnswerTime).toBe(100)
  })

  it('has no history from nothing, or from a sheet with other questions', () => {
    expect(keepEarlierSheets(undefined, t1).earlier).toEqual([])
    expect(keepEarlierSheets(sheet(50, q(9, [1], 50)), t1).earlier).toEqual([])
  })
})

describe('sheetBefore', () => {
  it('is the last sheet before the end, with its in-time values', () => {
    expect(sheetBefore(t3, 250)).toEqual({ ...sheet(200, q(1, [3], 100), q(2, [], 0)), earlier: t3.earlier.slice(0, 1) })
    expect(sheetBefore(t3, 150)).toEqual(t1)
    // Made exactly at the end: in time.
    expect(sheetBefore(t3, 100)).toEqual(t1)
  })

  it('brings back an answer cleared after the end', () =>
    expect(sheetBefore(keepEarlierSheets(t1, sheet(200, q(1, [], 100), q(2, [], 0))), 150)).toEqual(t1))

  it('is nothing when no earlier sheet is in time, and never the refused sheet itself', () => {
    expect(sheetBefore(t3, 99)).toBeUndefined()
    expect(sheetBefore(sheet(100, q(1, [2], 100)), 999)).toBeUndefined()
  })

  it('goes further back when the end moved earlier again', () =>
    expect(sheetBefore(sheetBefore(t3, 250)!, 150)).toEqual(t1))

  it('is nothing when the refused sheet was in time: that refusal was not about the time', () =>
    expect(sheetBefore(t3, 300)).toBeUndefined())

  it('drops the marks and keeps the rest', () => {
    const guest = { domain: 'a', isLearningSpace: false }
    expect(sheetBefore({ ...t2, guest, rejected: true, rejectedAt: 5, retry: { attempts: 1 } }, 150)).toEqual({ ...t1, guest })
  })
})

describe('typing in one text answer', () => {
  const typed = (time: number, value: string) => ({
    lastAnswerTime: time,
    questions: [{ id: 1, textualAnswers: [value] }, { id: 2 }]
  })

  it('keeps one step per 5 s of typing in one question', () => {
    expect(TYPING_MERGE_MS).toBe(5000)
    let sheet = keepEarlierSheets(null, typed(0, 'v0'))
    for (let s = 1; s <= 12; s++) sheet = keepEarlierSheets(sheet, typed(s * 1000, `v${s}`))
    expect(sheet.earlier.map(e => e.lastAnswerTime)).toEqual([0, 5000, 10000])
    expect(sheetBefore(sheet, 7000)).toMatchObject({
      lastAnswerTime: 5000,
      questions: [{ id: 1, textualAnswers: ['v5'] }, { id: 2 }]
    })
  })

  it('keeps a finished answer that is edited again much later', () => {
    let sheet = keepEarlierSheets(null, typed(0, '1'))
    sheet = keepEarlierSheets(sheet, typed(1000, '12'))
    sheet = keepEarlierSheets(sheet, typed(60_000, '123'))
    expect(sheetBefore(sheet, 50_000)).toMatchObject({
      lastAnswerTime: 1000,
      questions: [{ id: 1, textualAnswers: ['12'] }, { id: 2 }]
    })
  })

  it('keeps a confidence change made between two typing steps', () => {
    const rated = (time: number, value: string, confidence?: number) => ({
      lastAnswerTime: time,
      questions: [{ id: 1, textualAnswers: [value], duration: time, confidence }, { id: 2 }]
    })
    let sheet = keepEarlierSheets(null, rated(0, 'v0'))
    sheet = keepEarlierSheets(sheet, rated(1000, 'v1'))
    sheet = keepEarlierSheets(sheet, rated(2000, 'v1', 3))
    sheet = keepEarlierSheets(sheet, rated(3000, 'v2', 3))
    sheet = keepEarlierSheets(sheet, rated(4000, 'v3', 3))
    expect(sheet.earlier.map(e => e.lastAnswerTime)).toEqual([0, 1000, 2000])
    expect(sheetBefore(sheet, 2000)).toMatchObject({
      lastAnswerTime: 2000,
      questions: [{ id: 1, textualAnswers: ['v1'], confidence: 3 }, { id: 2 }]
    })
  })

  it('never merges away a tap on another question', () => {
    const two = (time: number, a: string, b?: string) => ({
      lastAnswerTime: time,
      questions: [{ id: 1, textualAnswers: [a] }, b ? { id: 2, selectedAnswers: [b] } : { id: 2 }]
    })
    let sheet = keepEarlierSheets(null, two(0, 'a'))
    sheet = keepEarlierSheets(sheet, two(1000, 'ab'))
    sheet = keepEarlierSheets(sheet, two(2000, 'ab', 'x'))
    sheet = keepEarlierSheets(sheet, two(3000, 'abc', 'x'))
    expect(sheet.earlier.map(e => e.lastAnswerTime)).toEqual([0, 1000, 2000])
  })

  it('drops the oldest steps over the size limit', () => {
    let sheet = keepEarlierSheets(null, typed(0, 'x'))
    for (let i = 1; i <= 60; i++) sheet = keepEarlierSheets(sheet, typed(i * 6000, `${i}`.repeat(5000)))
    expect(MAX_EARLIER_CHARS).toBe(200_000)
    expect(JSON.stringify(sheet.earlier).length).toBeLessThanOrEqual(200_000)
    expect(sheet.earlier[sheet.earlier.length - 1].lastAnswerTime).toBe(59 * 6000)
  })
})

describe('getExamEndTime', () => {
  const err = (status: number, data: object) => ({ response: { status, data } })

  it('reads a 420 ExamHasFinished only', () => {
    expect(getExamEndTime(err(420, { errorKey: 'ExamHasFinished', examEndTime: 123 }))).toBe(123)
    expect(getExamEndTime(undefined)).toBeUndefined()
    expect(getExamEndTime(err(420, { errorKey: 'ExamHasFinished' }))).toBeUndefined()
    expect(getExamEndTime(err(420, { errorKey: 'Other', examEndTime: 1 }))).toBeUndefined()
    expect(getExamEndTime(err(423, { errorKey: 'ExamHasFinished', examEndTime: 1 }))).toBeUndefined()
  })
})
