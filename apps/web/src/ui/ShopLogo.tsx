import harbour from '../assets/shops/harbour.svg'
import northline from '../assets/shops/northline.svg'

const LOGOS: Record<string, string> = { northline, harbour }

/** The logo of a shop, or its first letter. Decorative: the name of the shop always stands next to it. */
export function ShopLogo({ shop, size = 40 }: { shop: string; size?: number }) {
  const logo = LOGOS[shop]
  if (logo) return <img src={logo} alt="" width={size} height={size} style={{ flex: 'none' }} />
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" style={{ flex: 'none' }} aria-hidden="true">
      <rect width="48" height="48" rx="13.5" fill="#597086" />
      <text x="24" y="33" fill="#ffffff" fontSize="26" fontWeight="700" textAnchor="middle">
        {shop.charAt(0).toUpperCase()}
      </text>
    </svg>
  )
}
