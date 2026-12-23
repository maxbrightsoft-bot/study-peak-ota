import { createElement } from 'react'
import { act, create } from 'react-test-renderer'
import StudyTimerMyCloseDialog from '../StudyTimerMyCloseDialog'

jest.mock('react-native-modal-datetime-picker', () => 'DateTimePickerModal')
jest.mock('react-native-size-matters', () => ({ ScaledSheet: { create: (styles: object) => styles } }))
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
jest.mock('@/theme', () => ({ palette: new Proxy({}, { get: () => ({}) }), TYPO: {} }))
jest.mock('@/components/ModalBase/CommonDialog', () => 'CommonDialog')
jest.mock('@/utils/helpers', () => ({ getErrorMessage: () => 'error', toast: {} }))
jest.mock('../../apiClients', () => ({ closeMyRecordApi: jest.fn() }))
const NOW = Date.UTC(2026, 11, 23, 10, 0, 0)
jest.mock('@/hooks/useServerTime', () => ({ __esModule: true, default: () => ({ getServerNow: () => Date.UTC(2026, 11, 23, 10, 0, 0) }) }))

afterEach(() => jest.useRealTimers())

it.each([-1, 1])('limits the end time by the server clock when the device is %i h off', async hours => {
  jest.useFakeTimers({ now: NOW + hours * 3_600_000 })
  const item = { id: 1, startedAt: '2026-12-23T09:30:00', latestEndAt: '2026-12-23T10:00:00' }
  let screen: any
  await act(async () => void (screen = create(createElement(StudyTimerMyCloseDialog, { open: true, item, subjectName: '', onClose: () => {}, onSaved: () => {} } as never))))
  expect(screen.root.findByType('DateTimePickerModal' as never).props.maximumDate.getTime()).toBe(NOW)
  expect(screen.root.findByProps({ testID: 'studytimer-my-close-save' }).props.disabled).toBe(false)
})
