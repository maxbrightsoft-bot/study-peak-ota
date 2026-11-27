import {
  BackHandler,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  StatusBar,
  StyleProp,
  TouchableWithoutFeedback,
  View,
  ViewStyle
} from 'react-native'
import { ReactNode, useEffect, useContext } from 'react'
import { NavigationContext } from '@react-navigation/native'
import { ScaledSheet } from 'react-native-size-matters'
import { Portal } from 'react-native-paper'
import useAuthStore from '@/store/useAuthStore'
import useResponsive from '@/hooks/useResponsive'
import Loading from '../Loading'

interface PropsModalClose {
  isVisible: boolean
  onClose: () => void
  children: ReactNode
  styleContainer?: StyleProp<ViewStyle>
  style?: StyleProp<ViewStyle>
  disableInnerTouchable?: boolean
  disableBackdropPress?: boolean
  position?: 'center' | 'bottom'
}

function ModalBase(props: PropsModalClose) {
  const { isVisible, onClose, children, styleContainer, disableInnerTouchable, disableBackdropPress, position = 'center' } = props
  const { height, isTablet, isLandscape, modalMaxWidth, sheetMaxWidth } = useResponsive()
  const { isLoading, isLoadingWithoutOverlay } = useAuthStore()
  const navigation = useContext(NavigationContext)

  useEffect(() => {
    if (!isVisible) return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      // Modals on unfocused (kept-alive tab) screens must not swallow back presses.
      if (navigation && !navigation.isFocused()) return false
      onClose()
      return true
    })
    return () => subscription.remove()
  }, [isVisible, onClose, navigation])

  if (!isVisible) return null

  return (
    <Portal>
      <View style={styles.overlay}>
        <StatusBar backgroundColor="rgba(0,0,0,0.3)" />

        <TouchableWithoutFeedback onPress={() => { Keyboard.dismiss(); if (!disableBackdropPress) onClose() }}>
          <View style={styles.backdrop} />
        </TouchableWithoutFeedback>

        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? (position === 'bottom' ? 'padding' : 'padding') : undefined}
          style={position === 'bottom' ? [styles.bottomView, isTablet && { alignItems: 'center' }] : styles.centeredView}
          pointerEvents="box-none"
          keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 0}
        >
          <View
            style={[
              position === 'bottom'
                ? [styles.bottomContainer, sheetMaxWidth ? { maxWidth: sheetMaxWidth } : undefined]
                : [styles.viewContainer, modalMaxWidth ? { maxWidth: modalMaxWidth } : undefined],
              styleContainer,
              { maxHeight: isLandscape ? height * 0.94 : height * 0.9 }
            ]}
          >
            {navigation ? (
              <NavigationContext.Provider value={navigation}>
                {children}
              </NavigationContext.Provider>
            ) : (
              children
            )}
          </View>
        </KeyboardAvoidingView>
      </View>
      {isLoading && <Loading isOverlay />}
      {!isLoading && isLoadingWithoutOverlay && <Loading />}
    </Portal>
  )
}

export default ModalBase

const styles = ScaledSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 9999,
    elevation: 9999
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.3)'
  },
  centeredView: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: '15@ms',
    paddingVertical: '10@ms'
  },
  bottomView: {
    flex: 1,
    justifyContent: 'flex-end',
    width: '100%'
  },
  viewContainer: {
    width: '100%',
    backgroundColor: 'white',
    borderRadius: '10@ms',
    overflow: 'hidden'
  },
  bottomContainer: {
    width: '100%',
    backgroundColor: 'white',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    overflow: 'hidden'
  }
})