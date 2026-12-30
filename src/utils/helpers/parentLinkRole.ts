import { Role } from '../enums'

/** True when the user has the Parent role and no linked student id (`parentLinkId`) is selected. */
export const isMissingParentLink = (
  roles?: string[],
  parentLinkId?: number | null
): boolean => (roles?.includes(Role.Parent) ?? false) && !parentLinkId
