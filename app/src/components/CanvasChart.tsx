import type { CanvasChart as Chart } from '../lib/canvasStory'
import { TASK_COLORS } from '../lib/workflow'

/** Small inline charts. The legend keeps the original numbers and labels readable at any width. */
export function CanvasChart({ chart, color, compact }: { chart: Chart; color: string; compact?: boolean }) {
  const { title, values, labels, unit, type } = chart
  const mark = (value: number) => [value.toLocaleString(), unit].filter(Boolean).join(' ')
  const palette = [color, ...TASK_COLORS.filter((c) => c.toLowerCase() !== color.toLowerCase())]
  let plot
  if (type === 'progress') {
    const [done = 0, total = 100] = values
    plot = <><strong>{mark(done)} / {mark(total)}</strong><progress value={done} max={total} style={{ accentColor: color }} aria-label={title || labels[0] || 'Progress'} /></>
  } else if (type === 'pie') {
    const total = values.reduce((sum, value) => sum + value, 0)
    let fraction = 0
    plot = <svg viewBox="0 0 100 100" className="wf-donut" aria-hidden>
      <circle cx="50" cy="50" r="38" fill="none" stroke="var(--line-strong)" strokeWidth="13" />
      {total > 0 && values.map((value, i) => {
        if (!value) return null
        const start = fraction
        const part = value * 100 / total
        fraction += part
        return <circle key={i} cx="50" cy="50" r="38" fill="none" stroke={palette[i % palette.length]} strokeWidth="13"
          pathLength="100" strokeDasharray={part + ' ' + (100 - part)} strokeDashoffset={-start} transform="rotate(-90 50 50)" />
      })}
    </svg>
  } else {
    const max = Math.max(0, ...values)
    const min = Math.min(0, ...values)
    const y = (value: number) => 90 - (value - min) / (max - min || 1) * 80
    const slot = 300 / values.length
    const points = values.map((value, i) => ({ x: (i + 0.5) * slot, y: y(value) }))
    plot = <svg viewBox="0 0 300 100" className="wf-plot" aria-hidden>
      <line x1={0} x2={300} y1={y(0)} y2={y(0)} stroke="var(--line-strong)" />
      {type === 'line' ? <>
        <polyline fill="none" stroke={color} strokeWidth={2.5} strokeLinejoin="round" points={points.map((p) => p.x + ',' + p.y).join(' ')} />
        {points.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={3} fill={color} />)}
      </> : points.map((p, i) => {
        const w = Math.min(30, slot * 0.7)
        return <rect key={i} x={p.x - w / 2} y={Math.min(y(0), p.y)} width={w} height={Math.max(1, Math.abs(y(0) - p.y))} rx={3} fill={color} />
      })}
    </svg>
  }
  if (compact) return <span className="wf-chart compact" aria-hidden="true">{plot}</span>
  return <figure className="wf-chart">
    {title && <figcaption>{title}</figcaption>}
    {plot}
    {type !== 'progress' && <ul>{labels.map((label, i) => <li key={i}>
      {type === 'pie' && <i style={{ background: palette[i % palette.length] }} />}
      {label} <b>{mark(values[i]!)}</b>
    </li>)}</ul>}
  </figure>
}
