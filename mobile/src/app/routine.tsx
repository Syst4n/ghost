/** One routine from the Routines tab: change it, move it to another bot, or (with no id) make a new one from a sentence. */
import { useState } from 'react'
import { router, useLocalSearchParams } from 'expo-router'
import { draftOf } from '@shared/lib/routinesPage'
import { RoutineEditor } from '../components/RoutineEditor'
import { useRoutines } from '../lib/routinesLive'

export default function Routine() {
  const { profile, id } = useLocalSearchParams<{ profile?: string; id?: string }>()
  const [start] = useState(() => {
    const row = id && useRoutines.getState().data?.routines.find((r) => r.id === id && r.profile === profile)
    return row ? draftOf(row) : 'new' as const
  })
  return <RoutineEditor start={start} onClose={() => router.back()} />
}
