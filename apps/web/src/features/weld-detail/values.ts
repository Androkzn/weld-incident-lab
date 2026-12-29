import { PARAMETER_UNIT, type Parameter } from '@weld/contracts'

/** At most one decimal: 181 A, 8.4 m/min. */
export const formatNumber = (value: number): string => String(Math.round(value * 10) / 10)

export const formatValue = (value: number, parameter: Parameter): string =>
  `${formatNumber(value)} ${PARAMETER_UNIT[parameter]}`

export const formatRange = (min: number, max: number, parameter: Parameter): string => {
  const low = formatNumber(min)
  const high = formatNumber(max)
  return `${low === high ? low : `${low}–${high}`} ${PARAMETER_UNIT[parameter]}`
}
