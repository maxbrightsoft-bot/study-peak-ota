import {
  getListNoteApi,
  getListNotificationApi,
  getStudentAnnouncementsApi,
  getTotalNumberUnreadAnnouncementsApi
} from '../apiClients'
import { OrderBy, SortBy } from '../configs/constants'
import { Notification, NoteResponse } from '@/utils/types'
import { getDataStorage, setDataStorage } from '@/utils/storage'
import { useFocusEffect } from '@react-navigation/native'
import useAuthStore from '@/store/useAuthStore'
import moment from 'moment'
import { useCallback, useEffect, useRef, useState } from 'react'

const LAST_READ_NOTICE_TIME_PREFIX = 'LAST_READ_NOTICE_TIME'

export const useHomeNotice = () => {
  const selectedAcademy = useAuthStore(state => state.selectedAcademy)
  const user = useAuthStore(state => state.user)
  const linkId = useAuthStore(state => state.parentViewMode?.linkId) // A parent switched to another child: load again
  const requestRef = useRef(0)
  const pusher = useAuthStore(state => state.pusher)
  const subscribeChannel = useAuthStore(state => state.subscribeChannel)
  const unsubscribeChannelSafe = useAuthStore(state => state.unsubscribeChannelSafe)

  const [recentNotice, setRecentNotice] = useState<Notification | undefined>(undefined)
  const [unreadNoticeCount, setUnreadNoticeCount] = useState<number>(0)
  const [openNoticeDialog, setOpenNoticeDialog] = useState<boolean>(false)

  const getNoticeStorageKey = useCallback(() => {
    const academyKey = selectedAcademy?.id || selectedAcademy?.domain || user?.academyDomain || 'default'
    return `${LAST_READ_NOTICE_TIME_PREFIX}_${user?.id || ''}_${academyKey}`
  }, [selectedAcademy?.id, selectedAcademy?.domain, user?.id, user?.academyDomain])

  const handleOpenNoticeDialog = async () => {
    setOpenNoticeDialog(true)
    await setDataStorage(getNoticeStorageKey(), moment().toISOString())
  }

  const fetchNotices = useCallback(async () => {
    const hasAcademy = !!(user?.academyDomain || selectedAcademy?.domain)
    if (!hasAcademy) {
      setRecentNotice(undefined)
      setUnreadNoticeCount(0)
      return
    }

    const request = ++requestRef.current // The answer for the previous child may come last
    try {
      const [noticesRes, notesRes, annRes, unreadRes] = await Promise.allSettled([
        getListNotificationApi({
          sortColumnDirection: OrderBy.DESC,
          sortColumnName: SortBy.CreatedAt,
          pageSize: 20,
          currentPage: 1
        }),
        getListNoteApi({
          sortColumnDirection: OrderBy.DESC,
          sortColumnName: SortBy.CreatedAt,
          pageSize: 20,
          currentPage: 1
        }),
        getStudentAnnouncementsApi({
          sortColumnDirection: OrderBy.DESC,
          sortColumnName: SortBy.CreatedAt,
          pageSize: 20,
          currentPage: 1
        }),
        getTotalNumberUnreadAnnouncementsApi()
      ])

      if (request !== requestRef.current) return

      const notiItems: Notification[] =
        noticesRes.status === 'fulfilled' ? (noticesRes.value.data?.items ?? []) : []

      const noteRawItems: NoteResponse[] =
        notesRes.status === 'fulfilled' ? (notesRes.value.data?.items ?? []) : []

      const annRawItems: any[] =
        annRes.status === 'fulfilled' ? (annRes.value.data?.items ?? []) : []

      const noteItems: Notification[] = noteRawItems.map(i => ({
        id: i.id,
        content: i.content,
        name: i.fullName,
        createdAt: i.createdAt ?? "",
        notificationTypes: [],
        isNote: true
      }))

      const examCommentNotis: Notification[] = annRawItems
        .filter(a => a.resource === "ExamComment" || a.type === "ReceivedExamComment" || a.type === "ReceivedExamCommentMention")
        .map(a => {
          const extraStr = typeof a.extraData === 'string' ? a.extraData : (typeof a.data?.data === 'string' ? a.data.data : "")
          const extra = extraStr.split("|")
          return {
            id: a.id,
            content: a.data?.content || extra[3] || a.content || "",
            name: a.data?.senderFullName || a.name || "",
            createdAt: a.createdAt ?? "",
            notificationTypes: [],
            isNote: false,
            isExamComment: true,
            examSessionId: extra[0] ? Number(extra[0]) : undefined,
            commentId: extra[1] ? Number(extra[1]) : undefined,
            parentCommentId: extra[2] ? Number(extra[2]) : null,
            examCode: extra[4] || ""
          }
        })

      const items: Notification[] = [...notiItems, ...noteItems, ...examCommentNotis]

      if (items.length > 0) {
        items.sort((a, b) => moment(b.createdAt).valueOf() - moment(a.createdAt).valueOf())
        setRecentNotice(items[0])
      } else {
        setRecentNotice(undefined)
      }

      // Check unread academy-level notifications against local last read time
      const lastReadTime = await getDataStorage(getNoticeStorageKey())
      let unreadAcademyNotis = 0
      if (lastReadTime) {
        unreadAcademyNotis = notiItems.filter(n => moment(n.createdAt).isAfter(moment(lastReadTime))).length
      } else {
        unreadAcademyNotis = notiItems.length
      }

      // Unread count from announcements API (database source of truth for comments and personal notes)
      let totalUnread = 0
      if (unreadRes.status === 'fulfilled' && typeof unreadRes.value.data === 'number') {
        totalUnread = unreadRes.value.data + unreadAcademyNotis
      } else {
        if (lastReadTime) {
          totalUnread = items.filter(n => moment(n.createdAt).isAfter(moment(lastReadTime))).length
        } else {
          totalUnread = items.length
        }
      }
      setUnreadNoticeCount(totalUnread)
    } catch (_error) {
      setRecentNotice(undefined)
      setUnreadNoticeCount(0)
    }
  }, [getNoticeStorageKey, selectedAcademy?.domain, user?.academyDomain])

  const handleCloseNoticeDialog = () => {
    setOpenNoticeDialog(false)
    fetchNotices()
  }

  useEffect(() => {
    fetchNotices()
  }, [linkId, selectedAcademy?.id, selectedAcademy?.domain, user?.academyDomain, fetchNotices])

  useFocusEffect(
    useCallback(() => {
      fetchNotices()
    }, [fetchNotices])
  )

  useEffect(() => {
    const domain = (selectedAcademy?.domain || user?.academyDomain)?.trim()?.toUpperCase()
    const userId = user?.id
    if (!domain || !userId || !pusher) return

    const notesChannelName = `NOTES-${domain}-${userId}-CHANNEL`
    const notifyChannelName = `NOTIFICATIONS-${domain}-${userId}-CHANNEL`
    const generalNotifyChannelName = `NOTIFICATIONS-${domain}-GENERAL-CHANNEL`

    const getHandlers = () => [
      { eventName: 'new-student-notification-event', handler: () => fetchNotices() },
      { eventName: 'updated-student-notification-event', handler: () => fetchNotices() },
      { eventName: 'deleted-student-notification-event', handler: () => fetchNotices() },
      { eventName: 'new-student-note-event', handler: () => fetchNotices() },
      { eventName: 'updated-student-note-event', handler: () => fetchNotices() },
      { eventName: 'deleted-student-note-event', handler: () => fetchNotices() },
    ]

    subscribeChannel(pusher, notesChannelName, getHandlers)
    subscribeChannel(pusher, notifyChannelName, getHandlers)
    subscribeChannel(pusher, generalNotifyChannelName, getHandlers)

    return () => {
      unsubscribeChannelSafe(pusher, notesChannelName, getHandlers)
      unsubscribeChannelSafe(pusher, notifyChannelName, getHandlers)
      unsubscribeChannelSafe(pusher, generalNotifyChannelName, getHandlers)
    }
  }, [selectedAcademy?.domain, user?.academyDomain, user?.id, pusher, fetchNotices])

  return {
    recentNotice,
    unreadNoticeCount,
    openNoticeDialog,
    handleOpenNoticeDialog,
    handleCloseNoticeDialog,
    fetchNotices
  }
}

export default useHomeNotice
