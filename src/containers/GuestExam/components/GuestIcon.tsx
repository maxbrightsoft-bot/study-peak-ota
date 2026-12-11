import React, { ComponentProps } from 'react'
import { Ionicons } from '@expo/vector-icons'

/** An icon the screen reader skips (it reads the glyph as an unknown character). */
const GuestIcon = (props: ComponentProps<typeof Ionicons>) => (
  <Ionicons accessible={false} importantForAccessibility="no" accessibilityElementsHidden {...props} />
)

export default GuestIcon
