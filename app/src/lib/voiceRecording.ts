import { useEffect, useRef, useState } from 'react'
import { isTauri } from './hub'

interface Recorder {
  finish: (discard: boolean) => Promise<Blob | undefined>
  meter: () => number | Promise<number>
}

async function startRecorder(): Promise<Recorder> {
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core')
    const native = (mode: string) => invoke<{ started?: boolean; data?: string; level?: number }>('plugin:groove-native|record', { mode })
    try {
      if ((await native('start')).started) return {
        finish: async (discard) => {
          const result = await native(discard ? 'cancel' : 'stop')
          if (discard || !result.data) return
          const bytes = Uint8Array.from(atob(result.data), (c) => c.charCodeAt(0))
          return new Blob([bytes], { type: 'audio/mp4' })
        },
        meter: async () => (await native('meter')).level ?? 0,
      }
    } catch (error) {
      if (!/not found|not allowed|unknown (command|plugin)|plugin .* unavailable/i.test(String(error))) throw error
    }
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    throw new Error('Microphone recording requires a secure connection.')
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
  let context: AudioContext | undefined
  try {
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported(m))
    const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined)
    const chunks: Blob[] = []
    let analyser: AnalyserNode | undefined
    try {
      context = new AudioContext()
      analyser = context.createAnalyser()
      analyser.fftSize = 256
      context.createMediaStreamSource(stream).connect(analyser)
      if (context.state === 'suspended') void context.resume().catch(() => {})
    } catch { /* recording works without a meter */ }
    const samples = new Uint8Array(256)
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data) }
    const done = new Promise<Blob>((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }))
    })
    recorder.start(500)
    return {
      finish: async (discard) => {
        if (recorder.state !== 'inactive') recorder.stop()
        stream.getTracks().forEach((track) => track.stop())
        if (context) void context.close().catch(() => {})
        const data = await done
        return discard ? undefined : data
      },
      meter: () => {
        if (!analyser) return 0
        analyser.getByteTimeDomainData(samples)
        const rms = Math.sqrt(samples.reduce((sum, v) => sum + ((v - 128) / 128) ** 2, 0) / samples.length)
        return Math.min(1, rms * 4)
      },
    }
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop())
    if (context) void context.close().catch(() => {})
    throw error
  }
}

export function useVoiceRecording(profile: string, onAudio: (audio: Blob, sendNow: boolean) => Promise<void>, onError: (message: string) => void) {
  const [status, setStatus] = useState<'idle' | 'starting' | 'recording' | 'transcribing'>('idle')
  const [level, setLevel] = useState(0)
  const [seconds, setSeconds] = useState(0)
  const active = useRef<Recorder | null>(null)
  const generation = useRef(0)
  const busy = useRef(false)
  const starting = useRef(false)
  const finish = async (mode: 'stop' | 'send' | 'cancel') => {
    const recorder = active.current
    if (!recorder) {
      // Put away while the mic is still starting: that recording must never begin unseen.
      if (mode === 'cancel' && starting.current) {
        generation.current++
        starting.current = false
        busy.current = false
        setStatus('idle')
      }
      return
    }
    active.current = null
    if (mode === 'cancel') {
      // Thrown away: free the mic at once for the next press (hold to talk right after closing the Ask box was
      // lost while this waited); the recorder winds down on its own, which a hidden window can make slow.
      generation.current++
      busy.current = false
      setStatus('idle')
      void recorder.finish(true).catch(() => {})
      return
    }
    const own = generation.current
    setStatus('transcribing')
    try {
      const data = await recorder.finish(false)
      if (generation.current === own && data && data.size >= 1200) await onAudio(data, mode === 'send')
    } catch (error) {
      if (generation.current === own) onError(String(error))
    } finally {
      if (generation.current === own) {
        busy.current = false
        setStatus('idle')
      }
    }
  }
  useEffect(() => {
    setStatus('idle')
    busy.current = false
    starting.current = false
    return () => {
      generation.current++
      const recorder = active.current
      active.current = null
      void recorder?.finish(true).catch(() => {})
    }
  }, [profile])
  useEffect(() => {
    if (status !== 'recording') return
    const start = Date.now()
    const ticker = window.setInterval(() => {
      const recorder = active.current
      if (!recorder) return
      void Promise.resolve(recorder.meter()).then((value) => {
        if (active.current === recorder) setLevel(value)
      }).catch(() => {})
      const elapsed = Math.floor((Date.now() - start) / 1000)
      setSeconds(elapsed)
      if (elapsed >= 180) void finish('stop')
    }, 125)
    return () => window.clearInterval(ticker)
  }, [status])
  const start = async () => {
    if (busy.current) return
    busy.current = true
    starting.current = true
    setStatus('starting')
    const own = generation.current
    try {
      const recorder = await startRecorder()
      if (generation.current !== own) {
        await recorder.finish(true)
        return
      }
      starting.current = false
      active.current = recorder
      setLevel(0)
      setSeconds(0)
      setStatus('recording')
    } catch (error) {
      if (generation.current === own) {
        starting.current = false
        busy.current = false
        setStatus('idle')
        onError(String(error))
      }
    }
  }
  return { status, level, seconds, start, finish }
}
