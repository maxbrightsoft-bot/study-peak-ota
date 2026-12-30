import React, { useState } from 'react'
import { View, Text, TouchableOpacity, ActivityIndicator } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useTranslation } from 'react-i18next'
import { ScaledSheet } from 'react-native-size-matters'
import useAuthStore from '@/store/useAuthStore'
import { checkIsParent } from '@/utils/helpers'
import { isAcademySwitchInFlight } from '@/layouts/hooks/academySwitch'
import { palette } from '@/theme'
import AcademyView from './AcademyView'
import StudySpaceView from './StudySpaceView'

const Home = () => {
  const { t } = useTranslation()
  const selectedAcademy = useAuthStore((state) => state.selectedAcademy)
  const linkedStudents = useAuthStore((state) => state.linkedStudents)
  const linkedStudentsLoadFailed = useAuthStore((state) => state.linkedStudentsLoadFailed)
  const isParent = checkIsParent()
  const isParentNoChildren = isParent && linkedStudents?.length === 0

  const [retrying, setRetrying] = useState(false)

  const handleRetry = async () => {
    const { user, setUserCustom } = useAuthStore.getState()
    // An academy switch in flight loads the next session's children itself.
    if (!user || retrying || isAcademySwitchInFlight()) return
    setRetrying(true)
    try {
      await setUserCustom(user)
    } finally {
      setRetrying(false)
    }
  }

  if (isParentNoChildren && linkedStudentsLoadFailed) {
    // The children could not be loaded (offline, server error): not the same as having none.
    return (
      <View style={styles.center}>
        <View style={styles.iconCircle}>
          <Ionicons name="cloud-offline-outline" size={36} color={palette.main[500]} />
        </View>
        <Text style={styles.title}>{t('could_not_load_children')}</Text>
        <TouchableOpacity
          style={[styles.retryButton, retrying && styles.retryButtonDisabled]}
          onPress={handleRetry}
          disabled={retrying}
        >
          {retrying ? (
            <ActivityIndicator size="small" color={palette.common.white} />
          ) : (
            <Text style={styles.retryText}>{t('retry')}</Text>
          )}
        </TouchableOpacity>
      </View>
    )
  }

  if (isParentNoChildren) {
    return (
      <View style={styles.center}>
        <View style={styles.iconCircle}>
          <Ionicons name="people-outline" size={36} color={palette.main[500]} />
        </View>
        <Text style={styles.title}>{t('no_linked_children_in_academy')}</Text>
        <Text style={styles.description}>{t('select_another_academy_desc')}</Text>
      </View>
    )
  }

  return (
    <View style={styles.container}>
      {!!selectedAcademy?.domain ? <AcademyView /> : <StudySpaceView />}
    </View>
  )
}

export default Home

const styles = ScaledSheet.create({
  container: {
    flex: 1
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: '24@ms',
    backgroundColor: palette.common.white
  },
  iconCircle: {
    width: '72@ms',
    height: '72@ms',
    borderRadius: '36@ms',
    backgroundColor: palette.main[50],
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: '16@ms'
  },
  title: {
    fontSize: '16@ms',
    fontWeight: '700',
    color: palette.grey[800],
    textAlign: 'center',
    marginBottom: '8@ms'
  },
  description: {
    fontSize: '13@ms',
    color: palette.grey[600],
    textAlign: 'center',
    lineHeight: '18@ms'
  },
  retryButton: {
    marginTop: '8@ms',
    paddingHorizontal: '20@ms',
    paddingVertical: '10@ms',
    borderRadius: '8@ms',
    backgroundColor: palette.main[500]
  },
  retryButtonDisabled: {
    opacity: 0.6
  },
  retryText: {
    fontSize: '14@ms',
    fontWeight: '600',
    color: palette.common.white
  }
})
