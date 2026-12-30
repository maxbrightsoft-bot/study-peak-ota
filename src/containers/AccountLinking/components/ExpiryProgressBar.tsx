import React, { useState, useEffect, useRef } from 'react'
import { View, Text, Animated, ViewStyle } from 'react-native'
import { useTranslation } from 'react-i18next'
import { ScaledSheet } from 'react-native-size-matters'
import { palette } from '@/theme'
import useServerTime, { getServerNow } from '@/hooks/useServerTime'
import { getSecondsLeft, parseUtcMs } from '../utils/expiry'

interface ExpiryProgressBarProps {
  expiredTime?: string | null
  createdAt?: string | null
  totalSeconds?: number
  onExpire?: () => void
  containerStyle?: ViewStyle
  showCountdownText?: boolean
}

const ExpiryProgressBar: React.FC<ExpiryProgressBarProps> = ({
  expiredTime,
  createdAt,
  totalSeconds: totalSecondsProp,
  onExpire,
  containerStyle,
  showCountdownText = true,
}) => {
  const { t } = useTranslation()
  // The device clock can be minutes off: nothing counts down or expires before the first server sync.
  const { synced } = useServerTime()
  const onExpireRef = useRef(onExpire)
  onExpireRef.current = onExpire

  const getExactSecondsLeft = (): number => getSecondsLeft(expiredTime, getServerNow()) ?? 0

  // Tính tổng số giây chuẩn của đợt đếm ngược
  const calculateTotalSeconds = (): number => {
    if (totalSecondsProp && totalSecondsProp > 0) return totalSecondsProp
    const expiry = parseUtcMs(expiredTime)
    const created = parseUtcMs(createdAt)
    if (expiry !== null && created !== null && expiry > created) {
      return Math.max(1, Math.round((expiry - created) / 1000))
    }
    if (expiry !== null) {
      const diff = getExactSecondsLeft()
      // Nếu còn hơn 10 phút (> 600s), link là dạng dài hạn 30 phút (1800s)
      if (diff > 600) {
        return Math.max(1800, diff)
      }
      // Mặc định liên kết mã / OTP thông thường là 5 phút (300s)
      return Math.max(300, diff)
    }
    return 300
  }

  // Cố định totalSeconds theo expiredTime để tránh tính lại làm nhảy giật giá trị
  const totalSecondsRef = useRef<number>(calculateTotalSeconds())
  useEffect(() => {
    totalSecondsRef.current = calculateTotalSeconds()
  }, [expiredTime, createdAt, totalSecondsProp, synced])

  const initialRemaining = getExactSecondsLeft()
  const [secondsLeft, setSecondsLeft] = useState<number>(() =>
    initialRemaining > 0 ? initialRemaining : (totalSecondsProp || 300)
  )

  // Bắt đầu vạch tím từ 0% (khi chưa có dữ liệu hoặc vừa bắt đầu đếm)
  const initialRatio =
    synced && parseUtcMs(expiredTime) !== null && totalSecondsRef.current > 0
      ? Math.min(
          1,
          Math.max(0, (totalSecondsRef.current - initialRemaining) / totalSecondsRef.current)
        )
      : 0

  const progressVal = useRef(new Animated.Value(initialRatio)).current
  const pulseVal = useRef(new Animated.Value(0.85)).current
  const hasExpiredRef = useRef(false)

  useEffect(() => {
    hasExpiredRef.current = false

    // Nếu chưa có expiredTime (hoặc chưa đồng bộ giờ server), giữ vạch tím ở 0% và không trigger expire
    if (parseUtcMs(expiredTime) === null || !synced) {
      Animated.timing(progressVal, {
        toValue: 0,
        duration: 250,
        useNativeDriver: false,
      }).start()
      return
    }

    const updateProgress = () => {
      const remaining = getExactSecondsLeft()
      setSecondsLeft(remaining)

      const total = totalSecondsRef.current > 0 ? totalSecondsRef.current : 300
      // Vạch tím bắt đầu từ 0 và TĂNG DẦN lên theo thời gian đã trôi qua
      const elapsed = Math.max(0, total - remaining)
      const ratio = Math.min(1, Math.max(0, elapsed / total))

      Animated.timing(progressVal, {
        toValue: ratio,
        duration: 250,
        useNativeDriver: false,
      }).start()

      if (remaining <= 0) {
        if (!hasExpiredRef.current) {
          hasExpiredRef.current = true
          onExpireRef.current?.()
        }
        return false
      }
      return true
    }

    const isRunning = updateProgress()
    if (!isRunning) return

    // Mỗi giây gọi để trừ lại theo thời gian thực (Real-time Clock Sync)
    const timer = setInterval(() => {
      const stillRunning = updateProgress()
      if (!stillRunning) {
        clearInterval(timer)
      }
    }, 1000)

    const pulseAnimation = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseVal, {
          toValue: 1.0,
          duration: 1500,
          useNativeDriver: false,
        }),
        Animated.timing(pulseVal, {
          toValue: 0.6,
          duration: 1500,
          useNativeDriver: false,
        }),
      ])
    )
    pulseAnimation.start()

    return () => {
      clearInterval(timer)
      pulseAnimation.stop()
    }
  }, [expiredTime, createdAt, synced])

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60)
    const secs = seconds % 60
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
  }

  const widthInterpolate = progressVal.interpolate({
    inputRange: [0, 1],
    outputRange: ['0%', '100%'],
  })

  return (
    <View style={[styles.wrapper, containerStyle]}>
      <View style={styles.progressContainer}>
        <Animated.View
          style={[
            styles.progressBar,
            {
              width: widthInterpolate,
              opacity: pulseVal,
            },
          ]}
        />
      </View>
      {showCountdownText && (
        <Text style={styles.countdownText}>
          {t('request_valid_time', { time: synced ? formatTime(secondsLeft) : '--:--' })}
        </Text>
      )}
    </View>
  )
}

export default ExpiryProgressBar

const styles = ScaledSheet.create({
  wrapper: {
    width: '100%',
    alignItems: 'center',
  },
  progressContainer: {
    width: '100%',
    height: '6@ms',
    borderRadius: '3@ms',
    backgroundColor: palette.grey[100] || '#DFDFE0',
    overflow: 'hidden',
    marginBottom: '10@ms',
  },
  progressBar: {
    height: '100%',
    backgroundColor: '#5F30AA',
    borderRadius: '3@ms',
  },
  countdownText: {
    fontSize: '12@ms',
    color: palette.grey[400] || '#C7C7C8',
    fontWeight: '600',
  },
})
