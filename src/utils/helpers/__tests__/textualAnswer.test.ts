jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('react-native-device-info', () => ({
  getUniqueId: jest.fn(() => Promise.resolve('test-id')),
  getSystemName: jest.fn(() => 'iOS'),
  getSystemVersion: jest.fn(() => '18.7'),
  getVersion: jest.fn(() => '1.0.12'),
  getModel: jest.fn(() => 'iPhone'),
  getBuildNumber: jest.fn(() => '5'),
}))
jest.mock('@/hooks/useActivityTracking', () => ({ trackErrorStandalone: jest.fn() }))
jest.mock('@/services/api/apiClient', () => ({ api: {} }))
jest.mock('@/store/useAuthStore', () => ({}))

import { isTextualAnswerEmpty, hasAnyTextualAnswer, hasBlankTextAnswer, stripHtml } from '../index'

describe('textualAnswer helpers', () => {
  it('stripHtml is exported and functional', () => {
    expect(stripHtml('<p>Hello <b>World</b></p>')).toBe('Hello World')
    expect(stripHtml('')).toBe('')
  })

  it('isTextualAnswerEmpty handles empty values', () => {
    expect(isTextualAnswerEmpty()).toBe(true)
    expect(isTextualAnswerEmpty('')).toBe(true)
    expect(isTextualAnswerEmpty('   ')).toBe(true)
    expect(isTextualAnswerEmpty('<p></p>')).toBe(true)
    expect(isTextualAnswerEmpty('<p><br></p>')).toBe(true)
    expect(isTextualAnswerEmpty('<br>')).toBe(true)
  })

  it('isTextualAnswerEmpty handles math and html correctly without error', () => {
    expect(isTextualAnswerEmpty('$x + 1$')).toBe(false)
    expect(isTextualAnswerEmpty('<span class="math-chip">...</span>')).toBe(false)
    expect(isTextualAnswerEmpty('<p>Answer 1</p>')).toBe(false)
  })

  it('isTextualAnswerEmpty has the same definition as isBlankTextAnswer (a lone $ is text, zero-width is empty)', () => {
    expect(isTextualAnswerEmpty('$')).toBe(false)
    expect(isTextualAnswerEmpty('\u200B')).toBe(true)
    expect(isTextualAnswerEmpty('<p>&nbsp;\uFEFF</p>')).toBe(true)
    expect(isTextualAnswerEmpty('<img src="a.png">')).toBe(false)
  })

  it('hasAnyTextualAnswer detects answers', () => {
    expect(hasAnyTextualAnswer([])).toBe(false)
    expect(hasAnyTextualAnswer(['', '<p></p>'])).toBe(false)
    expect(hasAnyTextualAnswer(['', 'Valid answer'])).toBe(true)
  })

  it('hasBlankTextAnswer blocks submit when ANY box is blank', () => {
    expect(hasBlankTextAnswer(['A', ''])).toBe(true)
    expect(hasBlankTextAnswer(['<p>A</p>', '<p>\u200B</p>'])).toBe(true)
    expect(hasBlankTextAnswer(['A', '<img src="a.png">', '$x$'])).toBe(false)
    expect(hasBlankTextAnswer(['A', '<p>&#160;</p>'])).toBe(true)
    expect(hasBlankTextAnswer(['A', '<p>&#x200B;</p>'])).toBe(true)
    expect(hasBlankTextAnswer(['A', '<5>'])).toBe(false)
    expect(hasBlankTextAnswer(['A'])).toBe(false)
    expect(hasBlankTextAnswer([])).toBe(false)
    expect(hasBlankTextAnswer(undefined)).toBe(false)
  })
})

describe('answerRefusedMessage', () => {
  const { answerRefusedMessage } = require('..')
  const t = (key: string) => key
  it('replaces an invalid-request code with one plain sentence', () => {
    expect(answerRefusedMessage(t, 'InvalidRequest: AnswerTimeIsInvalid')).toBe('answer_not_saved_reloaded')
  })
  it('shows any other message as it is', () => {
    expect(answerRefusedMessage(t, 'Exam is paused')).toBe('Exam is paused')
  })
  it('says the answers were reloaded only for refusals that a reload fixes', () => {
    expect(answerRefusedMessage(t, 'InvalidRequest: InvalidRunningTime: Less than old value')).toBe('answer_not_saved_reloaded')
    expect(answerRefusedMessage(t, 'InvalidRequest: AnswerTimeIsGreaterThanEndTime')).toBe('answer_not_accepted')
    expect(answerRefusedMessage(t, 'InvalidRequest: SomethingNew')).toBe('answer_not_accepted')
  })
})
