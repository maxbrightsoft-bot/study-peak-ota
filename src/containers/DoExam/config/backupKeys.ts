import { guestBackupKeys } from '@/containers/GuestExam/utils/guestSession'

const ROLLBACK_PREFIX = 'rb'
const RECOVER_PREFIX = 'rc'

type ExamBackupKeysInput = {
  examCode?: string
  isGuest?: boolean
  /** The guest session's backupScope (undefined: the bare exam code, older sessions). */
  guestBackupScope?: string
  academyDomain?: string
  academyId?: number
  userId?: number
}

/**
 * The local answer-backup keys of an exam attempt. Guest keys use their own prefixes and the guest session's
 * scope (the same keys flushGuestBackup and clearGuestSession use): the offline sync replays `rc.` keys with
 * whatever token is signed in later, and a guest's answers must never be sent on a student's token.
 */
export const examBackupKeys = ({
  examCode,
  isGuest,
  guestBackupScope,
  academyDomain,
  academyId,
  userId
}: ExamBackupKeysInput): { recoverKey?: string; rollbackKey?: string } => {
  if (isGuest) return examCode ? guestBackupKeys({ code: examCode, backupScope: guestBackupScope }) : {}
  if (!academyDomain || !userId || !examCode || !academyId) return {}
  return {
    recoverKey: `${RECOVER_PREFIX}.${academyId}.${examCode}.${userId}`,
    rollbackKey: `${ROLLBACK_PREFIX}.${academyId}.${examCode}.${userId}`
  }
}
