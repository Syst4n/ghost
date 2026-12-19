/** The router's face (KHA-124): a cartoon dark-lord helm in the bots' style, with the bots' life (it follows the
 *  pointer, blinks, pops in) and, on the home screen, a soft glow behind it that drifts on its own. */
import { useEffect, useId, useMemo, useRef } from 'react'
import { sauronMarkup } from '../lib/sauronSvg'
import '../styles/router.css'

/** Like the bots: a full look once the pointer is about three faces away, rest beyond this many pixels. */
const REST_PX = 700

export function Sauron({ size = 40, big = false, glow = false, pass = false, label = 'Your router' }: {
  size?: number; big?: boolean; glow?: boolean; pass?: boolean; label?: string
}) {
  const ref = useRef<SVGSVGElement>(null)
  const suffix = useId().replace(/[^A-Za-z0-9]/g, '')
  const markup = useMemo(() => sauronMarkup(suffix, big), [suffix, big])
  useEffect(() => {
    const svg = ref.current
    if (!svg) return
    const move = (event: PointerEvent) => {
      const box = svg.getBoundingClientRect()
      const cx = box.left + box.width / 2
      const cy = box.top + box.height * 0.45
      const dx = event.clientX - cx
      const dy = event.clientY - cy
      const reach = Math.max(120, box.width * 3)
      let lx = Math.max(-1, Math.min(1, dx / reach))
      let ly = Math.max(-1, Math.min(1, dy / reach))
      const len = Math.hypot(lx, ly)
      if (len > 1) { lx /= len; ly /= len }
      const far = Math.hypot(dx, dy) > REST_PX
      svg.style.setProperty('--lx', far ? '0' : lx.toFixed(3))
      svg.style.setProperty('--ly', far ? '0' : ly.toFixed(3))
    }
    window.addEventListener('pointermove', move, { passive: true })
    return () => window.removeEventListener('pointermove', move)
  }, [])
  const face = (
    <svg ref={ref} className={`lord${pass ? ' m-pass' : ''}`} width={size} height={Math.round(size * 1.75)}
      viewBox="0 -62 100 175" role="img" aria-label={label} style={{ flex: 'none', overflow: 'visible' }}
      dangerouslySetInnerHTML={{ __html: markup }} />
  )
  if (!glow) return big ? <span className="hello">{face}</span> : face
  return (
    <span className="sky-wrap" style={{ ['--sky' as string]: `${Math.round(size * 4)}px` }}>
      <span className="sky" aria-hidden="true"><i /><i /><i /><i /></span>
      <span className="hello">{face}</span>
    </span>
  )
}
