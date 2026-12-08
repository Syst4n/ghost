/**
 * A small graph a bot draws on the Canvas (a ```canvas block with chart: bar | line | pie | progress, see
 * app/src/lib/canvasStory.ts). Plain SVG in the task's colour, so it reads on the black Canvas and in a tile.
 */
import { StyleSheet, Text, View } from 'react-native'
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg'
import type { CanvasChart as Chart } from '@shared/lib/canvasStory'
import { TASK_COLORS } from '@shared/lib/workflow'
import { useColors } from '../theme'

const fmt = (n: number, unit?: string) => {
  const abs = Math.abs(n)
  const text = abs >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : abs >= 1e4 ? `${Math.round(n / 1e3)}k` : abs >= 1000 ? `${(n / 1e3).toFixed(1)}k` : Number.isInteger(n) ? String(n) : n.toFixed(1)
  return unit ? (/^[$€£]$/.test(unit) ? `${unit}${text}` : unit === '%' ? `${text}%` : `${text} ${unit}`) : text
}

/** The task's colour first, then the rest of the palette (pie slices). */
const slices = (color: string) => [color, ...TASK_COLORS.filter((c) => c.toLowerCase() !== color.toLowerCase())]

export function CanvasChart({ chart, color, width, height, compact = false }: { chart: Chart; color: string; width: number; height: number; compact?: boolean }) {
  const colors = useColors()
  const label = { color: colors.text3, fontSize: compact ? 10 : 11 }
  const titleH = chart.title && !compact ? 20 : 0
  const h = height - titleH

  let body: React.ReactNode = null
  if (chart.type === 'progress') {
    const [done, total] = [chart.values[0] ?? 0, chart.values[1] ?? 100]
    const f = Math.max(0, Math.min(1, done / Math.max(1, total)))
    const text = total === 100 && !chart.unit ? `${Math.round(f * 100)}%` : `${fmt(done, chart.unit)} of ${fmt(total, chart.unit)}`
    body = (
      <View style={{ height: h, justifyContent: 'center', gap: 8 }}>
        <View style={s.progressRow}>
          <Text style={[s.big, { color: colors.text, fontSize: compact ? 18 : 24 }]}>{text}</Text>
          {!!chart.labels[0] && <Text style={label} numberOfLines={1}>{chart.labels[0]}</Text>}
        </View>
        <View style={[s.track, { backgroundColor: 'rgba(255,255,255,0.08)' }]}>
          <View style={[s.fill, { width: `${Math.max(3, f * 100)}%`, backgroundColor: color }]} />
        </View>
      </View>
    )
  } else if (chart.type === 'pie') {
    const total = chart.values.reduce((a, b) => a + b, 0) || 1
    const size = Math.min(h, compact ? h : width * 0.42)
    const r = size / 2 - 7
    const c = 2 * Math.PI * r
    const pal = slices(color)
    let at = 0
    body = (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, height: h }}>
        <Svg width={size} height={size}>
          <Circle cx={size / 2} cy={size / 2} r={r} stroke="rgba(255,255,255,0.08)" strokeWidth={12} fill="none" />
          {chart.values.map((v, i) => {
            const part = (v / total) * c
            const el = (
              <Circle key={i} cx={size / 2} cy={size / 2} r={r} stroke={pal[i % pal.length]} strokeWidth={12} fill="none"
                strokeDasharray={`${Math.max(0, part - (chart.values.length > 1 ? 2 : 0))} ${c}`} strokeDashoffset={-at} rotation={-90} origin={`${size / 2}, ${size / 2}`} />
            )
            at += part
            return el
          })}
        </Svg>
        {!compact && (
          <View style={{ flex: 1, gap: 4 }}>
            {chart.labels.slice(0, 6).map((l, i) => (
              <View key={i} style={s.legendRow}>
                <View style={[s.swatch, { backgroundColor: pal[i % pal.length] }]} />
                <Text style={[label, { flex: 1 }]} numberOfLines={1}>{l}</Text>
                <Text style={[label, { color: colors.text2 }]}>{Math.round(((chart.values[i] ?? 0) / total) * 100)}%</Text>
              </View>
            ))}
          </View>
        )}
      </View>
    )
  } else {
    const showLabels = !compact
    const plotH = h - (showLabels ? 18 : 0) - (compact ? 0 : 14)
    const top = compact ? 2 : 14
    const max = Math.max(...chart.values, 0)
    const min = Math.min(...chart.values, 0)
    const span = max - min || 1
    const yOf = (v: number) => top + plotH - ((v - min) / span) * plotH
    const n = chart.values.length
    if (chart.type === 'bar') {
      const slot = width / n
      const bw = Math.max(4, Math.min(34, slot * 0.58))
      body = (
        <View>
          <Svg width={width} height={top + plotH}>
            {min < 0 && <Line x1={0} x2={width} y1={yOf(0)} y2={yOf(0)} stroke="rgba(255,255,255,0.15)" strokeWidth={1} />}
            {chart.values.map((v, i) => {
              const x = slot * i + (slot - bw) / 2
              const y0 = yOf(Math.max(0, v))
              const y1 = yOf(Math.min(0, v))
              return <Rect key={i} x={x} y={y0} width={bw} height={Math.max(2, y1 - y0)} rx={Math.min(6, bw / 2)} fill={color} opacity={0.55 + 0.45 * ((v - min) / span)} />
            })}
          </Svg>
          {!compact && (
            <View style={[StyleSheet.absoluteFill, { flexDirection: 'row' }]} pointerEvents="none">
              {chart.values.map((v, i) => (
                <Text key={i} style={[label, { width: slot, textAlign: 'center', position: 'absolute', left: slot * i, top: Math.max(0, yOf(Math.max(0, v)) - 15), color: colors.text2 }]} numberOfLines={1}>{fmt(v, chart.unit)}</Text>
              ))}
            </View>
          )}
          {showLabels && (
            <View style={{ flexDirection: 'row', marginTop: 4 }}>
              {chart.labels.map((l, i) => <Text key={i} style={[label, { width: slot, textAlign: 'center' }]} numberOfLines={1}>{l}</Text>)}
            </View>
          )}
        </View>
      )
    } else {
      const pad = 6
      const xOf = (i: number) => (n === 1 ? width / 2 : pad + (i / (n - 1)) * (width - pad * 2))
      const pts = chart.values.map((v, i) => [xOf(i), yOf(v)] as const)
      const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')
      const area = `${d} L${xOf(n - 1).toFixed(1)} ${(top + plotH).toFixed(1)} L${xOf(0).toFixed(1)} ${(top + plotH).toFixed(1)} Z`
      const last = pts[pts.length - 1]!
      body = (
        <View>
          <Svg width={width} height={top + plotH}>
            <Path d={area} fill={color} opacity={0.12} />
            <Path d={d} stroke={color} strokeWidth={2.5} fill="none" strokeLinejoin="round" strokeLinecap="round" />
            <Circle cx={last[0]} cy={last[1]} r={4} fill={color} />
          </Svg>
          {!compact && (
            <Text style={[label, { position: 'absolute', right: 0, top: 0, color: colors.text2 }]}>{fmt(chart.values[n - 1] ?? 0, chart.unit)}</Text>
          )}
          {showLabels && (
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
              <Text style={label} numberOfLines={1}>{chart.labels[0]}</Text>
              {n > 2 && <Text style={label} numberOfLines={1}>{chart.labels[Math.floor((n - 1) / 2)]}</Text>}
              {n > 1 && <Text style={label} numberOfLines={1}>{chart.labels[n - 1]}</Text>}
            </View>
          )}
        </View>
      )
    }
  }
  return (
    <View style={{ width, height }}>
      {!!titleH && <Text style={[s.title, { color: colors.text2 }]} numberOfLines={1}>{chart.title}</Text>}
      {body}
    </View>
  )
}

/** How tall a chart is drawn under a running task or in the task page. */
export const CHART_H = 132

const s = StyleSheet.create({
  title: { fontSize: 12, fontWeight: '600', height: 20 },
  progressRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  big: { fontWeight: '700' },
  track: { height: 8, borderRadius: 4, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  legendRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 8, height: 8, borderRadius: 4 },
})
