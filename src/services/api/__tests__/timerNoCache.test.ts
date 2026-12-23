// Android keeps GET answers in an HTTP cache. After the device clock moves back, a kept answer looks newer than now and
// is used without asking the server, so the student sees an old timer or alarm.
import { getAlarmApi, getSuperAdminAlarmApi } from '../alarmService'
import {
  getStudentSubjectListApi,
  getSuperStudentSubjectListApi,
  getSuperTimerByIdApi,
  getSuperTimersApi,
  getTimerByIdApi,
  getTimersApi
} from '../subjectService'
import { getMySummaryApi } from '@/containers/StudyTimer/apiClients'
import { api } from '../apiClient'

jest.mock('../apiClient', () => ({ api: { get: jest.fn() } }))
jest.mock('@/services', () => require('../apiClient'))

const query = {} as Parameters<typeof getTimersApi>[1]
const summary = {} as Parameters<typeof getMySummaryApi>[0]

it.each<[string, () => unknown]>([
  ['alarm', () => getAlarmApi()],
  ['alarm without academy', () => getSuperAdminAlarmApi()],
  ['timer list', () => getStudentSubjectListApi()],
  ['timer list without academy', () => getSuperStudentSubjectListApi()],
  ['one timer', () => getTimerByIdApi(1, 2)],
  ['one timer without academy', () => getSuperTimerByIdApi(1, 2)],
  ['timeline', () => getTimersApi(1, query)],
  ['timeline without academy', () => getSuperTimersApi(1, query)],
  ['study time summary', () => getMySummaryApi(summary)]
])('%s: always asks the server', (_, call) => {
  const get = api.get as jest.Mock
  get.mockClear()
  call()
  expect(get.mock.calls[0][1]?.headers).toEqual(expect.objectContaining({ 'Cache-Control': 'no-cache' }))
})
