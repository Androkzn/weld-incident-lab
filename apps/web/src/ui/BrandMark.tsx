/** The product mark: a process signal that leaves its line and comes back, drawn as a W. */
export function BrandMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="9" fill="#1684f0" />
      <path d="M0 9a9 9 0 0 1 9-9h14a9 9 0 0 1 9 9v5c-10 5-22 5-32 0z" fill="#ffffff" opacity="0.14" />
      <path
        d="M4 12h5l3.6 9.5L16 14l3.4 7.5L23 12h5"
        fill="none"
        stroke="#ffffff"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
