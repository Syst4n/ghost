/**
 * A small Markdown renderer for chat replies, drawn with native Text and View. It covers what bots
 * write: paragraphs, bold, italic, inline code, code blocks, headings, lists, quotes, tables and links.
 */
import { memo, useMemo, type ReactNode } from 'react'
import { Linking, ScrollView, StyleSheet, Text, useWindowDimensions, View, type StyleProp, type TextStyle } from 'react-native'
import { router } from 'expo-router'
import { handleTarget, linkBotNames, linkBotTags, linkHandles, splitBotTags, type Network } from '@shared/lib/mentions'
import { SideScroll } from './SideScroll'
import Svg, { Circle, Defs, RadialGradient, Rect, Stop } from 'react-native-svg'
import { openLink, SiteIcon } from './Links'
import { Avatar } from './Avatar'
import type { Bot } from '@shared/types'
import { useGroove } from '../lib/store'
import { FADE_STEPS } from '../lib/streamText'
import { darken, font, size, useColors, themedStyles } from '../theme'

type Block =
  | { t: 'p'; text: string }
  | { t: 'h'; level: number; text: string }
  | { t: 'code'; lang: string; text: string }
  | { t: 'list'; ordered: boolean; items: string[]; start: number }
  | { t: 'quote'; text: string }
  | { t: 'table'; head: string[]; rows: string[][] }
  | { t: 'hr' }

const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())

function parse(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n')
  const out: Block[] = []
  let para: string[] = []
  const flush = () => {
    if (para.length) out.push({ t: 'p', text: para.join('\n') })
    para = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const fence = /^\s*```(\w*)/.exec(line)
    if (fence) {
      flush()
      const body: string[] = []
      while (++i < lines.length && !/^\s*```/.test(lines[i]!)) body.push(lines[i]!)
      out.push({ t: 'code', lang: fence[1] ?? '', text: body.join('\n') })
      continue
    }
    if (!line.trim()) {
      flush()
      continue
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line)
    if (h) {
      flush()
      out.push({ t: 'h', level: h[1]!.length, text: h[2]! })
      continue
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush()
      out.push({ t: 'hr' })
      continue
    }
    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? '')) {
      flush()
      const head = cells(line)
      const rows: string[][] = []
      i++
      while (i + 1 < lines.length && /^\s*\|.*\|\s*$/.test(lines[i + 1]!)) rows.push(cells(lines[++i]!))
      out.push({ t: 'table', head, rows })
      continue
    }
    const li = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(line)
    if (li) {
      flush()
      const ordered = /\d/.test(li[1]!)
      const items = [li[2]!]
      const start = ordered ? parseInt(li[1]!, 10) : 1
      while (i + 1 < lines.length) {
        const next = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i + 1]!)
        if (next && /\d/.test(next[1]!) === ordered) {
          items.push(next[2]!)
          i++
        } else if (lines[i + 1]!.trim() && /^\s{2,}/.test(lines[i + 1]!)) {
          items[items.length - 1] += `\n${lines[++i]!.trim()}`
        } else break
      }
      out.push({ t: 'list', ordered, items, start })
      continue
    }
    if (/^\s*>/.test(line)) {
      flush()
      const body = [line.replace(/^\s*>\s?/, '')]
      while (i + 1 < lines.length && /^\s*>/.test(lines[i + 1]!)) body.push(lines[++i]!.replace(/^\s*>\s?/, ''))
      out.push({ t: 'quote', text: body.join('\n') })
      continue
    }
    para.push(line)
  }
  flush()
  return out
}

/** A bot tag: the name in the bot's color; tap opens its chat. */
function BotTag({ profile, label, size, tint }: { profile: string; label: string; size?: number; tint?: string }) {
  const colors = useColors()
  const s = useStyles()
  const bot = useGroove((st) => st.bots.find((b) => b.profile === profile))
  const lum = (hex: string) => { const n = parseInt(hex.replace('#', ''), 16); return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) }
  const color = tint ?? (bot?.color && /^#[0-9a-f]{6}$/i.test(bot.color) ? (colors.scheme === 'light' ? darken(bot.color, 0.42) : lum(bot.color) >= 90 ? bot.color : colors.text) : colors.text)
  return (
    <Text style={[s.bold, { color }]} accessibilityRole="link" accessibilityLabel={`Open ${bot?.name ?? label.replace(/^@/, '')}`}
      onPress={() => { useGroove.getState().openChat(profile); router.push({ pathname: '/chat/[profile]', params: { profile } }) }}>
      {/* The bot's icon, then its name in its color, inside the sentence, as in Grok. Icon and name are one
          unbreakable piece, so they never land on different lines, with the icon centred on the name (2026-11-21). */}
      {bot ? (
        <View style={[s.tagChip, size ? { transform: [{ translateY: Math.round(size * 0.22) }] } : null]}>
          <Avatar bot={bot} size={size ? size - 1 : 15} />
          <Text style={[s.p, s.bold, { color }, size ? { fontSize: size, lineHeight: size + 4 } : null]}>{bot.name}</Text>
        </View>
      ) : label.replace(/^@/, '')}
    </Text>
  )
}

/** A bot's name written plainly in a reply ("Forge" in a table): its logo, then the name in the words' own colour and
 *  weight. Tap opens its chat. */
function BotName({ profile, label }: { profile: string; label: string }) {
  const s = useStyles()
  const bot = useGroove((st) => st.bots.find((b) => b.profile === profile))
  if (!bot) return <Text>{label}</Text>
  return (
    <Text accessibilityRole="link" accessibilityLabel={`${label}, open chat`}
      onPress={() => { useGroove.getState().openChat(profile); router.push({ pathname: '/chat/[profile]', params: { profile } }) }}>
      <View style={s.nameLogo}><Avatar bot={bot} size={15} /></View>{'\u2009'}{label}
    </Text>
  )
}

/** Column widths for a table: each column as wide as its longest cell needs, within limits, so short columns stay
 *  narrow and long ones wrap instead of running off. */
function columnWidths(rows: string[][]): number[] {
  const n = Math.max(...rows.map((r) => r.length))
  return Array.from({ length: n }, (_, c) => {
    const longest = Math.max(...rows.map((r) => plainCell(r[c] ?? '').length), 1)
    return Math.round(Math.min(220, Math.max(84, longest * 8.4 + 24)))
  })
}
const plainCell = (cell: string) => cell.replace(/\[([^\]]+)\]\(botname:[^)]+\)/g, '\u2003$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*\*|__|`/g, '')

/** The network's mark next to a handle (Instagram in its gradient), as on the PC. */
function SocialGlyph({ net, size = 15 }: { net: Network; size?: number }) {
  if (net === 'ig') {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <Defs>
          <RadialGradient id="ig" cx="30%" cy="107%" r="120%">
            <Stop offset="0" stopColor="#fdf497" /><Stop offset="0.1" stopColor="#fdf497" /><Stop offset="0.5" stopColor="#fd5949" />
            <Stop offset="0.68" stopColor="#d6249f" /><Stop offset="1" stopColor="#285AEB" />
          </RadialGradient>
        </Defs>
        <Rect width="24" height="24" rx="6.5" fill="url(#ig)" />
        <Rect x="5" y="5" width="14" height="14" rx="4.2" fill="none" stroke="#fff" strokeWidth="1.9" />
        <Circle cx="12" cy="12" r="3.3" fill="none" stroke="#fff" strokeWidth="1.9" />
        <Circle cx="16.4" cy="7.6" r="1.1" fill="#fff" />
      </Svg>
    )
  }
  const mark = { x: '𝕏', tt: '♪', yt: '▶' }[net]
  const bg = { x: '#000', tt: '#000', yt: '#ff0033' }[net]
  return (
    <View style={{ width: size, height: size, borderRadius: 4, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#fff', fontSize: size * 0.62, fontWeight: '700' }}>{mark}</Text>
    </View>
  )
}

function InlineLink({ href, label, color }: { href: string; label: string; color: string }) {
  const colors = useColors()
  const s = useStyles()
  if (href.startsWith('bot:')) return <BotTag profile={href.slice(4)} label={label} />
  if (href.startsWith('botname:')) return <BotName profile={href.slice(8)} label={label} />
  const handle = handleTarget(href)
  if (handle) {
    return (
      <Text style={s.bold} onPress={() => openLink(handle.url)} accessibilityRole="link" accessibilityLabel={`@${handle.handle}, open profile`}>
        <SocialGlyph net={handle.net} />{'\u2009'}@{handle.handle}
      </Text>
    )
  }
  // An email address: blue, no logo. Tap starts a new mail.
  if (/^mailto:/i.test(href)) {
    return <Text style={[s.email, { color: colors.email }]} onPress={() => Linking.openURL(href).catch(() => {})} accessibilityRole="link">{label}</Text>
  }
  // A link inside a sentence, as in Grok: the site's logo, then the text in the normal text color
  // with a grey line right below it.
  return (
    <Text onPress={() => openLink(href)} accessibilityRole="link">
      <View style={s.linkIcon}><SiteIcon href={href} size={15} color={colors.text2} /></View>{'\u2009'}<Text style={s.link}>{label}</Text>
    </Text>
  )
}

const EMAIL = /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/

const INLINE = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\[[^\]]+\]\([^)\s]+\)|https?:\/\/[^\s)<>]+|(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?![\w-])|(?<![\w*])\*[^*\s][^*]*\*(?!\w)|(?<!\w)_[^_\s][^_]*_(?!\w)|@[a-z][\w-]*)/gi

function inline(s: ReturnType<typeof useStyles>, text: string, keyBase: string, linkColor: string): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  let n = 0
  for (const m of text.matchAll(INLINE)) {
    const token = m[0]
    const at = m.index ?? 0
    if (at > last) out.push(text.slice(last, at))
    const key = `${keyBase}-${n++}`
    if (token.startsWith('**') || token.startsWith('__')) {
      out.push(<Text key={key} style={s.bold}>{inline(s, token.slice(2, -2), key, linkColor)}</Text>)
    } else if (token.startsWith('`')) {
      out.push(<Text key={key} style={s.inlineCode}>{token.slice(1, -1)}</Text>)
    } else if (token.startsWith('[')) {
      const lm = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token)!
      out.push(<InlineLink key={key} href={lm[2]!} label={lm[1]!} color={linkColor} />)
    } else if (/^https?:/.test(token)) {
      out.push(<InlineLink key={key} href={token} label={token} color={linkColor} />)
    } else if (EMAIL.test(token)) {
      out.push(<InlineLink key={key} href={`mailto:${token}`} label={token} color={linkColor} />)
    } else if (token.startsWith('@')) {
      out.push(<Text key={key} style={s.bold}>{token}</Text>)
    } else {
      out.push(<Text key={key} style={s.italic}>{token.slice(1, -1)}</Text>)
    }
    last = at + token.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

/** The newest words of an answer being written, each piece a step fainter (lib/streamText). Only plain words at the end
 *  fade; a link or a bold word shows whole. `tail`: how many letters each piece has, oldest first. */
function fadeTail(nodes: ReactNode[], tail: number[], color: string): ReactNode[] {
  const last = nodes[nodes.length - 1]
  if (typeof last !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) return nodes
  const out: ReactNode[] = []
  let end = last.length
  for (let i = tail.length - 1; i >= 0 && end > 0; i--) {
    const from = Math.max(0, end - tail[i]!)
    if (from < end) {
      const alpha = Math.round(FADE_STEPS[FADE_STEPS.length - tail.length + i]! * 255).toString(16).padStart(2, '0')
      out.unshift(<Text key={`fade${i}`} style={{ color: color + alpha }}>{last.slice(from, end)}</Text>)
    }
    end = from
  }
  return [...nodes.slice(0, -1), last.slice(0, end), ...out]
}

/** An explicit "@bot" (its name or profile id, exact) becomes `[@bot](bot:profile)`, drawn as a tag (icon + name in the bot's colour).
 *  Plain words never do: "Ghost Bot" is the app, "@Ghost" is the bot. */
function tagBots(text: string, bots: Bot[]): string {
  return linkBotTags(text, bots)
}

/** Your own message: plain text, with each "@bot" drawn as the bot's tag. */
/** Your own message. `color` is the text color that reads on the bubble: a black bubble needs white (KHA-159). */
export function MineText({ text, style, color }: { text: string; style?: StyleProp<TextStyle>; color?: string }) {
  const colors = useColors()
  const bots = useGroove((st) => st.bots)
  const parts = useMemo(() => splitBotTags(text, bots), [text, bots])
  return (
    <Text style={[style, color ? { color } : null]}>
      {parts.map((p, i) => typeof p === 'string' ? p : <BotTag key={i} profile={p.profile} label={p.label} tint={color ?? colors.text} />)}
    </Text>
  )
}

export const Markdown = memo(function Markdown({ text, color: foreground, linkColor: link, selectable = true, tail }: {
  text: string; color?: string; linkColor?: string; selectable?: boolean; tail?: number[]
}) {
  const colors = useColors()
  const s = useStyles()
  const color = foreground ?? colors.text
  const linkColor = link ?? colors.link
  const bots = useGroove((st) => st.bots)
  const blocks = useMemo(() => {
    return parse(linkHandles(linkBotNames(tagBots(text, bots), bots)))
  }, [text, bots])
  return (
    <View style={s.root}>
      {blocks.map((b, i) => {
        const k = `b${i}`
        const words = (nodes: ReactNode[], atEnd = true) => (tail?.length && atEnd && i === blocks.length - 1 ? fadeTail(nodes, tail, color) : nodes)
        switch (b.t) {
          case 'p':
            return <Text key={k} style={[s.p, { color }]} selectable={selectable}>{words(inline(s, b.text, k, linkColor))}</Text>
          case 'h':
            return <Text key={k} style={[s.p, s.h, b.level <= 2 && s.h1, { color }]}>{words(inline(s, b.text, k, linkColor))}</Text>
          case 'code':
            return (
              <ScrollView key={k} horizontal style={s.code} contentContainerStyle={s.codeInner} showsHorizontalScrollIndicator={false}>
                <Text style={s.codeText} selectable={selectable}>{b.text}</Text>
              </ScrollView>
            )
          case 'list':
            return (
              <View key={k} style={s.list}>
                {b.items.map((item, j) => (
                  <View key={j} style={s.li}>
                    <Text style={[s.p, s.bullet, { color: colors.text2 }]}>{b.ordered ? `${b.start + j}.` : '•'}</Text>
                    <Text style={[s.p, s.liText, { color }]} selectable={selectable}>{words(inline(s, item, `${k}-${j}`, linkColor), j === b.items.length - 1)}</Text>
                  </View>
                ))}
              </View>
            )
          case 'quote':
            return (
              <View key={k} style={s.quote}>
                <Text style={[s.p, { color: colors.text2 }]}>{inline(s, b.text, k, linkColor)}</Text>
              </View>
            )
          case 'table':
            return (
              <Table key={k} head={b.head} rows={b.rows} render={(cell, r, c) => (
                <Text style={[s.td, r === 0 && s.bold, { color }]}>{inline(s, cell, `${k}-${r}-${c}`, linkColor)}</Text>
              )} />
            )
          case 'hr':
            return <View key={k} style={s.hr} />
        }
      })}
    </View>
  )
})

/** A table that scrolls sideways when it is wider than the message (it was cut off at the bubble's edge). */
function Table({ head, rows, render }: { head: string[]; rows: string[][]; render: (cell: string, r: number, c: number) => ReactNode }) {
  const s = useStyles()
  const all = useMemo(() => [head, ...rows], [head, rows])
  const widths = useMemo(() => columnWidths(all), [all])
  // Never wider than a reply bubble (the list's sides, the bubble's 86% and its 16 pt padding), so a wide
  // table scrolls inside the bubble instead of stretching it past the screen.
  const { width: screen } = useWindowDimensions()
  const most = Math.round((screen - (size.edge + 4) * 2) * 0.86) - 34
  return (
    <SideScroll bar style={[s.table, { maxWidth: most }]}>
      <View>
        {all.map((row, r) => (
          <View key={r} style={[s.tr, r === 0 && s.th]}>
            {widths.map((w, c) => <View key={c} style={{ width: w }}>{render(row[c] ?? '', r, c)}</View>)}
          </View>
        ))}
      </View>
    </SideScroll>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  // Room to breathe, measured from ChatGPT's iPhone app (KHA-155): lines 27 apart, 14 between parts.
  root: { gap: 14 },
  p: { fontFamily: font.text, fontSize: 17, lineHeight: 27, color: colors.text },
  h: { fontFamily: font.semibold, fontWeight: '600' },
  h1: { fontSize: 19, lineHeight: 26 },
  bold: { fontFamily: font.semibold, fontWeight: '600' },
  tagIcon: { width: 15, height: 15, transform: [{ translateY: -1 }] },
  // An inline piece sits with its bottom on the line's baseline; nudged down so its name lines up with the words around it.
  tagChip: { flexDirection: 'row', alignItems: 'center', gap: 3, transform: [{ translateY: 5 }] },
  italic: { fontFamily: font.italic, fontStyle: 'italic' },
  link: { textDecorationLine: 'underline', textDecorationColor: colors.text3, textDecorationStyle: 'solid' },
  linkIcon: { width: 15, height: 15, transform: [{ translateY: 2 }] },
  email: { textDecorationLine: 'none' },
  inlineCode: { fontFamily: font.mono, fontSize: 14, color: colors.code, backgroundColor: colors.subtle },
  code: { backgroundColor: colors.codeBg, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lineStrong },
  codeInner: { padding: 12 },
  codeText: { fontFamily: font.mono, fontSize: 13, lineHeight: 19, color: colors.code },
  list: { gap: 4 },
  li: { flexDirection: 'row', gap: 11 },
  bullet: { minWidth: 16, textAlign: 'right', flexShrink: 0 },
  // flexShrink, not flex: 1. With flex: 1 the bubble measures the line at one width and draws it at another,
  // so the last lines of a list reply fell below the bubble.
  liText: { flexShrink: 1 },
  quote: { borderLeftWidth: 3, borderLeftColor: colors.lineStrong, paddingLeft: 10 },
  table: { borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lineStrong },
  tr: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.lineStrong },
  th: { borderTopWidth: 0, backgroundColor: colors.subtle },
  td: { paddingHorizontal: 10, paddingVertical: 7, fontFamily: font.text, fontSize: 15, lineHeight: 20 },
  nameLogo: { width: 15, height: 15, transform: [{ translateY: 2 }] },
  hr: { height: StyleSheet.hairlineWidth, backgroundColor: colors.lineStrong, marginVertical: 4 },
}))
