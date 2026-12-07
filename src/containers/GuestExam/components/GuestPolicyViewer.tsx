import React, { FC, useEffect, useState } from 'react'
import { Pressable, ScrollView, Text, TouchableOpacity, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Ionicons } from '@expo/vector-icons'
import { ScaledSheet } from 'react-native-size-matters'
import { palette, TYPO } from '@/theme'
import SlideDrawerRoot from '@/components/ModalBase/SlideDrawerRoot'
import TabPanel from '@/components/Tab/TabPanel'
import { PRIVACY_POLICY_CONTENT, TERMS_OF_SERVICE_CONTENT } from '@/containers/Setting/configs/policyContent'

type Props = {
  open: boolean
  onClose: () => void
}

const PRIVACY_TAB = 0
const TERMS_TAB = 1

const POLICY_TABS = [
  { value: PRIVACY_TAB, label: 'privacy_policy', content: PRIVACY_POLICY_CONTENT },
  { value: TERMS_TAB, label: 'terms_of_service', content: TERMS_OF_SERVICE_CONTENT }
]

// Full-screen privacy policy and terms of service, one tab each, for the guest consent checkbox.
const GuestPolicyViewer: FC<Props> = ({ open, onClose }) => {
  const { t } = useTranslation()
  const [tab, setTab] = useState<number>(PRIVACY_TAB)

  // Each open starts on the privacy policy.
  useEffect(() => {
    if (open) setTab(PRIVACY_TAB)
  }, [open])

  return (
    <SlideDrawerRoot visible={open} onClose={onClose}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backButton} onPress={onClose} accessibilityRole="button" accessibilityLabel={t('back')}>
          <Ionicons name="chevron-back-outline" size={24} color={palette.grey[900]} />
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {t('guest_consent_title')}
        </Text>
        <View style={styles.backButton} />
      </View>

      <View style={styles.tabsRow}>
        {POLICY_TABS.map(({ value, label }) => {
          const isActive = value === tab
          return (
            <Pressable
              key={value}
              style={[styles.tab, isActive && styles.activeTab]}
              onPress={() => setTab(value)}
              accessibilityRole="tab"
              accessibilityState={{ selected: isActive }}
            >
              <Text style={[styles.tabText, isActive && styles.activeText]}>{t(label)}</Text>
            </Pressable>
          )
        })}
      </View>

      {POLICY_TABS.map(({ value, content }) => (
        <TabPanel key={value} value={tab} index={value} style={{ flex: 1 }}>
          <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator>
            <Text style={styles.content}>{content}</Text>
          </ScrollView>
        </TabPanel>
      ))}
    </SlideDrawerRoot>
  )
}

export default GuestPolicyViewer

const styles = ScaledSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: '16@ms',
    paddingVertical: '12@ms'
  },
  backButton: {
    width: '24@ms'
  },
  headerTitle: {
    ...TYPO.heading2,
    flex: 1,
    textAlign: 'center',
    color: palette.grey[900]
  },
  tabsRow: {
    flexDirection: 'row',
    borderBottomWidth: '1@ms',
    borderBottomColor: palette.grey[100]
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: '10@ms',
    borderBottomWidth: '2@ms',
    borderBottomColor: 'transparent',
    marginBottom: '-1@ms'
  },
  activeTab: {
    borderBottomColor: palette.main[600]
  },
  tabText: {
    ...TYPO.heading3,
    color: palette.grey[500]
  },
  activeText: {
    color: palette.main[700]
  },
  scrollContent: {
    paddingHorizontal: '20@ms',
    paddingTop: '16@ms',
    paddingBottom: '40@ms'
  },
  content: {
    fontSize: '14@ms',
    lineHeight: '21@ms',
    color: palette.grey[800]
  }
})
