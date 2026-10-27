import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { Alert, View, Dimensions } from 'react-native'
import { useTranslation } from 'react-i18next'
import moment from 'moment'
import { toast, getErrorMessage } from '@/utils/helpers'
import { ExamComment, ExamCommentReply, ExamCommentAuthor, PrivacyOptions } from './types'
import { formatAuthorDisplayName } from './avatarUtils'

export interface UseCommentItemProps {
  comment: ExamComment | ExamCommentReply
  currentUser: ExamCommentAuthor
  isReply?: boolean
  isTeacher?: boolean
  parentId?: number | string
  userNickname?: string
  onAddReply?: (
    commentId: number | string,
    content: string,
    privacyOptions?: PrivacyOptions,
    isAnonymous?: boolean,
    useNickname?: boolean,
    imageUrl?: string,
    taggedQuestion?: number | string,
    mentionUserIds?: number[]
  ) => void | Promise<void>
  onEdit?: (
    commentId: number | string,
    newContent: string,
    privacyOptions?: PrivacyOptions,
    replyId?: number | string,
    imageUrl?: string
  ) => void | Promise<void>
  onDelete: (commentId: number | string, replyId?: number | string) => void
  onReplyToUser?: (authorName: string, isSelf?: boolean, authorId?: number | string) => void
  knownAuthorNames?: string[]
  activeReplyCommentId?: string | number | null
  onSetActiveReplyCommentId?: (id: string | number | null) => void
  fetchReplies?: (commentId: number | string) => void
  loadingReplies?: { [commentId: number]: boolean }
}

export const useCommentItem = ({
  comment,
  currentUser,
  isReply = false,
  isTeacher = false,
  parentId,
  userNickname,
  onAddReply,
  onEdit,
  onDelete,
  onReplyToUser,
  knownAuthorNames,
  activeReplyCommentId,
  onSetActiveReplyCommentId,
  fetchReplies,
  loadingReplies
}: UseCommentItemProps) => {
  const { t } = useTranslation()

  const isTopLevel = !isReply
  const [localIsReplying, setLocalIsReplying] = useState(false)
  const isReplying = isTopLevel && activeReplyCommentId !== undefined
    ? String(activeReplyCommentId) === String(comment.id)
    : localIsReplying
  const [replyInitialValue, setReplyInitialValue] = useState('')
  const [isEditing, setIsEditing] = useState(false)
  const [showReplies, setShowReplies] = useState(false)
  const [isExpandedText, setIsExpandedText] = useState(false)
  const [showMenu, setShowMenu] = useState(false)
  const [avatarError, setAvatarError] = useState(false)
  const [viewerImageUrl, setViewerImageUrl] = useState<string | null>(null)
  const [replyTarget, setReplyTarget] = useState<{ name: string; isSelf: boolean; authorId?: number } | null>(null)
  const [replyFocusKey, setReplyFocusKey] = useState(0)
  const [isUpdating, setIsUpdating] = useState(false)

  const topLevelComment = comment as ExamComment
  const replies = useMemo(() => {
    if (!isTopLevel) return []
    const list = topLevelComment.replies || []
    return [...list].sort((a, b) => {
      const timeA = new Date(a.createdAt || 0).getTime()
      const timeB = new Date(b.createdAt || 0).getTime()
      if (timeA !== timeB) return timeA - timeB
      return (Number(a.id) || 0) - (Number(b.id) || 0)
    })
  }, [isTopLevel, topLevelComment.replies])

  const replyCount = topLevelComment.replyCount || replies.length
  const hasReplies = Boolean(replyCount > 0 || replies.length > 0)
  const isLoadingReplies = Boolean(loadingReplies?.[Number(comment.id)])
  const REPLY_ACTION_COOLDOWN_MS = 2000
  const [isReplyActionCooldown, setIsReplyActionCooldown] = useState(false)
  const isReplyActionCooldownRef = useRef(false)
  const replyActionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [isToggleCooldown, setIsToggleCooldown] = useState(false)
  const isToggleCooldownRef = useRef(false)
  const toggleCooldownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (replyActionTimerRef.current) clearTimeout(replyActionTimerRef.current)
      if (toggleCooldownTimerRef.current) clearTimeout(toggleCooldownTimerRef.current)
    }
  }, [])

  const handleToggleReplies = useCallback(() => {
    if (isLoadingReplies || isToggleCooldownRef.current) return
    isToggleCooldownRef.current = true
    setIsToggleCooldown(true)
    if (toggleCooldownTimerRef.current) clearTimeout(toggleCooldownTimerRef.current)
    toggleCooldownTimerRef.current = setTimeout(() => {
      isToggleCooldownRef.current = false
      setIsToggleCooldown(false)
      toggleCooldownTimerRef.current = null
    }, REPLY_ACTION_COOLDOWN_MS)

    const next = !showReplies
    setShowReplies(next)
    if (next && replies.length === 0 && replyCount > 0) {
      fetchReplies?.(comment.id)
    }
  }, [showReplies, replies.length, replyCount, fetchReplies, comment.id, isLoadingReplies])

  const currentCommentId = isReply ? parentId! : comment.id
  const currentReplyId = isReply ? comment.id : undefined

  const isAnonymous = Boolean(comment.isAnonymous || comment.author?.isAnonymous)
  const isAuthor = Boolean(
    comment.isMyComment ||
    (comment.author?.id && currentUser?.id && String(comment.author.id) !== '0' && String(comment.author.id) === String(currentUser.id))
  )
  const canManage = isAuthor || Boolean(isTeacher || currentUser?.isTeacher)
  const isSelfComment = Boolean(
    isAuthor ||
    (comment as any).isMyComment ||
    (comment.author?.id && currentUser?.id && String(comment.author.id) !== '0' && String(comment.author.id) === String(currentUser.id)) ||
    (!isAnonymous && comment.author?.name && (
      (currentUser?.name && comment.author.name.trim().toLowerCase() === currentUser.name.trim().toLowerCase()) ||
      (currentUser?.fullName && comment.author.name.trim().toLowerCase() === currentUser.fullName.trim().toLowerCase()) ||
      (currentUser?.nickname && comment.author.name.trim().toLowerCase() === currentUser.nickname.trim().toLowerCase()) ||
      (userNickname && comment.author.name.trim().toLowerCase() === userNickname.trim().toLowerCase())
    ))
  )

  const displayName = useMemo(() => {
    const rawDisplayName =
      comment.author?.formattedDisplayName ||
      comment.author?.name ||
      comment.author?.fullName ||
      t('anonymous')

    if (isAnonymous) {
      const anonIdx = comment.author?.anonymousIndex
      return anonIdx
        ? `${t('anonymous')} #${anonIdx}${isAuthor ? ` (${t('you_suffix') || 'bạn'})` : ''}`
        : (isAuthor ? (t('anonymous_you') || `${t('anonymous')} (${t('you_suffix') || 'bạn'})`) : t('anonymous'))
    }

    if (!comment.author?.formattedDisplayName) {
      return formatAuthorDisplayName(
        comment.author,
        comment.showName,
        comment.showSchool,
        comment.showRankPercent,
        comment.showScore,
        t
      )
    }

    return rawDisplayName
  }, [comment.author, comment.showName, comment.showSchool, comment.showRankPercent, comment.showScore, isAnonymous, isAuthor, currentUser, t])

  const formattedTimestamp = useMemo(() => {
    try {
      if (!comment.createdAt) return ''
      return moment.utc(comment.createdAt).local().format('YYYY.MM.DD HH:mm')
    } catch {
      return comment.createdAt || ''
    }
  }, [comment.createdAt])

  const timeAgoStr = useMemo(() => {
    try {
      if (!comment.createdAt) return t('just_now')
      const time = moment.utc(comment.createdAt).local()
      if (!time.isValid()) return t('just_now')

      const now = moment()
      const diffSecs = now.diff(time, 'seconds')
      if (diffSecs < 60 && diffSecs >= -60) {
        return t('just_now')
      }

      const mins = now.diff(time, 'minutes')
      if (mins < 60) {
        return mins <= 1 ? t('one_min_ago') : t('n_mins_ago', { min: mins })
      }

      const hours = now.diff(time, 'hours')
      if (hours < 24) {
        return hours <= 1 ? t('one_hour_ago') : t('n_hours_ago', { hour: hours })
      }

      const days = now.diff(time, 'days')
      if (days < 7) {
        return days <= 1 ? t('one_day_ago') : t('n_days_ago', { day: days })
      }

      const weeks = now.diff(time, 'weeks')
      if (weeks < 4) {
        return weeks <= 1 ? t('one_week_ago') : t('n_weeks_ago', { week: weeks, count: weeks })
      }

      const months = now.diff(time, 'months')
      if (months < 12) {
        return months <= 1 ? t('one_month_ago') : t('n_months_ago', { month: months })
      }

      return time.format('YYYY.MM.DD HH:mm')
    } catch {
      return t('just_now')
    }
  }, [comment.createdAt, t])

  const isLongContent = Boolean(comment.content && comment.content.length > 200)

  const replyPlaceholder = useMemo(() => {
    if (replyTarget?.name) {
      return t('reply_to_user', { name: replyTarget.name })
    }
    return t('leave_a_reply')
  }, [replyTarget, t])

  const uniqueAuthorNames = useMemo(() => {
    const set = new Set<string>()
    if (knownAuthorNames) {
      knownAuthorNames.forEach(n => {
        if (typeof n === 'string' && n.trim()) {
          set.add(n.trim())
        }
      })
    }
    if (comment?.author?.name && typeof comment.author.name === 'string') {
      const clean = comment.author.name.replace(/\s*\([^)]*\)$/, '').trim()
      if (clean) set.add(clean)
    }
    if (currentUser?.name && typeof currentUser.name === 'string') {
      const clean = currentUser.name.replace(/\s*\([^)]*\)$/, '').trim()
      if (clean) set.add(clean)
    }
    replies?.forEach(r => {
      if (r?.author?.name && typeof r.author.name === 'string') {
        const clean = r.author.name.replace(/\s*\([^)]*\)$/, '').trim()
        if (clean) set.add(clean)
      }
    })
    return Array.from(set)
  }, [knownAuthorNames, comment?.author?.name, currentUser?.name, replies])

  const handleReplyClick = (targetName?: string, isTargetSelf?: boolean, targetAuthorId?: number | string) => {
    const cleanName = (typeof targetName === 'string' && targetName) ? targetName.replace(/\s*\([^)]*\)$/, '').trim() : ''
    const isSelf = Boolean(
      isTargetSelf ||
      (cleanName && (
        (currentUser?.name && cleanName.toLowerCase() === currentUser.name.trim().toLowerCase()) ||
        (currentUser?.fullName && cleanName.toLowerCase() === currentUser.fullName.trim().toLowerCase()) ||
        (currentUser?.nickname && cleanName.toLowerCase() === currentUser.nickname.trim().toLowerCase()) ||
        (userNickname && cleanName.toLowerCase() === userNickname.trim().toLowerCase())
      ))
    )

    const authorNumId = targetAuthorId ? Number(targetAuthorId) : undefined
    setReplyTarget({ name: cleanName, isSelf, authorId: authorNumId })
    if (isSelf || !cleanName) {
      setReplyInitialValue('')
    } else {
      setReplyInitialValue(`<span class="mention" data-user-id="${authorNumId || 0}">@${cleanName}</span> `)
    }
    if (onSetActiveReplyCommentId) {
      onSetActiveReplyCommentId(comment.id)
    } else {
      setLocalIsReplying(true)
    }
    setShowReplies(true)
    setReplyFocusKey(k => k + 1)
  }

  const handleReplyButtonClick = () => {
    if (isReplyActionCooldownRef.current) return
    isReplyActionCooldownRef.current = true
    setIsReplyActionCooldown(true)
    if (replyActionTimerRef.current) clearTimeout(replyActionTimerRef.current)
    replyActionTimerRef.current = setTimeout(() => {
      isReplyActionCooldownRef.current = false
      setIsReplyActionCooldown(false)
      replyActionTimerRef.current = null
    }, REPLY_ACTION_COOLDOWN_MS)

    const targetAuthorId = comment?.author?.id ? Number(comment.author.id) : undefined
    const authorName = comment?.author?.name || ''
    if (isTopLevel) {
      if (isReplying) {
        if (onSetActiveReplyCommentId) {
          onSetActiveReplyCommentId(null)
        } else {
          setLocalIsReplying(false)
        }
        setReplyInitialValue('')
        return
      }
      handleReplyClick(authorName, isSelfComment, targetAuthorId)
    } else {
      onReplyToUser?.(authorName, isSelfComment, targetAuthorId)
    }
  }

  const handleCancelReply = () => {
    if (onSetActiveReplyCommentId) {
      onSetActiveReplyCommentId(null)
    } else {
      setLocalIsReplying(false)
    }
    setReplyInitialValue('')
    setReplyTarget(null)
  }

  const handleReplySubmit = async (
    replyContent: string,
    privacyOptions?: PrivacyOptions,
    isAnonymous?: boolean,
    useNickname?: boolean,
    imageUrl?: string,
    _taggedQuestion?: number | string,
    mentionUserIds?: number[]
  ) => {
    let finalMentionIds = mentionUserIds ? [...mentionUserIds] : []

    const targetAuthorId = replyTarget?.authorId || (comment?.author?.id ? Number(comment.author.id) : undefined)
    const rawTargetAuthorName = replyTarget?.name || comment?.author?.name
    const targetAuthorName = (typeof rawTargetAuthorName === 'string' && rawTargetAuthorName)
      ? rawTargetAuthorName.replace(/\s*\([^)]*\)$/, '').trim()
      : ''
    if (targetAuthorId && targetAuthorId !== Number(currentUser?.id) && !finalMentionIds.includes(targetAuthorId)) {
      if (targetAuthorName && replyContent.includes(`@${targetAuthorName}`)) {
        finalMentionIds.push(targetAuthorId)
      }
    }

    const parentAuthorId = comment.author?.id ? Number(comment.author.id) : undefined
    if (parentAuthorId && parentAuthorId !== Number(currentUser?.id) && !finalMentionIds.includes(parentAuthorId)) {
      finalMentionIds.push(parentAuthorId)
    }

    try {
      await onAddReply?.(
        currentCommentId,
        replyContent,
        privacyOptions,
        isAnonymous,
        useNickname,
        imageUrl,
        _taggedQuestion,
        finalMentionIds.length > 0 ? finalMentionIds : undefined
      )
      if (onSetActiveReplyCommentId) {
        onSetActiveReplyCommentId(null)
      } else {
        setLocalIsReplying(false)
      }
      setReplyInitialValue('')
      setReplyTarget(null)
      setShowReplies(true)
    } catch (err: any) {
      if (__DEV__) {
        console.error('Reply submit error:', err?.message || err)
      }
      toast.error(getErrorMessage(t, err, t('cannot_add_reply')))
    }
  }

  const handleEditSubmit = async (
    newContent: string,
    privacyOptions?: PrivacyOptions,
    _isAnonymous?: boolean,
    _useNickname?: boolean,
    imageUrl?: string
  ) => {
    try {
      setIsUpdating(true)
      await onEdit?.(currentCommentId, newContent, privacyOptions, currentReplyId, imageUrl)
      setIsEditing(false)
    } catch (err: any) {
      if (__DEV__) {
        console.error('Error updating comment:', err?.message || err)
      }
      toast.error(getErrorMessage(t, err, t('cannot_update_comment')))
    } finally {
      setIsUpdating(false)
    }
  }

  const dotsRef = useRef<View>(null)
  const [menuPosition, setMenuPosition] = useState<{ top: number; right: number } | null>(null)

  const handleOpenMenu = () => {
    if (dotsRef.current) {
      dotsRef.current.measureInWindow((x, y, width, height) => {
        const screenWidth = Dimensions.get('window').width
        const screenHeight = Dimensions.get('window').height
        const estimatedMenuHeight = isAuthor && onEdit ? 90 : 50
        const right = Math.max(12, screenWidth - (x + width))
        let top = y + height + 2
        if (top + estimatedMenuHeight > screenHeight - 20) {
          top = Math.max(20, y - estimatedMenuHeight - 2)
        }
        setMenuPosition({ top, right })
        setShowMenu(true)
      })
    } else {
      setShowMenu(true)
    }
  }

  const handleDeletePrompt = () => {
    setShowMenu(false)
    Alert.alert(
      t('delete_comment_confirm_title'),
      t('delete_comment_confirm_content'),
      [
        { text: t('cancel_btn'), style: 'cancel' },
        {
          text: t('delete'),
          style: 'destructive',
          onPress: () => {
            onDelete(currentCommentId, currentReplyId)
          }
        }
      ]
    )
  }

  return {
    t,
    isReplying,
    replyInitialValue,
    isEditing,
    setIsEditing,
    showReplies,
    setShowReplies,
    isExpandedText,
    setIsExpandedText,
    showMenu,
    setShowMenu,
    dotsRef,
    menuPosition,
    handleOpenMenu,
    avatarError,
    setAvatarError,
    viewerImageUrl,
    setViewerImageUrl,
    isUpdating,
    isTopLevel,
    replies,
    replyCount,
    hasReplies,
    isLoadingReplies,
    handleToggleReplies,
    isAnonymous,
    isAuthor,
    canManage,
    timeAgoStr,
    formattedTimestamp,
    isLongContent,
    replyPlaceholder,
    replyFocusKey,
    uniqueAuthorNames,
    displayName,
    handleReplyClick,
    handleReplyButtonClick,
    isReplyActionCooldown,
    isToggleCooldown,
    handleCancelReply,
    handleReplySubmit,
    handleEditSubmit,
    handleDeletePrompt
  }
}
