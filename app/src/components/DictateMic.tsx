/**
 * The mic of a small message box (the Threads start box, a thread's reply box) on the Mac and PC. It writes what
 * Owner says into the box; the box's arrow sends it. Shown while the box is empty, and Send takes its place once
 * something is typed (KHA-87, Owner, 10 Dec 2026: "a microphone, that gets replaced with the send button as we
 * start typing").
 */
import { Mic, Square } from 'lucide-react'
import { hub } from '../lib/hub'
import { useGroove } from '../lib/store'
import { useVoiceRecording } from '../lib/voiceRecording'

export function useDictation(profile: string, onWords: (words: string) => void) {
  const say = useGroove((s) => s.say)
  const voice = useVoiceRecording(profile, async (blob) => {
    const { text: spoken } = await hub.transcribe(blob)
    if (!spoken) { say('I did not catch any speech.'); return }
    onWords(spoken)
  }, (message) => say(`Dictation: ${message}`))
  const listening = voice.status === 'recording' || voice.status === 'starting'
  const placeholder = (idle: string) => (listening ? 'Listening…' : voice.status === 'transcribing' ? 'Writing down what you said…' : idle)
  return { voice, listening, placeholder }
}

/** Appends spoken words to what is already in a box. */
export const addWords = (now: string, spoken: string) => (now.trim() ? `${now.trimEnd()} ${spoken}` : spoken)

export function DictateMic({ dictation, disabled }: { dictation: ReturnType<typeof useDictation>; disabled?: boolean }) {
  const { voice, listening } = dictation
  return (
    <button type="button" className={`task-mic${listening ? ' on' : ''}`} disabled={disabled || voice.status === 'transcribing'}
      onClick={() => void (listening ? voice.finish('stop') : voice.start())}
      aria-label={listening ? 'Stop and write it down' : 'Speak the message'} title={listening ? 'Stop (Esc throws it away)' : 'Speak the message'}>
      {voice.status === 'transcribing' || voice.status === 'starting' ? <span className="spinner sm" />
        : listening ? <Square size={12} fill="currentColor" /> : <Mic size={16} />}
    </button>
  )
}
