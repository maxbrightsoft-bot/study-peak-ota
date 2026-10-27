import React from 'react'
import { Text, TouchableOpacity, View } from 'react-native'
import SlideDrawerRoot from '@/components/ModalBase/SlideDrawerRoot'
import { Ionicons } from '@expo/vector-icons'
import { palette } from '@/theme'
import { ScaledSheet } from 'react-native-size-matters'
import { useTranslation } from 'react-i18next'
import { Notification } from '../configs/types'
import ExamComments from '@/containers/ExamResult/components/Comments'

type Props = {
  open: boolean
  onClose: () => void
  notification: Notification | null
}

const ExamCommentNoticeDialog = ({ open, onClose, notification }: Props) => {
  const { t } = useTranslation()

  const headerTitle = notification?.examCode
    ? `${t('comments')} (${notification.examCode})`
    : t('comments') || '댓글'

  return (
    <SlideDrawerRoot visible={open} onClose={onClose}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backButton} onPress={onClose} activeOpacity={0.7}>
          <Ionicons name="chevron-back-outline" size={24} color={palette.grey[800]} />
        </TouchableOpacity>

        <Text style={styles.headerTitle} numberOfLines={1}>
          {headerTitle}
        </Text>

        <View style={{ width: 24 }} />
      </View>

      <View style={styles.content}>
        {notification?.examSessionId ? (
          <ExamComments
            examSessionId={notification.examSessionId}
            examCode={notification.examCode}
            title={notification.examCode || notification.name}
          />
        ) : null}
      </View>
    </SlideDrawerRoot>
  )
}

export default ExamCommentNoticeDialog

const styles = ScaledSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: '20@ms',
    paddingVertical: '16@ms',
    borderBottomWidth: '1@ms',
    borderBottomColor: palette.grey[200],
    backgroundColor: '#fff'
  },
  headerTitle: {
    fontSize: '16@ms',
    fontWeight: '600',
    color: palette.grey[900]
  },
  backButton: {
    width: '24@ms',
    justifyContent: 'center',
    alignItems: 'center'
  },
  content: {
    flex: 1,
    backgroundColor: '#fff'
  }
})

