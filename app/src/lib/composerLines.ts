import { useLayoutEffect, useRef } from 'react'
import type { Editor } from '@tiptap/react'

/** One line or more? Always judged as if the text sat beside the controls, so the answer never depends on the layout it
 *  leads to (that would flip back and forth), nor on the focus. Runs before the browser paints, so nothing flashes. */
function settle(row: HTMLElement) {
  const box = row.querySelector<HTMLElement>('.composer-editor')
  const text = row.querySelector<HTMLElement>('.composer-input')
  if (!box || !text || !row.clientWidth) return
  const before = row.dataset.lines
  const scrolled = box.scrollTop
  row.dataset.lines = 'one'
  const line = parseFloat(getComputedStyle(text).lineHeight) || 20
  const many = text.scrollHeight > line * 1.6
  if (many) row.dataset.lines = 'many'
  if (before === row.dataset.lines) box.scrollTop = scrolled
}

/** Put the ref on the message box's row: it gets data-lines="many" once the text needs more than one line (app.css). */
export function useComposerLines(editor: Editor | null) {
  const row = useRef<HTMLDivElement>(null)
  const watch = useRef<{ size: ResizeObserver; seen: HTMLElement | null }>(null)
  useLayoutEffect(() => {
    let width = 0
    const size = new ResizeObserver(([entry]) => {
      if (!entry || Math.round(entry.contentRect.width) === width) return
      width = Math.round(entry.contentRect.width)
      if (row.current) settle(row.current)
    })
    watch.current = { size, seen: null }
    return () => size.disconnect()
  }, [])
  useLayoutEffect(() => { // every render: a button that came or went changes the room, and a recording replaces the row
    if (row.current) settle(row.current)
    if (!watch.current || watch.current.seen === row.current) return
    watch.current.size.disconnect()
    watch.current.seen = row.current
    if (row.current) watch.current.size.observe(row.current)
  })
  useLayoutEffect(() => {
    if (!editor) return
    const check = () => { if (row.current) settle(row.current) }
    editor.on('update', check)
    return () => { editor.off('update', check) }
  }, [editor])
  return row
}
