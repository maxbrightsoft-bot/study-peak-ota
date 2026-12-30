import { Routes } from '@/navigators/RouteName'
import { currentRoute, navigate } from '@/navigators/NavigationHelpers'
import useAccountLinkingStore from '@/store/useAccountLinkingStore'
import { AccountLinkResponse } from '../apiClients'

/**
 * The student approved: open the convert screen. Both the push and a re-read of the link can report it, so this does
 * nothing (returns false) when that link's convert screen is already open, the link is already completed or the parent
 * is cancelling it.
 */
export const openConvertForApprovedLink = (linkData: Pick<AccountLinkResponse, 'id'>): boolean => {
  const linkId = Number(linkData.id)
  if (!linkId) return false
  const { acceptedLinkId, acceptedLinkData, isManualCancelling, setIsStudentAccepted } =
    useAccountLinkingStore.getState()
  if (isManualCancelling) return false
  if (acceptedLinkId === linkId || acceptedLinkData?.id === linkId) return false
  const route = currentRoute()
  if (route?.name === Routes.Auth.ConvertParentRole && Number(route.params?.linkId) === linkId) return false
  setIsStudentAccepted(true)
  navigate(Routes.Auth.ConvertParentRole, { linkId, isLinkingFlow: true, linkData })
  return true
}
