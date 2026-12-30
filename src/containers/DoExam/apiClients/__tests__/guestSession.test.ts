import { answerQuestionExam, finishExam } from '..'

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('@/services/api/apiClient', () => ({ api: { post: jest.fn() } }))
jest.mock('@/utils/helpers', () => ({ getIdLinkAccount: jest.fn(() => undefined) }))
const { api } = jest.requireMock('@/services/api/apiClient') as { api: { post: jest.Mock } }

const guestSession = { token: 'tok-1', code: 'AB12C', domain: 'acme', isLearningSpace: false }
const body = { lastAnswerTime: 1, runningTime: 1, questions: [] }

beforeEach(() => jest.clearAllMocks())

it('answer and finish carry the given guest session to the interceptor', () => {
  answerQuestionExam('AB12C', body, guestSession)
  finishExam('AB12C', guestSession)
  expect(api.post.mock.calls.map(call => call[2])).toEqual([{ guestSession }, { guestSession }])
})

it('without one they add no request config', () => {
  answerQuestionExam('AB12C', body)
  finishExam('AB12C')
  expect(api.post.mock.calls.map(call => call[2])).toEqual([undefined, undefined])
})

it('a guest answer carries its attempt id', () => {
  answerQuestionExam('AB12C', body, guestSession, 7)
  expect(api.post.mock.calls[0][2]).toEqual({ guestSession, params: { studentExamSessionId: 7 } })
})

it('a student answer carries no attempt id', () => {
  answerQuestionExam('AB12C', body)
  expect(api.post.mock.calls[0][2]).toBeUndefined()
  expect(api.post.mock.calls[0][2]?.params).toBeUndefined()
})

it('the guest backup flush is pinned to its attempt when known', () => {
  const { flushGuestAnswersApi } = require('@/containers/GuestExam/apiClients')
  flushGuestAnswersApi({ ...guestSession, studentExamSessionId: 9 }, body)
  flushGuestAnswersApi(guestSession, body)
  expect(api.post.mock.calls[0][2].params).toEqual({ studentExamSessionId: 9 })
  expect(api.post.mock.calls[1][2].params).toBeUndefined()
})
