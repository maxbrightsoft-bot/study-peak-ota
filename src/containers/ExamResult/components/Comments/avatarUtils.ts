import { palette } from '@/theme'
import { ExamCommentAuthor } from './types'

export const ANONYMOUS_COLORS: string[] = palette.anonymous

export const getAnonymousColor = (index?: number | null): string => {
  if (!index || index < 1) return ANONYMOUS_COLORS[0]
  return ANONYMOUS_COLORS[(index - 1) % ANONYMOUS_COLORS.length]
}

export const extractAnonymousIndex = (
  index?: number | null,
  name?: string | null
): number | null => {
  if (typeof index === 'number' && index > 0) return index
  if (name) {
    const match = name.match(/#(\d+)/)
    if (match && match[1]) {
      const parsed = parseInt(match[1], 10)
      if (!isNaN(parsed) && parsed > 0) return parsed
    }
  }
  return null
}

export const formatAuthorDisplayName = (
  author: ExamCommentAuthor,
  showName: boolean = true,
  showSchool: boolean = true,
  showRankPercent: boolean = true,
  showScore: boolean = true,
  t: (key: string, opt?: any) => string
): string => {
  if (author.isAnonymous) {
    const anonIdx = author.anonymousIndex
    return anonIdx ? `${t('anonymous') || '익명'} #${anonIdx}` : (t('anonymous') || '익명')
  }
  if (author.formattedDisplayName) return author.formattedDisplayName
  if (author.isTeacher) return author.name || author.fullName || t('role_teacher')

  let baseName = author.name || author.fullName || ''

  const school = showSchool && author.schoolName ? author.schoolName : ''
  const percent = showRankPercent && author.topPercentile !== null && author.topPercentile !== undefined
    ? `${t('top_percentile') || '상위'} ${author.topPercentile}%`
    : ''
  const score = showScore && author.score !== null && author.score !== undefined
    ? `${author.score}${t('point_suffix') || '점'}`
    : ''

  const extras = [school, percent, score].filter(Boolean)
  if (extras.length > 0) {
    return `${baseName} (${extras.join(', ')})`
  }
  return baseName
}
