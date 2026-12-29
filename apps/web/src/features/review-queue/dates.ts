/*
 * Calendar days in the shop's time zone (AC0.2): a chosen or charted day has to start and end where
 * it does on the shop floor, whatever the viewer's clock says.
 */

const pad = (value: number, width = 2): string => String(value).padStart(width, '0')

/** What a clock in the zone shows at an instant, expressed as if it were UTC. */
function wallClock(instant: number, timeZone: string): Date {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(instant))
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? 0)
  const wall = new Date(0)
  wall.setUTCFullYear(part('year'), part('month') - 1, part('day'))
  wall.setUTCHours(part('hour'), part('minute'), part('second'), new Date(instant).getUTCMilliseconds())
  return wall
}

/** The calendar day ("2026-12-28") of an instant in the zone. */
export function dayOf(iso: string, timeZone: string): string {
  const instant = Date.parse(iso)
  if (Number.isNaN(instant)) return ''
  const wall = wallClock(instant, timeZone)
  // The year is padded because a half-typed year must survive the round trip through a date input.
  return `${pad(wall.getUTCFullYear(), 4)}-${pad(wall.getUTCMonth() + 1)}-${pad(wall.getUTCDate())}`
}

export function addDays(day: string, count: number): string {
  const date = new Date(`${day}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + count)
  return date.toISOString().slice(0, 10)
}

export function startOfDay(day: string, timeZone: string): string {
  const wanted = Date.parse(`${day}T00:00:00.000Z`)
  const offsetAt = (instant: number) => wallClock(instant, timeZone).getTime() - instant
  // The second pass corrects the offset when the clocks change between the guess and the answer.
  const guess = wanted - offsetAt(wanted)
  return new Date(wanted - offsetAt(guess)).toISOString()
}

export function endOfDay(day: string, timeZone: string): string {
  return new Date(Date.parse(startOfDay(addDays(day, 1), timeZone)) - 1).toISOString()
}
