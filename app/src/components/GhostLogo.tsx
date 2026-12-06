import { GHOST_PATH } from '../lib/ghostLogo'

/** The Ghost Bot logo in the text colour. `animated` makes it float, (the loading screen). */
export function GhostLogo({ size = 96, animated = false }: { size?: number; animated?: boolean }) {
  return (
    <svg className={`ghost-logo${animated ? ' animated' : ''}`} width={size} height={size} viewBox="0 0 512 512" aria-hidden="true">
      <path className="ghost-body" d={GHOST_PATH} fill="currentColor" fillRule="evenodd" />
    </svg>
  )
}
