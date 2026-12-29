// From cold to hot: black, violet, magenta, orange, yellow, white.
const RED = '0 0.16 0.62 0.94 1 1'
const GREEN = '0 0.04 0.07 0.36 0.76 0.98'
const BLUE = '0.08 0.45 0.55 0.13 0.16 0.9'

/** The value for the CSS property `filter` once `InfraredFilter` is on the page. */
export const INFRARED = 'url(#infrared)'

/**
 * False colours for the monochrome weld-pool clip: the brighter a spot, the hotter its colour. It makes the
 * shape of the pool easier to see and measures no temperature.
 */
export function InfraredFilter() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
      <filter id="infrared" colorInterpolationFilters="sRGB">
        <feColorMatrix type="saturate" values="0" />
        <feComponentTransfer>
          <feFuncR type="table" tableValues={RED} />
          <feFuncG type="table" tableValues={GREEN} />
          <feFuncB type="table" tableValues={BLUE} />
        </feComponentTransfer>
      </filter>
    </svg>
  )
}
