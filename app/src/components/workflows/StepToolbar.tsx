/**
 * What you can do with steps on the board (KHA-84, Contributor 10 Dec 2026, OpenBot's board as the reference for how it
 * behaves): the small toolbar that floats above a selected step, and the right-click menus of a step and of the board.
 * The shortcuts shown here are bound in WorkflowBoard.
 */
import {
  ClipboardPaste, Copy, CopyPlus, LayoutDashboard, ListChecks, Lock, LockOpen, Maximize, Play, PlayCircle, Plus, SendToBack, BringToFront,
  SlidersHorizontal, StickyNote, Trash2, type LucideIcon,
} from 'lucide-react'
import type { MenuItem } from '../../lib/contextMenu'

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
export const MOD = MAC ? '⌘' : 'Ctrl'
export const SHIFT = MAC ? '⇧' : 'Shift'
const DEL = MAC ? '⌫' : 'Del'

export interface StepActions {
  runStep: () => void
  runFrom: () => void
  copy: () => void
  duplicate: () => void
  front: () => void
  back: () => void
  lock: () => void
  remove: () => void
  details: () => void
  settings: () => void
}

/** The right-click menu of one step (or of the selection it belongs to). */
export function stepMenu(a: StepActions, o: { locked: boolean; runnable: boolean; running: boolean; many: boolean }): MenuItem[] {
  return [
    ...(o.runnable && !o.many ? [
      { id: 'run', label: 'Run step', icon: Play, disabled: o.running, run: a.runStep },
      { id: 'from', label: 'Run from this step', icon: PlayCircle, disabled: o.running, run: a.runFrom },
    ] : []),
    { id: 'copy', label: 'Copy', icon: Copy, keys: [MOD, 'C'], divider: true, run: a.copy },
    { id: 'dup', label: 'Duplicate', icon: CopyPlus, keys: [MOD, 'D'], run: a.duplicate },
    { id: 'front', label: 'Bring to front', icon: BringToFront, divider: true, run: a.front },
    { id: 'back', label: 'Send to back', icon: SendToBack, run: a.back },
    { id: 'lock', label: o.locked ? 'Unlock' : 'Lock', icon: o.locked ? LockOpen : Lock, keys: [SHIFT, MOD, 'L'], run: a.lock },
    { id: 'delete', label: 'Delete', icon: Trash2, keys: [DEL], danger: true, divider: true, disabled: o.locked, run: a.remove },
  ]
}

/** The right-click menu of the empty board. */
export function boardMenu(a: { paste?: () => void; add: () => void; note: () => void; selectAll: () => void; fit: () => void; tidy: () => void }): MenuItem[] {
  return [
    { id: 'add', label: 'Add step…', icon: Plus, run: a.add },
    { id: 'note', label: 'Add a note', icon: StickyNote, run: a.note },
    { id: 'paste', label: 'Paste', icon: ClipboardPaste, keys: [MOD, 'V'], disabled: !a.paste, run: a.paste ?? (() => {}) },
    { id: 'all', label: 'Select all', icon: ListChecks, keys: [MOD, 'A'], divider: true, run: a.selectAll },
    { id: 'fit', label: 'Fit to window', icon: Maximize, run: a.fit },
    { id: 'tidy', label: 'Tidy up', icon: LayoutDashboard, run: a.tidy },
  ]
}

function ToolButton({ icon: Icon, tip, on, danger, disabled, onClick }: { icon: LucideIcon; tip: string; on?: boolean; danger?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`wfp-tool${on ? ' on' : ''}${danger ? ' danger' : ''}`} data-tip={tip} aria-label={tip} aria-pressed={on}
      disabled={disabled} onClick={onClick}>
      <Icon size={15} />
    </button>
  )
}

/** Floats above the selected step, the same size at any zoom. */
export function StepToolbar({ x, y, zoom, locked, detailsShown, settingsShown, actions }: {
  x: number; y: number; zoom: number; locked: boolean; detailsShown: boolean; settingsShown: boolean; actions: StepActions
}) {
  return (
    <div className="wfp-steptools" role="toolbar" aria-label="Step"
      style={{ transform: `translate(${x}px, ${y}px) scale(${1 / zoom}) translate(-50%, -100%)` }}
      onPointerDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
      <ToolButton icon={ListChecks} tip={detailsShown ? 'Hide the result' : 'Show the result'} on={detailsShown} onClick={actions.details} />
      <ToolButton icon={SlidersHorizontal} tip={settingsShown ? 'Hide the settings' : 'Show the settings'} on={settingsShown} onClick={actions.settings} />
      <ToolButton icon={CopyPlus} tip={`Duplicate  ${MOD}D`} onClick={actions.duplicate} />
      <span className="wfp-tools-sep" />
      <ToolButton icon={locked ? Lock : LockOpen} tip={locked ? 'Unlock' : 'Lock'} on={locked} onClick={actions.lock} />
      <ToolButton icon={Trash2} tip={locked ? 'Unlock it to delete' : 'Delete'} danger disabled={locked} onClick={actions.remove} />
    </div>
  )
}
