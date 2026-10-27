import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import useAuthStore from '@/store/useAuthStore'
import {
  ExamComment,
  ExamCommentAuthor,
  SortOption,
  CommentMode,
  ExamMentionUser,
  PrivacyOptions
} from './types'
import { getInitialMockComments } from './mockData'
import {
  getExamCommentsApi,
  getExamCommentRepliesApi,
  canWriteExamCommentApi,
  toggleExamCommentReactionApi,
  createExamCommentApi,
  deleteExamCommentApi,
  updateExamCommentApi,
  updateNicknameApi,
  updateSessionCommentIdentityApi,
  getExamMentionUsersApi
} from '@/services/api/examService'
import { toast, getErrorMessage } from '@/utils/helpers'
import { Role } from '@/utils/enums'

export { formatAuthorDisplayName } from './avatarUtils'

export interface UseExamCommentsProps {
  examSessionId?: number
  examCode?: string
  textbookId?: number
  chapterId?: number
  studentId?: number
  role?: Role | string
  isStudent?: boolean
  isTeacher?: boolean
  studentScore?: number | null
  studentTopPercentile?: number | null
  studentSchoolName?: string | null
}

export const useExamComments = ({
  examSessionId,
  textbookId,
  chapterId,
  role,
  isStudent,
  isTeacher = false,
  studentScore,
  studentTopPercentile,
  studentSchoolName
}: UseExamCommentsProps) => {
  const { t, i18n } = useTranslation()
  const user = useAuthStore(state => state.user)
  const setUser = useAuthStore(state => state.setUser)
  const isDemoMode = useAuthStore(state => state.isDemoMode)
  const pusher = useAuthStore(state => state.pusher)
  const subscribeChannel = useAuthStore(state => state.subscribeChannel)
  const unsubscribeChannelSafe = useAuthStore(state => state.unsubscribeChannelSafe)

  const isTeacherUser = Boolean(
    isTeacher ||
    role === Role.Teacher ||
    role === Role.Admin ||
    user?.roles?.includes(Role.Teacher) ||
    user?.roles?.includes(Role.Admin)
  )

  const actualIsStudent = isStudent !== undefined ? isStudent : !isTeacherUser

  const currentUser: ExamCommentAuthor = useMemo(() => {
    const roles = user?.roles || []
    const isTeacherRole = isTeacher || role === Role.Teacher || roles.includes(Role.Teacher)
    const isAdminRole = role === Role.Admin || roles.includes(Role.Admin)

    const u = user as any
    const name =
      u?.fullName ||
      u?.userName ||
      (isTeacherRole ? t('role_teacher') : isAdminRole ? t('role_admin') : t('role_student'))

    const nickname = u?.nickname || u?.userProfile?.nickname || ''

    return {
      id: user?.id || 0,
      name,
      fullName: u?.fullName || u?.name || u?.userName || name,
      avatar: user?.avatar,
      nickname,
      role: isTeacherRole ? Role.Teacher : isAdminRole ? Role.Admin : Role.Student,
      isTeacher: isTeacherRole,
      badge: isTeacherRole ? t('role_teacher') : isAdminRole ? t('role_admin') : t('role_student'),
      schoolName: u?.schoolName || u?.userProfile?.schoolName || u?.school?.name || studentSchoolName || undefined,
      topPercentile: u?.topPercentile !== undefined && u?.topPercentile !== null ? u.topPercentile : (studentTopPercentile ?? undefined),
      score: studentScore ?? undefined
    }
  }, [user, role, isTeacher, studentScore, studentTopPercentile, studentSchoolName, t])

  const sessionId = useMemo(() => {
    return Number(examSessionId) || 0
  }, [examSessionId])

  const [userNickname, setUserNickname] = useState<string>(
    currentUser?.nickname || ''
  )
  const [commentMode, setCommentMode] = useState<CommentMode>(CommentMode.Real)
  const [privacyOptions, setPrivacyOptions] = useState<PrivacyOptions>({
    showName: true,
    showAvatar: true,
    showSchool: true,
    showRankPercent: true,
    showScore: true
  })
  const privacyOptionsRef = useRef<PrivacyOptions>(privacyOptions)
  useEffect(() => {
    privacyOptionsRef.current = privacyOptions
  }, [privacyOptions])

  const commentModeRef = useRef<CommentMode>(commentMode)
  useEffect(() => {
    commentModeRef.current = commentMode
  }, [commentMode])

  const userNicknameRef = useRef<string>(userNickname)
  useEffect(() => {
    userNicknameRef.current = userNickname
  }, [userNickname])

  const hasInitializedModeRef = useRef(false)
  const commentsRef = useRef<ExamComment[]>([])

  useEffect(() => {
    if (currentUser?.nickname) {
      setUserNickname(currentUser.nickname)
    }
  }, [currentUser?.nickname])

  const PAGE_SIZE = 15
  const REACTION_COOLDOWN_MS = 3000
  const fetchRequestIdRef = useRef<number>(0)
  const prevSessionIdRef = useRef<string | number | undefined>(sessionId)

  // Sort / Tab switch cooldown lock (like reaction like)
  const SORT_COOLDOWN_MS = 2000
  const REPLY_FETCH_COOLDOWN_MS = 2000
  const [isSortCooldown, setIsSortCooldown] = useState<boolean>(false)
  const isSortCooldownRef = useRef<boolean>(false)
  const sortCooldownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [page, setPage] = useState<number>(1)
  const [totalPages, setTotalPages] = useState<number>(1)
  const [totalServerItems, setTotalServerItems] = useState<number>(0)
  const [totalServerComments, setTotalServerComments] = useState<number>(0)
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false)
  const [loadingReplies, setLoadingReplies] = useState<{ [commentId: number]: boolean }>({})
  const [pendingReactionIds, setPendingReactionIds] = useState<{ [commentId: number]: boolean }>({})
  const pendingReactionsRef = useRef<Set<number>>(new Set())
  const reactionTimeoutsRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map())
  const pendingRepliesFetchRef = useRef<Set<number>>(new Set())
  const replyFetchTimeoutsRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map())
  const isSubmittingCommentRef = useRef(false)
  const isSubmittingReplyRef = useRef(false)

  useEffect(() => {
    return () => {
      reactionTimeoutsRef.current.forEach(timer => clearTimeout(timer))
      reactionTimeoutsRef.current.clear()
      replyFetchTimeoutsRef.current.forEach(timer => clearTimeout(timer))
      replyFetchTimeoutsRef.current.clear()
      if (sortCooldownTimerRef.current) {
        clearTimeout(sortCooldownTimerRef.current)
      }
    }
  }, [])

  const [comments, setComments] = useState<ExamComment[]>([])
  useEffect(() => {
    commentsRef.current = comments
  }, [comments])
  const [isLoading, setIsLoading] = useState(false)
  const [isUpdating, setIsUpdating] = useState(false)
  const [sort, setSort] = useState<SortOption>(SortOption.Popular)
  const sortRef = useRef<SortOption>(sort)
  useEffect(() => {
    sortRef.current = sort
  }, [sort])
  const [mentionUsers, setMentionUsers] = useState<ExamMentionUser[]>([])
  const isAdminUser = Boolean(
    role === Role.Admin ||
    user?.roles?.includes(Role.Admin)
  )
  const [canWrite, setCanWrite] = useState<boolean>(isAdminUser)

  const checkCanWrite = useCallback(async () => {
    if (isAdminUser) {
      setCanWrite(true)
      return
    }
    if (!sessionId || isDemoMode) {
      setCanWrite(true)
      return
    }
    try {
      const res: any = await canWriteExamCommentApi(sessionId)
      const data = res?.data || res
      setCanWrite(Boolean(data?.canWrite))
    } catch (error: any) {
      if (__DEV__) {
        console.error('Error checking canWrite status:', error?.message || error)
      }
      setCanWrite(false)
    }
  }, [sessionId, isAdminUser, isDemoMode])

  useEffect(() => {
    checkCanWrite()
  }, [checkCanWrite])

  const fetchMentionUsers = useCallback(async () => {
    if (isDemoMode) {
      const currentLang = (i18n.language || 'vi').toLowerCase()
      const isEn = currentLang.startsWith('en')
      const isKo = currentLang.startsWith('ko')
      setMentionUsers(
        isEn
          ? [
              { id: 101, fullName: 'Mr. David (Teacher)', displayName: 'Mr. David (Teacher)', isTeacher: true }
            ]
          : isKo
          ? [
              { id: 101, fullName: '민 선생님 (교사)', displayName: '민 선생님 (교사)', isTeacher: true }
            ]
          : [
              { id: 101, fullName: 'Thầy Minh (Giáo viên)', displayName: 'Thầy Minh (Giáo viên)', isTeacher: true }
            ]
      )
      return
    }
    if (!sessionId) return
    try {
      const res: any = await getExamMentionUsersApi(sessionId)
      const data = res?.data || res
      if (Array.isArray(data)) {
        setMentionUsers(data.filter((u: any) => u.isTeacher))
      }
    } catch (err: any) {
      if (__DEV__) {
        console.error('Error fetching mention users:', err?.message || err)
      }
    }
  }, [sessionId, isDemoMode, i18n.language])

  useEffect(() => {
    fetchMentionUsers()
  }, [fetchMentionUsers])

  const mapResponseToComment = useCallback((item: any): ExamComment => {
    const isEdited = Boolean(
      item.isEdited ??
      item.IsEdited ??
      (item.updatedAt && item.createdAt && new Date(item.updatedAt).getTime() - new Date(item.createdAt).getTime() > 1000)
    )

    const authorId = item.author?.id ?? item.Author?.Id ?? item.userId ?? item.UserId ?? 0
    const isMine = Boolean(
      item.isMyComment ||
      item.IsMyComment ||
      (currentUser?.id && authorId && String(authorId) !== '0' && String(authorId) === String(currentUser.id))
    )

    return {
      id: item.id ?? item.Id,
      isAnonymous: Boolean(item.isAnonymous ?? item.IsAnonymous),
      useNickname: Boolean(item.useNickname ?? item.UseNickname ?? item.author?.useNickname ?? item.Author?.UseNickname),
      showName: item.showName ?? item.ShowName ?? true,
      showAvatar: item.showAvatar ?? item.ShowAvatar ?? true,
      showSchool: item.showSchool ?? item.ShowSchool ?? true,
      showRankPercent: item.showRankPercent ?? item.ShowRankPercent ?? true,
      showScore: item.showScore ?? item.ShowScore ?? true,
      likesCount: item.likesCount ?? item.LikesCount ?? 0,
      dislikesCount: item.dislikesCount ?? item.DislikesCount ?? 0,
      userReaction: item.userReaction ?? item.UserReaction ?? null,
      isBest: Boolean(item.isBest ?? item.IsBest),
      isMyComment: isMine,
      isEdited,
      author: {
        id: authorId,
        name: item.author?.name ?? item.Author?.Name ?? '',
        fullName: item.author?.fullName ?? item.Author?.FullName,
        avatar: item.author?.avatar ?? item.Author?.Avatar,
        role: item.author?.role ?? item.Author?.Role,
        isTeacher: Boolean(item.author?.isTeacher ?? item.Author?.IsTeacher),
        badge: item.author?.badge ?? item.Author?.Badge,
        isAnonymous: Boolean(item.author?.isAnonymous ?? item.Author?.IsAnonymous),
        useNickname: Boolean(item.author?.useNickname ?? item.Author?.UseNickname),
        nickname: item.author?.nickname ?? item.Author?.Nickname,
        score: item.author?.score ?? item.Author?.Score,
        anonymousIndex: item.author?.anonymousIndex ?? item.Author?.AnonymousIndex,
        schoolName: item.author?.schoolName ?? item.Author?.SchoolName,
        topPercentile: item.author?.topPercentile ?? item.Author?.TopPercentile,
        formattedDisplayName: item.author?.formattedDisplayName ?? item.Author?.FormattedDisplayName
      },
      content: item.content ?? item.Content ?? '',
      imageUrl: item.imageUrl ?? item.ImageUrl,
      createdAt: item.createdAt ?? item.CreatedAt ?? new Date().toISOString(),
      updatedAt: item.updatedAt ?? item.UpdatedAt,
      questionNumber: (() => {
        const rawQ = item.questionNumber ?? item.QuestionNumber
        if (rawQ === null || rawQ === undefined) return undefined
        const rawHtml = item.content ?? item.Content ?? ''
        const cHtml = typeof rawHtml === 'string' ? rawHtml : String(rawHtml || '')
        const cText = cHtml.replace(/<[^>]+>/g, ' ').replace(/@(?:(?:Ẩn\s+danh|Anonymous|익명)\s*#\d+|[^\s@]+)/gi, ' ')
        const hasQ = cHtml.includes('question-tag') || /#(?:(?:Number|number|Question|question|Câu|câu|Q|q)\s*)?\d+/i.test(cText)
        return hasQ ? rawQ : undefined
      })(),
      taggedQuestion: (() => {
        const rawQ = item.questionNumber ?? item.QuestionNumber
        if (rawQ === null || rawQ === undefined) return undefined
        const rawHtml = item.content ?? item.Content ?? ''
        const cHtml = typeof rawHtml === 'string' ? rawHtml : String(rawHtml || '')
        const cText = cHtml.replace(/<[^>]+>/g, ' ').replace(/@(?:(?:Ẩn\s+danh|Anonymous|익명)\s*#\d+|[^\s@]+)/gi, ' ')
        const hasQ = cHtml.includes('question-tag') || /#(?:(?:Number|number|Question|question|Câu|câu|Q|q)\s*)?\d+/i.test(cText)
        return hasQ ? rawQ : undefined
      })(),
      parentCommentId: item.parentCommentId ?? item.ParentCommentId,
      replyCount: item.replyCount ?? item.ReplyCount ?? (item.replies || item.Replies ? (item.replies || item.Replies).length : 0),
      textbookId: item.textbookId ?? item.TextbookId,
      chapterId: item.chapterId ?? item.ChapterId,
      replies: (item.replies || item.Replies || []).map((rep: any) => {
        const repIsEdited = Boolean(
          rep.isEdited ??
          rep.IsEdited ??
          (rep.updatedAt && rep.createdAt && new Date(rep.updatedAt).getTime() - new Date(rep.createdAt).getTime() > 1000)
        )
        const repAuthorId = rep.author?.id ?? rep.Author?.Id ?? rep.userId ?? rep.UserId ?? 0
        const isRepMine = Boolean(
          rep.isMyComment ??
          rep.IsMyComment ??
          (currentUser?.id && repAuthorId && String(repAuthorId) !== '0' && String(repAuthorId) === String(currentUser.id))
        )
        return {
          id: rep.id ?? rep.Id,
          commentId: item.id ?? item.Id,
          parentCommentId: rep.parentCommentId ?? rep.ParentCommentId,
          isAnonymous: Boolean(rep.isAnonymous ?? rep.IsAnonymous),
          useNickname: Boolean(rep.useNickname ?? rep.UseNickname ?? rep.author?.useNickname ?? rep.Author?.UseNickname),
          showName: rep.showName ?? rep.ShowName ?? true,
          showAvatar: rep.showAvatar ?? rep.ShowAvatar ?? true,
          showSchool: rep.showSchool ?? rep.ShowSchool ?? true,
          showRankPercent: rep.showRankPercent ?? rep.ShowRankPercent ?? true,
          showScore: rep.showScore ?? rep.ShowScore ?? true,
          likesCount: rep.likesCount ?? rep.LikesCount ?? 0,
          dislikesCount: rep.dislikesCount ?? rep.DislikesCount ?? 0,
          userReaction: rep.userReaction ?? rep.UserReaction ?? null,
          isMyComment: isRepMine,
          isEdited: repIsEdited,
          questionNumber: (() => {
            const rawQ = rep.questionNumber ?? rep.QuestionNumber
            if (rawQ === null || rawQ === undefined) return undefined
            const rawHtml = rep.content ?? rep.Content ?? ''
            const cHtml = typeof rawHtml === 'string' ? rawHtml : String(rawHtml || '')
            const cText = cHtml.replace(/<[^>]+>/g, ' ').replace(/@(?:(?:Ẩn\s+danh|Anonymous|익명)\s*#\d+|[^\s@]+)/gi, ' ')
            const hasQ = cHtml.includes('question-tag') || /#(?:(?:Number|number|Question|question|Câu|câu|Q|q)\s*)?\d+/i.test(cText)
            return hasQ ? rawQ : undefined
          })(),
          author: {
            id: repAuthorId,
            name: rep.author?.name ?? rep.Author?.Name ?? '',
            fullName: rep.author?.fullName ?? rep.Author?.FullName,
            avatar: rep.author?.avatar ?? rep.Author?.Avatar,
            role: rep.author?.role ?? rep.Author?.Role,
            isTeacher: Boolean(rep.author?.isTeacher ?? rep.Author?.IsTeacher),
            badge: rep.author?.badge ?? rep.Author?.Badge,
            isAnonymous: Boolean(rep.author?.isAnonymous ?? rep.Author?.IsAnonymous),
            useNickname: Boolean(rep.author?.useNickname ?? rep.Author?.UseNickname),
            nickname: rep.author?.nickname ?? rep.Author?.Nickname,
            score: rep.author?.score ?? rep.Author?.Score,
            anonymousIndex: rep.author?.anonymousIndex ?? rep.Author?.AnonymousIndex,
            schoolName: rep.author?.schoolName ?? rep.Author?.SchoolName,
            topPercentile: rep.author?.topPercentile ?? rep.Author?.TopPercentile,
            formattedDisplayName: rep.author?.formattedDisplayName ?? rep.Author?.FormattedDisplayName
          },
          content: rep.content ?? rep.Content ?? '',
          imageUrl: rep.imageUrl ?? rep.ImageUrl,
          createdAt: rep.createdAt ?? rep.CreatedAt ?? new Date().toISOString(),
          updatedAt: rep.updatedAt ?? rep.UpdatedAt
        }
      }).sort((a: any, b: any) => {
        const timeA = new Date(a.createdAt || 0).getTime()
        const timeB = new Date(b.createdAt || 0).getTime()
        if (timeA !== timeB) return timeA - timeB
        return (Number(a.id) || 0) - (Number(b.id) || 0)
      })
    }
  }, [currentUser?.id])

  const syncCommentsListWithMode = useCallback(
    (
      list: ExamComment[],
      isAnon: boolean,
      mode: CommentMode,
      nickname?: string,
      privacy?: PrivacyOptions
    ): ExamComment[] => {
      const updateItem = (item: any) => {
        if (!item.isMyComment) return item

        const curShowName = privacy?.showName !== undefined ? privacy.showName : (item.showName ?? true)
        const curShowAvatar = privacy?.showAvatar !== undefined ? privacy.showAvatar : (item.showAvatar ?? true)
        const curShowSchool = privacy?.showSchool !== undefined ? privacy.showSchool : (item.showSchool ?? true)
        const curShowRankPercent = privacy?.showRankPercent !== undefined ? privacy.showRankPercent : (item.showRankPercent ?? true)
        const curShowScore = privacy?.showScore !== undefined ? privacy.showScore : (item.showScore ?? true)

        const anonIdx = item.author?.anonymousIndex
        const useNick = mode === CommentMode.Nickname
        const newBaseName = isAnon
          ? (anonIdx ? `${t('anonymous')} #${anonIdx} (${t('you_suffix')})` : t('anonymous_you'))
          : useNick
          ? nickname || userNickname || currentUser.nickname || currentUser.name
          : currentUser.fullName || currentUser.name

        let newFormattedDisplayName = newBaseName
        if (!isAnon) {
          const details: string[] = []
          const school = curShowSchool && (item.author?.schoolName || (currentUser as any)?.schoolName)
            ? (item.author?.schoolName || (currentUser as any)?.schoolName)
            : null
          if (school) details.push(school)

          const pct = item.author?.topPercentile ?? (currentUser as any)?.topPercentile
          if (curShowRankPercent && pct !== null && pct !== undefined) {
            details.push(`${t('top_percentile') || '상위'} ${pct}%`)
          }
          const sc = item.author?.score ?? currentUser?.score
          if (curShowScore && sc !== null && sc !== undefined) {
            details.push(`${sc}${t('point_suffix') || '점'}`)
          }
          if (details.length > 0) {
            newFormattedDisplayName = `${newBaseName} (${details.join(', ')})`
          } else {
            newFormattedDisplayName = newBaseName
          }
        }

        return {
          ...item,
          isAnonymous: isAnon,
          useNickname: useNick,
          showName: curShowName,
          showAvatar: curShowAvatar,
          showSchool: curShowSchool,
          showRankPercent: curShowRankPercent,
          showScore: curShowScore,
          author: {
            ...item.author,
            isAnonymous: isAnon,
            useNickname: useNick,
            name: newBaseName,
            formattedDisplayName: newFormattedDisplayName,
            avatar: isAnon || !curShowAvatar ? undefined : currentUser.avatar,
            role: isAnon ? undefined : currentUser.role,
            isTeacher: isAnon ? false : currentUser.isTeacher,
            badge: isAnon ? undefined : currentUser.badge
          }
        }
      }

      return list.map(c => ({
        ...updateItem(c),
        replies: (c.replies || []).map(updateItem)
      }))
    },
    [currentUser, userNickname, t]
  )

  const fetchComments = useCallback(
    async (showLoading = true, pageToFetch = 1, currentSort = sort) => {
      if (isDemoMode) {
        const mockList = getInitialMockComments(i18n.language || 'vi')
        setComments(mockList)
        setTotalServerComments(mockList.length)
        setTotalServerItems(mockList.length)
        setTotalPages(1)
        return
      }

      if (!sessionId) {
        setComments([])
        setTotalServerComments(0)
        setTotalServerItems(0)
        setTotalPages(1)
        return
      }

      const requestId = ++fetchRequestIdRef.current

      try {
        if (pageToFetch === 1) {
          if (showLoading && commentsRef.current.length === 0) {
            setIsLoading(true)
          }
        } else {
          setIsLoadingMore(true)
        }

        const res: any = await getExamCommentsApi(sessionId, {
          currentPage: pageToFetch,
          pageSize: PAGE_SIZE,
          sort: currentSort
        })

        if (requestId !== fetchRequestIdRef.current) {
          return
        }

        const data = res?.data || res
        const list = Array.isArray(data) ? data : (data?.items || [])
        const sTotalPages = data?.totalPages != null ? Number(data.totalPages) : 1
        const sTotalItems = data?.totalItems != null ? Number(data.totalItems) : (Array.isArray(list) ? list.length : 0)
        const sTotalComments = data?.totalComments != null ? Number(data.totalComments) : sTotalItems

        if (Array.isArray(list)) {
          const rawMapped = list.map(mapResponseToComment)
          let activeMode = commentModeRef.current
          if (!hasInitializedModeRef.current) {
            const myComment = rawMapped.find(
              c => c.isMyComment || (c.replies || []).some((r: any) => r.isMyComment)
            )
            if (myComment) {
              const target = myComment.isMyComment
                ? myComment
                : (myComment.replies || []).find((r: any) => r.isMyComment)
              if (target?.isAnonymous) {
                activeMode = CommentMode.Anonymous
              } else if (target?.useNickname || target?.author?.useNickname) {
                activeMode = CommentMode.Nickname
              } else {
                activeMode = CommentMode.Real
              }
              setCommentMode(activeMode)
              commentModeRef.current = activeMode

              if (target?.showName !== undefined || target?.showAvatar !== undefined || target?.showSchool !== undefined || target?.showRankPercent !== undefined || target?.showScore !== undefined) {
                const initPrivacy: PrivacyOptions = {
                  showName: target.showName ?? true,
                  showAvatar: target.showAvatar ?? true,
                  showSchool: target.showSchool ?? true,
                  showRankPercent: target.showRankPercent ?? true,
                  showScore: target.showScore ?? true
                }
                setPrivacyOptions(initPrivacy)
                privacyOptionsRef.current = initPrivacy
              }
            }
            hasInitializedModeRef.current = true
          }
          const isAnon = activeMode === CommentMode.Anonymous
          const synced = syncCommentsListWithMode(rawMapped, isAnon, activeMode, userNicknameRef.current, privacyOptionsRef.current)
          
          if (pageToFetch === 1) {
            commentsRef.current = synced
            setComments(synced)
          } else {
            setComments(prev => {
              const existingIds = new Set(prev.map(c => String(c.id)))
              const uniqueNew = synced.filter(c => !existingIds.has(String(c.id)))
              const next = [...prev, ...uniqueNew]
              commentsRef.current = next
              return next
            })
          }

          setPage(pageToFetch)
          setTotalPages(sTotalPages)
          setTotalServerItems(sTotalItems)
          setTotalServerComments(sTotalComments)
        }
      } catch (err: any) {
        if (__DEV__) {
          console.error('Error fetching mobile comments:', err?.message || err)
        }
      } finally {
        if (requestId === fetchRequestIdRef.current) {
          setIsLoading(false)
          setIsLoadingMore(false)
        }
      }
    },
    [sessionId, mapResponseToComment, syncCommentsListWithMode, isDemoMode, i18n.language]
  )

  // Tab sort cooldown & handler (cooldown lock like reaction like)
  const handleSortChange = useCallback(
    async (newSort: SortOption) => {
      if (newSort === sortRef.current || isSortCooldownRef.current || isLoading) return
      isSortCooldownRef.current = true
      setIsSortCooldown(true)
      if (sortCooldownTimerRef.current) {
        clearTimeout(sortCooldownTimerRef.current)
        sortCooldownTimerRef.current = null
      }
      setSort(newSort)
      sortRef.current = newSort
      setPage(1)
      try {
        await fetchComments(true, 1, newSort)
      } finally {
        sortCooldownTimerRef.current = setTimeout(() => {
          isSortCooldownRef.current = false
          setIsSortCooldown(false)
          sortCooldownTimerRef.current = null
        }, SORT_COOLDOWN_MS)
      }
    },
    [fetchComments, isLoading]
  )

  useEffect(() => {
    if (!sessionId) {
      setComments([])
      setPage(1)
      return
    }
    if (prevSessionIdRef.current !== sessionId) {
      prevSessionIdRef.current = sessionId
      setPage(1)
    }
    hasInitializedModeRef.current = false
    fetchComments(true, 1, sortRef.current)
  }, [sessionId, isDemoMode, fetchComments])

  // Pusher subscriptions
  useEffect(() => {
    if (!pusher || !sessionId || isDemoMode || !canWrite) return
    const academyDomain = (user?.academyDomain || '').trim().toUpperCase()
    const channelName = academyDomain
      ? `private-EXAM_COMMENTS-${academyDomain}-${sessionId}-CHANNEL`
      : `private-EXAM_COMMENTS-${sessionId}-CHANNEL`

    const handleNewCommentEvent = (data: any) => {
      const raw = typeof data === 'string' ? JSON.parse(data) : data
      const rawId = raw?.id ?? raw?.Id
      if (!rawId) return
      const mapped = mapResponseToComment(raw)

      if (mapped.parentCommentId) {
        const parent = commentsRef.current.find(c => String(c.id) === String(mapped.parentCommentId))
        const alreadyExists = parent?.replies?.some(r => String(r.id) === String(mapped.id))
        if (alreadyExists) return

        setComments(prev =>
          prev.map(c => {
            if (String(c.id) === String(mapped.parentCommentId)) {
              const replies = c.replies || []
              if (replies.some(r => String(r.id) === String(mapped.id))) return c
              return {
                ...c,
                replyCount: (c.replyCount || replies.length) + 1,
                replies: replies.length > 0 ? [...replies, mapped] : replies
              }
            }
            return c
          })
        )
        setTotalServerComments(prev => prev + 1)
      } else {
        const alreadyExists = commentsRef.current.some(c => String(c.id) === String(mapped.id))
        if (alreadyExists) return

        setComments(prev => {
          if (prev.some(c => String(c.id) === String(mapped.id))) return prev
          return [mapped, ...prev]
        })
        setTotalServerComments(prev => prev + 1)
        setTotalServerItems(prev => prev + 1)
      }
    }

    const handleUpdatedCommentEvent = (data: any) => {
      const raw = typeof data === 'string' ? JSON.parse(data) : data
      const rawId = raw?.id ?? raw?.Id
      if (!rawId) return
      const mapped = mapResponseToComment(raw)
      setComments(prev => {
        const parentId = mapped.parentCommentId ?? raw?.parentCommentId ?? raw?.ParentCommentId
        if (parentId) {
          return prev.map(c => {
            if (String(c.id) === String(parentId)) {
              return {
                ...c,
                replies: (c.replies || []).map(r => {
                  if (String(r.id) === String(mapped.id)) {
                    return {
                      ...r,
                      content: mapped.content,
                      isEdited: mapped.isEdited,
                      updatedAt: mapped.updatedAt,
                      author: {
                        ...r.author,
                        formattedDisplayName: mapped.author?.formattedDisplayName || r.author?.formattedDisplayName
                      }
                    }
                  }
                  return r
                })
              }
            }
            return c
          })
        }

        let foundRoot = false
        const next = prev.map(c => {
          if (String(c.id) === String(mapped.id)) {
            foundRoot = true
            return {
              ...c,
              content: mapped.content,
              isEdited: mapped.isEdited,
              updatedAt: mapped.updatedAt,
              author: {
                ...c.author,
                formattedDisplayName: mapped.author?.formattedDisplayName || c.author?.formattedDisplayName
              }
            }
          }
          return c
        })
        if (foundRoot) return next

        return prev.map(c => {
          if (c.replies && c.replies.some(r => String(r.id) === String(mapped.id))) {
            return {
              ...c,
              replies: c.replies.map(r => {
                if (String(r.id) === String(mapped.id)) {
                  return {
                    ...r,
                    content: mapped.content,
                    isEdited: mapped.isEdited,
                    updatedAt: mapped.updatedAt,
                    author: {
                      ...r.author,
                      formattedDisplayName: mapped.author?.formattedDisplayName || r.author?.formattedDisplayName
                    }
                  }
                }
                return r
              })
            }
          }
          return c
        })
      })
    }

    const handleDeletedCommentEvent = (data: any) => {
      const raw = typeof data === 'string' ? JSON.parse(data) : data
      const delId = String(raw?.id ?? raw?.Id ?? raw ?? '')
      if (!delId) return

      const parentId = raw?.parentCommentId ?? raw?.ParentCommentId
      const topTarget = commentsRef.current.find(c => String(c.id) === delId)

      if (topTarget) {
        const removedRepliesCount = topTarget.replyCount ?? (topTarget.replies ? topTarget.replies.length : 0)
        setComments(prev => prev.filter(c => String(c.id) !== delId))
        setTotalServerComments(t => Math.max(0, t - (1 + removedRepliesCount)))
        setTotalServerItems(t => Math.max(0, t - 1))
        return
      }

      const isReplyPresent = commentsRef.current.some(c =>
        c.replies?.some(r => String(r.id) === delId) || (parentId && String(c.id) === String(parentId))
      )
      if (isReplyPresent) {
        setComments(prev =>
          prev.map(c => {
            const hasReply = c.replies && c.replies.some(r => String(r.id) === delId)
            const isParentMatch = parentId && String(c.id) === String(parentId)
            if (hasReply || isParentMatch) {
              return {
                ...c,
                replyCount: Math.max(0, (c.replyCount || 1) - 1),
                replies: (c.replies || []).filter(r => String(r.id) !== delId)
              }
            }
            return c
          })
        )
        setTotalServerComments(t => Math.max(0, t - 1))
      }
    }

    const handleReactionChangedEvent = (data: any) => {
      const raw = typeof data === 'string' ? JSON.parse(data) : data
      if (!raw?.commentId) return
      const cid = String(raw.commentId)
      const { likesCount, dislikesCount } = raw

      setComments(prev =>
        prev.map(c => {
          if (String(c.id) === cid) {
            return { ...c, likesCount, dislikesCount }
          }
          if (c.replies) {
            return {
              ...c,
              replies: c.replies.map(r =>
                String(r.id) === cid ? { ...r, likesCount, dislikesCount } : r
              )
            }
          }
          return c
        })
      )
    }

    const handleIdentityModeChanged = (data: any) => {
      const raw = typeof data === 'string' ? JSON.parse(data) : data
      if (!raw || Number(raw.examSessionId) !== Number(sessionId)) return
      if (raw.userId && currentUser?.id && Number(raw.userId) === Number(currentUser.id)) return
      if (raw.userId) {
          const uid = Number(raw.userId)
          setComments(prev =>
            prev.map(c => {
              const matchesUser = Number(c.author?.id) === uid
              const updatedRoot = matchesUser
                ? {
                    ...c,
                    isAnonymous: raw.isAnonymous !== undefined ? Boolean(raw.isAnonymous) : c.isAnonymous,
                    showName: raw.showName !== undefined ? Boolean(raw.showName) : c.showName,
                    showAvatar: raw.showAvatar !== undefined ? Boolean(raw.showAvatar) : c.showAvatar,
                    showSchool: raw.showSchool !== undefined ? Boolean(raw.showSchool) : c.showSchool,
                    showRankPercent: raw.showRankPercent !== undefined ? Boolean(raw.showRankPercent) : c.showRankPercent,
                    showScore: raw.showScore !== undefined ? Boolean(raw.showScore) : c.showScore,
                    author: {
                      ...c.author,
                      avatar: raw.avatar !== undefined ? raw.avatar : (raw.showAvatar === false ? undefined : c.author?.avatar),
                      formattedDisplayName: raw.formattedDisplayName || c.author?.formattedDisplayName
                    }
                  }
                : c
              return {
                ...updatedRoot,
                replies: (c.replies || []).map(r =>
                  Number(r.author?.id) === uid
                    ? {
                        ...r,
                        isAnonymous: raw.isAnonymous !== undefined ? Boolean(raw.isAnonymous) : r.isAnonymous,
                        showName: raw.showName !== undefined ? Boolean(raw.showName) : r.showName,
                        showAvatar: raw.showAvatar !== undefined ? Boolean(raw.showAvatar) : r.showAvatar,
                        showSchool: raw.showSchool !== undefined ? Boolean(raw.showSchool) : r.showSchool,
                        showRankPercent: raw.showRankPercent !== undefined ? Boolean(raw.showRankPercent) : r.showRankPercent,
                        showScore: raw.showScore !== undefined ? Boolean(raw.showScore) : r.showScore,
                        author: {
                          ...r.author,
                          avatar: raw.avatar !== undefined ? raw.avatar : (raw.showAvatar === false ? undefined : r.author?.avatar),
                          formattedDisplayName: raw.formattedDisplayName || r.author?.formattedDisplayName
                        }
                      }
                    : r
                )
              }
            })
          )
        }
    }

    const getHandlers = () => [
      { eventName: 'new-exam-comment-event', handler: handleNewCommentEvent },
      { eventName: 'updated-exam-comment-event', handler: handleUpdatedCommentEvent },
      { eventName: 'deleted-exam-comment-event', handler: handleDeletedCommentEvent },
      { eventName: 'comment-reaction-changed-event', handler: handleReactionChangedEvent },
      { eventName: 'session-identity-mode-changed-event', handler: handleIdentityModeChanged }
    ]

    subscribeChannel(pusher, channelName, getHandlers)

    return () => {
      unsubscribeChannelSafe(pusher, channelName, getHandlers)
    }
  }, [pusher, sessionId, mapResponseToComment, fetchComments, isDemoMode, currentUser?.id, subscribeChannel, unsubscribeChannelSafe, canWrite, user?.academyDomain])

  // Toggle reaction (Like / Dislike) with debounce & lock (3s cooldown)
  const handleToggleReaction = useCallback(async (commentId: number | string, isLike: boolean) => {
    const cId = Number(commentId)
    if (!cId || pendingReactionsRef.current.has(cId)) return
    pendingReactionsRef.current.add(cId)
    setPendingReactionIds(prev => ({ ...prev, [cId]: true }))

    if (reactionTimeoutsRef.current.has(cId)) {
      clearTimeout(reactionTimeoutsRef.current.get(cId)!)
      reactionTimeoutsRef.current.delete(cId)
    }

    // Optimistic UI update
    setComments(prev =>
      prev.map(c => {
        if (c.id === cId) {
          const prevReaction = c.userReaction
          const isSame = prevReaction === isLike
          const nextReaction = isSame ? null : isLike
          let likes = c.likesCount || 0
          let dislikes = c.dislikesCount || 0
          if (prevReaction === true) likes = Math.max(0, likes - 1)
          if (prevReaction === false) dislikes = Math.max(0, dislikes - 1)
          if (nextReaction === true) likes += 1
          if (nextReaction === false) dislikes += 1
          return { ...c, userReaction: nextReaction, likesCount: likes, dislikesCount: dislikes }
        }
        if (c.replies) {
          return {
            ...c,
            replies: c.replies.map(r => {
              if (r.id === cId) {
                const prevReaction = r.userReaction
                const isSame = prevReaction === isLike
                const nextReaction = isSame ? null : isLike
                let likes = r.likesCount || 0
                let dislikes = r.dislikesCount || 0
                if (prevReaction === true) likes = Math.max(0, likes - 1)
                if (prevReaction === false) dislikes = Math.max(0, dislikes - 1)
                if (nextReaction === true) likes += 1
                if (nextReaction === false) dislikes += 1
                return { ...r, userReaction: nextReaction, likesCount: likes, dislikesCount: dislikes }
              }
              return r
            })
          }
        }
        return c
      })
    )

    try {
      const res: any = await toggleExamCommentReactionApi(cId, isLike)
      const data = res?.data || res
      const { likesCount, dislikesCount, userReaction } = data

      setComments(prev =>
        prev.map(c => {
          if (c.id === cId) {
            return { ...c, likesCount, dislikesCount, userReaction }
          }
          if (c.replies) {
            return {
              ...c,
              replies: c.replies.map(r =>
                r.id === cId
                  ? { ...r, likesCount, dislikesCount, userReaction }
                  : r
              )
            }
          }
          return c
        })
      )
    } catch (error: any) {
      if (__DEV__) {
        console.error('Error toggling reaction on mobile:', error?.message || error)
      }
      toast.error(getErrorMessage(t, error, t('cannot_toggle_reaction')))
      fetchComments(false)
    } finally {
      const timer = setTimeout(() => {
        pendingReactionsRef.current.delete(cId)
        reactionTimeoutsRef.current.delete(cId)
        setPendingReactionIds(prev => {
          if (!prev[cId]) return prev
          const next = { ...prev }
          delete next[cId]
          return next
        })
      }, REACTION_COOLDOWN_MS)
      reactionTimeoutsRef.current.set(cId, timer)
    }
  }, [t, fetchComments])

  // Add Comment
  const handleAddComment = async (
    content: string,
    privacyOptions?: PrivacyOptions,
    isAnonymousParam?: boolean,
    useNicknameParam?: boolean,
    imageUrl?: string,
    taggedQuestion?: number | string,
    mentionUserIds?: number[]
  ) => {
    if (isSubmittingCommentRef.current) return
    const targetSessionId = sessionId
    if (!content.trim() && !imageUrl) return
    if (!targetSessionId) {
      toast.error(t('cannot_find_exam_session'))
      return
    }

    const isAnon = isAnonymousParam !== undefined ? isAnonymousParam : commentMode === CommentMode.Anonymous
    const useNick = useNicknameParam !== undefined ? useNicknameParam : commentMode === CommentMode.Nickname

    let qNum = taggedQuestion ? parseFloat(String(taggedQuestion)) : undefined
    if (qNum === undefined || isNaN(qNum)) {
      const safeContent = typeof content === 'string' ? content : ''
      const cleanContent = safeContent.replace(/@(?:(?:Ẩn\s+danh|Anonymous|익명)\s*#\d+|[^\s@]+)/gi, ' ')
      const m = cleanContent.match(/#(?:(?:Number|number|Question|question|Câu|câu|Q|q)\s*)?(\d+(?:\.\d+)?)/i)
      if (m && m[1]) {
        qNum = parseFloat(m[1])
      }
    }
    const questionNumber = qNum !== undefined && !isNaN(qNum) ? qNum : undefined

    isSubmittingCommentRef.current = true
    try {
      const res: any = await createExamCommentApi(targetSessionId, {
        content: content.trim(),
        imageUrl,
        isAnonymous: isAnon,
        useNickname: useNick,
        showName: privacyOptions?.showName ?? true,
        showAvatar: privacyOptions?.showAvatar ?? true,
        showSchool: privacyOptions?.showSchool ?? true,
        showRankPercent: privacyOptions?.showRankPercent ?? true,
        showScore: privacyOptions?.showScore ?? true,
        questionNumber,
        mentionUserIds
      })
      const created = res?.data || res
      if (created && created.id) {
        const mapped = mapResponseToComment(created)
        const alreadyExists = commentsRef.current.some(c => String(c.id) === String(mapped.id))
        if (!alreadyExists) {
          setComments(prev => [mapped, ...prev])
          setTotalServerComments(prev => prev + 1)
          setTotalServerItems(prev => prev + 1)
        }
      } else {
        fetchComments()
      }
    } catch (error: any) {
      if (__DEV__) {
        console.error('Error creating mobile comment:', error?.message || error)
      }
      throw error
    } finally {
      setTimeout(() => {
        isSubmittingCommentRef.current = false
      }, 1500)
    }
  }

  // Add Reply
  const handleAddReply = async (
    commentId: number | string,
    content: string,
    privacyOptions?: PrivacyOptions,
    isAnonymousParam?: boolean,
    useNicknameParam?: boolean,
    imageUrl?: string,
    taggedQuestion?: number | string,
    mentionUserIds?: number[]
  ) => {
    if (isSubmittingReplyRef.current) return
    const targetSessionId = sessionId
    if (!content.trim() && !imageUrl) return
    if (!targetSessionId) {
      toast.error(t('cannot_find_exam_session'))
      return
    }

    const isAnon = isAnonymousParam !== undefined ? isAnonymousParam : commentMode === CommentMode.Anonymous
    const useNick = useNicknameParam !== undefined ? useNicknameParam : commentMode === CommentMode.Nickname

    let qNum = taggedQuestion ? parseFloat(String(taggedQuestion)) : undefined
    if (qNum === undefined || isNaN(qNum)) {
      const safeContent = typeof content === 'string' ? content : ''
      const cleanContent = safeContent.replace(/@(?:(?:Ẩn\s+danh|Anonymous|익명)\s*#\d+|[^\s@]+)/gi, ' ')
      const m = cleanContent.match(/#(?:(?:Number|number|Question|question|Câu|câu|Q|q)\s*)?(\d+(?:\.\d+)?)/i)
      if (m && m[1]) {
        qNum = parseFloat(m[1])
      }
    }
    const questionNumber = qNum !== undefined && !isNaN(qNum) ? qNum : undefined

    isSubmittingReplyRef.current = true
    try {
      const res: any = await createExamCommentApi(targetSessionId, {
        content: content.trim(),
        parentCommentId: Number(commentId),
        imageUrl,
        isAnonymous: isAnon,
        useNickname: useNick,
        showName: privacyOptions?.showName ?? true,
        showAvatar: privacyOptions?.showAvatar ?? true,
        showSchool: privacyOptions?.showSchool ?? true,
        showRankPercent: privacyOptions?.showRankPercent ?? true,
        showScore: privacyOptions?.showScore ?? true,
        questionNumber,
        mentionUserIds
      })
      const created = res?.data || res
      if (created && created.id) {
        const mapped = mapResponseToComment(created)
        const parent = commentsRef.current.find(c => String(c.id) === String(commentId))
        const alreadyExists = parent?.replies?.some(r => String(r.id) === String(mapped.id))
        if (!alreadyExists) {
          setComments(prev =>
            prev.map(c => {
              if (String(c.id) === String(commentId)) {
                const replies = c.replies || []
                if (replies.some(r => String(r.id) === String(mapped.id))) return c
                return {
                  ...c,
                  replyCount: (c.replyCount || replies.length) + 1,
                  replies: [...replies, mapped]
                }
              }
              return c
            })
          )
          setTotalServerComments(prev => prev + 1)
        }
      } else {
        fetchComments()
      }
    } catch (error: any) {
      if (__DEV__) {
        console.error('Error adding mobile reply:', error?.message || error)
      }
      throw error
    } finally {
      setTimeout(() => {
        isSubmittingReplyRef.current = false
      }, 1500)
    }
  }

  // Edit Comment / Reply
  const handleEditComment = async (
    commentId: number | string,
    newContent: string,
    privacyOptions?: PrivacyOptions,
    replyId?: number | string,
    imageUrl?: string
  ) => {
    const targetId = replyId ? Number(replyId) : Number(commentId)
    try {
      setIsUpdating(true)
      await updateExamCommentApi(targetId, {
        content: newContent.trim()
      })
      if (replyId) {
        setComments(prev =>
          prev.map(c => {
            if (String(c.id) === String(commentId)) {
              return {
                ...c,
                replies: c.replies.map(r => {
                  if (String(r.id) === String(replyId)) {
                    return {
                      ...r,
                      content: newContent,
                      imageUrl,
                      showName: privacyOptions?.showName ?? r.showName,
                      showAvatar: privacyOptions?.showAvatar ?? r.showAvatar,
                      showSchool: privacyOptions?.showSchool ?? r.showSchool,
                      showRankPercent: privacyOptions?.showRankPercent ?? r.showRankPercent,
                      showScore: privacyOptions?.showScore ?? r.showScore,
                      isEdited: true
                    }
                  }
                  return r
                })
              }
            }
            return c
          })
        )
      } else {
        setComments(prev =>
          prev.map(c => {
            if (String(c.id) === String(commentId)) {
              return {
                ...c,
                content: newContent,
                imageUrl,
                showName: privacyOptions?.showName ?? c.showName,
                showAvatar: privacyOptions?.showAvatar ?? c.showAvatar,
                showSchool: privacyOptions?.showSchool ?? c.showSchool,
                showRankPercent: privacyOptions?.showRankPercent ?? c.showRankPercent,
                showScore: privacyOptions?.showScore ?? c.showScore,
                isEdited: true
              }
            }
            return c
          })
        )
      }
    } catch (error: any) {
      if (__DEV__) {
        console.error('Error editing mobile comment:', error?.message || error)
      }
      toast.error(getErrorMessage(t, error, t('edit_comment_failed')))
      throw error
    } finally {
      setIsUpdating(false)
    }
  }

  // Delete Comment / Reply
  const handleDeleteComment = async (commentId: number | string, replyId?: number | string) => {
    const targetId = replyId ? Number(replyId) : Number(commentId)
    const prevComments = comments
    try {
      if (replyId) {
        const rId = String(replyId)
        const exists = commentsRef.current.some(c => c.replies?.some(r => String(r.id) === rId))
        if (exists) {
          setComments(prev =>
            prev.map(c => {
              if (String(c.id) === String(commentId)) {
                return {
                  ...c,
                  replies: c.replies ? c.replies.filter(r => String(r.id) !== rId) : [],
                  replyCount: Math.max(0, (c.replyCount || (c.replies ? c.replies.length : 1)) - 1)
                }
              }
              return c
            })
          )
          setTotalServerComments(prev => Math.max(0, prev - 1))
        }
      } else {
        const cId = String(commentId)
        const target = commentsRef.current.find(c => String(c.id) === cId)
        if (target) {
          const removedRepliesCount = target.replyCount ?? (target.replies ? target.replies.length : 0)
          setComments(prev => prev.filter(c => String(c.id) !== cId))
          setTotalServerComments(prev => Math.max(0, prev - (1 + removedRepliesCount)))
          setTotalServerItems(prev => Math.max(0, prev - 1))
        }
      }
      await deleteExamCommentApi(targetId)
    } catch (error: any) {
      if (__DEV__) {
        console.error('Error deleting mobile comment:', error?.message || error)
      }
      setComments(prevComments)
      toast.error(getErrorMessage(t, error, t('cannot_delete_comment')))
    }
  }

  // Identity & Privacy Cooldown lock (2s cooldown like reaction like)
  const [isIdentityCooldown, setIsIdentityCooldown] = useState(false)
  const isIdentityCooldownRef = useRef(false)
  const identityCooldownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const IDENTITY_COOLDOWN_MS = 2000

  const triggerIdentityCooldown = useCallback(() => {
    isIdentityCooldownRef.current = true
    setIsIdentityCooldown(true)
    if (identityCooldownTimerRef.current) {
      clearTimeout(identityCooldownTimerRef.current)
    }
    identityCooldownTimerRef.current = setTimeout(() => {
      isIdentityCooldownRef.current = false
      setIsIdentityCooldown(false)
      identityCooldownTimerRef.current = null
    }, IDENTITY_COOLDOWN_MS)
  }, [])

  useEffect(() => {
    return () => {
      if (identityCooldownTimerRef.current) {
        clearTimeout(identityCooldownTimerRef.current)
      }
    }
  }, [])

  // Debounce timer for identity mode & privacy options updates
  const identityDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const IDENTITY_DEBOUNCE_MS = 600

  const scheduleUpdateIdentity = useCallback((targetSessionId: number) => {
    if (identityDebounceTimerRef.current) {
      clearTimeout(identityDebounceTimerRef.current)
    }

    identityDebounceTimerRef.current = setTimeout(async () => {
      try {
        const curMode = commentModeRef.current
        const isAnon = curMode === CommentMode.Anonymous
        const isNick = curMode === CommentMode.Nickname
        const curPrivacy = privacyOptionsRef.current
        await updateSessionCommentIdentityApi(targetSessionId, isAnon, isNick, curPrivacy)
      } catch (error: any) {
        if (__DEV__) {
          console.error('Error updating session identity mode on mobile:', error?.message || error)
        }
        toast.error(getErrorMessage(t, error, t('cannot_change_mode')))
      } finally {
        identityDebounceTimerRef.current = null
      }
    }, IDENTITY_DEBOUNCE_MS)
  }, [t])

  useEffect(() => {
    return () => {
      if (identityDebounceTimerRef.current) {
        clearTimeout(identityDebounceTimerRef.current)
      }
    }
  }, [])

  // Mode change with cooldown & debounce (per-action timestamp so modal Apply can batch nickname + mode + privacy)
  const lastModeChangeRef = useRef<number>(0)
  const lastPrivacyChangeRef = useRef<number>(0)

  const handleModeChange = async (newMode: CommentMode) => {
    const now = Date.now()
    if (newMode === commentModeRef.current || now - lastModeChangeRef.current < IDENTITY_COOLDOWN_MS) return
    lastModeChangeRef.current = now
    setCommentMode(newMode)
    commentModeRef.current = newMode
    triggerIdentityCooldown()
    if (!sessionId) return

    const isAnon = newMode === CommentMode.Anonymous
    setComments(prev => {
      const synced = syncCommentsListWithMode(prev, isAnon, newMode, userNicknameRef.current, privacyOptionsRef.current)
      commentsRef.current = synced
      return synced
    })

    scheduleUpdateIdentity(sessionId)
  }

  // Change session public info options with cooldown & debounce
  const handlePrivacyOptionsChange = async (newPrivacy: PrivacyOptions) => {
    const now = Date.now()
    if (now - lastPrivacyChangeRef.current < IDENTITY_COOLDOWN_MS) return
    lastPrivacyChangeRef.current = now
    setPrivacyOptions(newPrivacy)
    privacyOptionsRef.current = newPrivacy
    triggerIdentityCooldown()

    setComments(prev => {
      const synced = syncCommentsListWithMode(
        prev,
        commentModeRef.current === CommentMode.Anonymous,
        commentModeRef.current,
        userNicknameRef.current,
        newPrivacy
      )
      commentsRef.current = synced
      return synced
    })

    if (sessionId) {
      scheduleUpdateIdentity(sessionId)
    }
  }

  // Nickname change with cooldown & lock
  const isUpdatingNicknameRef = useRef(false)
  const lastNicknameUpdateRef = useRef<number>(0)
  const NICKNAME_COOLDOWN_MS = 2000

  const handleUpdateNickname = async (newNickname: string) => {
    const trimmed = newNickname.trim()
    if (!trimmed) return
    const now = Date.now()
    if (isUpdatingNicknameRef.current || (now - lastNicknameUpdateRef.current < NICKNAME_COOLDOWN_MS)) {
      return
    }

    try {
      isUpdatingNicknameRef.current = true
      lastNicknameUpdateRef.current = now
      triggerIdentityCooldown()
      await updateNicknameApi(trimmed)
      setUserNickname(trimmed)
      userNicknameRef.current = trimmed
      if (user) {
        const u = user as any
        setUser({
          ...user,
          nickname: trimmed,
          ...(u?.userProfile ? { userProfile: { ...u.userProfile, nickname: trimmed } } : {})
        })
      }
      if (currentUser) {
        currentUser.nickname = trimmed
      }
      if (commentModeRef.current === CommentMode.Nickname) {
        setComments(prev => {
          const synced = syncCommentsListWithMode(prev, false, CommentMode.Nickname, trimmed)
          commentsRef.current = synced
          return synced
        })
      }
    } catch (error: any) {
      if (__DEV__) {
        console.error('Error updating nickname on mobile:', error?.message || error)
      }
      toast.error(getErrorMessage(t, error, t('cannot_update_nickname') || '닉네임 변경에 실패했습니다.'))
      throw error
    } finally {
      isUpdatingNicknameRef.current = false
    }
  }

  const handleApplyIdentity = async ({
    mode: nextMode,
    nickname: nextNickname,
    privacyOptions: nextPrivacy
  }: {
    mode: CommentMode
    nickname?: string
    privacyOptions: PrivacyOptions
  }) => {
    const trimmedNick = (nextNickname ?? '').trim()
    const nicknameChanged =
      nextMode === CommentMode.Nickname &&
      trimmedNick.length > 0 &&
      trimmedNick !== userNicknameRef.current.trim()

    const modeChanged = nextMode !== commentModeRef.current
    const prevPriv = privacyOptionsRef.current
    const privacyChanged =
      nextPrivacy.showName !== prevPriv.showName ||
      nextPrivacy.showAvatar !== prevPriv.showAvatar ||
      nextPrivacy.showSchool !== prevPriv.showSchool ||
      nextPrivacy.showRankPercent !== prevPriv.showRankPercent ||
      nextPrivacy.showScore !== prevPriv.showScore

    if (!nicknameChanged && !modeChanged && !privacyChanged) return

    if (nicknameChanged) {
      if (isUpdatingNicknameRef.current) return
      try {
        isUpdatingNicknameRef.current = true
        lastNicknameUpdateRef.current = Date.now()
        await updateNicknameApi(trimmedNick)
        setUserNickname(trimmedNick)
        userNicknameRef.current = trimmedNick
        if (user) {
          const u = user as any
          setUser({
            ...user,
            nickname: trimmedNick,
            ...(u?.userProfile ? { userProfile: { ...u.userProfile, nickname: trimmedNick } } : {})
          })
        }
        if (currentUser) {
          currentUser.nickname = trimmedNick
        }
      } catch (error: any) {
        if (__DEV__) {
          console.error('Error updating nickname on mobile:', error?.message || error)
        }
        toast.error(getErrorMessage(t, error, t('cannot_update_nickname') || '닉네임 변경에 실패했습니다.'))
        throw error
      } finally {
        isUpdatingNicknameRef.current = false
      }
    }

    if (modeChanged) {
      lastModeChangeRef.current = Date.now()
      setCommentMode(nextMode)
      commentModeRef.current = nextMode
    }
    if (privacyChanged) {
      lastPrivacyChangeRef.current = Date.now()
      setPrivacyOptions(nextPrivacy)
      privacyOptionsRef.current = nextPrivacy
    }

    triggerIdentityCooldown()

    const isAnon = nextMode === CommentMode.Anonymous
    const effectiveNickname = userNicknameRef.current
    setComments(prev => {
      const synced = syncCommentsListWithMode(prev, isAnon, nextMode, effectiveNickname, nextPrivacy)
      commentsRef.current = synced
      return synced
    })

    if (sessionId && (modeChanged || privacyChanged)) {
      scheduleUpdateIdentity(sessionId)
    }
  }

  // Process & Sort comments
  const processedComments = useMemo(() => {
    // Determine max likes for BEST badge
    const maxLikes = Math.max(0, ...comments.map(c => c.likesCount || 0))
    return comments.map(c => ({
      ...c,
      isBest: maxLikes > 0 && c.likesCount === maxLikes
    }))
  }, [comments])

  const visibleComments = processedComments

  const handleLoadMore = useCallback(async () => {
    if (isLoading || isLoadingMore || page >= totalPages) return
    await fetchComments(false, page + 1, sort)
  }, [isLoading, isLoadingMore, page, totalPages, fetchComments, sort])

  const hasMore = page < totalPages

  const totalCount = useMemo(() => {
    if (totalServerComments > 0) return totalServerComments
    return comments.reduce(
      (acc, c) => acc + 1 + (c.replyCount ?? (c.replies ? c.replies.length : 0)),
      0
    )
  }, [totalServerComments, comments])

  const fetchReplies = useCallback(async (parentCommentId: number | string) => {
    const pId = Number(parentCommentId)
    if (!sessionId || !pId || pendingRepliesFetchRef.current.has(pId)) return

    pendingRepliesFetchRef.current.add(pId)
    setLoadingReplies(prev => ({ ...prev, [pId]: true }))

    const existingTimer = replyFetchTimeoutsRef.current.get(pId)
    if (existingTimer) {
      clearTimeout(existingTimer)
      replyFetchTimeoutsRef.current.delete(pId)
    }

    try {
      const res: any = await getExamCommentRepliesApi(sessionId, pId)
      const list = Array.isArray(res?.data) ? res.data : (Array.isArray(res) ? res : [])
      const mappedReplies = list.map(mapResponseToComment)
      setComments(prev =>
        prev.map(c => {
          if (c.id === pId) {
            return {
              ...c,
              replies: mappedReplies,
              replyCount: mappedReplies.length
            }
          }
          return c
        })
      )
    } catch (err) {
      if (__DEV__) {
        console.error('Error fetching replies on mobile:', err)
      }
    } finally {
      const timer = setTimeout(() => {
        pendingRepliesFetchRef.current.delete(pId)
        replyFetchTimeoutsRef.current.delete(pId)
        setLoadingReplies(prev => {
          const next = { ...prev }
          delete next[pId]
          return next
        })
      }, REPLY_FETCH_COOLDOWN_MS)
      replyFetchTimeoutsRef.current.set(pId, timer)
    }
  }, [sessionId, mapResponseToComment])

  const remainingCount = Math.max(0, totalServerItems - comments.length)

  const myAnonymousIndex = useMemo(() => {
    for (const c of comments) {
      if (c.isMyComment && c.isAnonymous && c.author?.anonymousIndex) {
        return c.author.anonymousIndex
      }
      if (c.replies) {
        for (const r of c.replies) {
          if (r.isMyComment && r.isAnonymous && r.author?.anonymousIndex) {
            return r.author.anonymousIndex
          }
        }
      }
    }
    return undefined
  }, [comments])

  const resolvedCurrentUser: ExamCommentAuthor = useMemo(() => {
    let commentSchool = currentUser.schoolName
    let commentTopPct = currentUser.topPercentile
    let commentScore = currentUser.score

    for (const c of comments) {
      const candidates = [c, ...(c.replies || [])]
      for (const item of candidates) {
        if (!item.isMyComment || !item.author) continue
        if (!commentSchool && item.author.schoolName) commentSchool = item.author.schoolName
        if ((commentTopPct === undefined || commentTopPct === null) && item.author.topPercentile !== undefined && item.author.topPercentile !== null) {
          commentTopPct = item.author.topPercentile
        }
        if ((commentScore === undefined || commentScore === null) && item.author.score !== undefined && item.author.score !== null) {
          commentScore = item.author.score
        }
      }
    }

    return {
      ...currentUser,
      nickname: userNickname || currentUser.nickname,
      schoolName: commentSchool,
      topPercentile: commentTopPct,
      score: commentScore
    }
  }, [currentUser, comments, userNickname])

  return {
    currentUser: resolvedCurrentUser,
    comments: processedComments,
    visibleComments,
    hasMore,
    handleLoadMore,
    isLoadingMore,
    remainingCount,
    totalCount,
    myAnonymousIndex,
    isLoading,
    isUpdating,
    sort,
    setSort,
    handleSortChange,
    isSortCooldown,
    canWrite,
    commentMode,
    handleModeChange,
    isIdentityCooldown,
    privacyOptions,
    handlePrivacyOptionsChange,
    handleApplyIdentity,
    userNickname,
    handleUpdateNickname,
    mentionUsers,
    handleToggleReaction,
    pendingReactionIds,
    handleAddComment,
    handleAddReply,
    handleEditComment,
    handleDeleteComment,
    fetchReplies,
    loadingReplies,
    refetch: fetchComments
  }
}
