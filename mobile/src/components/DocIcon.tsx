/**
 * Document icons in the look of Grok's file cards (grey page, colored band; pages get colored bars).
 * PC twin: app/src/components/DocIcon.tsx. Keep the shapes and colors the same in both.
 */
import Svg, { Path, Rect } from 'react-native-svg'
import { docIconKind, type DocIconKind } from '@shared/lib/files'

const BAND: Partial<Record<DocIconKind, string>> = {
  pdf: '#e5484d', zip: '#8e8e93', sheet: '#30a46c', doc: '#3e63dd', slides: '#f76b15', audio: '#8e4ec6', video: '#d6409f', code: '#5b5bd6',
}
const PAGE = 'M4 0h13.5L26 8.5V28a4 4 0 0 1-4 4H4a4 4 0 0 1-4-4V4a4 4 0 0 1 4-4z'
const BAND_PATH = 'M0 21.5h26V28a4 4 0 0 1-4 4H4a4 4 0 0 1-4-4z'

export function DocIcon({ name, mime, kind, size = 30 }: { name?: string; mime?: string; kind?: DocIconKind; size?: number }) {
  const k = kind ?? docIconKind(name ?? '', mime)
  const band = BAND[k]
  const plain = k === 'text' || k === 'file'
  return (
    <Svg width={(size * 26) / 32} height={size} viewBox="0 0 26 32" accessibilityElementsHidden importantForAccessibility="no">
      <Path d={PAGE} fill="#3d3d40" />
      {k === 'page' ? (
        <>
          <Rect x="5" y="6" width="11" height="2.6" rx="1.3" fill="#8e8e93" />
          <Rect x="5" y="11" width="7" height="2.6" rx="1.3" fill="#8e8e93" />
          <Rect x="5" y="22" width="3" height="5" rx="1" fill="#30a46c" />
          <Rect x="9.5" y="20" width="3" height="7" rx="1" fill="#f5a524" />
          <Rect x="14" y="18" width="3" height="9" rx="1" fill="#e5484d" />
          <Rect x="18.5" y="15.5" width="3" height="11.5" rx="1" fill="#3e8ef7" />
        </>
      ) : k === 'zip' ? (
        <>
          {[2, 5.5, 9, 12.5, 16].map((y, i) => <Rect key={y} x={i % 2 ? 12.5 : 9.5} y={y} width="3.5" height="2.4" rx="0.6" fill="#8e8e93" />)}
          <Path d={BAND_PATH} fill={band} />
          <Rect x="10" y="18" width="5" height="7" rx="1.4" fill="#c7c7cc" />
        </>
      ) : (
        <>
          <Rect x="5" y="7" width="8" height="2.6" rx="1.3" fill="#8e8e93" />
          <Rect x="5" y="12.2" width={plain ? 14 : 5} height="2.6" rx="1.3" fill="#8e8e93" />
          {!plain && <Rect x="12" y="11.4" width="9" height="5" rx="1.6" fill="#8e8e93" />}
          {plain && <Rect x="5" y="17.4" width="10" height="2.6" rx="1.3" fill="#8e8e93" />}
          {band && <Path d={BAND_PATH} fill={band} />}
        </>
      )}
    </Svg>
  )
}
