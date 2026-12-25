import React from 'react'
import { Text, TextProps } from 'react-native'
import { keepWords } from '@/utils/keepWords'

/** Text that wraps at spaces, not inside a Korean word; screen readers get the plain string */
const KeepWordsText = ({ children, ...props }: Omit<TextProps, 'children'> & { children: string }) => (
  <Text {...props} accessibilityLabel={children}>{keepWords(children)}</Text>
)

export default KeepWordsText
