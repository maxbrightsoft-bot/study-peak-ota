import useAuthStore from '@/store/useAuthStore'
import { palette } from '@/theme'
import React, { useEffect, useRef, useState, useContext } from 'react'
import { NavigationContext } from '@react-navigation/native'
import {
  View,
  Animated,
  TouchableOpacity,
  StyleSheet,
  BackHandler,
  StatusBar,
  Platform,
  useWindowDimensions
} from 'react-native'
import { Portal } from 'react-native-paper'
import Loading from '../Loading'
import { ScaledSheet } from 'react-native-size-matters'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

interface SlideDrawerProps {
  visible: boolean
  children: React.ReactNode
  position?: 'left' | 'right'
  onClose?: () => void
  zIndex?: number
  backgroundColor?: string
}

const SlideDrawerRoot: React.FC<SlideDrawerProps> = ({
  visible,
  children,
  position = 'right',
  onClose,
  zIndex,
  backgroundColor
}) => {
  const { width: screenWidth } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const statusBarHeight = Platform.OS === 'android' ? (StatusBar.currentHeight || 0) : 0
  const topInset = Math.max(insets?.top || 0, statusBarHeight)
  const bottomInset = insets?.bottom || 0
  const isLoading = useAuthStore(state => state.isLoading)
  const isLoadingWithoutOverlay = useAuthStore(state => state.isLoadingWithoutOverlay)
  const navigation = useContext(NavigationContext)

  const offscreenX = position === 'right' ? screenWidth : -screenWidth
  const offscreenXRef = useRef(offscreenX)
  offscreenXRef.current = offscreenX

  const slideAnim = useRef(
    new Animated.Value(visible ? 0 : offscreenX)
  ).current

  const backdropOpacity = useRef(new Animated.Value(0)).current

  const [mounted, setMounted] = useState(visible)
  const [isScreenFocused, setIsScreenFocused] = useState(() => navigation?.isFocused() ?? true)
  const effectiveVisible = visible && isScreenFocused

  useEffect(() => {
    if (!visible && !mounted) {
      slideAnim.setValue(offscreenX)
    }
  }, [offscreenX, visible, mounted, slideAnim])

  useEffect(() => {
    if (!visible) return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      // Drawers on unfocused (still mounted) screens must not swallow back presses.
      if (navigation && !navigation.isFocused()) return false
      onClose?.()
      return true
    })
    return () => subscription.remove()
  }, [visible, onClose, navigation])

  useEffect(() => {
    if (effectiveVisible) {
      setMounted(true)
    }

    Animated.parallel([
      Animated.timing(slideAnim, {
        toValue: visible ? 0 : offscreenXRef.current,
        duration: 300,
        useNativeDriver: true
      }),
      Animated.timing(backdropOpacity, {
        toValue: effectiveVisible ? 0.5 : 0,
        duration: 300,
        useNativeDriver: true
      })
    ]).start()

    if (!effectiveVisible) {
      const timeout = setTimeout(() => {
        setMounted(false)
      }, 300)

      return () => clearTimeout(timeout)
    }
  }, [effectiveVisible, position])

  if (!mounted) return null

  return (
    <Portal>
      <View
        style={[
          StyleSheet.absoluteFill,
          zIndex !== undefined && { zIndex, elevation: zIndex }
        ]}
        pointerEvents="box-none"
      >
        <TouchableOpacity
          style={StyleSheet.absoluteFill}
          activeOpacity={1}
          onPress={onClose}
        >
          <Animated.View
            style={[
              styles.backdrop,
              {
                opacity: backdropOpacity
              }
            ]}
          />
        </TouchableOpacity>

        <Animated.View
          renderToHardwareTextureAndroid
          style={[
            styles.drawer,
            zIndex !== undefined && { zIndex: zIndex + 1, elevation: zIndex + 1 },
            {
              width: screenWidth,
              transform: [{ translateX: slideAnim }],
              top: 0,
              bottom: 0,
              [position]: 0,
              ...(backgroundColor ? { backgroundColor } : {})
            }
          ]}
        >
          {visible && <StatusBar barStyle="dark-content" backgroundColor="#FFF" translucent={true} />}
          <View style={[styles.safeArea, { paddingTop: topInset, paddingBottom: bottomInset }, backgroundColor ? { backgroundColor } : undefined]}>
            {navigation ? (
              <NavigationContext.Provider value={navigation}>
                {children}
              </NavigationContext.Provider>
            ) : (
              children
            )}

            {isLoading && <Loading fullScreen={false} />}
            {!isLoading && isLoadingWithoutOverlay && <Loading isOverlay={false} fullScreen={false} />}
          </View>
        </Animated.View>
      </View>
    </Portal>
  )
}

export default SlideDrawerRoot

const styles = ScaledSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: palette.grey[900]
  },
  drawer: {
    position: 'absolute',
    backgroundColor: 'white',
    zIndex: 1000,
    elevation: '1000@ms'
  },
  safeArea: {
    flex: 1,
    backgroundColor: 'white'
  }
})
