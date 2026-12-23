type StudyUser = { superId?: number; academyDomain?: string | null; isLearningSpace?: boolean } | null | undefined

/** Whose timers and alarm these are: the student and the academy. An answer for another scope must not be stored. */
export const getStudyScope = (user: StudyUser) =>
  `${user?.superId}|${user?.academyDomain?.toLowerCase?.() ?? ''}|${!!user?.isLearningSpace}`
