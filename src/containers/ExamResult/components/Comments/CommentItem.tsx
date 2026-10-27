import React, { useMemo } from 'react'
import {
  View,
  Text,
  TouchableOpacity,
  Image,
  Modal,
  Pressable,
  ActivityIndicator
} from 'react-native'
import { ms, ScaledSheet } from 'react-native-size-matters'
import { Ionicons, MaterialIcons } from '@expo/vector-icons'
import { palette } from '@/theme'
import { ExamComment, ExamCommentReply, ExamCommentAuthor, CommentMode, ExamMentionUser, PrivacyOptions } from './types'
import { CommentInput } from './CommentInput'
import { getAnonymousColor, extractAnonymousIndex } from './avatarUtils'
import { useCommentItem } from './useCommentItem'

interface CommentItemProps {
  comment: ExamComment | ExamCommentReply
  currentUser: ExamCommentAuthor
  isReply?: boolean
  isTeacher?: boolean
  parentId?: number | string
  onAddReply?: (commentId: number | string, content: string, privacyOptions?: PrivacyOptions, isAnonymous?: boolean, useNickname?: boolean, imageUrl?: string, taggedQuestion?: number | string, mentionUserIds?: number[]) => void
  onEdit?: (commentId: number | string, newContent: string, privacyOptions?: PrivacyOptions, replyId?: number | string, imageUrl?: string) => void
  onDelete: (commentId: number | string, replyId?: number | string) => void
  onToggleReaction?: (commentId: number | string, isLike: boolean) => void
  pendingReactionIds?: { [commentId: number]: boolean }
  onQuestionClick?: (qNum: string) => void
  commentMode?: CommentMode
  onModeChange?: (mode: CommentMode) => void
  userNickname?: string
  onUpdateNickname?: (nickname: string) => void
  onReplyToUser?: (authorName: string, isSelf?: boolean, authorId?: number | string) => void
  myAnonymousIndex?: number
  knownAuthorNames?: string[]
  mentionUsers?: ExamMentionUser[]
  activeReplyCommentId?: string | number | null
  onSetActiveReplyCommentId?: (id: string | number | null) => void
  privacyOptions?: PrivacyOptions
  onPrivacyOptionsChange?: (options: PrivacyOptions) => void
  fetchReplies?: (commentId: number | string) => void
  loadingReplies?: { [commentId: number]: boolean }
}

export const CommentItem = React.memo(({
  comment,
  currentUser,
  isReply = false,
  isTeacher = false,
  parentId,
  onAddReply,
  onEdit,
  onDelete,
  onToggleReaction,
  pendingReactionIds,
  onQuestionClick,
  commentMode,
  onModeChange,
  userNickname,
  onUpdateNickname,
  onReplyToUser,
  myAnonymousIndex,
  knownAuthorNames,
  mentionUsers,
  activeReplyCommentId,
  onSetActiveReplyCommentId,
  privacyOptions,
  onPrivacyOptionsChange,
  fetchReplies,
  loadingReplies
}: CommentItemProps) => {
  const {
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
  } = useCommentItem({
    comment,
    currentUser,
    isReply,
    isTeacher,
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
  })

  const isReactionCooldown = Boolean(pendingReactionIds?.[Number(comment.id)])

  const allCandidateNames = useMemo(() => {
    const rawNames = [
      ...(mentionUsers || []).map(u => u.displayName || u.fullName),
      ...(knownAuthorNames || []),
      ...(replies?.map(r => r.author?.name) || []),
      comment?.author?.name,
      comment?.author?.fullName,
      currentUser?.name,
      currentUser?.fullName
    ].filter((n): n is string => typeof n === 'string' && Boolean(n.trim()))

    return Array.from(new Set(rawNames.map((n: string) => n.replace(/\s*\([^)]*\)$/, '').trim()).filter(Boolean)))
      .sort((a, b) => b.length - a.length)
  }, [mentionUsers, knownAuthorNames, replies, comment?.author?.name, comment?.author?.fullName, currentUser?.name, currentUser?.fullName])

  // Parse content to render mentions as block labels like web
  const renderParsedContent = (rawText: string) => {
    if (!rawText || typeof rawText !== 'string') return null

    const text = rawText
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>\s*<p>/gi, '\n')
      .replace(/&nbsp;/gi, ' ')

    const escapedNames = allCandidateNames.map((n: string) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
    const namePart = escapedNames ? `|${escapedNames}` : ''
    const tokenRegex = new RegExp(
      `(<span[^>]*class=["'][^"']*mention[^"']*["'][^>]*>(.*?)<\\/span>)|(<span[^>]*class=["'][^"']*question-tag[^"']*["'][^>]*>(.*?)<\\/span>)|(@(?:(?:Ẩn\\s+danh|Anonymous|익명)\\s*#\\d+${namePart}|[^\\s@.,!?;:<>()]+))|(<[^>]+>)`,
      'gi'
    )

    const elements: React.ReactNode[] = []
    let lastIndex = 0
    let match: RegExpExecArray | null

    while ((match = tokenRegex.exec(text)) !== null) {
      if (match.index > lastIndex) {
        elements.push(text.substring(lastIndex, match.index))
      }

      const [, htmlMention, htmlMentionContent, htmlQuestion, plainMention, anyTag] = match

      if (htmlMention) {
        const cleanText = (typeof htmlMentionContent === 'string' ? htmlMentionContent : '').replace(/<[^>]+>/g, '').trim()
        const badgeText = cleanText.startsWith('@') ? cleanText : `@${cleanText}`
        elements.push(
          <View key={`m-${match.index}`} style={styles.mentionBadgeContainer}>
            <Text style={styles.mentionBadgeText}>{badgeText}</Text>
          </View>
        )
      } else if (plainMention) {
        elements.push(
          <View key={`pm-${match.index}`} style={styles.mentionBadgeContainer}>
            <Text style={styles.mentionBadgeText}>{plainMention}</Text>
          </View>
        )
      } else if (htmlQuestion || anyTag) {
        // Strip question tag spans and other HTML tags
      }

      lastIndex = tokenRegex.lastIndex
    }

    if (lastIndex < text.length) {
      elements.push(text.substring(lastIndex))
    }

    return (
      <Text style={styles.commentText}>
        {elements.map((el, i) => (
          typeof el === 'string' ? <Text key={i}>{el}</Text> : el
        ))}
      </Text>
    )
  }

  return (
    <View style={[styles.container, isReply && styles.replyContainer]}>
      {/* Avatar column */}
      <View style={styles.avatarColumn}>
        {comment.author?.isAnonymous ? (
          <View
            style={[
              styles.defaultAvatar,
              isReply && styles.defaultAvatarSmall,
              styles.anonymousAvatar,
              {
                backgroundColor: getAnonymousColor(
                  extractAnonymousIndex(comment.author?.anonymousIndex, comment.author?.name)
                )
              }
            ]}
          >
            <Text style={[styles.anonymousAvatarText, isReply && styles.anonymousAvatarTextSmall]}>
              {`#${extractAnonymousIndex(comment.author?.anonymousIndex, comment.author?.name) || 1}`}
            </Text>
          </View>
        ) : comment.showAvatar !== false && comment.author?.avatar && !avatarError ? (
          <Image
            source={{ uri: comment.author.avatar }}
            style={[styles.avatar, isReply && styles.avatarSmall]}
            onError={() => setAvatarError(true)}
          />
        ) : (
          <View style={[styles.defaultAvatar, isReply && styles.defaultAvatarSmall]}>
            <Text style={[styles.defaultAvatarText, isReply && styles.defaultAvatarTextSmall]}>
              {comment.author?.name?.charAt(0)?.toUpperCase() || 'U'}
            </Text>
          </View>
        )}
      </View>

      {/* Body column */}
      <View style={styles.bodyColumn}>
        {/* Header Row: Author Name, Question Chip, Timestamp, Edited Tag, Options (3 dots) */}
        <View style={styles.headerRow}>
          <View style={styles.headerLeftInfo}>
            <Text style={styles.authorName} numberOfLines={1}>
              {displayName}
            </Text>

            <Text style={styles.commentTimestamp}>{formattedTimestamp}</Text>

            {comment.isEdited && (
              <Text style={styles.commentEditedTag}>
                {t('edited_parentheses') || t('edited_tag') || '(đã sửa)'}
              </Text>
            )}
          </View>

          {canManage && (
            <TouchableOpacity
              ref={dotsRef}
              style={styles.dotsBtn}
              onPress={handleOpenMenu}
              activeOpacity={0.7}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <MaterialIcons name="more-vert" size={ms(18)} color="#888" />
            </TouchableOpacity>
          )}
        </View>

        {/* Content or Edit Box */}
        {isEditing ? (
          <View style={{ marginTop: 6 }}>
            <CommentInput
              currentUser={currentUser}
              initialValue={comment.content}
              initialPrivacy={{
                showName: comment.showName ?? true,
                showAvatar: comment.showAvatar ?? true,
                showSchool: comment.showSchool ?? true,
                showRankPercent: comment.showRankPercent ?? true,
                showScore: comment.showScore ?? true
              }}
              submitText={t('save_comment')}
              isEdit
              isSubmitting={isUpdating}
              autoFocus
              onSubmit={handleEditSubmit}
              onCancel={() => setIsEditing(false)}
              mentionUsers={mentionUsers}
            />
          </View>
        ) : (
          <>
            {Boolean(comment.content?.trim()) && (
              <View
                style={[
                  styles.commentContentRow,
                  {
                    maxHeight: isLongContent && !isExpandedText ? ms(80) : undefined,
                    overflow: 'hidden'
                  }
                ]}
              >
                <View style={styles.contentWrapper}>
                  {renderParsedContent(comment.content)}
                </View>
              </View>
            )}

            {isLongContent && (
              <TouchableOpacity
                onPress={() => setIsExpandedText(prev => !prev)}
                style={{ marginTop: 2 }}
              >
                <Text style={styles.readMoreText}>
                  {isExpandedText ? t('show_less') : t('read_more')}
                </Text>
              </TouchableOpacity>
            )}
          </>
        )}

        {/* Actions toolbar */}
        {!isEditing && (
          <View style={styles.actionsRow}>
            {/* Reply Button (for both top-level and child replies) */}
            <TouchableOpacity
              style={[
                styles.replyBtn,
                isReplyActionCooldown && { opacity: 0.5 }
              ]}
              onPress={handleReplyButtonClick}
              disabled={isReplyActionCooldown}
              activeOpacity={0.7}
            >
              <Text style={styles.replyBtnText}>{t('reply')}</Text>
            </TouchableOpacity>

            {/* Reaction Group: Like & Dislike */}
            <View style={styles.reactionGroup}>
              <TouchableOpacity
                style={[
                  styles.btnReaction,
                  comment.userReaction === true && styles.activeLike,
                  isReactionCooldown && { opacity: 0.5 }
                ]}
                onPress={() => onToggleReaction?.(comment.id, true)}
                disabled={isReactionCooldown}
                activeOpacity={0.7}
              >
                <Ionicons
                  name={comment.userReaction === true ? 'thumbs-up' : 'thumbs-up-outline'}
                  size={ms(14)}
                  color={comment.userReaction === true ? '#065fd4' : '#666'}
                />
                <Text style={[styles.reactionCountText, comment.userReaction === true && styles.activeLikeText]}>
                  {(comment.likesCount || 0).toLocaleString()}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.btnReaction,
                  comment.userReaction === false && styles.activeDislike,
                  isReactionCooldown && { opacity: 0.5 }
                ]}
                onPress={() => onToggleReaction?.(comment.id, false)}
                disabled={isReactionCooldown}
                activeOpacity={0.7}
              >
                <Ionicons
                  name={comment.userReaction === false ? 'thumbs-down' : 'thumbs-down-outline'}
                  size={ms(14)}
                  color={comment.userReaction === false ? '#d32f2f' : '#666'}
                />
                <Text style={[styles.reactionCountText, comment.userReaction === false && styles.activeDislikeText]}>
                  {(comment.dislikesCount || 0).toLocaleString()}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Inline Reply Input when 0 replies exist */}
        {isTopLevel && replies.length === 0 && isReplying && (
          <View style={styles.inlineReplyBox}>
            <CommentInput
              currentUser={currentUser}
              placeholder={replyPlaceholder}
              submitText={t('reply')}
              initialValue={replyInitialValue}
              initialPrivacy={privacyOptions}
              privacyOptions={privacyOptions}
              onPrivacyOptionsChange={onPrivacyOptionsChange}
              isReply
              autoFocus
              focusKey={replyFocusKey}
              onSubmit={handleReplySubmit}
              onCancel={handleCancelReply}
              commentMode={commentMode}
              onModeChange={onModeChange}
              userNickname={userNickname}
              onUpdateNickname={onUpdateNickname}
              myAnonymousIndex={myAnonymousIndex}
              mentionUsers={mentionUsers}
            />
          </View>
        )}

        {/* Threaded Replies (YouTube / Facebook style) */}
        {isTopLevel && hasReplies && (
          <View style={styles.repliesSection}>
            <TouchableOpacity
              style={[styles.toggleRepliesBtn, (isLoadingReplies || isToggleCooldown) && { opacity: 0.5 }]}
              onPress={handleToggleReplies}
              disabled={isLoadingReplies || isToggleCooldown}
              activeOpacity={0.7}
            >
              <MaterialIcons
                name={showReplies ? 'arrow-drop-up' : 'arrow-drop-down'}
                size={ms(20)}
                color="#065fd4"
              />
              <Text style={styles.toggleRepliesText}>
                {isLoadingReplies
                  ? t('loading') || '로딩 중...'
                  : showReplies
                  ? t('hide_replies')
                  : t('replies_count', { count: replyCount })}
              </Text>
            </TouchableOpacity>

            {showReplies && (
              <View style={styles.repliesList}>
                {isLoadingReplies && replies.length === 0 && (
                  <View style={{ paddingVertical: ms(10), alignItems: 'center' }}>
                    <ActivityIndicator size="small" color="#065fd4" />
                  </View>
                )}
                {replies.map(rep => (
                  <CommentItem
                    key={rep.id}
                    comment={rep}
                    currentUser={currentUser}
                    isReply
                    isTeacher={isTeacher}
                    parentId={comment.id}
                    onEdit={onEdit}
                    onDelete={onDelete}
                    onToggleReaction={onToggleReaction}
                    pendingReactionIds={pendingReactionIds}
                    onQuestionClick={onQuestionClick}
                    commentMode={commentMode}
                    onModeChange={onModeChange}
                    userNickname={userNickname}
                    onUpdateNickname={onUpdateNickname}
                    onReplyToUser={handleReplyClick}
                    myAnonymousIndex={myAnonymousIndex}
                    knownAuthorNames={knownAuthorNames}
                    mentionUsers={mentionUsers}
                  />
                ))}

                {/* Facebook-style: Inline Reply Input placed at the bottom of the replies list */}
                {isReplying && (
                  <View style={styles.inlineReplyBox}>
                    <CommentInput
                      currentUser={currentUser}
                      placeholder={replyPlaceholder}
                      submitText={t('reply')}
                      initialValue={replyInitialValue}
                      initialPrivacy={privacyOptions}
                      privacyOptions={privacyOptions}
                      onPrivacyOptionsChange={onPrivacyOptionsChange}
                      isReply
                      autoFocus
                      focusKey={replyFocusKey}
                      onSubmit={handleReplySubmit}
                      onCancel={handleCancelReply}
                      commentMode={commentMode}
                      onModeChange={onModeChange}
                      userNickname={userNickname}
                      onUpdateNickname={onUpdateNickname}
                      myAnonymousIndex={myAnonymousIndex}
                      mentionUsers={mentionUsers}
                    />
                  </View>
                )}
              </View>
            )}
          </View>
        )}
      </View>

      {/* Action dropdown menu for edit/delete */}
      <Modal
        visible={showMenu}
        transparent
        animationType="none"
        onRequestClose={() => setShowMenu(false)}
      >
        <Pressable
          style={styles.modalOverlay}
          onPress={() => setShowMenu(false)}
        >
          <View
            style={[
              styles.menuContainer,
              menuPosition
                ? {
                    position: 'absolute',
                    top: menuPosition.top,
                    right: menuPosition.right
                  }
                : styles.menuContainerFallback
            ]}
          >
            {isAuthor && onEdit && (
              <TouchableOpacity
                style={styles.menuItem}
                onPress={() => {
                  setShowMenu(false)
                  setTimeout(() => {
                    setIsEditing(true)
                  }, 100)
                }}
                activeOpacity={0.7}
              >
                <MaterialIcons name="edit" size={ms(16)} color="#334155" />
                <Text style={styles.menuItemText}>{t('edit_comment') || t('edit') || 'Sửa'}</Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={styles.menuItem}
              onPress={handleDeletePrompt}
              activeOpacity={0.7}
            >
              <MaterialIcons name="delete-outline" size={ms(16)} color="#ef4444" />
              <Text style={[styles.menuItemText, { color: '#ef4444' }]}>
                {t('delete_comment') || t('delete') || 'Xóa'}
              </Text>
            </TouchableOpacity>
          </View>
        </Pressable>
      </Modal>
    </View>
  )
}, (prevProps, nextProps) => {
  const isReplyActiveBefore = String(prevProps.activeReplyCommentId) === String(prevProps.comment.id)
  const isReplyActiveAfter = String(nextProps.activeReplyCommentId) === String(nextProps.comment.id)
  if (isReplyActiveBefore !== isReplyActiveAfter) return false

  const isLoadingBefore = prevProps.loadingReplies?.[prevProps.comment.id as number]
  const isLoadingAfter = nextProps.loadingReplies?.[nextProps.comment.id as number]
  if (isLoadingBefore !== isLoadingAfter) return false

  const isReactionPendingBefore = prevProps.pendingReactionIds?.[prevProps.comment.id as number]
  const isReactionPendingAfter = nextProps.pendingReactionIds?.[nextProps.comment.id as number]
  if (isReactionPendingBefore !== isReactionPendingAfter) return false

  return (
    prevProps.comment === nextProps.comment &&
    prevProps.currentUser?.id === nextProps.currentUser?.id &&
    prevProps.isTeacher === nextProps.isTeacher &&
    prevProps.commentMode === nextProps.commentMode &&
    prevProps.userNickname === nextProps.userNickname &&
    prevProps.myAnonymousIndex === nextProps.myAnonymousIndex &&
    prevProps.privacyOptions === nextProps.privacyOptions
  )
})

const styles = ScaledSheet.create({
  container: {
    flexDirection: 'row',
    paddingVertical: '10@ms',
    paddingHorizontal: '12@ms',
    borderBottomWidth: 0.5,
    borderBottomColor: '#f0f0f0'
  },
  replyContainer: {
    paddingHorizontal: 0,
    paddingVertical: '8@ms',
    borderBottomWidth: 0
  },
  avatarColumn: {
    marginRight: '10@ms'
  },
  avatar: {
    width: '32@ms',
    height: '32@ms',
    borderRadius: '16@ms',
    backgroundColor: '#eee',
    overflow: 'hidden'
  },
  avatarSmall: {
    width: '26@ms',
    height: '26@ms',
    borderRadius: '13@ms'
  },
  defaultAvatar: {
    width: '32@ms',
    height: '32@ms',
    borderRadius: '16@ms',
    backgroundColor: palette.main[600],
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden'
  },
  defaultAvatarSmall: {
    width: '26@ms',
    height: '26@ms',
    borderRadius: '13@ms'
  },
  defaultAvatarText: {
    color: '#fff',
    fontSize: '13@ms',
    fontWeight: 'bold'
  },
  defaultAvatarTextSmall: {
    fontSize: '10@ms'
  },
  bodyColumn: {
    flex: 1
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: '4@ms'
  },
  headerLeftInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    flex: 1,
    gap: '6@ms'
  },
  authorName: {
    fontSize: '13.5@ms',
    fontWeight: '700',
    color: '#1e293b'
  },
  badge: {
    paddingHorizontal: '6@ms',
    paddingVertical: '1@ms',
    borderRadius: '10@ms'
  },
  teacherBadge: {
    backgroundColor: '#065fd4'
  },
  teacherBadgeText: {
    color: '#fff',
    fontSize: '10@ms',
    fontWeight: '700'
  },
  studentBadge: {
    backgroundColor: '#f2f2f2'
  },
  studentBadgeText: {
    color: '#606060',
    fontSize: '10@ms',
    fontWeight: '500'
  },
  questionChip: {
    backgroundColor: '#f0f4ff',
    borderWidth: 1,
    borderColor: '#d1e0ff',
    borderRadius: '10@ms',
    paddingHorizontal: '7@ms',
    paddingVertical: '1@ms'
  },
  questionChipText: {
    color: '#175cd3',
    fontSize: '11@ms',
    fontWeight: '600'
  },
  commentTimestamp: {
    fontSize: '11@ms',
    color: '#94a3b8'
  },
  commentEditedTag: {
    fontSize: '11@ms',
    color: '#94a3b8',
    fontStyle: 'italic'
  },
  commentContentRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: '2@ms',
    marginBottom: '4@ms'
  },
  contentWrapper: {
    flex: 1
  },
  timeAgo: {
    fontSize: '11@ms',
    color: '#606060'
  },
  commentText: {
    fontSize: '13@ms',
    lineHeight: '19@ms',
    color: '#0f0f0f'
  },
  clickableTag: {
    color: '#065fd4',
    fontWeight: '700'
  },
  mentionText: {
    color: '#1a73e8',
    fontWeight: '600'
  },
  mentionBadgeContainer: {
    backgroundColor: '#e0f7fa',
    borderColor: '#b2ebf2',
    borderWidth: 1,
    borderRadius: '6@ms',
    paddingHorizontal: '6@ms',
    paddingVertical: '1@ms',
    marginHorizontal: '2@ms',
    alignSelf: 'center',
    justifyContent: 'center',
    alignItems: 'center'
  },
  mentionBadgeText: {
    color: '#00796b',
    fontWeight: '700',
    fontSize: '12@ms'
  },
  questionBadgeContainer: {
    backgroundColor: '#f0f4ff',
    borderColor: '#d1e0ff',
    borderWidth: 1,
    borderRadius: '6@ms',
    paddingHorizontal: '7@ms',
    paddingVertical: '1@ms',
    marginHorizontal: '2@ms',
    alignSelf: 'center',
    justifyContent: 'center',
    alignItems: 'center'
  },
  questionBadgeText: {
    color: '#175cd3',
    fontWeight: '600',
    fontSize: '12@ms'
  },
  mentionBadge: {
    backgroundColor: '#e0f7fa',
    color: '#00796b',
    fontWeight: '700',
    fontSize: '12@ms',
    borderRadius: '5@ms',
    overflow: 'hidden',
    paddingHorizontal: '6@ms',
    paddingVertical: '2@ms'
  },
  questionBadge: {
    backgroundColor: '#f0f4ff',
    color: '#175cd3',
    fontWeight: '600',
    fontSize: '12@ms',
    borderRadius: '5@ms',
    overflow: 'hidden',
    paddingHorizontal: '6@ms',
    paddingVertical: '2@ms',
    borderWidth: 1,
    borderColor: '#d1e0ff'
  },
  readMoreText: {
    fontSize: '12@ms',
    color: '#606060',
    fontWeight: '600',
    marginTop: '2@ms'
  },
  bestBadge: {
    backgroundColor: '#1e1b4b',
    borderRadius: '4@ms',
    paddingHorizontal: '6@ms',
    paddingVertical: '1@ms',
    marginRight: '6@ms',
    alignSelf: 'flex-start'
  },
  bestBadgeText: {
    color: '#ffffff',
    fontSize: '10@ms',
    fontWeight: '800',
    letterSpacing: 0.5
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: '6@ms',
    gap: '12@ms'
  },
  reactionGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: '8@ms'
  },
  btnReaction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: '4@ms',
    paddingVertical: '2@ms',
    paddingHorizontal: '6@ms',
    borderRadius: '12@ms',
    backgroundColor: '#f8f9fa'
  },
  reactionCountText: {
    fontSize: '11@ms',
    color: '#666',
    fontWeight: '500'
  },
  activeLike: {
    backgroundColor: '#e8f0fe'
  },
  activeLikeText: {
    color: '#065fd4',
    fontWeight: '700'
  },
  activeDislike: {
    backgroundColor: '#fce8e6'
  },
  activeDislikeText: {
    color: '#d32f2f',
    fontWeight: '700'
  },
  replyBtn: {
    paddingVertical: '2@ms',
    paddingHorizontal: '8@ms',
    borderRadius: '12@ms',
    backgroundColor: '#f2f2f2'
  },
  replyBtnText: {
    fontSize: '11@ms',
    fontWeight: '600',
    color: '#0f0f0f'
  },
  dotsBtn: {
    padding: '2@ms'
  },
  inlineReplyBox: {
    marginTop: '6@ms',
    backgroundColor: 'transparent',
    padding: 0
  },
  repliesSection: {
    marginTop: '6@ms'
  },
  toggleRepliesBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: '4@ms',
    alignSelf: 'flex-start'
  },
  toggleRepliesText: {
    color: '#065fd4',
    fontSize: '12@ms',
    fontWeight: '700',
    marginLeft: '2@ms'
  },
  repliesList: {
    marginTop: '4@ms',
    borderLeftWidth: 1.5,
    borderLeftColor: '#e0e0e0',
    paddingLeft: '10@ms'
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'transparent'
  },
  menuContainer: {
    backgroundColor: '#fff',
    borderRadius: '8@ms',
    paddingVertical: '4@ms',
    minWidth: '130@ms',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.15,
    shadowRadius: 8,
    elevation: 8
  },
  menuContainerFallback: {
    position: 'absolute',
    top: '100@ms',
    right: '16@ms'
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: '8@ms',
    paddingHorizontal: '12@ms',
    gap: '8@ms'
  },
  menuItemText: {
    fontSize: '13@ms',
    color: '#1e293b',
    fontWeight: '500'
  },
  anonymousAvatar: {
    borderWidth: 0
  },
  anonymousAvatarText: {
    color: '#fff',
    fontSize: '12@ms',
    fontWeight: '700'
  },
  anonymousAvatarTextSmall: {
    fontSize: '9@ms'
  },
  scoreBadge: {
    backgroundColor: '#ecfdf3',
    borderWidth: 1,
    borderColor: '#abefc6',
    borderRadius: '10@ms',
    paddingHorizontal: '6@ms',
    paddingVertical: '1@ms',
    marginLeft: '2@ms'
  },
  scoreBadgeText: {
    color: '#067647',
    fontSize: '10@ms',
    fontWeight: '700'
  }
})
