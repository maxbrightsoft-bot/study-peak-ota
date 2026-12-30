import useAuthStore from '@/store/useAuthStore'
import { palette, TYPO } from '@/theme'
import { useTranslation } from 'react-i18next'
import useResponsive from '@/hooks/useResponsive'
import { View, Text, TouchableOpacity, Platform, ActivityIndicator, ScrollView } from 'react-native'
import { Menu, Avatar, TouchableRipple } from 'react-native-paper'
import { ScaledSheet, ms } from 'react-native-size-matters'
import ArrowDown from '@/assets/iconJSX/arrowDown'
import Alarm from '@/assets/iconJSX/alarm'
import Notice from '@/containers/Notice/view'
import AnnouncementBellBadge from '@/containers/Announcements/components/AnnouncementBellBadge'
import { PERSONAL_NOTICE_TAB } from '@/containers/Notice/configs/constants'
import SignOut from '@/assets/iconJSX/signOut'
import { Ionicons } from '@expo/vector-icons'
import HeaderAction from './components/HeaderAction'
import { getUserAcademies } from './apiClients/academyServices'
import { AcademyResponse } from '@/utils/types'
import { ParentLinkResponse } from '@/containers/AccountLinking/apiClients'
import { Role } from '@/utils/enums'
import { getErrorMessage, toast } from '@/utils/helpers'
import { useState, useMemo, useRef } from 'react'
import axios from 'axios'

type Props = {
  headerProps: any
}

const ACADEMY_ITEM_HEIGHT = 61 // 36 (avatar size) + 24 (vertical padding) + 1 (borderBottomWidth)
const MAX_ACADEMY_ITEMS_VISIBLE = 4.7

const Header = ({ headerProps }: Props) => {
  const { t } = useTranslation()
  const { width, isTablet } = useResponsive()
  const [loading, setLoading] = useState(false)
  const menuVisibleRef = useRef(false)
  const [menuVisible, setMenuVisible] = useState(false)
  const abortControllerRef = useRef<AbortController | null>(null)
  const user = useAuthStore(state => state.user)
  const academies = useAuthStore(state => state.academies)
  const selectedAcademy = useAuthStore(state => state.selectedAcademy)
  const parentViewMode = useAuthStore(state => state.parentViewMode)
  const isParentMode = !!parentViewMode?.isActive
  const canShowNotice = isParentMode ? !!parentViewMode?.linkId : !!user?.academyDomain
  const setAcademies = useAuthStore(state => state.setAcademies)
  const logout = useAuthStore(state => state.logout)
  const {
    openNoticeDialog,
    handleCloseNoticeDialog,
    handleOpenNoticeDialog,
    handleSwitchAcademy
  } = headerProps

  const handleCloseMenu = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
      abortControllerRef.current = null
    }
    menuVisibleRef.current = false
    setLoading(false)
    setMenuVisible(false)
  }

  const handleToggleMenu = () => {
    if (menuVisibleRef.current) {
      handleCloseMenu()
    } else {
      menuVisibleRef.current = true
      setLoading(true)
      setMenuVisible(true)
      getAcademies()
    }
  }

  const getAcademies = async () => {
    if (!user) return

    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
    }
    const controller = new AbortController()
    abortControllerRef.current = controller

    try {
      const res = await getUserAcademies(undefined, false, { signal: controller.signal })
      const items: AcademyResponse[] = res.data.items || []
      setAcademies(items)
    } catch (error: any) {
      if (axios.isCancel(error)) {
        return
      }
      toast.error(getErrorMessage(t, error))
    } finally {
      if (abortControllerRef.current === controller) {
        setLoading(false)
        abortControllerRef.current = null
      }
    }
  }

  const academyDropdownItems = useMemo(() => {
    const items: Array<{
      key: string
      academy: AcademyResponse
      role: Role
      child?: ParentLinkResponse | null
    }> = []

    const sortedAcademies = [...academies].sort((a, b) => {
      const aEmpty = !a.domain
      const bEmpty = !b.domain
      if (aEmpty && !bEmpty) return -1
      if (!aEmpty && bEmpty) return 1
      return 0
    })

    sortedAcademies.forEach((academy) => {
      const roles = (academy.roles || []).map((r) => r.toLowerCase())
      const hasStudentRole = roles.includes('student') || roles.length === 0
      const hasParentRole = roles.includes('parent')

      if (hasStudentRole) {
        items.push({
          key: `${academy.id}-student`,
          academy,
          role: Role.Student,
          child: null
        })
      }

      if (hasParentRole) {
        if (academy.children && academy.children.length > 0) {
          academy.children.forEach((child, index) => {
            items.push({
              // children[].id is 0 until the tenant row is synced, so it is not unique (R14).
              key: `${academy.id}-parent-${child.accountLinkId ?? `index-${index}`}`,
              academy,
              role: Role.Parent,
              child
            })
          })
        } else {
          items.push({
            key: `${academy.id}-parent`,
            academy,
            role: Role.Parent,
            child: null
          })
        }
      }
    })

    return items
  }, [academies])

  const getAcademyItemName = (item: {
    academy: AcademyResponse
    role: Role
    child?: ParentLinkResponse | null
  }) => {
    if (!item.academy.domain) {
      return t('my_study_space')
    }
    return item.academy.name
  }

  const headerAcademyTitle = useMemo(() => {
    const isSpaceStudy = !selectedAcademy?.domain
    if (isSpaceStudy) {
      return t('my_study_space')
    }
    return selectedAcademy?.name
  }, [selectedAcademy, isParentMode, t])

  const isItemSelected = (item: {
    academy: AcademyResponse
    role: Role
    child?: ParentLinkResponse | null
  }) => {
    const isCurrentSpace = !selectedAcademy?.domain
    const isItemSpace = !item.academy.domain

    if (isCurrentSpace !== isItemSpace) {
      return false
    }

    if (!isCurrentSpace && selectedAcademy?.domain !== item.academy.domain) {
      return false
    }

    if (isParentMode) {
      if (item.role !== Role.Parent) return false
      if (item.child) {
        return Boolean(
          parentViewMode?.studentSuperId &&
          item.child.studentSuperId === parentViewMode.studentSuperId
        )
      }
      return !parentViewMode?.studentSuperId
    }

    return item.role === Role.Student
  }

  return (
    <View>
      <View style={[styles.header]}>
        <>
          <Menu
            visible={menuVisible}
            onDismiss={handleCloseMenu}
            anchorPosition="bottom"
            anchor={
              <TouchableOpacity
                onPress={handleToggleMenu}
                activeOpacity={0.7}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                style={{ padding: 0, margin: 0, width: isTablet ? Math.min(width * 0.45, 360) : width * 0.5 }}
              >
                <View style={{ alignItems: 'center', flexDirection: 'row', gap: 6, width: '100%' }}>
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={{ fontSize: ms(18), fontWeight: '700', color: '#FFF' }}>
                      {headerAcademyTitle}
                    </Text>
                    {isParentMode ? (
                     <>
                     {parentViewMode?.linkId && (
                      <View style={styles.studentBadgeWrapper}>
                        <View style={styles.studentBadgePill}>
                          <Ionicons name="person" size={11} color="#FFE082" />
                          <Text
                            numberOfLines={1}
                            ellipsizeMode="tail"
                            style={styles.studentBadgeText}
                          >
                            {`${t('student')}: ${parentViewMode?.studentName || ''}`}
                          </Text>
                        </View>
                      </View>
                     )}
                     </>
                    ) : (
                      <View style={{ flexDirection: 'row', gap: 3, flexWrap: 'wrap' }}>
                        <Text style={{ fontSize: ms(12), fontWeight: '500', color: '#FFFFFFCC' }}>
                          {t('number_grade', { number: user?.grade })}
                        </Text>
                        <Text numberOfLines={1} style={{ fontSize: ms(12), fontWeight: '500', color: '#FFF', flexShrink: 1 }}>{user?.classes?.join(',')}</Text>
                      </View>
                    )}
                  </View>
                  <View
                    style={{
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <ArrowDown />
                  </View>
                </View>
              </TouchableOpacity>
            }
            contentStyle={{
              backgroundColor: '#F9F9F9',
              paddingVertical: 4,
              borderRadius: 12,
              overflow: 'hidden',
              width: isTablet ? Math.min(width * 0.45, 360) : 260,
              top: Platform.OS === 'ios' ? -50 : 10
            }}
          >

            <ScrollView
              style={{ width: '100%', maxHeight: ACADEMY_ITEM_HEIGHT * MAX_ACADEMY_ITEMS_VISIBLE }}
              showsVerticalScrollIndicator={true}
              bounces={false}
            >
              {loading ? (
                <View style={{ paddingVertical: 24, alignItems: 'center', justifyContent: 'center' }}>
                  <ActivityIndicator size="small" color={palette.main[500]} />
                </View>
              ) : (
                academyDropdownItems.map((item) => {
                  const selected = isItemSelected(item)
                  // An unsynced child (id 0) has no idLinkAccount yet: show it, but it cannot be picked.
                  const isNotSynced = Boolean(item.child && !(item.child.id > 0))
                  return (
                    <TouchableRipple
                      key={item.key}
                      disabled={isNotSynced}
                      style={{
                        width: '100%',
                        flexDirection: 'row',
                        alignItems: 'center',
                        opacity: isNotSynced ? 0.5 : 1
                      }}
                      onPress={() => {
                        handleCloseMenu()
                        handleSwitchAcademy(!item.academy?.domain, item.academy, true, item.role, item.child)
                      }}
                    >
                      <View
                        style={{
                          flex: 1,
                          flexDirection: 'row',
                          alignItems: 'center',
                          paddingVertical: 12,
                          paddingHorizontal: 10,
                          backgroundColor: selected ? palette.main[500] : '#FFF',
                          borderColor: '#E0E0E0',
                          borderBottomWidth: 1
                        }}
                      >
                        <Avatar.Image
                          size={36}
                          style={{ backgroundColor: '#fff', marginRight: 10 }}
                          source={{ uri: item.academy?.image || (!item.academy?.domain && user?.avatar) || '' }}
                        />
                        <View
                          style={{
                            flex: 1,
                            minWidth: 0,
                            justifyContent: 'center'
                          }}
                        >
                          <Text
                            numberOfLines={1}
                            ellipsizeMode="tail"
                            style={{
                              color: selected ? '#FFF' : '#000',
                              fontWeight: selected ? '700' : '500'
                            }}
                          >
                            {getAcademyItemName(item)}
                          </Text>
                          {Boolean(item.child?.studentName) && (
                            <View style={{ flexDirection: 'row', marginTop: 4 }}>
                              <View
                                style={{
                                  backgroundColor: selected ? '#FFFFFF' : '#3B1E78',
                                  paddingHorizontal: 7,
                                  paddingVertical: 2,
                                  borderRadius: 4,
                                  maxWidth: '100%'
                                }}
                              >
                                <Text
                                  numberOfLines={1}
                                  ellipsizeMode="tail"
                                  style={{
                                    color: selected ? '#3B1E78' : '#FFFFFF',
                                    fontSize: 10,
                                    fontWeight: '700'
                                  }}
                                >
                                  {item.child?.studentName}
                                </Text>
                              </View>
                            </View>
                          )}
                        </View>
                      </View>
                    </TouchableRipple>
                  )
                })
              )}
            </ScrollView>
            <TouchableRipple
              onPress={() => {
                handleCloseMenu()
                logout()
              }}
              style={{
                width: '100%',
                flexDirection: 'row',
                alignItems: 'center',
                borderColor: '#E0E0E0'
              }}
            >
              <View
                style={{
                  flex: 1,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingVertical: 12,
                  paddingHorizontal: 10,
                  gap: 8
                }}
              >
                <SignOut />
                <Text style={{ color: palette.grey[900], fontWeight: '600' }}>{t('logout')}</Text>
              </View>
            </TouchableRipple>
          </Menu>

          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            {canShowNotice && (
              <TouchableOpacity
                style={styles.actionButton}
                onPress={() => handleOpenNoticeDialog()}
                activeOpacity={0.7}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Alarm />
                <AnnouncementBellBadge />
              </TouchableOpacity>
            )}

            <HeaderAction />

          </View>
        </>
      </View>
       {canShowNotice && <Notice open={openNoticeDialog} onClose={handleCloseNoticeDialog} initialTab={PERSONAL_NOTICE_TAB} />}
    </View>
  )
}

export default Header

const styles = ScaledSheet.create({
  header: {
    backgroundColor: palette.main[600],
    paddingTop: '8@ms',
    paddingBottom: '24@ms',
    paddingHorizontal: '16@ms',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center'
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center'
  },
  logoText: {
    ...TYPO.heading2
  },
  headerTitle: {
    ...TYPO.heading2,
    color: palette.grey[900]
  },
  studentBadgeWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: '6@ms'
  },
  studentBadgePill: {
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
    paddingHorizontal: '8@ms',
    paddingVertical: '3@ms',
    borderRadius: '12@ms',
    flexDirection: 'row',
    alignItems: 'center',
    gap: '4@ms',
    borderWidth: '1@ms',
    borderColor: 'rgba(255, 255, 255, 0.4)',
    maxWidth: '100%'
  },
  studentBadgeText: {
    fontSize: '11@ms',
    fontWeight: '700',
    color: '#FFF',
    flexShrink: 1
  },
  actionButton: {
    width: '40@ms',
    height: '40@ms',
    alignItems: 'center',
    justifyContent: 'center',
  }
})
