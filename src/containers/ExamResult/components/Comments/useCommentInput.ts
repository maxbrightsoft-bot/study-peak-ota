import { useState, useRef, useEffect, useMemo, useCallback } from 'react'
import { TextInput } from 'react-native'
import { useTranslation } from 'react-i18next'
import { toast, getErrorMessage } from '@/utils/helpers'
import {ExamCommentAuthor, CommentMode, ExamMentionUser, PrivacyOptions, MAX_COMMENT_LENGTH, CHAR_COUNTER_THRESHOLD} from './types'
import { updateNicknameApi } from '@/services/api/examService'

export { MAX_COMMENT_LENGTH, CHAR_COUNTER_THRESHOLD }

export interface UseCommentInputProps {
  currentUser: ExamCommentAuthor
  placeholder?: string
  initialValue?: string
  initialImageUrl?: string
  initialPrivacy?: PrivacyOptions
  submitText?: string
  isReply?: boolean
  isEdit?: boolean
  canWrite?: boolean
  autoFocus?: boolean
  focusKey?: number
  onSubmit: (
    content: string,
    privacyOptions?: PrivacyOptions,
    isAnonymous?: boolean,
    useNickname?: boolean,
    imageUrl?: string,
    taggedQuestion?: number | string,
    mentionUserIds?: number[]
  ) => void | Promise<void>
  onCancel?: () => void
  commentMode?: CommentMode
  onModeChange?: (mode: CommentMode) => void
  userNickname?: string
  onUpdateNickname?: (nickname: string) => void
  isSubmitting?: boolean
  myAnonymousIndex?: number
  mentionUsers?: ExamMentionUser[]
  privacyOptions?: PrivacyOptions
  onPrivacyOptionsChange?: (options: PrivacyOptions) => void
  onApplyIdentity?: (payload: {
    mode: CommentMode
    nickname?: string
    privacyOptions: PrivacyOptions
  }) => void | Promise<void>
  isIdentityCooldown?: boolean
}

const escapeRegExp = (str: string) => (typeof str === 'string' ? str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '')

const decodeHtmlEntities = (str: string) => {
  if (!str || typeof str !== 'string') return ''
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

const parseInitialContent = (raw: string) => {
  if (!raw || typeof raw !== 'string') {
    return {
      text: '',
      users: new Map<number, string>()
    }
  }
  const users = new Map<number, string>()

  let text = decodeHtmlEntities(raw)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p>/gi, '\n')
    .replace(/&nbsp;/gi, ' ')

  // Extract HTML spans for mentions, and strip any question-tag spans
  const spanRegex = /<span\b([^>]*)>([\s\S]*?)<\/span>/gi
  text = text.replace(spanRegex, (fullMatch, attrs, innerContent) => {
    const isMention = /\bclass=["'][^"']*mention[^"']*["']/i.test(attrs) || /\bdata-user-id=/i.test(attrs)
    const isQuestion = /\bclass=["'][^"']*question-tag[^"']*["']/i.test(attrs) || /\bdata-question-number=/i.test(attrs)

    if (isMention) {
      const userIdMatch = attrs.match(/data-user-id=["']?([^"'\s>]+)/i)
      const cleanInner = (typeof innerContent === 'string' ? innerContent : '').replace(/<[^>]+>/g, '').trim()
      const rawName = cleanInner.replace(/^@/, '').trim()
      const uId = userIdMatch ? Number(userIdMatch[1]) : 0
      if (uId > 0 && rawName) {
        users.set(uId, rawName)
      } else if (rawName) {
        users.set(users.size + 1, rawName)
      }
      return ' '
    }

    if (isQuestion) {
      return ' '
    }

    return fullMatch
  })

  // Strip all other remaining HTML tags
  if (typeof text === 'string') {
    text = text.replace(/<[^>]+>/g, '').replace(/[ \t]+/g, ' ').trim()
  }

  return { text, users }
}

export const useCommentInput = ({
  currentUser,
  placeholder,
  initialValue = '',
  initialPrivacy,
  submitText,
  isReply = false,
  isEdit = false,
  canWrite = true,
  autoFocus = false,
  focusKey,
  onSubmit,
  onCancel,
  commentMode,
  onModeChange,
  userNickname,
  onUpdateNickname,
  isSubmitting: isSubmittingProp,
  myAnonymousIndex,
  mentionUsers = [],
  privacyOptions,
  onPrivacyOptionsChange,
  isIdentityCooldown = false
}: UseCommentInputProps) => {
  const { t } = useTranslation()
  const defaultPlaceholder = canWrite
    ? (isReply ? t('leave_a_reply') || t('reply_to_user', { name: '' }) : t('leave_a_comment') || t('write_public_comment'))
    : t('must_take_exam_to_comment') || '댓글을 남기려면 시험을 응시해야 합니다.'
  const inputPlaceholder = placeholder || defaultPlaceholder
  const inputSubmitText = submitText || (isReply ? t('reply') : t('comment_submit'))
  const initialParsed = useMemo(() => parseInitialContent(initialValue), [initialValue])
  const [content, setContent] = useState(initialParsed.text)
  const [isFocused, setIsFocused] = useState(autoFocus || isReply || isEdit)
  const inputRef = useRef<TextInput>(null)

  const focusInput = useCallback(() => {
    if (inputRef.current) {
      setIsFocused(true)
      inputRef.current.focus()
    }
  }, [])

  useEffect(() => {
    if (autoFocus || isReply || isEdit || focusKey) {
      setIsFocused(true)
      const t1 = setTimeout(focusInput, 60)
      const t2 = setTimeout(focusInput, 200)
      const t3 = setTimeout(focusInput, 450)
      return () => {
        clearTimeout(t1)
        clearTimeout(t2)
        clearTimeout(t3)
      }
    }
  }, [autoFocus, isReply, isEdit, focusKey, focusInput])

  // Privacy checkboxes: Profile Pic, School, Rank/Percentage, Score (Name checkbox is removed to match Web)
  const [showAvatar, setShowAvatar] = useState<boolean>(initialPrivacy?.showAvatar ?? true)
  const [showSchool, setShowSchool] = useState<boolean>(initialPrivacy?.showSchool ?? true)
  const [showRankPercent, setShowRankPercent] = useState<boolean>(initialPrivacy?.showRankPercent ?? true)
  const [showScore, setShowScore] = useState<boolean>(initialPrivacy?.showScore ?? true)

  const privacyRef = useRef<PrivacyOptions>({
    showName: privacyOptions?.showName ?? initialPrivacy?.showName ?? true,
    showAvatar: privacyOptions?.showAvatar ?? initialPrivacy?.showAvatar ?? true,
    showSchool: privacyOptions?.showSchool ?? initialPrivacy?.showSchool ?? true,
    showRankPercent: privacyOptions?.showRankPercent ?? initialPrivacy?.showRankPercent ?? true,
    showScore: privacyOptions?.showScore ?? initialPrivacy?.showScore ?? true
  })

  useEffect(() => {
    if (initialPrivacy) {
      setShowAvatar(initialPrivacy.showAvatar ?? true)
      setShowSchool(initialPrivacy.showSchool ?? true)
      setShowRankPercent(initialPrivacy.showRankPercent ?? true)
      setShowScore(initialPrivacy.showScore ?? true)
      privacyRef.current = {
        showName: initialPrivacy.showName ?? privacyRef.current.showName ?? true,
        showAvatar: initialPrivacy.showAvatar ?? privacyRef.current.showAvatar ?? true,
        showSchool: initialPrivacy.showSchool ?? privacyRef.current.showSchool ?? true,
        showRankPercent: initialPrivacy.showRankPercent ?? privacyRef.current.showRankPercent ?? true,
        showScore: initialPrivacy.showScore ?? privacyRef.current.showScore ?? true
      }
    }
  }, [initialPrivacy])

  useEffect(() => {
    if (privacyOptions) {
      privacyRef.current = {
        showName: privacyOptions.showName ?? privacyRef.current.showName ?? true,
        showAvatar: privacyOptions.showAvatar ?? privacyRef.current.showAvatar ?? true,
        showSchool: privacyOptions.showSchool ?? privacyRef.current.showSchool ?? true,
        showRankPercent: privacyOptions.showRankPercent ?? privacyRef.current.showRankPercent ?? true,
        showScore: privacyOptions.showScore ?? privacyRef.current.showScore ?? true
      }
      if (privacyOptions.showAvatar !== undefined) setShowAvatar(privacyOptions.showAvatar)
      if (privacyOptions.showSchool !== undefined) setShowSchool(privacyOptions.showSchool)
      if (privacyOptions.showRankPercent !== undefined) setShowRankPercent(privacyOptions.showRankPercent)
      if (privacyOptions.showScore !== undefined) setShowScore(privacyOptions.showScore)
    }
  }, [privacyOptions])

  const handleToggleAvatar = useCallback(() => {
    setShowAvatar(prev => {
      const next = !prev
      privacyRef.current = { ...privacyRef.current, showAvatar: next }
      onPrivacyOptionsChange?.(privacyRef.current)
      return next
    })
  }, [onPrivacyOptionsChange])

  const handleToggleSchool = useCallback(() => {
    setShowSchool(prev => {
      const next = !prev
      privacyRef.current = { ...privacyRef.current, showSchool: next }
      onPrivacyOptionsChange?.(privacyRef.current)
      return next
    })
  }, [onPrivacyOptionsChange])

  const handleToggleScore = useCallback(() => {
    setShowScore(prev => {
      const next = !prev
      privacyRef.current = { ...privacyRef.current, showScore: next }
      onPrivacyOptionsChange?.(privacyRef.current)
      return next
    })
  }, [onPrivacyOptionsChange])

  const handleToggleRankPercent = useCallback(() => {
    setShowRankPercent(prev => {
      const next = !prev
      privacyRef.current = { ...privacyRef.current, showRankPercent: next }
      onPrivacyOptionsChange?.(privacyRef.current)
      return next
    })
  }, [onPrivacyOptionsChange])

  // Mention autocomplete state
  const [showMentionDropdown, setShowMentionDropdown] = useState(false)
  const [mentionQuery, setMentionQuery] = useState('')
  const [taggedUsersMap, setTaggedUsersMap] = useState<Map<number, string>>(initialParsed.users)

  const filteredMentionUsers = useMemo(() => {
    if (!mentionUsers || mentionUsers.length === 0 || !showMentionDropdown) return []
    const teachersOnly = mentionUsers.filter(u => u.isTeacher)
    const sourceList = teachersOnly.length > 0 ? teachersOnly : mentionUsers
    if (!mentionQuery) return sourceList
    const q = mentionQuery.toLowerCase()
    return sourceList.filter(u =>
      (u.displayName && u.displayName.toLowerCase().includes(q)) ||
      (u.fullName && u.fullName.toLowerCase().includes(q)) ||
      (u.userName && u.userName.toLowerCase().includes(q)) ||
      (u.nickname && u.nickname.toLowerCase().includes(q))
    )
  }, [mentionUsers, showMentionDropdown, mentionQuery])

  const handleTextChange = (text: string) => {
    setContent(text)

    // Auto-detect completed mention, e.g. typing "@username " followed by space
    if (mentionUsers && mentionUsers.length > 0) {
      for (const u of mentionUsers) {
        const name = u.displayName || u.fullName
        if (!name || typeof name !== 'string') continue
        const pattern = new RegExp(`(?:^|\\s)@${escapeRegExp(name)}\\s+$`, 'i')
        if (pattern.test(text)) {
          const newText = text.replace(pattern, ' ').trimStart()
          setContent(newText)
          setShowMentionDropdown(false)
          setMentionQuery('')
          setTaggedUsersMap(prev => {
            const next = new Map(prev)
            next.set(u.id, name)
            return next
          })
          return
        }
      }
    }

    const match = text.match(/(?:^|\s)@([^\n@.,!?;:<>()]{0,30})$/)
    if (match && mentionUsers && mentionUsers.length > 0) {
      setMentionQuery(match[1])
      setShowMentionDropdown(true)
      return
    } else {
      setShowMentionDropdown(false)
    }
  }

  const handleSelectCandidate = (candidate: ExamMentionUser) => {
    const lastAtIndex = content.lastIndexOf('@')
    const prefix = lastAtIndex !== -1 ? content.substring(0, lastAtIndex) : content
    setContent(prefix.trim())
    setShowMentionDropdown(false)
    setMentionQuery('')

    setTaggedUsersMap(prev => {
      const next = new Map(prev)
      next.set(candidate.id, candidate.displayName || candidate.fullName || '')
      return next
    })
  }

  const handleRemoveMentionTag = (userId: number) => {
    setTaggedUsersMap(prev => {
      const next = new Map(prev)
      next.delete(userId)
      return next
    })
  }

  const handleTriggerMention = () => {
    setShowMentionDropdown(prev => !prev)
    setMentionQuery('')
  }

  // Identity Mode & Nickname
  const [localMode, setLocalMode] = useState<CommentMode>(commentMode ?? CommentMode.Real)
  const activeMode = commentMode ?? localMode

  const [localNickname, setLocalNickname] = useState<string>(currentUser?.nickname || '')
  const activeNickname = userNickname !== undefined ? userNickname : (currentUser?.nickname || localNickname)

  const [showNicknameInput, setShowNicknameInput] = useState(false)
  const [tempNickname, setTempNickname] = useState(activeNickname || '')
  const [isSavingNickname, setIsSavingNickname] = useState(false)

  useEffect(() => {
    if (currentUser?.nickname) {
      setLocalNickname(currentUser.nickname)
    }
  }, [currentUser?.nickname])

  useEffect(() => {
    if (activeNickname) {
      setTempNickname(activeNickname)
    }
  }, [activeNickname])

  useEffect(() => {
    const parsed = parseInitialContent(initialValue)
    setContent(parsed.text)
    setTaggedUsersMap(parsed.users)
    if (isReply || isEdit) {
      setIsFocused(true)
      const t = setTimeout(focusInput, 100)
      return () => clearTimeout(t)
    }
  }, [initialValue, isReply, isEdit, focusInput])

  const setMode = (mode: CommentMode) => {
    if (mode === activeMode || isIdentityCooldown) return
    setLocalMode(mode)
    onModeChange?.(mode)
  }

  const handleSaveNickname = async () => {
    const trimmed = tempNickname.trim()
    if (!trimmed || isSavingNickname) {
      if (!trimmed) {
        toast.warning(t('nickname_placeholder') || '닉네임을 입력해주세요')
      }
      return
    }
    try {
      setIsSavingNickname(true)
      if (onUpdateNickname) {
        await Promise.resolve(onUpdateNickname(trimmed))
      } else {
        await updateNicknameApi(trimmed)
      }
      setLocalNickname(trimmed)
      setShowNicknameInput(false)
      setMode(CommentMode.Nickname)
      toast.success(t('update_success') || '완료되었습니다')
    } catch (error: any) {
      if (__DEV__) {
        console.log('[SaveNickname] Error:', error?.message || error)
      }
      toast.error(getErrorMessage(t, error))
    } finally {
      setIsSavingNickname(false)
    }
  }

  const handleCancelNickname = () => {
    setTempNickname(activeNickname || '')
    setShowNicknameInput(false)
    if (!activeNickname) {
      setMode(CommentMode.Real)
    }
  }

  const [avatarError, setAvatarError] = useState(false)

  const handleCancel = () => {
    const parsed = parseInitialContent(initialValue)
    setContent(parsed.text)
    setTaggedUsersMap(parsed.users)
    setShowMentionDropdown(false)
    if (!isReply && !isEdit) {
      setIsFocused(false)
    }
    onCancel?.()
  }

  const [localSubmitting, setLocalSubmitting] = useState(false)
  const [isSubmitCooldown, setIsSubmitCooldown] = useState(false)
  const submitCooldownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const submitting = (isSubmittingProp !== undefined ? isSubmittingProp : localSubmitting) || isSubmitCooldown

  useEffect(() => {
    return () => {
      if (submitCooldownTimerRef.current) {
        clearTimeout(submitCooldownTimerRef.current)
      }
    }
  }, [])

  const handleSubmit = async () => {
    if (!canWrite) {
      toast.warning(t('must_take_exam_to_comment') || '댓글을 남기려면 시험을 응시해야 합니다.')
      return
    }

    const trimmed = content.trim()
    if (!trimmed && taggedUsersMap.size === 0) return
    if (content.length > MAX_COMMENT_LENGTH) return
    if (submitting || isSubmitCooldown) return

    const mentionUserIds = Array.from(new Set([
      ...Array.from(taggedUsersMap.keys()),
      ...Array.from(taggedUsersMap.entries())
        .filter(([_, name]) => content.includes(`@${name}`))
        .map(([id]) => id)
    ]))

    // Build standardized HTML content matching Web so both platforms sync seamlessly
    let finalContent = ''

    // 1. Prepend tagged user(s) as HTML label badges
    taggedUsersMap.forEach((name, id) => {
      finalContent += `<span class="mention" contenteditable="false" data-user-id="${id}">@${name}</span> `
    })

    // 2. Process remaining text
    let bodyText = trimmed
    taggedUsersMap.forEach((name) => {
      if (name && typeof name === 'string') {
        bodyText = bodyText.replace(new RegExp(`@${escapeRegExp(name)}(?![a-zA-Z0-9_])\\s*`, 'g'), '')
      }
    })

    // Format any remaining inline mentions matching mentionUsers
    if (mentionUsers && mentionUsers.length > 0) {
      const sortedUsers = [...mentionUsers].sort((a, b) => (((b.displayName || b.fullName) || '').length - ((a.displayName || a.fullName) || '').length))
      sortedUsers.forEach(u => {
        const name = u.displayName || u.fullName
        if (!name || typeof name !== 'string') return
        const pattern = new RegExp(`@${escapeRegExp(name)}(?![a-zA-Z0-9_])`, 'gi')
        if (pattern.test(bodyText)) {
          bodyText = bodyText.replace(pattern, `<span class="mention" contenteditable="false" data-user-id="${u.id}">@${name}</span>`)
          if (!mentionUserIds.includes(u.id)) {
            mentionUserIds.push(u.id)
          }
        }
      })
    }

    if (bodyText.trim()) {
      finalContent = (finalContent + bodyText.trim()).trim()
    } else {
      finalContent = finalContent.trim()
    }

    // Wrap in <p> if not already wrapped
    if (!finalContent.startsWith('<p>') && !finalContent.includes('<p>')) {
      finalContent = `<p>${finalContent}</p>`
    }

    try {
      setLocalSubmitting(true)
      await Promise.resolve(
        onSubmit(
          finalContent,
          {
            showName: true,
            showAvatar: privacyRef.current.showAvatar ?? showAvatar,
            showSchool: privacyRef.current.showSchool ?? showSchool,
            showRankPercent: privacyRef.current.showRankPercent ?? showRankPercent,
            showScore: privacyRef.current.showScore ?? showScore
          },
          activeMode === CommentMode.Anonymous,
          activeMode === CommentMode.Nickname,
          undefined,
          undefined,
          mentionUserIds.length > 0 ? mentionUserIds : undefined
        )
      )
      if (!isEdit) {
        setContent('')
        setShowMentionDropdown(false)
        setTaggedUsersMap(new Map())
        if (!isReply) {
          setIsFocused(false)
        }
      }
    } catch (err: any) {
      if (__DEV__) {
        console.error('Submit error:', err?.message || err)
      }
      toast.error(getErrorMessage(t, err, t('cannot_create_comment')))
    } finally {
      setLocalSubmitting(false)
      setIsSubmitCooldown(true)
      if (submitCooldownTimerRef.current) {
        clearTimeout(submitCooldownTimerRef.current)
      }
      submitCooldownTimerRef.current = setTimeout(() => {
        setIsSubmitCooldown(false)
        submitCooldownTimerRef.current = null
      }, 1500)
    }
  }

  const showToolbar = isFocused || content.trim().length > 0 || isReply || isEdit

  const previewDisplayName = useMemo(() => {
    if (activeMode === CommentMode.Anonymous) {
      return myAnonymousIndex ? `${t('anonymous')} #${myAnonymousIndex}` : t('anonymous')
    }

    const rawName = (activeMode === CommentMode.Nickname ? activeNickname : undefined) ||
      currentUser?.fullName ||
      currentUser?.name ||
      ''
    const baseName = rawName

    if (currentUser?.isTeacher) {
      return baseName
    }

    const details: string[] = []
    if (showSchool && currentUser?.schoolName) {
      details.push(currentUser.schoolName)
    }
    const pct = currentUser?.topPercentile
    if (showRankPercent && pct !== null && pct !== undefined) {
      const topLabel = t('top_percentile') || '상위'
      details.push(`${topLabel} ${pct}%`)
    }

    if (details.length > 0) {
      return `${baseName} (${details.join(', ')})`
    }
    return baseName
  }, [activeMode, activeNickname, currentUser, showSchool, showRankPercent, showScore, myAnonymousIndex, t])

  const displayName = previewDisplayName

  const initialLetter = useMemo(() => {
    const name = activeMode === CommentMode.Nickname
      ? (activeNickname || currentUser?.fullName || currentUser?.name || 'U')
      : (currentUser?.fullName || currentUser?.name || 'U')
    return (name || 'U').trim().charAt(0).toUpperCase()
  }, [activeMode, activeNickname, currentUser])

  return {
    t,
    inputPlaceholder,
    inputSubmitText,
    autoFocus: autoFocus || isReply || isEdit,
    content,
    setContent,
    isFocused,
    setIsFocused,
    inputRef,
    focusInput,
    showMentionDropdown,
    setShowMentionDropdown,
    filteredMentionUsers,
    handleSelectCandidate,
    handleTriggerMention,
    taggedUsersMap,
    handleRemoveMentionTag,
    handleTextChange,
    activeMode,
    setMode,
    activeNickname,
    showNicknameInput,
    setShowNicknameInput,
    tempNickname,
    setTempNickname,
    isSavingNickname,
    handleSaveNickname,
    handleCancelNickname,
    avatarError,
    setAvatarError,
    handleCancel,
    submitting,
    handleSubmit,
    showToolbar,
    displayName,
    initialLetter,
    canWrite,
    showAvatar,
    setShowAvatar,
    showSchool,
    setShowSchool,
    showRankPercent,
    setShowRankPercent,
    showScore,
    setShowScore,
    handleToggleAvatar,
    handleToggleSchool,
    handleToggleRankPercent,
    handleToggleScore,
    isIdentityCooldown
  }
}
