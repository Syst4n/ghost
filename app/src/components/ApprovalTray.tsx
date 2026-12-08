/**
 * "Needs your OK": every bot's action waiting for Owner (send, post, pay, buy, delete), on every screen of the PC and
 * web app. One tap answers: Approve lets it run this once, Deny stops it. "Always allow" lives in Approval rules.
 */
import { useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Check, ChevronDown, X } from 'lucide-react'
import { Avatar } from './Avatar'
import { useGroove } from '../lib/store'
import { useApprovals } from '../lib/approvalsLive'
import { approvalAge, approvalBadge, approvalHeadline, type PendingApproval } from '../lib/approvals'

const SHOWN = 3

export function ApprovalTray() {
  const list = useApprovals((s) => s.list)
  const reduce = useReducedMotion()
  const shown = list.slice(0, SHOWN)
  return (
    <div className="approval-tray" role="region" aria-label="Waiting for your OK">
      <AnimatePresence initial={false}>
        {shown.map((item) => (
          <motion.div key={item.id} layout={!reduce}
            initial={reduce ? { opacity: 0 } : { y: -16, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={reduce ? { opacity: 0 } : { x: 24, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}>
            <ApprovalCardView item={item} />
          </motion.div>
        ))}
      </AnimatePresence>
      {list.length > SHOWN && <div className="approval-more">{list.length - SHOWN} more waiting</div>}
    </div>
  )
}

function ApprovalCardView({ item }: { item: PendingApproval }) {
  const bot = useGroove((s) => s.bots.find((b) => b.profile === item.profile))
  const busy = useApprovals((s) => s.busy[item.id])
  const decide = useApprovals((s) => s.decide)
  const [open, setOpen] = useState(false)
  const name = bot?.name ?? item.profile
  return (
    <div className={`approval-card kind-${item.kind}`} role="alertdialog" aria-label={approvalHeadline(name, item)}>
      <div className="approval-top">
        <button className="approval-bot" onClick={() => void useGroove.getState().openBot(item.profile)} aria-label={`Open ${name}`}>
          {bot ? <Avatar bot={bot} size={34} rest /> : <span className="approval-dot" />}
        </button>
        <div className="approval-text">
          <div className="approval-meta">
            <span className="approval-badge">{approvalBadge(item.kind)}</span>
            <span>Needs your OK · {approvalAge(item.ts)}</span>
          </div>
          <div className="approval-headline">{approvalHeadline(name, item)}</div>
          {item.rule && <div className="approval-rule">Your rule: “{item.rule}”</div>}
        </div>
      </div>
      {item.detail && (
        <>
          <button className={`approval-more-btn${open ? ' open' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open}>
            <ChevronDown size={14} /> {open ? 'Hide the exact step' : 'Show the exact step'}
          </button>
          {open && <pre className="approval-detail selectable">{item.detail}</pre>}
        </>
      )}
      <div className="approval-actions">
        <button className="approval-btn deny" disabled={Boolean(busy)} onClick={() => void decide(item.id, 'deny')}>
          <X size={15} /> {busy === 'deny' ? 'Denying…' : 'Deny'}
        </button>
        <button className="approval-btn approve" disabled={Boolean(busy)} onClick={() => void decide(item.id, 'once')}>
          <Check size={15} /> {busy === 'once' ? 'Approving…' : 'Approve'}
        </button>
      </div>
    </div>
  )
}
