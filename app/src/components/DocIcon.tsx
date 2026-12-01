import { docIconKind, type DocIconKind } from '../lib/files'

/**
 * Document icons in the look of Grok's file cards: a grey page with a colored band at the bottom (PDF red, ZIP
 * grey with a zipper, sheets green, documents blue, slides orange, audio purple, video pink) and a page icon with
 * colored bars for pages. Used by chat file cards and the Library, so a file looks the same in both.
 * iPhone twin: mobile/src/components/DocIcon.tsx (keep the shapes and colors the same).
 */
export const BAND: Partial<Record<DocIconKind, string>> = {
  pdf: '#e5484d', zip: '#8e8e93', sheet: '#30a46c', doc: '#3e63dd', slides: '#f76b15', audio: '#8e4ec6', video: '#d6409f', code: '#5b5bd6',
}
const PAGE = 'M4 0h13.5L26 8.5V28a4 4 0 0 1-4 4H4a4 4 0 0 1-4-4V4a4 4 0 0 1 4-4z'
const BAND_PATH = 'M0 21.5h26V28a4 4 0 0 1-4 4H4a4 4 0 0 1-4-4z'

export function DocIcon({ name, mime, kind, size = 30 }: { name?: string; mime?: string; kind?: DocIconKind; size?: number }) {
  const k = kind ?? docIconKind(name ?? '', mime)
  const band = BAND[k]
  return (
    <svg width={(size * 26) / 32} height={size} viewBox="0 0 26 32" aria-hidden="true" className={`doc-icon doc-icon-${k}`}>
      <path d={PAGE} fill="#3d3d40" />
      {k === 'page' ? (
        <>
          <rect x="5" y="6" width="11" height="2.6" rx="1.3" fill="#8e8e93" />
          <rect x="5" y="11" width="7" height="2.6" rx="1.3" fill="#8e8e93" />
          <rect x="5" y="22" width="3" height="5" rx="1" fill="#30a46c" />
          <rect x="9.5" y="20" width="3" height="7" rx="1" fill="#f5a524" />
          <rect x="14" y="18" width="3" height="9" rx="1" fill="#e5484d" />
          <rect x="18.5" y="15.5" width="3" height="11.5" rx="1" fill="#3e8ef7" />
        </>
      ) : k === 'zip' ? (
        <>
          {[2, 5.5, 9, 12.5, 16].map((y, i) => <rect key={y} x={i % 2 ? 12.5 : 9.5} y={y} width="3.5" height="2.4" rx="0.6" fill="#8e8e93" />)}
          <path d={BAND_PATH} fill={band} />
          <rect x="10" y="18" width="5" height="7" rx="1.4" fill="#c7c7cc" />
        </>
      ) : (
        <>
          <rect x="5" y="7" width="8" height="2.6" rx="1.3" fill="#8e8e93" />
          <rect x="5" y="12.2" width={k === 'text' || k === 'file' ? 14 : 5} height="2.6" rx="1.3" fill="#8e8e93" />
          {k !== 'text' && k !== 'file' && <rect x="12" y="11.4" width="9" height="5" rx="1.6" fill="#8e8e93" />}
          {(k === 'text' || k === 'file') && <rect x="5" y="17.4" width="10" height="2.6" rx="1.3" fill="#8e8e93" />}
          {band && <path d={BAND_PATH} fill={band} />}
        </>
      )}
    </svg>
  )
}
