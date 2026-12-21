import React from 'react'
import { View } from 'react-native'
import { ScaledSheet, ms } from 'react-native-size-matters'
import Skeleton from '@/components/Skeleton'
import { palette } from '@/theme'

/** First load: banner + score card placeholders. */
const PublicResultSkeleton = () => (
  <View style={styles.container} accessibilityState={{ busy: true }} testID="public-result-loading">
    <View style={styles.card}>
      <Skeleton width="55%" height={ms(18)} />
      <Skeleton width="40%" height={ms(14)} />
      <Skeleton width="70%" height={ms(12)} />
    </View>
    <View style={styles.card}>
      <Skeleton width={ms(90)} height={ms(36)} borderRadius={ms(8)} />
      <Skeleton width="80%" height={ms(14)} />
      <Skeleton height={ms(160)} borderRadius={ms(12)} />
    </View>
  </View>
)

export default PublicResultSkeleton

const styles = ScaledSheet.create({
  container: {
    padding: '16@ms',
    gap: '12@ms'
  },
  card: {
    backgroundColor: palette.common.white,
    borderRadius: '16@ms',
    borderWidth: 1,
    borderColor: palette.grey[200],
    padding: '16@ms',
    gap: '10@ms'
  }
})
