import { AccountLinkStatus } from '@/utils/enums'

export type PendingLinkState = 'approved' | 'pending' | 'closed'

/** What a re-read link means for the parent waiting on it. Anything that is not pending or approved is over. */
export const resolvePendingLink = (status: AccountLinkStatus | null | undefined): PendingLinkState => {
  if (status === AccountLinkStatus.StudentApproval || status === AccountLinkStatus.Accept) return 'approved'
  if (status === AccountLinkStatus.Pending) return 'pending'
  return 'closed'
}
