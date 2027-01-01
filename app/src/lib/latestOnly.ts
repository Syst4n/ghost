/** Runs `work` one at a time. Values that come in meanwhile wait, and only the newest of them runs next. */
export function latestOnly<T>(work: (value: T) => Promise<void>): (value: T) => Promise<void> {
  let next: { value: T } | null = null
  let running: Promise<void> | null = null
  const loop = async () => {
    while (next) {
      const { value } = next
      next = null
      await work(value).catch(() => {})
    }
    running = null
  }
  return (value) => {
    next = { value }
    return (running ??= loop())
  }
}
