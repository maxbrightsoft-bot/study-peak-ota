import React, { useCallback, useState } from 'react'
import { Text, TouchableOpacity, View } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { useTranslation } from 'react-i18next'
import { ScaledSheet } from 'react-native-size-matters'
import { Ionicons } from '@expo/vector-icons'
import { palette, TYPO } from '@/theme'
import CustomCard from '@/components/Card/CustomCard'
import useAuthStore from '@/store/useAuthStore'
import { navigate } from '@/navigators/NavigationHelpers'
import { Routes } from '@/navigators/RouteName'
import useAuthStore from '@/store/useAuthStore'
import { getMyWrongNoteSummaryApi } from '@/containers/MyWrongNote/apiClients'
import { deadlineChip, isDeadlineNear, resolveDeadlineState } from '@/containers/MyWrongNote/configs/helpers'
import useNowTick from '@/containers/MyWrongNote/hooks/useNowTick'
import { deadlineTone } from '@/containers/MyWrongNote/configs/look'
import { MyDeadlineState } from '@/containers/MyWrongNote/configs/enums'
import { MyWrongNoteSummaryResponse } from '@/containers/MyWrongNote/configs/types'

const MyWrongNoteCard = () => {
  const { t } = useTranslation()
  const academyDomain = useAuthStore((s) => s.selectedAcademy?.domain || s.user?.academyDomain)
  const linkId = useAuthStore(state => state.parentViewMode?.linkId) // A parent switched to another child: load again
  const [summary, setSummary] = useState<MyWrongNoteSummaryResponse | undefined>()

  // Feature flag off (404) or any error: the card simply does not render.
  useFocusEffect(
    useCallback(() => {
      let active = true
      setSummary(undefined)
      getMyWrongNoteSummaryApi()
        .then(({ data }) => {
          if (active) setSummary(data)
        })
        .catch(() => {
          if (active) setSummary(undefined)
        })
      return () => {
        active = false
      }
    }, [academyDomain, linkId])
  )

  // Tick once a minute while the next deadline is inside the due-soon window (hook runs before the early return).
  const nowMs = useNowTick(isDeadlineNear(summary?.nextDeadline?.deadlineAt))

  if (!summary) return null

  const { nextDeadline } = summary
  const deadlineState = nextDeadline
    ? resolveDeadlineState(MyDeadlineState.Open, nextDeadline.deadlineAt, nowMs)
    : MyDeadlineState.None
  const tone = deadlineTone(deadlineState)

  // Keep chip box styles on View rather than Text: on iOS Paper, Text with borderRadius + overflow: 'hidden' + padding can clip/hide completely.
  const chips = [
    {
      key: 'todo',
      label: t('mywrongnote_chip_todo', { n: summary.todoCount }),
      color: palette.error.dark,
      bg: palette.error.lighter
    },
    {
      key: 'rejected',
      label: t('mywrongnote_chip_rejected', { n: summary.rejectedCount }),
      color: palette.warning.darker,
      bg: palette.warning.lighter
    },
    {
      key: 'pending',
      label: t('mywrongnote_chip_pending', { n: summary.pendingCount }),
      color: palette.success.dark,
      bg: palette.green_support[100]
    },
    {
      key: 'approved',
      label: t('mywrongnote_chip_approved', { n: summary.approvedCount }),
      color: palette.grey[700],
      bg: palette.grey[100]
    }
  ]

  // deepLinkKey makes the hub treat this as a fresh navigation (no exam = show the list).
  const openHub = () =>
    navigate(Routes.Auth.MyWrongNote, { deepLinkKey: Date.now(), examSessionId: undefined })
  const openExam = () =>
    nextDeadline &&
    navigate(Routes.Auth.MyWrongNote, {
      deepLinkKey: Date.now(),
      examSessionId: nextDeadline.examSessionId
    })

  return (
    <CustomCard style={styles.card} onPress={openHub}>
      <View style={styles.header}>
        <Text style={styles.title}>{t('mywrongnote_home_card_title')}</Text>
        <Ionicons name="chevron-forward" size={18} color={palette.grey[400]} />
      </View>
      <View style={styles.countsRow}>
        {chips.map((c) => (
          <View key={c.key} style={[styles.chip, { backgroundColor: c.bg }]}>
            <Text style={[styles.chipText, { color: c.color }]}>{c.label}</Text>
          </View>
        ))}
      </View>
      {nextDeadline && (
        <TouchableOpacity
          style={[styles.deadline, { backgroundColor: tone.bg }]}
          onPress={openExam}
          activeOpacity={0.8}
        >
          <Text numberOfLines={1} style={[styles.deadlineText, { color: tone.color }]}>
            {nextDeadline.title} · {deadlineChip(MyDeadlineState.Open, nextDeadline.deadlineAt, t, nowMs)}
          </Text>
        </TouchableOpacity>
      )}
    </CustomCard>
  )
}

export default MyWrongNoteCard

const styles = ScaledSheet.create({
  card: {
    padding: '16@ms',
    backgroundColor: palette.common.white,
    borderRadius: '16@ms'
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '12@ms'
  },
  title: {
    ...TYPO.heading3,
    color: palette.grey[900]
  },
  countsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: '8@ms'
  },
  chip: {
    paddingHorizontal: '10@ms',
    paddingVertical: '4@ms',
    borderRadius: '999@ms'
  },
  chipText: {
    ...TYPO.body4
  },
  deadline: {
    marginTop: '12@ms',
    paddingHorizontal: '12@ms',
    paddingVertical: '8@ms',
    borderRadius: '10@ms'
  },
  deadlineText: {
    ...TYPO.button4
  }
})
