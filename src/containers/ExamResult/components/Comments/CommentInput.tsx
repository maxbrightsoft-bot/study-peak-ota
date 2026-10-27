import React from 'react'
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Image,
  ScrollView,
  StyleSheet,
  ActivityIndicator
} from 'react-native'
import { ms, ScaledSheet } from 'react-native-size-matters'
import { Ionicons } from '@expo/vector-icons'
import { palette } from '@/theme'
import { getSafeUrl, toast } from '@/utils/helpers'
import { Role } from '@/utils/enums'
import { CommentMode, MAX_COMMENT_LENGTH, CHAR_COUNTER_THRESHOLD } from './types'
import { getAnonymousColor } from './avatarUtils'
import {
  useCommentInput,
  UseCommentInputProps
} from './useCommentInput'

export { MAX_COMMENT_LENGTH, CHAR_COUNTER_THRESHOLD }
export type CommentInputProps = UseCommentInputProps

export const CommentInput = (props: CommentInputProps) => {
  const {
    currentUser,
    isReply = false,
    isEdit = false,
    myAnonymousIndex
  } = props

  const {
    t,
    inputPlaceholder,
    inputSubmitText,
    autoFocus,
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
    showSchool,
    setShowSchool,
    showRankPercent,
    setShowRankPercent,
    showScore,
    setShowScore,
    handleToggleSchool,
    handleToggleRankPercent,
    handleToggleScore,
    isIdentityCooldown
  } = useCommentInput(props)

  const isTeacher = Boolean(
    currentUser?.isTeacher ||
    currentUser?.role === Role.Teacher ||
    currentUser?.role === Role.Admin
  )

  const hasValidInput = content.trim().length > 0 || taggedUsersMap.size > 0

  return (
    <View style={[styles.container, isReply && styles.replyContainer]}>
      {/* Settings Cluster: Mode Selector + Nickname Prompt + Public Info Check */}
      {!isEdit && !isReply && (
        <View style={styles.settingsCluster}>
          <View style={styles.modeSelectorContainer}>
            {/* User Avatar in Mode Row */}
            <View
              style={[
                styles.clusterAvatar,
                activeMode === CommentMode.Anonymous && {
                  backgroundColor: getAnonymousColor(myAnonymousIndex),
                  borderWidth: 0
                }
              ]}
            >
              {activeMode === CommentMode.Anonymous ? (
                <Text style={styles.clusterAvatarText}>
                  {myAnonymousIndex ? `#${myAnonymousIndex}` : '#'}
                </Text>
              ) : currentUser?.avatar && !avatarError ? (
                <Image
                  source={{ uri: currentUser.avatar }}
                  style={styles.clusterAvatarImg}
                  onError={() => setAvatarError(true)}
                />
              ) : (
                <Text style={styles.clusterAvatarText}>{initialLetter}</Text>
              )}
            </View>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={styles.modeSegment}>
              <TouchableOpacity
                style={[styles.modeButton, activeMode === CommentMode.Real && styles.modeButtonActive, isIdentityCooldown && { opacity: 0.6 }]}
                onPress={() => {
                  setMode(CommentMode.Real)
                  setShowNicknameInput(false)
                }}
                disabled={isIdentityCooldown || !canWrite}
                activeOpacity={0.7}
              >
                <Text style={[styles.modeButtonText, activeMode === CommentMode.Real && styles.modeButtonTextActive]}>
                  {currentUser?.isTeacher ? t('mode_teacher_name') : t('mode_student_name')}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.modeButton, activeMode === CommentMode.Nickname && styles.modeButtonActive, isIdentityCooldown && { opacity: 0.6 }]}
                onPress={() => {
                  if (isIdentityCooldown) return
                  if (activeMode === CommentMode.Nickname) {
                    setTempNickname(activeNickname || '')
                    setShowNicknameInput(prev => !prev)
                  } else {
                    setMode(CommentMode.Nickname)
                    if (!activeNickname) {
                      setShowNicknameInput(true)
                    }
                  }
                }}
                disabled={isIdentityCooldown || !canWrite}
                activeOpacity={0.7}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: ms(4) }}>
                  <Text style={[styles.modeButtonText, activeMode === CommentMode.Nickname && styles.modeButtonTextActive]}>
                    {activeNickname ? t('nickname_format', { nickname: activeNickname }) : t('mode_nickname')}
                  </Text>
                  {activeMode === CommentMode.Nickname && activeNickname ? (
                    <Ionicons name="pencil" size={ms(11)} color="#065fd4" />
                  ) : null}
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.modeButton, activeMode === CommentMode.Anonymous && styles.modeButtonActive, isIdentityCooldown && { opacity: 0.6 }]}
                onPress={() => {
                  setMode(CommentMode.Anonymous)
                  setShowNicknameInput(false)
                }}
                disabled={isIdentityCooldown || !canWrite}
                activeOpacity={0.7}
              >
                <Text style={[styles.modeButtonText, activeMode === CommentMode.Anonymous && styles.modeButtonTextActive]}>
                  {t('mode_anonymous')}
                </Text>
              </TouchableOpacity>
            </ScrollView>

            {activeNickname && activeMode === CommentMode.Nickname && !showNicknameInput ? (
              <TouchableOpacity
                style={[styles.editNicknameBtn, isIdentityCooldown && { opacity: 0.6 }]}
                onPress={() => {
                  if (isIdentityCooldown) return
                  setTempNickname(activeNickname)
                  setShowNicknameInput(true)
                }}
                disabled={isIdentityCooldown}
                activeOpacity={0.7}
              >
                <Text style={styles.editNicknameText}>
                  {t('change_nickname')}
                </Text>
              </TouchableOpacity>
            ) : null}
          </View>

          {/* Inline Nickname Input when Nickname option selected without one */}
          {showNicknameInput && activeMode === CommentMode.Nickname && (
            <View style={styles.nicknamePromptBox}>
              <Text style={styles.nicknamePromptLabel}>{t('enter_nickname_label')}</Text>
              <View style={styles.nicknameInputRow}>
                <TextInput
                  style={styles.nicknameTextInput}
                  placeholder={t('nickname_placeholder')}
                  placeholderTextColor="#999"
                  maxLength={30}
                  value={tempNickname}
                  onChangeText={setTempNickname}
                />
                <TouchableOpacity
                  style={[styles.saveNicknameBtn, (!tempNickname.trim() || isIdentityCooldown) && styles.saveNicknameBtnDisabled]}
                  disabled={!tempNickname.trim() || isSavingNickname || isIdentityCooldown}
                  onPress={handleSaveNickname}
                  activeOpacity={0.8}
                >
                  <Text style={styles.saveNicknameBtnText}>
                    {isSavingNickname ? '...' : t('save_comment')}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.cancelNicknameBtn}
                  onPress={handleCancelNickname}
                  activeOpacity={0.8}
                >
                  <Text style={styles.cancelNicknameBtnText}>
                    {t('cancel_btn')}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* Public Info Checkboxes (Student only) */}
          {!isTeacher && (
            <View style={styles.privacyCheckRow}>
              <Text style={styles.privacyLabel}>{t('public_info_check') || '공개 정보 체크'}</Text>
              <TouchableOpacity
                style={[styles.checkboxItem, isIdentityCooldown && { opacity: 0.6 }]}
                onPress={handleToggleSchool}
                disabled={!canWrite || isIdentityCooldown}
                activeOpacity={0.7}
              >
                <Ionicons
                  name={showSchool ? 'checkbox' : 'square-outline'}
                  size={ms(16)}
                  color={showSchool ? palette.main[600] : palette.grey[500]}
                />
                <Text style={styles.checkboxText}>{t('school') || '학교'}</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.checkboxItem, isIdentityCooldown && { opacity: 0.6 }]}
                onPress={handleToggleRankPercent}
                disabled={!canWrite || isIdentityCooldown}
                activeOpacity={0.7}
              >
                <Ionicons
                  name={showRankPercent ? 'checkbox' : 'square-outline'}
                  size={ms(16)}
                  color={showRankPercent ? palette.main[600] : palette.grey[500]}
                />
                <Text style={styles.checkboxText}>{t('percentage') || '백분율'}</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.checkboxItem, isIdentityCooldown && { opacity: 0.6 }]}
                onPress={handleToggleScore}
                disabled={!canWrite || isIdentityCooldown}
                activeOpacity={0.7}
              >
                <Ionicons
                  name={showScore ? 'checkbox' : 'square-outline'}
                  size={ms(16)}
                  color={showScore ? palette.main[600] : palette.grey[500]}
                />
                <Text style={styles.checkboxText}>{t('score') || '점수'}</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      )}

      {/* Main Input Row / Card (with left avatar when isReply like Facebook) */}
      <View style={isReply ? styles.replyRowWrapper : styles.inputWrapperFull}>
        {isReply && (
          <View
            style={[
              styles.replyAvatar,
              activeMode === CommentMode.Anonymous && {
                backgroundColor: getAnonymousColor(myAnonymousIndex),
                borderWidth: 0
              }
            ]}
          >
            {activeMode === CommentMode.Anonymous ? (
              <Text style={styles.replyAvatarText}>
                {myAnonymousIndex ? `#${myAnonymousIndex}` : '#'}
              </Text>
            ) : currentUser?.avatar && !avatarError ? (
              <Image
                source={{ uri: currentUser.avatar }}
                style={styles.replyAvatarImg}
                onError={() => setAvatarError(true)}
              />
            ) : (
              <Text style={styles.replyAvatarText}>{initialLetter}</Text>
            )}
          </View>
        )}

        <View
          onTouchStart={focusInput}
          style={[styles.talkInputCard, isFocused && styles.talkInputCardFocused, isReply && styles.talkInputCardReply]}
        >
          {/* Mention Autocomplete Dropdown */}
          {showMentionDropdown && filteredMentionUsers.length > 0 && (
            <View style={styles.mentionDropdown}>
              <ScrollView
                keyboardShouldPersistTaps="always"
                nestedScrollEnabled
                style={styles.mentionScroll}
              >
                {filteredMentionUsers.map(u => (
                  <TouchableOpacity
                    key={u.id}
                    style={styles.mentionItem}
                    onPress={() => handleSelectCandidate(u)}
                    activeOpacity={0.7}
                  >
                    {u.avatar ? (
                      <Image source={{ uri: getSafeUrl(u.avatar) }} style={styles.mentionAvatar} />
                    ) : (
                      <View style={[styles.mentionAvatar, styles.mentionAvatarFallback]}>
                        <Text style={styles.mentionAvatarText}>
                          {(u.displayName || 'U').trim().charAt(0).toUpperCase()}
                        </Text>
                      </View>
                    )}
                    <View style={styles.mentionInfo}>
                      <View style={styles.mentionNameRow}>
                        <Text style={styles.mentionName} numberOfLines={1}>{u.displayName}</Text>
                        {u.isTeacher && (
                          <View style={styles.mentionBadge}>
                            <Text style={styles.mentionBadgeText}>{t('role_teacher') || 'GV'}</Text>
                          </View>
                        )}
                      </View>
                      {u.fullName && u.fullName !== u.displayName && (
                        <Text style={styles.mentionSub} numberOfLines={1}>{u.fullName}</Text>
                      )}
                    </View>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          )}

          {/* Active Tag Labels (Block badge chips for mentions) */}
          {taggedUsersMap.size > 0 && (
            <View style={styles.inputTagsRow}>
              {Array.from(taggedUsersMap.entries()).map(([userId, name]) => (
                <View key={`u-${userId}`} style={styles.inputMentionChip}>
                  <Text style={styles.inputMentionChipText}>@{name}</Text>
                  <TouchableOpacity
                    onPress={() => handleRemoveMentionTag(userId)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    style={styles.inputTagRemoveBtn}
                  >
                    <Ionicons name="close-circle" size={ms(14)} color="#00796b" />
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )}

          <TextInput
            ref={inputRef}
            value={content}
            autoFocus={autoFocus}
            placeholder={inputPlaceholder}
            placeholderTextColor={palette.grey[400]}
            multiline
            editable={canWrite}
            maxLength={MAX_COMMENT_LENGTH}
            onChangeText={handleTextChange}
            underlineColorAndroid="transparent"
            onFocus={() => {
              if (!canWrite) {
                toast.warning(t('must_take_exam_to_comment') || '댓글을 남기려면 시험을 응시해야 합니다.')
                return
              }
              setIsFocused(true)
            }}
            style={[
              styles.textInput,
              isFocused && styles.textInputFocused,
              isReply && styles.textInputReply,
              !canWrite && styles.textInputDisabled,
              content.length > MAX_COMMENT_LENGTH && styles.textInputError
            ]}
          />
          {content.length > MAX_COMMENT_LENGTH && (
            <Text style={styles.inputErrorMessage}>
              {t('comment_max_length_error') || `Nội dung bình luận không được vượt quá ${MAX_COMMENT_LENGTH} ký tự`}
            </Text>
          )}

          {/* Expanded Tools & Actions */}
          {showToolbar && (
            <View style={styles.toolsContainer}>
              {/* Buttons */}
              <View style={styles.bottomActionsRow}>
                <View style={styles.leftActionsRow} />

                {/* Cancel & Submit Button */}
                <View style={styles.buttonsRow}>
                  <Text style={[styles.charCounter, content.length >= MAX_COMMENT_LENGTH && styles.charCounterLimit]}>
                    {`${content.length}/${MAX_COMMENT_LENGTH}`}
                  </Text>
                  <TouchableOpacity
                    style={styles.cancelButton}
                    disabled={submitting}
                    onPress={handleCancel}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.cancelButtonText}>{t('cancel_btn')}</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.submitButton,
                      (!hasValidInput || content.length > MAX_COMMENT_LENGTH || submitting) && styles.submitButtonDisabled
                    ]}
                    disabled={!hasValidInput || content.length > MAX_COMMENT_LENGTH || submitting}
                    onPress={handleSubmit}
                    activeOpacity={0.8}
                  >
                    {submitting ? (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <ActivityIndicator size="small" color="#fff" />
                        <Text style={styles.submitButtonText}>
                          {isEdit ? (t('updating') || 'Đang cập nhật...') : inputSubmitText}
                        </Text>
                      </View>
                    ) : (
                      <Text
                        style={[
                          styles.submitButtonText,
                          !hasValidInput && styles.submitButtonTextDisabled
                        ]}
                      >
                        {inputSubmitText}
                      </Text>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          )}
        </View>
      </View>
    </View>
  )
}

const styles = ScaledSheet.create({
  mentionDropdown: {
    maxHeight: '180@ms',
    backgroundColor: '#fff',
    borderRadius: '10@ms',
    borderWidth: 1,
    borderColor: '#e5e7eb',
    marginBottom: '8@ms',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 6,
    elevation: 4
  },
  mentionScroll: {
    paddingVertical: '4@ms'
  },
  mentionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: '12@ms',
    paddingVertical: '8@ms',
    gap: '10@ms'
  },
  mentionAvatar: {
    width: '30@ms',
    height: '30@ms',
    borderRadius: '15@ms'
  },
  mentionAvatarFallback: {
    backgroundColor: palette.main[600],
    alignItems: 'center',
    justifyContent: 'center'
  },
  mentionAvatarText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: '12@ms'
  },
  questionTagCircle: {
    width: '30@ms',
    height: '30@ms',
    borderRadius: '15@ms',
    backgroundColor: '#ede9fe',
    alignItems: 'center',
    justifyContent: 'center'
  },
  questionTagCircleText: {
    color: '#5F30AA',
    fontWeight: '700',
    fontSize: '14@ms'
  },
  mentionInfo: {
    flex: 1,
    justifyContent: 'center'
  },
  mentionNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: '6@ms'
  },
  mentionName: {
    fontSize: '13@ms',
    fontWeight: '600',
    color: '#111827'
  },
  mentionBadge: {
    backgroundColor: '#dbeafe',
    paddingHorizontal: '5@ms',
    paddingVertical: '1@ms',
    borderRadius: '4@ms'
  },
  mentionBadgeText: {
    fontSize: '10@ms',
    fontWeight: '600',
    color: '#1e40af'
  },
  mentionSub: {
    fontSize: '11@ms',
    color: '#6b7280',
    marginTop: '1@ms'
  },
  anonymousAvatar: {
    backgroundColor: '#f2f4f7',
    borderWidth: 1,
    borderColor: '#d0d5dd'
  },
  settingsCluster: {
    backgroundColor: '#f8fafc',
    borderRadius: '8@ms',
    borderWidth: 1,
    borderColor: '#eaecf0',
    paddingHorizontal: '8@ms',
    paddingVertical: '4@ms',
    marginBottom: '4@ms',
    gap: '4@ms'
  },
  modeSelectorContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: '0@ms',
    gap: '8@ms'
  },
  clusterAvatar: {
    width: '30@ms',
    height: '30@ms',
    borderRadius: '15@ms',
    backgroundColor: palette.main[600],
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    flexShrink: 0
  },
  clusterAvatarImg: {
    width: '100%',
    height: '100%'
  },
  clusterAvatarText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: '12@ms'
  },
  replyRowWrapper: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: '8@ms',
    width: '100%'
  },
  inputWrapperFull: {
    width: '100%'
  },
  replyAvatar: {
    width: '28@ms',
    height: '28@ms',
    borderRadius: '14@ms',
    backgroundColor: palette.main[600],
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    flexShrink: 0,
    marginTop: '4@ms'
  },
  replyAvatarImg: {
    width: '100%',
    height: '100%'
  },
  replyAvatarText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: '11@ms'
  },
  talkInputCard: {
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: '8@ms',
    paddingHorizontal: '10@ms',
    paddingVertical: '4@ms'
  },
  talkInputCardFocused: {
    borderColor: '#065fd4',
    borderWidth: 1.5
  },
  talkInputCardReply: {
    flex: 1,
    backgroundColor: '#f0f2f5',
    borderColor: '#e4e6eb',
    borderRadius: '18@ms',
    paddingHorizontal: '12@ms',
    paddingVertical: '4@ms',
    marginTop: 0
  },
  modeSegment: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f2f4f7',
    borderRadius: '16@ms',
    padding: '2@ms',
    gap: '2@ms'
  },
  modeButton: {
    paddingHorizontal: '10@ms',
    paddingVertical: '4@ms',
    borderRadius: '14@ms'
  },
  modeButtonActive: {
    backgroundColor: '#fff',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 1,
    elevation: 1
  },
  modeButtonText: {
    fontSize: '11@ms',
    fontWeight: '500',
    color: '#667085'
  },
  modeButtonTextActive: {
    fontWeight: '700',
    color: '#065fd4'
  },
  editNicknameBtn: {
    paddingHorizontal: '6@ms',
    paddingVertical: '4@ms'
  },
  editNicknameText: {
    fontSize: '11@ms',
    color: '#065fd4',
    textDecorationLine: 'underline'
  },
  nicknamePromptBox: {
    backgroundColor: '#f8f9fa',
    padding: '8@ms',
    borderRadius: '8@ms',
    marginBottom: '8@ms',
    borderWidth: 1,
    borderColor: '#e9ecef'
  },
  nicknamePromptLabel: {
    fontSize: '11@ms',
    color: '#495057',
    marginBottom: '4@ms'
  },
  nicknameInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: '6@ms'
  },
  nicknameTextInput: {
    flex: 1,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#ced4da',
    borderRadius: '6@ms',
    paddingHorizontal: '8@ms',
    paddingVertical: '4@ms',
    fontSize: '12@ms',
    color: '#212529'
  },
  saveNicknameBtn: {
    backgroundColor: '#065fd4',
    paddingHorizontal: '12@ms',
    paddingVertical: '6@ms',
    borderRadius: '6@ms'
  },
  saveNicknameBtnDisabled: {
    backgroundColor: '#ced4da'
  },
  saveNicknameBtnText: {
    color: '#fff',
    fontSize: '12@ms',
    fontWeight: '600'
  },
  cancelNicknameBtn: {
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#ced4da',
    paddingHorizontal: '12@ms',
    paddingVertical: '6@ms',
    borderRadius: '6@ms'
  },
  cancelNicknameBtnText: {
    color: '#495057',
    fontSize: '12@ms',
    fontWeight: '500'
  },
  container: {
    backgroundColor: '#fff',
    paddingHorizontal: '16@ms',
    paddingVertical: '8@ms',
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0'
  },
  replyContainer: {
    paddingHorizontal: 0,
    borderBottomWidth: 0,
    marginTop: '6@ms'
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: '10@ms'
  },
  avatar: {
    width: '36@ms',
    height: '36@ms',
    borderRadius: '18@ms',
    backgroundColor: palette.main[600],
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden'
  },
  avatarSmall: {
    width: '28@ms',
    height: '28@ms',
    borderRadius: '14@ms'
  },
  avatarImg: {
    width: '100%',
    height: '100%'
  },
  avatarText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: '14@ms'
  },
  avatarTextSmall: {
    fontSize: '10@ms'
  },
  inputWrapper: {
    flex: 1
  },
  textInput: {
    fontSize: '14@ms',
    color: '#111827',
    paddingVertical: '2@ms',
    paddingHorizontal: 0,
    minHeight: '24@ms',
    maxHeight: '80@ms',
    lineHeight: '19@ms'
  },
  textInputFocused: {},
  textInputDisabled: {
    opacity: 0.6
  },
  privacyCheckRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '8@ms',
    paddingTop: '4@ms',
    borderTopWidth: 1,
    borderTopColor: '#eaecf0',
    marginTop: '0@ms',
    marginBottom: '0@ms'
  },
  privacyLabel: {
    fontSize: '11@ms',
    fontWeight: '600',
    color: palette.grey[600],
    marginRight: '2@ms'
  },
  checkboxItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: '4@ms'
  },
  checkboxText: {
    fontSize: '11@ms',
    color: palette.grey[700]
  },
  textInputError: {
    borderBottomColor: '#d32f2f'
  },
  inputErrorMessage: {
    fontSize: '11@ms',
    color: '#d32f2f',
    marginTop: '3@ms',
    fontWeight: '500'
  },
  textInputReply: {
    fontSize: '13@ms',
    minHeight: '24@ms',
    maxHeight: '70@ms',
    paddingVertical: '2@ms'
  },
  toolsContainer: {
    marginTop: '4@ms'
  },
  inputTagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: '6@ms',
    marginBottom: '8@ms',
    paddingBottom: '8@ms',
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0'
  },
  inputQuestionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f0f4ff',
    borderWidth: 1,
    borderColor: '#d1e0ff',
    borderRadius: '6@ms',
    paddingHorizontal: '8@ms',
    paddingVertical: '4@ms',
    gap: '5@ms'
  },
  inputQuestionChipText: {
    color: '#175cd3',
    fontWeight: '600',
    fontSize: '12@ms'
  },
  inputMentionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#e7f3ff',
    borderWidth: 1,
    borderColor: '#d0e2ff',
    borderRadius: '12@ms',
    paddingHorizontal: '8@ms',
    paddingVertical: '3@ms',
    gap: '5@ms'
  },
  inputMentionChipText: {
    color: '#1877f2',
    fontWeight: '700',
    fontSize: '12@ms'
  },
  inputTagRemoveBtn: {
    padding: '2@ms',
    justifyContent: 'center',
    alignItems: 'center'
  },
  horizontalScrollList: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: '6@ms',
    paddingVertical: '4@ms'
  },
  tagLabel: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: '4@ms',
    marginRight: '4@ms'
  },
  tagLabelText: {
    fontSize: '11@ms',
    fontWeight: '600',
    color: palette.main[600]
  },
  questionChip: {
    backgroundColor: '#f2f4f7',
    borderWidth: 1,
    borderColor: '#d0d5dd',
    paddingHorizontal: '8@ms',
    paddingVertical: '3@ms',
    borderRadius: '12@ms'
  },
  questionChipText: {
    fontSize: '11@ms',
    fontWeight: '600',
    color: '#344054'
  },
  bottomActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: '4@ms',
    flexWrap: 'wrap',
    gap: '8@ms'
  },
  leftActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: '8@ms'
  },
  questionTagBtn: {
    width: '32@ms',
    height: '32@ms',
    borderRadius: '16@ms',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: palette.grey[300]
  },
  questionTagBtnActive: {
    backgroundColor: '#EEF4FF',
    borderColor: '#065fd4'
  },
  buttonsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: '8@ms',
    marginLeft: 'auto'
  },
  charCounter: {
    fontSize: '11@ms',
    color: '#666',
    fontWeight: '500',
    marginRight: '2@ms'
  },
  charCounterLimit: {
    color: '#d32f2f',
    fontWeight: '700'
  },
  cancelButton: {
    paddingHorizontal: '12@ms',
    paddingVertical: '6@ms',
    borderRadius: '16@ms'
  },
  cancelButtonText: {
    fontSize: '13@ms',
    fontWeight: '600',
    color: '#606060'
  },
  submitButton: {
    backgroundColor: '#065fd4',
    paddingHorizontal: '14@ms',
    paddingVertical: '6@ms',
    borderRadius: '16@ms'
  },
  submitButtonDisabled: {
    backgroundColor: '#e5e5e5'
  },
  submitButtonText: {
    fontSize: '13@ms',
    fontWeight: '600',
    color: '#fff'
  },
  submitButtonTextDisabled: {
    color: '#909090'
  }
})
