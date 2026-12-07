import { guestBackupScope } from '@/containers/GuestExam/utils/guestSession'
import { examBackupKeys } from '../backupKeys'

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('@/utils/constants', () => ({ AcademyHeaders: 'Academy-Headers', NoAcademyHeaders: 'Accept-No-Academy' }))

describe('examBackupKeys', () => {
  it("writes a guest's backups under the guest session's scope (the keys flush and cleanup use)", () => {
    const backupScope = guestBackupScope('AB12', 'Kim Minji', '010-1234-5678')
    const keys = examBackupKeys({ isGuest: true, examCode: 'AB12', guestBackupScope: backupScope })
    expect(keys).toEqual({ recoverKey: `grc.${backupScope}`, rollbackKey: `grb.${backupScope}` })
  })

  it('falls back to the bare exam code for a guest session saved by an older build (no scope)', () => {
    expect(examBackupKeys({ isGuest: true, examCode: 'AB12' })).toEqual({ recoverKey: 'grc.AB12', rollbackKey: 'grb.AB12' })
  })

  it('gives two children on one code different keys', () => {
    const a = examBackupKeys({ isGuest: true, examCode: 'AB12', guestBackupScope: guestBackupScope('AB12', 'Kim Minji', '01012345678') })
    const b = examBackupKeys({ isGuest: true, examCode: 'AB12', guestBackupScope: guestBackupScope('AB12', 'Lee Jisoo', '01012345678') })
    expect(a.recoverKey).not.toBe(b.recoverKey)
  })

  it('keeps the signed-in student keys and never uses a guest prefix for them', () => {
    expect(examBackupKeys({ examCode: 'AB12', academyDomain: 'd', academyId: 3, userId: 5 })).toEqual({
      recoverKey: 'rc.3.AB12.5',
      rollbackKey: 'rb.3.AB12.5'
    })
  })

  it('has no keys without an exam code, or for a student without academy/user', () => {
    expect(examBackupKeys({ isGuest: true, guestBackupScope: 'AB12.x' })).toEqual({ recoverKey: undefined, rollbackKey: undefined })
    expect(examBackupKeys({ examCode: 'AB12', academyDomain: 'd', academyId: 3 })).toEqual({ recoverKey: undefined, rollbackKey: undefined })
  })
})
