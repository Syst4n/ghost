/** Follows an answer while it is written (lib/chase). On the iPhone it runs where the screen is drawn: follow.ios.ts. */
import { useEffect, useRef } from 'react'
import { createChase } from './chase'
import type { Follow, FollowOptions } from './follow.types'

export function useFollow(options: FollowOptions): Follow {
  const chase = useRef(createChase(options)).current
  useEffect(() => () => chase.stop(), [chase])
  return useRef({ ...chase, aim: () => {}, attach: () => {} }).current
}
