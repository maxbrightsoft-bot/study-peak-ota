import { useCallback, useEffect, useRef } from 'react'
import { BackHandler } from 'react-native'
import { useFocusEffect, useNavigation } from '@react-navigation/native'

export type PreventBackCondition = boolean | (() => boolean)

export interface PreventBackOptions {
  /**
   * Điều kiện để chặn quay lại:
   * - `true` hoặc hàm trả về `true`: Chặn quay lại.
   * - `false` hoặc hàm trả về `false`: Cho phép quay lại bình thường.
   * Mặc định là `true`.
   */
  shouldBlock?: PreventBackCondition
  /**
   * Callback tùy chọn khi người dùng cố gắng quay lại nhưng bị chặn.
   * Dùng để hiển thị thông báo, Alert xác nhận, v.v.
   */
  onBlocked?: () => void
}

/**
 * Hook tiện ích dùng để chặn quay lại (nút Back cứng Android, cử chỉ vuốt iOS và React Navigation)
 *
 * @example
 * // Cách 1: Truyền boolean
 * usePreventBack(isSubmitting)
 *
 * // Cách 2: Truyền hàm kiểm tra động (đọc state mới nhất)
 * usePreventBack(() => !isSaved)
 *
 * // Cách 3: Truyền object có callback cảnh báo
 * usePreventBack({
 *   shouldBlock: () => isLinkingFlow && !isAccepted,
 *   onBlocked: () => toast.warning('Vui lòng hoàn tất quá trình')
 * })
 */
export const usePreventBack = (
  optionsOrCondition: PreventBackCondition | PreventBackOptions = true,
  onBlockedArg?: () => void
) => {
  const navigation = useNavigation<any>()

  const normalizedOptions: PreventBackOptions =
    typeof optionsOrCondition === 'object' && optionsOrCondition !== null && !('call' in optionsOrCondition)
      ? optionsOrCondition
      : {
          shouldBlock: optionsOrCondition as PreventBackCondition,
          onBlocked: onBlockedArg,
        }

  const { shouldBlock = true, onBlocked } = normalizedOptions

  const shouldBlockRef = useRef(shouldBlock)
  const onBlockedRef = useRef(onBlocked)

  useEffect(() => {
    shouldBlockRef.current = shouldBlock
    onBlockedRef.current = onBlocked
  }, [shouldBlock, onBlocked])

  const checkShouldBlock = () => {
    if (typeof shouldBlockRef.current === 'function') {
      return shouldBlockRef.current()
    }
    return Boolean(shouldBlockRef.current)
  }

  // Evaluated every render so gestureEnabled follows the latest condition.
  // Caveat: a condition that reads a store with getState() (not a subscribed selector) changes without re-rendering
  // this screen, so gestureEnabled (iOS swipe) can lag until the next render. The hardware back and beforeRemove
  // checks below call the condition at the moment of the back and are always current; pass a value the screen
  // subscribes to when the swipe must follow it immediately.
  const isBlocking = typeof shouldBlock === 'function' ? shouldBlock() : Boolean(shouldBlock)

  // iOS swipe-back follows the condition
  useEffect(() => {
    navigation?.setOptions?.({
      gestureEnabled: !isBlocking,
    })
    return () => {
      navigation?.setOptions?.({
        gestureEnabled: true,
      })
    }
  }, [navigation, isBlocking])

  // Android hardware back: only while this screen is focused
  useFocusEffect(
    useCallback(() => {
      const backHandler = BackHandler.addEventListener('hardwareBackPress', () => {
        if (checkShouldBlock()) {
          onBlockedRef.current?.()
          return true
        }
        return false
      })
      return () => backHandler.remove()
    }, [])
  )

  // Block React Navigation from leaving the screen
  useEffect(() => {
    const unsubscribe = navigation?.addListener?.('beforeRemove', (e: any) => {
      if (!checkShouldBlock()) {
        return
      }
      e.preventDefault()
      onBlockedRef.current?.()
    })
    return () => {
      unsubscribe?.()
    }
  }, [navigation])
}

export default usePreventBack

