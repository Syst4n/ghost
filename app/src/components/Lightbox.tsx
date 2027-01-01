/** A picture on its own, over the app: download and X at the top, a click zooms in and out, a click beside it closes (Owner, 1 Jan 2027).
 *  Several pictures: arrows, arrow keys, a sideways swipe or a sideways trackpad scroll. Zoomed in, the same drag moves the picture. */
import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ChevronLeft, ChevronRight, Download, X, ZoomIn, ZoomOut } from 'lucide-react'
import { usePhoneBackDismiss } from '../lib/phoneBack'
import { downloadFile, nameFromUrl } from '../lib/files'

type View = { list: string[]; at: number }
const ZOOM = 2.5

export function Lightbox() {
  const [view, setView] = useState<View | null>(null)
  const [zoom, setZoom] = useState<{ k: number; x: number; y: number }>({ k: 1, x: 0, y: 0 })
  const [broken, setBroken] = useState(false)
  const img = useRef<HTMLImageElement>(null)
  const drag = useRef<{ x: number; y: number; from: { x: number; y: number }; moved: boolean } | null>(null)
  const moved = useRef(false)  // a drag doesn't count as the click that zooms or closes
  const wheel = useRef({ sum: 0, until: 0 })
  const close = () => setView(null)
  usePhoneBackDismiss(Boolean(view), close)
  const step = (d: number) => setView((v) => (v && v.list.length > 1 ? { ...v, at: (v.at + d + v.list.length) % v.list.length } : v))
  const url = view?.list[view.at]
  const many = (view?.list.length ?? 0) > 1
  const zoomed = zoom.k > 1
  useEffect(() => { setZoom({ k: 1, x: 0, y: 0 }); setBroken(false) }, [url])
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<string | View>).detail
      setView(typeof d === 'string' ? { list: [d], at: 0 } : d)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
      else if (e.key === 'ArrowRight') step(1)
      else if (e.key === 'ArrowLeft') step(-1)
    }
    window.addEventListener('groove:lightbox', on)
    window.addEventListener('keydown', key)
    return () => { window.removeEventListener('groove:lightbox', on); window.removeEventListener('keydown', key) }
  }, [])

  /** Keep the picture's edges from leaving the middle of the window. */
  const held = (k: number, x: number, y: number) => {
    const w = (img.current?.offsetWidth ?? 0) * k / 2, h = (img.current?.offsetHeight ?? 0) * k / 2
    return { k, x: Math.max(-w, Math.min(w, x)), y: Math.max(-h, Math.min(h, y)) }
  }
  /** Zoom so that the point under the pointer stays where it is. */
  const zoomTo = (k: number, cx: number, cy: number) => {
    const next = Math.max(1, Math.min(6, k))
    if (next <= 1.02) return setZoom({ k: 1, x: 0, y: 0 })
    const px = cx - window.innerWidth / 2, py = cy - window.innerHeight / 2
    setZoom((z) => held(next, px - (px - z.x) * (next / z.k), py - (py - z.y) * (next / z.k)))
  }

  return (
    <AnimatePresence>
      {view && url && (
        <motion.div className={`lightbox${zoomed ? ' zoomed' : ''}${many ? ' many' : ''}`} role="dialog" aria-modal="true" aria-label="Picture"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}
          onClick={() => { if (moved.current) moved.current = false; else close() }}
          onPointerDown={(e) => { moved.current = false; drag.current = { x: e.clientX, y: e.clientY, from: zoom, moved: false } }}
          onPointerMove={(e) => {
            const d = drag.current
            if (!d) return
            if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) d.moved = true
            if (d.moved && zoomed) setZoom((z) => held(z.k, d.from.x + e.clientX - d.x, d.from.y + e.clientY - d.y))
          }}
          onPointerUp={(e) => {
            const d = drag.current
            drag.current = null
            if (!d?.moved) return
            moved.current = true
            const dx = e.clientX - d.x
            if (!zoomed && many && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(e.clientY - d.y) * 1.2) step(dx < 0 ? 1 : -1)
          }}
          onPointerCancel={() => { drag.current = null }}
          onWheel={(e) => {
            if (e.ctrlKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) return zoomTo(zoom.k * Math.exp(-e.deltaY / (e.ctrlKey ? 90 : 420)), e.clientX, e.clientY)
            if (!many || zoomed) return
            const w = wheel.current, now = performance.now()
            if (now < w.until) return // one trackpad swipe keeps sending scroll after it moved a picture
            w.sum += e.deltaX
            if (Math.abs(w.sum) > 60) { step(w.sum > 0 ? 1 : -1); w.sum = 0; w.until = now + 450 }
          }}>
          {broken ? <div className="lightbox-broken" onClick={(e) => e.stopPropagation()}>This picture can't be shown here. You can still download it.</div> : (
            <motion.div key={url} className="lightbox-pic" initial={{ scale: 0.96, opacity: 0.6 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.96 }} transition={{ type: 'spring', stiffness: 260, damping: 28 }}>
              <img ref={img} src={url} alt="" draggable={false} onError={() => setBroken(true)} style={{ transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.k})`, transition: drag.current?.moved ? 'none' : undefined }}
                onClick={(e) => { e.stopPropagation(); if (moved.current) moved.current = false; else zoomTo(zoomed ? 1 : ZOOM, e.clientX, e.clientY) }} />
            </motion.div>
          )}
          {many && <>
            <button className="lightbox-nav prev" aria-label="Previous picture" onClick={(e) => { e.stopPropagation(); step(-1) }}><ChevronLeft size={22} /></button>
            <button className="lightbox-nav next" aria-label="Next picture" onClick={(e) => { e.stopPropagation(); step(1) }}><ChevronRight size={22} /></button>
            <span className="lightbox-count">{view.at + 1} / {view.list.length}</span>
          </>}
          <div className="lightbox-tools" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
            {!broken && <button aria-label={zoomed ? 'Zoom out' : 'Zoom in'} title={zoomed ? 'Zoom out' : 'Zoom in'} onClick={() => zoomTo(zoomed ? 1 : ZOOM, window.innerWidth / 2, window.innerHeight / 2)}>{zoomed ? <ZoomOut size={18} /> : <ZoomIn size={18} />}</button>}
            <button aria-label="Download picture" title="Download" onClick={() => downloadFile({ url, name: nameFromUrl(url) })}><Download size={18} /></button>
            <button aria-label="Close picture" title="Close" onClick={close}><X size={19} /></button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
