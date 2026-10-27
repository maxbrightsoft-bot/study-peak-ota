import { getListNoteApi, getListNotificationApi, getStudentAnnouncementsApi } from "@/containers/Home/apiClients"
import { SortBy, TypeNotificationEnum } from "@/containers/Home/configs/constants"
import useAuthStore from "@/store/useAuthStore"
import { OrderBy } from "@/utils/enums"
import { getErrorMessage, parseEventData, toast } from "@/utils/helpers"
import { PusherChannel } from "@pusher/pusher-websocket-react-native"
import { useFocusEffect } from "@react-navigation/native"
import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { Notification, StudentNoteEvent, StudentNotificationEvent } from "../configs/types"
import { DEFAULT_NOTICE_TAB, isPersonalNoticeTab, noticeTab } from "../configs/constants"
import { NoteResponse } from "@/utils/types"
import { setDataStorage } from "@/utils/storage"
import moment from "moment"

const PAGE_SIZE = 15

const getNotificationKey = (item: Notification): string => {
  if (item?.isExamComment) {
    return `exam_${item.id}_${item.commentId ?? ''}_${item.examSessionId ?? ''}`
  }
  if (item?.isNote) {
    return `note_${item.id}`
  }
  return `noti_${item.id}`
}

const useNotice = (setNew: any, open?: boolean, initialTab: number = DEFAULT_NOTICE_TAB) => {
  const { pusher, setLoading, user, selectedAcademy, subscribeChannel, unsubscribeChannelSafe } = useAuthStore()
  const userId = user?.id
  const [notifications, setNotifications] = useState<Array<Notification> | null>(null)
  const academyDomain = (selectedAcademy?.domain || user?.academyDomain)?.trim()?.toUpperCase()
  const { t } = useTranslation()
  const [selected, setSelected] = useState(noticeTab(initialTab).value)
  const [typeSelected, setTypeSelected] = useState(noticeTab(initialTab).type)
  const [page, setPage] = useState<number>(1)
  const [hasMore, setHasMore] = useState<boolean>(true)
  const [loadingMore, setLoadingMore] = useState<boolean>(false)
  const [isLoading, setIsLoading] = useState<boolean>(false)

  const channel = useRef<PusherChannel | undefined>(undefined)
  const channelName = useRef<string | undefined>(undefined)
  const notifyChannel = useRef<PusherChannel | undefined>(undefined)
  const notifyChannelName = useRef<string | undefined>(undefined)
  const generalNotifyChannel = useRef<PusherChannel | undefined>(undefined)
  const generalNotifyChannelName = useRef<string | undefined>(undefined)
  const [openNoticeDetailDialog, setOpenNoticeDetailDialog] = useState(false)
  const [selectedNotification, setSelectedNotification] = useState<Notification | null>(null)

  const handleOpenDetailDialog = (notification: Notification) => {
    setSelectedNotification(notification)
    setOpenNoticeDetailDialog(true)
  }

  const handleCloseDetailDialog = () => {
    setSelectedNotification(null)
    setOpenNoticeDetailDialog(false)
  }

  const markNoticesRead = () => {
    const academyKey = selectedAcademy?.id || academyDomain || user?.academyDomain || 'default'
    setDataStorage(`LAST_READ_NOTICE_TIME_${userId || ''}_${academyKey}`, moment().toISOString())
  }

  const handleGetListNotification = useCallback(
    async (type: number[] = typeSelected, pageToFetch: number = 1, isLoadMore: boolean = false) => {
      // The personal tab (no notice types) lists announcements itself (AnnouncementList).
      if (!type.length) return

      if (isLoadMore) {
        setLoadingMore(true)
      } else {
        setIsLoading(true)
        if (pageToFetch === 1) {
          setLoading(true)
        }
      }

      const query = {
        sortColumnDirection: OrderBy.DESC,
        sortColumnName: SortBy.CreatedAt,
        pageSize: PAGE_SIZE,
        currentPage: pageToFetch
      }

      try {
        let newNotices: Notification[] = []
        let hasMoreItems = false

        if (type.includes(TypeNotificationEnum.Student)) {
          const [noteResult, annResult, notiResult] = await Promise.allSettled([
            getListNoteApi(query),
            getStudentAnnouncementsApi(query),
            getListNotificationApi({ ...query, type })
          ])

          const noteItems: NoteResponse[] =
            noteResult.status === 'fulfilled' ? (noteResult.value.data?.items ?? []) : []
          const noteTotalPages: number =
            noteResult.status === 'fulfilled' ? (noteResult.value.data?.totalPages ?? 1) : 1

          const annItems: any[] =
            annResult.status === 'fulfilled' ? (annResult.value.data?.items ?? []) : []
          const annTotalPages: number =
            annResult.status === 'fulfilled' ? (annResult.value.data?.totalPages ?? 1) : 1

          const notiItems: Notification[] =
            notiResult.status === 'fulfilled' ? (notiResult.value.data?.items ?? []) : []
          const notiTotalPages: number =
            notiResult.status === 'fulfilled' ? (notiResult.value.data?.totalPages ?? 1) : 1

          const notes: Notification[] = noteItems.map(i => ({
            id: i.id,
            content: i.content,
            name: i.fullName,
            createdAt: i.createdAt ?? "",
            notificationTypes: [],
            isNote: true
          }))

          const examCommentNotis: Notification[] = annItems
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
                examSessionId: a.examSessionId ? Number(a.examSessionId) : (extra[0] ? Number(extra[0]) : undefined),
                commentId: a.commentId ? Number(a.commentId) : (extra[1] ? Number(extra[1]) : undefined),
                parentCommentId: a.parentCommentId !== undefined ? a.parentCommentId : (extra[2] ? Number(extra[2]) : null),
                examCode: a.examCode || extra[4] || "",
                studentExamSessionId: a.studentExamSessionId ? Number(a.studentExamSessionId) : (extra[6] ? Number(extra[6]) : undefined)
              }
            })

          const otherAnnNotis: Notification[] = annItems
            .filter(a =>
              a.resource !== "ExamComment" &&
              a.type !== "ReceivedExamComment" &&
              a.type !== "ReceivedExamCommentMention"
            )
            .map(a => {
              const extraStr = typeof a.extraData === 'string' ? a.extraData : (typeof a.data?.data === 'string' ? a.data.data : "")
              const extra = extraStr.split("|")
              const isNoteComment = a.resource === "NoteComment" || a.type === "ReceivedNoteComment" || a.type === "ReceivedNoteCommentMention"
              return {
                id: isNoteComment && extra[0] ? Number(extra[0]) : a.id,
                content: a.data?.content || extra[3] || a.content || "",
                name: a.data?.senderFullName || a.name || "",
                createdAt: a.createdAt ?? "",
                notificationTypes: [],
                isNote: isNoteComment,
                isExamComment: false
              }
            })

          newNotices = [...notes, ...examCommentNotis, ...otherAnnNotis, ...notiItems]

          const noteHasMore = noteTotalPages ? pageToFetch < noteTotalPages : noteItems.length >= PAGE_SIZE
          const annHasMore = annTotalPages ? pageToFetch < annTotalPages : annItems.length >= PAGE_SIZE
          const notiHasMore = notiTotalPages ? pageToFetch < notiTotalPages : notiItems.length >= PAGE_SIZE
          hasMoreItems = noteHasMore || annHasMore || notiHasMore
        } else {
          const res = await getListNotificationApi({ ...query, type })
          newNotices = res.data?.items ?? []
          const totalPages = res.data?.totalPages
          hasMoreItems = totalPages ? pageToFetch < totalPages : newNotices.length >= PAGE_SIZE
        }

        setPage(pageToFetch)
        setHasMore(hasMoreItems)

        setNotifications(prev => {
          const prevList = isLoadMore && prev ? prev : []
          const combined = [...prevList, ...newNotices]
          const seen = new Set<string>()
          const unique: Notification[] = []
          for (const item of combined) {
            const key = getNotificationKey(item)
            if (!seen.has(key)) {
              seen.add(key)
              unique.push(item)
            }
          }
          return unique.sort((a, b) => (moment(a.createdAt).isBefore(moment(b.createdAt)) ? 1 : -1))
        })
      } catch (error: any) {
        toast.error(getErrorMessage(t, error))
      } finally {
        setIsLoading(false)
        setLoading(false)
        setLoadingMore(false)
      }
    },
    [t, typeSelected, setLoading]
  )

  const handleLoadMore = useCallback(() => {
    if (isLoading || loadingMore || !hasMore || !typeSelected.length) return
    handleGetListNotification(typeSelected, page + 1, true)
  }, [isLoading, loadingMore, hasMore, handleGetListNotification, typeSelected, page])

  const handleChangeTab = (newValue: number, type: number[]) => {
    setNew((state: any) => ({
      ...state,
      [selected]: undefined
    }))
    setSelected(newValue)
    setTypeSelected(type)
    setPage(1)
    setHasMore(true)
    setNotifications([])
    if (type.length) {
      handleGetListNotification(type, 1, false)
    }
    // Opened on the personal tab: academy notices count as read only once a notice tab is shown.
    if (open && !isPersonalNoticeTab(newValue)) markNoticesRead()
  }

  const handleNoteReceived = (data: any) => {
    try {
      const receivedData = parseEventData<NoteResponse>(data)
      if (!receivedData) return
      setNew((state: any) => ({
        ...state,
        [2]: true
      }))
      if (typeSelected.includes(TypeNotificationEnum.Student)) {
        setNotifications((state) => {
          const noteData: Notification = {
            id: receivedData.id,
            content: receivedData.content,
            name: receivedData.fullName,
            createdAt: receivedData.createdAt ?? "",
            notificationTypes: [],
            isNote: true
          }
          if (state === null) return [noteData]
          return [noteData, ...state]
        })
      }
    } catch (_error) {
    }
  }

  const handleNotificationReceived = (data: any) => {
    try {
      const receivedData = parseEventData<Notification>(data)
      if (!receivedData) return
      const type = (receivedData.type ?? 0) - 1
      setNew((state: any) => ({
        ...state,
        [type]: true
      }))
      if (type === selected) {
        setNotifications((state) => {
          if (state === null) return [receivedData]
          return [receivedData, ...state]
        })
      }
    } catch (_error) {
    }
  }

  const handleNoteUpdated = (data: any) => {
    try {
      const receivedData = parseEventData<NoteResponse>(data)
      if (!receivedData) return

      if (typeSelected.includes(TypeNotificationEnum.Student)) {
        setNotifications((state) => {
          if (state === null) return []
          return state.map(i => {
            if ((i.type === undefined || i.isNote) && i.id === receivedData.id)
              return ({
                ...i,
                content: receivedData.content,
                name: receivedData.fullName,
                isNote: true
              })
            return i
          })
        })
      }
    } catch (_error) {
    }
  }

  const handleNotificationUpdated = (data: any) => {
    try {
      const receivedData = parseEventData<Notification>(data)
      if (!receivedData) return
      const type = (receivedData.type ?? 0) - 1
      if (type === selected) {
        setNotifications((state) => {
          if (state === null) return []
          return state.map(i => {
            if (i.type !== undefined && i.id === receivedData.id)
              return receivedData
            return i
          })
        })
      }
    } catch (_error) {
    }
  }

  const handleNoteDeleted = () => {
    if (typeSelected.includes(TypeNotificationEnum.Student)) {
      handleGetListNotification(typeSelected, 1, false)
    }
  }

  const handleNotificationDeleted = (data: any) => {
    try {
      const receivedData = parseEventData<Notification>(data)
      const type = ((receivedData?.type ?? 0) - 1)
      if (type == selected) {
        handleGetListNotification(typeSelected, 1, false)
      }
    } catch (_error) {
    }
  }

  useEffect(() => {
    if (open && (userId || academyDomain)) {
      // Each entry point opens its own tab: the header bell the personal tab, Home / Settings the institute notice.
      const tab = noticeTab(initialTab)
      setSelected(tab.value)
      setTypeSelected(tab.type)
      setPage(1)
      setHasMore(true)
      setNotifications([])
      if (tab.type.length) {
        handleGetListNotification(tab.type, 1, false)
      }
      if (!isPersonalNoticeTab(tab.value)) markNoticesRead()
    }
  }, [open])

  useEffect(() => {
    if (!open || !userId || !academyDomain) return
    if (typeSelected.length) {
      handleGetListNotification(typeSelected, 1, false)
    }
  }, [open, selectedAcademy?.id, academyDomain])

  useFocusEffect(
    useCallback(() => {
      if (!open || !userId || !academyDomain) return
      if (typeSelected.length) {
        handleGetListNotification(typeSelected, 1, false)
      }
    }, [open, selectedAcademy?.id, userId, academyDomain, typeSelected, handleGetListNotification])
  )

  const noteHandlersRef = useRef<{ [event: string]: (data: any) => void }>({})
  const notificationHandlersRef = useRef<{ [event: string]: (data: any) => void }>({})

  noteHandlersRef.current = {
    [StudentNoteEvent.New]: handleNoteReceived,
    [StudentNoteEvent.Updated]: handleNoteUpdated,
    [StudentNoteEvent.Deleted]: handleNoteDeleted
  }

  notificationHandlersRef.current = {
    [StudentNotificationEvent.New]: handleNotificationReceived,
    [StudentNotificationEvent.Updated]: handleNotificationUpdated,
    [StudentNotificationEvent.Deleted]: handleNotificationDeleted
  }

  const handleListenerEvent = async () => {
    try {
      if (!pusher || !userId || !academyDomain) return
      channelName.current = `NOTES-${academyDomain}-${userId}-CHANNEL`
      notifyChannelName.current = `NOTIFICATIONS-${academyDomain}-${userId}-CHANNEL`
      generalNotifyChannelName.current = `NOTIFICATIONS-${academyDomain}-GENERAL-CHANNEL`

      channel.current = await subscribeChannel(
        pusher,
        channelName.current,
        () => Object.entries(noteHandlersRef.current).map(([eventName, handler]) => ({
          eventName,
          handler
        }))
      )

      notifyChannel.current = await subscribeChannel(
        pusher,
        notifyChannelName.current,
        () => Object.entries(notificationHandlersRef.current).map(([eventName, handler]) => ({
          eventName,
          handler
        }))
      )

      generalNotifyChannel.current = await subscribeChannel(
        pusher,
        generalNotifyChannelName.current,
        () => Object.entries(notificationHandlersRef.current).map(([eventName, handler]) => ({
          eventName,
          handler
        }))
      )

    } catch (err) {
      console.error("Pusher subscription failed", err)
    }
  }

  const cleanupPusher = () => {
    if (channelName.current && pusher) {
      const channelNameText = channelName.current
      unsubscribeChannelSafe(pusher, channelNameText)
    }

    if (notifyChannelName.current && pusher) {
      const channelNameText = notifyChannelName.current
      unsubscribeChannelSafe(pusher, channelNameText)
    }

    if (generalNotifyChannelName.current && pusher) {
      const channelNameText = generalNotifyChannelName.current
      unsubscribeChannelSafe(pusher, channelNameText)
    }

    channel.current = undefined
    notifyChannel.current = undefined
    generalNotifyChannel.current = undefined
  }

  useEffect(() => {
    let isActive = true

    const initPusher = async () => {
      if (!isActive) return
      await handleListenerEvent()
    }

    initPusher()

    return () => {
      isActive = false
      cleanupPusher()
    }
  }, [academyDomain, pusher, userId])

  return {
    t,
    selected,
    handleChangeTab,
    selectedNotification,
    notifications,
    openNoticeDetailDialog,
    handleOpenDetailDialog,
    handleCloseDetailDialog,
    handleLoadMore,
    loadingMore,
    isLoading
  }
}

export default useNotice
