/** A provider's or model maker's brand mark, at the size of an icon. Falls back to a plain cloud or chip. */
import { memo } from 'react'
import { Cloud, Cpu } from 'lucide-react'
import { LOGOS } from '../../lib/providerLogoData'

export const ProviderLogo = memo(function ProviderLogo({ brand, size = 14, local = false }: { brand?: string; size?: number; local?: boolean }) {
  const svg = brand ? LOGOS[brand] : undefined
  if (!svg) return local ? <Cpu size={size} className="wfp-logo fallback" aria-hidden /> : <Cloud size={size} className="wfp-logo fallback" aria-hidden />
  // Our own static marks (providerLogoData.ts), never text from outside the app.
  return <span className="wfp-logo" style={{ width: size, height: size }} aria-hidden dangerouslySetInnerHTML={{ __html: svg }} />
})
