import React, { useMemo, useState } from 'react'
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform
} from 'react-native'
import { ms, ScaledSheet } from 'react-native-size-matters'
import { Ionicons } from '@expo/vector-icons'
import { useTranslation } from 'react-i18next'
import { palette } from '@/theme'
import { ExamCommentsProps, SortOption } from './types'
import { useExamComments } from './useExamComments'
import { CommentInput } from './CommentInput'
import { CommentItem } from './CommentItem'

export const ExamComments = ({
  examSessionId,
  examCode,
  title: _title = '',
  onClose,
  isDrawer = false,
  textbookId,
  chapterId,
  role,
  isStudent,
  isTeacher = false,
  onQuestionClick,
  studentScore,
  studentTopPercentile,
  studentSchoolName
}: ExamCommentsProps) => {
  const { t } = useTranslation()
  const [activeReplyCommentId, setActiveReplyCommentId] = useState<string | number | null>(null)

  const {
    currentUser,
    comments,
    visibleComments,
    hasMore,
    handleLoadMore,
    isLoadingMore,
    remainingCount,
        totalCount,
    myAnonymousIndex,
    isLoading,
    sort,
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
    loadingReplies
  } = useExamComments({
    examSessionId,
    examCode,
    textbookId,
    chapterId,
    role,
    isStudent,
    isTeacher,
    studentScore,
    studentTopPercentile,
    studentSchoolName
  })

  // Collect all author names in this session to accurately match mentions
  const knownAuthorNames = useMemo(() => {
    const names = new Set<string>()
    comments?.forEach(c => {
      if (c?.author?.name && typeof c.author.name === 'string') {
        const clean = c.author.name.replace(/\s*\([^)]*\)$/, '').trim()
        if (clean) names.add(clean)
      }
      c?.replies?.forEach(r => {
        if (r?.author?.name && typeof r.author.name === 'string') {
          const clean = r.author.name.replace(/\s*\([^)]*\)$/, '').trim()
          if (clean) names.add(clean)
        }
      })
    })
    if (currentUser?.name && typeof currentUser.name === 'string') {
      const clean = currentUser.name.replace(/\s*\([^)]*\)$/, '').trim()
      if (clean) names.add(clean)
    }
    return Array.from(names)
  }, [comments, currentUser])

  const isTextbook = Boolean(textbookId || chapterId)
  const talkLabel = isTextbook
    ? (t('textbook_talk') || '교재톡')
    : (t('exam_talk') || '시험톡')
  const headerTitle = talkLabel

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        style={styles.listContainer}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
      >
        {(onClose || isDrawer) && (
          <View style={styles.drawerHeader}>
            {onClose && (
              <TouchableOpacity
                style={styles.btnClose}
                onPress={onClose}
                activeOpacity={0.7}
              >
                <Ionicons name="close" size={ms(26)} color={palette.grey[700]} />
              </TouchableOpacity>
            )}
            <Text style={styles.drawerTitle} numberOfLines={1}>
              {headerTitle}
            </Text>
          </View>
        )}

        <View style={styles.subHeader}>
          <View style={styles.countWrapper}>
            <Text style={styles.countText}>
              {t('comments') || '댓글'}
            </Text>
            <View style={styles.countBadge}>
              <Text style={styles.countBadgeText}>{totalCount.toLocaleString()}</Text>
            </View>
          </View>
        </View>

        {/* Main Comment Input */}
        <CommentInput
          currentUser={currentUser}
          canWrite={canWrite}
          placeholder={canWrite ? undefined : (t('must_take_exam_to_comment') || '댓글을 남기려면 시험을 응시해야 합니다.')}
          onSubmit={handleAddComment}
          commentMode={commentMode}
          onModeChange={handleModeChange}
          userNickname={userNickname}
          onUpdateNickname={handleUpdateNickname}
          myAnonymousIndex={myAnonymousIndex}
          mentionUsers={mentionUsers}
          privacyOptions={privacyOptions}
          onPrivacyOptionsChange={handlePrivacyOptionsChange}
          onApplyIdentity={handleApplyIdentity}
          isIdentityCooldown={isIdentityCooldown}
        />

        {/* 3 Tabs Filter: [인기 댓글 | 최신 댓글 | 상위권 댓글] */}
        <View style={styles.tabsRow}>
          <TouchableOpacity
            style={[
              styles.filterTab,
              sort === SortOption.Popular && styles.filterTabActive,
              (isSortCooldown || isLoading) && { opacity: 0.5 }
            ]}
            onPress={() => handleSortChange(SortOption.Popular)}
            disabled={isSortCooldown || isLoading}
            activeOpacity={0.7}
          >
            <Text style={[styles.filterTabText, sort === SortOption.Popular && styles.filterTabTextActive]}>
              {t('popular_comments') || '인기 댓글'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.filterTab,
              sort === SortOption.Newest && styles.filterTabActive,
              (isSortCooldown || isLoading) && { opacity: 0.5 }
            ]}
            onPress={() => handleSortChange(SortOption.Newest)}
            disabled={isSortCooldown || isLoading}
            activeOpacity={0.7}
          >
            <Text style={[styles.filterTabText, sort === SortOption.Newest && styles.filterTabTextActive]}>
              {t('latest_comments') || '최신 댓글'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.filterTab,
              sort === SortOption.Top20 && styles.filterTabActive,
              (isSortCooldown || isLoading) && { opacity: 0.5 }
            ]}
            onPress={() => handleSortChange(SortOption.Top20)}
            disabled={isSortCooldown || isLoading}
            activeOpacity={0.7}
          >
            <Text style={[styles.filterTabText, sort === SortOption.Top20 && styles.filterTabTextActive]}>
              {t('top_students_comments') || '상위권 댓글'}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Comment List */}
        {isLoading && comments.length === 0 ? (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="small" color={palette.main[600]} />
          </View>
        ) : visibleComments.length === 0 ? (
          <View style={styles.emptyContainer}>
            <Ionicons name="chatbubbles-outline" size={ms(44)} color="#aaa" />
            <Text style={styles.emptyText}>
              {sort === SortOption.Top20
                ? (t('no_top_students_comments') || '상위권 댓글이 없습니다.')
                : (t('no_comments_yet') || '댓글이 없습니다.')}
            </Text>
          </View>
        ) : (
          <>
            {visibleComments.map(comment => (
              <CommentItem
                key={comment.id}
                comment={comment}
                currentUser={currentUser}
                isTeacher={isTeacher || currentUser.isTeacher}
                onAddReply={handleAddReply}
                onEdit={handleEditComment}
                onDelete={handleDeleteComment}
                onToggleReaction={handleToggleReaction}
                pendingReactionIds={pendingReactionIds}
                onQuestionClick={onQuestionClick}
                commentMode={commentMode}
                onModeChange={handleModeChange}
                userNickname={userNickname}
                onUpdateNickname={handleUpdateNickname}
                myAnonymousIndex={myAnonymousIndex}
                knownAuthorNames={knownAuthorNames}
                mentionUsers={mentionUsers}
                activeReplyCommentId={activeReplyCommentId}
                onSetActiveReplyCommentId={setActiveReplyCommentId}
                privacyOptions={privacyOptions}
                onPrivacyOptionsChange={handlePrivacyOptionsChange}
                fetchReplies={fetchReplies}
                loadingReplies={loadingReplies}
              />
            ))}
            {hasMore ? (
              <View style={styles.loadMoreContainer}>
                <TouchableOpacity
                  style={styles.loadMoreBtn}
                  onPress={handleLoadMore}
                  disabled={isLoadingMore}
                  activeOpacity={0.7}
                >
                  {isLoadingMore ? (
                    <ActivityIndicator size="small" color={palette.main[600]} />
                  ) : (
                    <Text style={styles.loadMoreBtnText}>
                      {remainingCount > 0 ? `${t('load_more')} (${remainingCount})` : t('load_more')}
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const styles = ScaledSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff'
  },
  drawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: '16@ms',
    paddingVertical: '12@ms',
    backgroundColor: palette.grey[50],
    borderBottomWidth: 1,
    borderBottomColor: palette.grey[100],
    gap: '12@ms'
  },
  btnClose: {
    padding: '2@ms'
  },
  drawerTitle: {
    fontSize: '15@ms',
    fontWeight: '700',
    color: '#111',
    flex: 1
  },
  subHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: '16@ms',
    paddingVertical: '10@ms',
    borderBottomWidth: 0.5,
    borderBottomColor: '#f0f0f0'
  },
  countWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: '6@ms'
  },
  countText: {
    fontSize: '14@ms',
    fontWeight: '700',
    color: '#111'
  },
  countBadge: {
    backgroundColor: '#f3eefc',
    borderWidth: 1,
    borderColor: '#e9d5ff',
    borderRadius: '10@ms',
    paddingHorizontal: '7@ms',
    paddingVertical: '1@ms',
    justifyContent: 'center',
    alignItems: 'center'
  },
  countBadgeText: {
    fontSize: '11@ms',
    fontWeight: '700',
    color: '#5F30AA'
  },
  tabsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
    paddingHorizontal: '14@ms',
    backgroundColor: '#fff'
  },
  filterTab: {
    paddingVertical: '10@ms',
    paddingHorizontal: '14@ms',
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
    marginRight: '8@ms'
  },
  filterTabActive: {
    borderBottomColor: palette.main[600]
  },
  filterTabText: {
    fontSize: '13@ms',
    fontWeight: '500',
    color: '#666'
  },
  filterTabTextActive: {
    color: palette.main[600],
    fontWeight: '700'
  },
  listContainer: {
    flex: 1
  },
  listContent: {
    paddingBottom: '30@ms'
  },
  loadingContainer: {
    paddingVertical: '40@ms',
    alignItems: 'center',
    justifyContent: 'center'
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: '50@ms',
    paddingHorizontal: '20@ms'
  },
  emptyText: {
    fontSize: '13@ms',
    color: '#777',
    textAlign: 'center',
    marginTop: '12@ms'
  },
  loadMoreContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: '16@ms'
  },
  loadMoreBtn: {
    backgroundColor: '#f4f2f9',
    borderWidth: 1,
    borderColor: '#dcd6eb',
    paddingHorizontal: '20@ms',
    paddingVertical: '8@ms',
    borderRadius: '18@ms',
    alignItems: 'center',
    justifyContent: 'center'
  },
  loadMoreBtnText: {
    color: palette.main[600],
    fontSize: '12@ms',
    fontWeight: '600'
  }
})

export default React.memo(ExamComments)
