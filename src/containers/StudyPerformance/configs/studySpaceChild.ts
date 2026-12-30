import useAccountLinkingStore from '@/store/useAccountLinkingStore'
import type { ParentLinkResponse } from '@/containers/AccountLinking/apiClients'

/**
 * After the study-space children loaded: selects the remembered child again if it is still linked, otherwise forgets
 * it. `null` (not loaded: offline, server error) keeps the remembered child for the next successful load.
 */
export const restoreStudySpaceChild = (students: ParentLinkResponse[] | null): void => {
  if (!students) return
  const { studySpaceLastSelectedStudent: lastSelected, setStudySpaceSelectedStudent, setStudySpaceLastSelectedStudent } =
    useAccountLinkingStore.getState()
  if (!lastSelected) return
  if (students.some((s) => s.id === lastSelected.id)) setStudySpaceSelectedStudent(lastSelected)
  else setStudySpaceLastSelectedStudent(null)
}
