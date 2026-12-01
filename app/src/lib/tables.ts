/** Tables for the in-app file viewer (PC and iPhone): CSV, TSV and Excel come from the hub as rows. */
import { extOf } from './files'

export interface Sheet {
  name: string
  rows: string[][]
  cut?: boolean
}

export const TABLE_EXT = /^(csv|tsv|xlsx)$/

export function isTable(name: string): boolean {
  return TABLE_EXT.test(extOf(name))
}

/** The same file URL, asking the hub for rows instead of the file. */
export function tableUrl(url: string): string {
  return `${url}${url.includes('?') ? '&' : '?'}as=table`
}

/** A small CSV/TSV reader (quotes, doubled quotes, line breaks inside quotes), for when the hub can't help. */
export function parseDelimited(text: string, tab = false, maxRows = 1000): Sheet {
  const firstLine = text.slice(0, text.indexOf('\n') >>> 0)
  const delim = tab ? '\t' : (firstLine.split(';').length > firstLine.split(',').length ? ';' : ',')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length && rows.length <= maxRows; i++) {
    const ch = text[i]!
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"' && cell === '') quoted = true
    else if (ch === delim) { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += ch
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  const cut = rows.length > maxRows
  const kept = rows.slice(0, maxRows).filter((r, i, all) => i < all.length - 1 || r.some((c) => c.trim()))
  const width = Math.max(0, ...kept.map((r) => r.length))
  return { name: 'Sheet 1', rows: kept.map((r) => [...r, ...Array(width - r.length).fill('')]), cut }
}

/** Rows for a table file: from the hub, or read here for a plain CSV/TSV when the hub is older or offline. */
export async function loadTable(url: string, name: string): Promise<Sheet[]> {
  const ext = extOf(name)
  try {
    const res = await fetch(tableUrl(url))
    const data = await res.json().catch(() => null) as { sheets?: Sheet[]; error?: string } | null
    if (res.ok && data?.sheets) return data.sheets
    if (ext === 'xlsx') throw new Error(data?.error || 'This Excel file could not be read.')
  } catch (e) {
    if (ext === 'xlsx') throw e
  }
  const res = await fetch(url)
  if (!res.ok) throw new Error('This file could not be loaded. It may have been moved or deleted.')
  return [parseDelimited(await res.text(), ext === 'tsv')]
}

/** Spreadsheet-style column names: A, B, … Z, AA. */
export function columnName(i: number): string {
  let s = ''
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}
