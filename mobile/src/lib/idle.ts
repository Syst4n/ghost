/**
 * Runs `work` once the phone is idle after the current frames (requestIdleCallback; React Native removed
 * InteractionManager), and at the latest after `latest` ms. Returns a cancel function. Used to keep background
 * loads off the first screen at launch (KHA-86).
 */
export function whenIdle(work: () => void, latest = 1500): () => void {
  const idle = (globalThis as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback
  const cancelIdle = (globalThis as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback
  if (idle) {
    const id = idle(work, { timeout: latest })
    return () => cancelIdle?.(id)
  }
  const t = setTimeout(work, 250)
  return () => clearTimeout(t)
}
