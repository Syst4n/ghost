import { useSyncExternalStore } from 'react'

const query = window.matchMedia('(max-width: 720px)')

export const isPhoneLayout = () => query.matches

function subscribe(callback: () => void) {
  query.addEventListener('change', callback)
  return () => query.removeEventListener('change', callback)
}

export const usePhoneLayout = () => useSyncExternalStore(subscribe, isPhoneLayout)
