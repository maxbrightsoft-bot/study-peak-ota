import AsyncStorage from '@react-native-async-storage/async-storage'

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('@react-native-community/netinfo', () => ({ addEventListener: jest.fn(() => jest.fn()) }))
jest.mock('react-native', () => ({ AppState: { addEventListener: jest.fn(() => ({ remove: jest.fn() })) } }))
jest.mock('@/containers/DoExam/apiClients', () => ({ answerQuestionExam: jest.fn() }))
jest.mock('@/containers/DoTextbook/apiClients', () => ({ answerQuestionTextbook: jest.fn() }))
let mockUserId: number | undefined
let mockAcademyId: number | undefined = 1
jest.mock('@/store/useAuthStore', () => ({ __esModule: true, default: { getState: () => ({ user: mockUserId ? { id: mockUserId } : undefined, selectedAcademy: mockAcademyId ? { id: mockAcademyId } : null }) } }))
jest.mock('@/containers/GuestExam/utils/guestSession', () => ({ getGuestSession: () => undefined }))
jest.mock('@/containers/GuestExam/utils/guestBackup', () => ({ deliverGuestBackup: jest.fn() }))
jest.mock('@/containers/GuestExam/utils/guestPendingEnd', () => ({ drainGuestEnds: jest.fn(() => Promise.resolve()) }))

import { answerQuestionExam } from '@/containers/DoExam/apiClients'
import { deliverGuestBackup } from '@/containers/GuestExam/utils/guestBackup'
import { drainGuestEnds } from '@/containers/GuestExam/utils/guestPendingEnd'
import { markBackupKeyActive } from '@/utils/helpers/answerBackup'
import { selectFlushTargets, shouldSyncRecoverKey, shouldSyncTextbookKey, syncOfflineAnswers } from '../offlineSync'

const mockAnswer = answerQuestionExam as jest.Mock
const mockDeliverGuest = deliverGuestBackup as jest.Mock

describe('shouldSyncRecoverKey', () => {
  it('skips every key while a guest session is active', () => {
    expect(shouldSyncRecoverKey('rc.1.AB12C.7', 7, true)).toBe(false)
  })

  it('skips the key of another user', () => {
    expect(shouldSyncRecoverKey('rc.1.AB12C.8', 7, false)).toBe(false)
  })

  it('skips every key when nobody is signed in', () => {
    expect(shouldSyncRecoverKey('rc.1.AB12C.7', undefined, false)).toBe(false)
  })

  it('accepts the key of the current user', () => {
    expect(shouldSyncRecoverKey('rc.1.AB12C.7', 7, false)).toBe(true)
  })
})

describe('shouldSyncTextbookKey', () => {
  it('accepts only the current user textbook backup', () => {
    expect(shouldSyncTextbookKey('trc.local.5.9.7', 7, false)).toBe(true)
    expect(shouldSyncTextbookKey('trc.local.5.9.8', 7, false)).toBe(false)
    expect(shouldSyncTextbookKey('trc.local.5.9.7', undefined, false)).toBe(false)
    expect(shouldSyncTextbookKey('trc.local.5.9.7', 7, true)).toBe(false)
  })
})

describe('selectFlushTargets', () => {
  const keys = ['rc.1.AB.7', 'rc.1.AB.8', 'rb.1.AB.7', 'grc.AB.x', 'grb.AB.x', 'trc.local.5.9.7', 'TS_GUEST_RESUME']
  const none = () => false

  it('picks the signed-in student\'s exam and textbook backups and every guest backup', () => {
    expect(selectFlushTargets(keys, { userId: 7, academyId: 1, hasGuestSession: false, isActive: none })).toEqual([
      { key: 'rc.1.AB.7', kind: 'student' },
      { key: 'grc.AB.x', kind: 'guest' },
      { key: 'trc.local.5.9.7', kind: 'textbook' }
    ])
  })

  it('still picks guest backups when nobody is signed in', () => {
    expect(selectFlushTargets(keys, { userId: undefined, academyId: undefined, hasGuestSession: false, isActive: none })).toEqual([{ key: 'grc.AB.x', kind: 'guest' }])
  })

  it('sends a student exam backup only in the academy it was written in', () => {
    const multi = ['rc.1.AB.7', 'rc.2.CD.7']
    expect(selectFlushTargets(multi, { userId: 7, academyId: 2, hasGuestSession: false, isActive: none })).toEqual([{ key: 'rc.2.CD.7', kind: 'student' }])
    expect(selectFlushTargets(multi, { userId: 7, academyId: undefined, hasGuestSession: false, isActive: none })).toEqual([])
  })

  it('leaves a backup alone while its exam screen is open', () => {
    expect(selectFlushTargets(keys, { userId: 7, academyId: 1, hasGuestSession: true, isActive: key => key === 'grc.AB.x' })).toEqual([])
  })
})

describe('syncOfflineAnswers', () => {
  const now = Date.now()
  const backup = { lastAnswerTime: now - 1000, runningTime: 3, questions: [{ id: 1, selectedAnswers: [2], duration: 5, isStar: false, answerTime: now - 1000 }] }

  beforeEach(async () => {
    jest.clearAllMocks()
    await AsyncStorage.clear()
    mockUserId = 7
  })

  it('removes a student backup only after a confirmed save', async () => {
    await AsyncStorage.setItem('rc.1.AB.7', JSON.stringify(backup))
    mockAnswer.mockResolvedValue({ data: { status: 1 } })
    await syncOfflineAnswers()
    expect(mockAnswer).toHaveBeenCalledWith('AB', expect.objectContaining({ lastAnswerTime: backup.lastAnswerTime }))
    expect(await AsyncStorage.getItem('rc.1.AB.7')).toBeNull()
  })

  it.each([
    ['a server error', { response: { status: 500 } }],
    ['a failed token refresh / no response', new Error('Network Error')]
  ])('keeps a student backup on %s', async (_name, error) => {
    await AsyncStorage.setItem('rc.1.AB.7', JSON.stringify(backup))
    mockAnswer.mockRejectedValue(error)
    await syncOfflineAnswers()
    expect(JSON.parse((await AsyncStorage.getItem('rc.1.AB.7')) || 'null')).toEqual(backup)
  })

  it('marks a student backup rejected on status 0 and does not resend it', async () => {
    await AsyncStorage.setItem('rc.1.AB.7', JSON.stringify(backup))
    mockAnswer.mockResolvedValue({ data: { status: 0 } })
    await syncOfflineAnswers()
    await syncOfflineAnswers()
    expect(mockAnswer).toHaveBeenCalledTimes(1)
    expect(JSON.parse((await AsyncStorage.getItem('rc.1.AB.7')) || 'null')).toEqual({ ...backup, rejected: true })
  })

  it('delivers guest backups one at a time, also when nobody is signed in, and stops the run on 429', async () => {
    mockUserId = undefined
    await AsyncStorage.setItem('grc.AB.a', JSON.stringify(backup))
    await AsyncStorage.setItem('grc.AB.b', JSON.stringify(backup))
    await AsyncStorage.setItem('grc.AB.c', JSON.stringify(backup))
    let running = 0
    let maxRunning = 0
    mockDeliverGuest.mockImplementation(async (key: string) => {
      running++
      maxRunning = Math.max(maxRunning, running)
      await new Promise(r => setTimeout(r, 0))
      running--
      return key === 'grc.AB.b' ? 'throttled' : 'delivered'
    })
    await syncOfflineAnswers()
    expect(maxRunning).toBe(1)
    expect(mockDeliverGuest.mock.calls.map(call => call[0])).toEqual(['grc.AB.a', 'grc.AB.b'])
    expect(drainGuestEnds).toHaveBeenCalled()
  })

  it('sweeps backups older than 30 days (rejected included) without sending them', async () => {
    const old = { ...backup, lastAnswerTime: now - 31 * 24 * 3600 * 1000 }
    await AsyncStorage.setItem('rc.1.AB.7', JSON.stringify(old))
    await AsyncStorage.setItem('grc.AB.x', JSON.stringify({ ...old, rejected: true }))
    await syncOfflineAnswers()
    expect(mockAnswer).not.toHaveBeenCalled()
    expect(mockDeliverGuest).not.toHaveBeenCalled()
    expect(await AsyncStorage.getAllKeys()).toEqual([])
  })

  it('leaves another academy\'s student backup pending and untouched', async () => {
    const raw = JSON.stringify(backup)
    await AsyncStorage.setItem('rc.2.CD.7', raw)
    mockAnswer.mockResolvedValue({ data: { status: 1 } })
    await syncOfflineAnswers()
    expect(mockAnswer).not.toHaveBeenCalled()
    expect(await AsyncStorage.getItem('rc.2.CD.7')).toBe(raw)
  })

  it('ages backups by their local write time: a device clock far ahead does not sweep a fresh one', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(now + 40 * 24 * 3600 * 1000)
    const written = JSON.stringify({ ...backup, writtenAt: now + 40 * 24 * 3600 * 1000 - 1000 })
    await AsyncStorage.setItem('rc.2.CD.7', written)
    await syncOfflineAnswers()
    ;(Date.now as jest.Mock).mockRestore()
    expect(await AsyncStorage.getItem('rc.2.CD.7')).toBe(written)
  })

  it('sweeps orphan rollback copies whose backup is gone or older than 30 days, and keeps the others', async () => {
    const old = { ...backup, lastAnswerTime: now - 31 * 24 * 3600 * 1000 }
    await AsyncStorage.setItem('rb.1.GONE.7', '{}')
    await AsyncStorage.setItem('rc.2.OLD.7', JSON.stringify(old))
    await AsyncStorage.setItem('rb.2.OLD.7', '{}')
    await AsyncStorage.setItem('rc.2.KEEP.7', JSON.stringify(backup))
    await AsyncStorage.setItem('rb.2.KEEP.7', '{}')
    await AsyncStorage.setItem('grb.AB.gone', '{}')
    const release = markBackupKeyActive('rc.1.OPEN.7')
    await AsyncStorage.setItem('rb.1.OPEN.7', '{}')

    await syncOfflineAnswers()
    release()

    expect([...(await AsyncStorage.getAllKeys())].sort()).toEqual(['rb.1.OPEN.7', 'rb.2.KEEP.7', 'rc.2.KEEP.7'])
  })

  it('does not touch a backup whose exam screen is open', async () => {
    await AsyncStorage.setItem('rc.1.AB.7', JSON.stringify(backup))
    const release = markBackupKeyActive('rc.1.AB.7')
    await syncOfflineAnswers()
    release()
    expect(mockAnswer).not.toHaveBeenCalled()
  })
})
