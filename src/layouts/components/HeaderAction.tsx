import { View, TouchableOpacity } from 'react-native'
import React, { useCallback, useState } from 'react'
import useTimers from '../hooks/useTimer'
import useAlarm from '../hooks/useAlarm'
import TimerDropDown from './TimerDropDown'
import AudioGuideModal from './AudioGuideModal'
import { useIsFocused } from '@react-navigation/native'
import useAuthStore from '@/store/useAuthStore'
import Setting from '@/containers/Setting/view'
import SettingIcon from '@/assets/iconJSX/setting'
import { palette } from '@/theme'
import { currentScreen } from '@/navigators/NavigationHelpers'
import { Routes } from '@/navigators/RouteName'

const HeaderAction = () => {
  const isFocused = useIsFocused()
  const isOpenTimerDialog = useAuthStore(state => state.isOpenTimerDialog)
  const setIsOpenTimerDialog = useAuthStore(state => state.setIsOpenTimerDialog)
  const [openSettingDialog, setOpenSettingDialog] = useState<boolean>(false)

  const isDialogOpen = isOpenTimerDialog && isFocused

  const handleTimerDialogToggle = () => {
    setIsOpenTimerDialog(!isOpenTimerDialog)
  }

  const handleOpenSettingDialog = () => setOpenSettingDialog(true)
  const handleCloseSettingDialog = () => setOpenSettingDialog(false)

  const {
    timers,
    studyTimerProps,
    timeUpdateDialogProps,
    isTimerRunning,
  } = useTimers(isDialogOpen, handleTimerDialogToggle)

  const {
    isAlarmRunning,
    speaker,
    disabledSpeaker,
    audioGuideModalProps,
    handleToggleSpeaker,
    alarmClockProps,
  } = useAlarm(isDialogOpen, timers)

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <TimerDropDown
        speaker={speaker}
        disabledSpeaker={disabledSpeaker}
        openTimerDialog={isDialogOpen}
        alarmClockProps={alarmClockProps}
        isAlarmRunning={isAlarmRunning}
        isTimerRunning={isTimerRunning}
        studyTimerProps={studyTimerProps}
        timeUpdateDialogProps={timeUpdateDialogProps}
        onToggleSpeaker={handleToggleSpeaker}
        onToggleTimerDialog={handleTimerDialogToggle}
      />
      <TouchableOpacity onPress={() => handleOpenSettingDialog()}>
        <SettingIcon color={currentScreen() === Routes.Auth.Home ? "#FFF": palette.grey[300]} />
      </TouchableOpacity>
      {isFocused && <AudioGuideModal {...audioGuideModalProps} />}
      <Setting open={openSettingDialog && isFocused} onClose={handleCloseSettingDialog} />
    </View>
  )
}

export default HeaderAction