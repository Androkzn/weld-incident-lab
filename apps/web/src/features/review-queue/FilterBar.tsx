import { CheckScope, Finding, ReviewFilter, type FilterOptions } from '@weld/contracts'
import { useId, useState, type FormEvent } from 'react'
import { Icon } from '../../ui/Icon.tsx'
import { useTimeZone } from '../../ui/time-zone.ts'
import { PARAMETER_LABEL, REASON_LABEL, SCOPE_LABEL, STATUS_LABEL } from '../../ui/vocabulary.ts'
import { dayOf, endOfDay, startOfDay } from './dates.ts'
import styles from './FilterBar.module.css'
import type { QueueFilters } from './contract.ts'
import { CHECK_STATUSES, withFilter, withStatusToggled } from './filters.ts'

type Props = {
  filters: QueueFilters
  filterOptions: FilterOptions | undefined
  onFiltersChange: (next: QueueFilters) => void
}

type Choice = { value: string; label: string }

/** A select whose empty value means "do not filter". */
function SelectFilter(props: {
  label: string
  anyLabel: string
  value: string
  choices: Choice[]
  onChange: (value: string | undefined) => void
}) {
  const { label, anyLabel, value, choices, onChange } = props
  // A filter from the URL can arrive before its option does; the control must still show it is set.
  const missing = value !== '' && !choices.some((choice) => choice.value === value)
  return (
    <label className={`field ${styles.field}`}>
      {label}
      <select
        className={`select ${styles.control}`}
        value={value}
        onChange={(event) => onChange(event.target.value || undefined)}
      >
        <option value="">{anyLabel}</option>
        {missing && <option value={value}>Selected: {value}</option>}
        {choices.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
      </select>
    </label>
  )
}

function DateFilter(props: {
  label: string
  value: string | undefined
  edge: 'start' | 'end'
  onChange: (value: string | undefined) => void
}) {
  const timeZone = useTimeZone()
  function change(day: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return props.onChange(undefined)
    // A chosen day covers all of it: "from" is its first instant and "to" its last.
    return props.onChange(props.edge === 'start' ? startOfDay(day, timeZone) : endOfDay(day, timeZone))
  }
  return (
    <label className={`field ${styles.field}`}>
      {props.label}
      <input
        type="date"
        className={`input ${styles.control}`}
        value={props.value === undefined ? '' : dayOf(props.value, timeZone)}
        onChange={(event) => change(event.target.value)}
      />
    </label>
  )
}

/** Finds one weld or one job. It applies on Enter, not on every keystroke. */
function FindBox({ filters, onFiltersChange }: Pick<Props, 'filters' | 'onFiltersChange'>) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const box = event.currentTarget.elements.namedItem('find')
    const text = box instanceof HTMLInputElement ? box.value.trim() : ''
    // A lookup searches every weld: kept filters would hide a decided or in-window one.
    onFiltersChange(text ? { find: text } : withFilter(filters, 'find', undefined))
  }
  return (
    <form role="search" className={styles.find} onSubmit={submit}>
      <label className={`field ${styles.field}`}>
        Find weld or job number
        <input
          // Remounted when the applied value changes, so Clear filters also empties the box.
          key={filters.find ?? ''}
          type="search"
          name="find"
          maxLength={64}
          defaultValue={filters.find ?? ''}
          placeholder="Exact number, then Enter"
          className={`input ${styles.control}`}
        />
      </label>
    </form>
  )
}

const toId = (value: string | undefined): number | undefined =>
  value === undefined ? undefined : Number(value)

const FINDING_LABEL: Record<Finding, string> = { ...PARAMETER_LABEL, ...REASON_LABEL }
const labelOf = (findings: readonly Finding[]): string =>
  findings.map((finding) => FINDING_LABEL[finding]).join(' or ')

/** One finding, or the several that a pattern came with. */
function findingChoices(selected: readonly Finding[] | undefined): Choice[] {
  const single = Finding.options.map((finding) => ({ value: finding, label: FINDING_LABEL[finding] }))
  if (!selected || selected.length < 2) return single
  return [{ value: selected.join(','), label: labelOf(selected) }, ...single]
}

const NO_PROCEDURE = 'none'

/** One control for two filters that exclude each other: a procedure, or none at all. */
function withProcedure(filters: QueueFilters, value: string | undefined): QueueFilters {
  const unlinked = value === NO_PROCEDURE
  const next = withFilter(filters, 'procedureLinked', unlinked ? false : undefined)
  return withFilter(next, 'wpsId', unlinked ? undefined : toId(value))
}

export function FilterBar({ filters, filterOptions, onFiltersChange }: Props) {
  const panelId = useId()
  const moreSet = [
    filters.wpsId,
    filters.software,
    filters.wire,
    filters.finding,
    filters.procedureLinked,
    filters.scope,
    filters.from,
    filters.to,
    filters.hasVideo,
  ].some((v) => v !== undefined)
  // Null until the reader chooses; until then the panel follows whether it holds an active filter.
  const [chosenOpen, setChosenOpen] = useState<boolean | null>(null)
  const open = chosenOpen ?? moreSet
  const set = <Key extends keyof QueueFilters>(key: Key, value: QueueFilters[Key] | undefined) =>
    onFiltersChange(withFilter(filters, key, value))
  const cells = (filterOptions?.cells ?? []).map((cell) => ({
    value: String(cell.id),
    label: `${cell.name} (${cell.site})`,
  }))
  const procedures = (filterOptions?.procedures ?? []).map((wps) => ({
    value: String(wps.id),
    label: `${wps.code} rev ${wps.revision}`,
  }))
  return (
    <div className={`card ${styles.bar}`} role="group" aria-label="Filters">
      <div className={styles.row}>
        <FindBox filters={filters} onFiltersChange={onFiltersChange} />
        <fieldset className={styles.statuses}>
          <legend>Status</legend>
          {CHECK_STATUSES.map((status) => (
            <label key={status} className={styles.toggle}>
              <input
                type="checkbox"
                checked={filters.status?.includes(status) ?? false}
                onChange={(event) =>
                  onFiltersChange(withStatusToggled(filters, status, event.target.checked))
                }
              />
              <Icon name={status} size={14} />
              {STATUS_LABEL[status]}
            </label>
          ))}
        </fieldset>
        <SelectFilter
          label="Cell"
          anyLabel="All cells"
          value={String(filters.cellId ?? '')}
          choices={cells}
          onChange={(value) => set('cellId', toId(value))}
        />
        <SelectFilter
          label="Review state"
          anyLabel="All"
          value={filters.review ?? ''}
          choices={[
            { value: 'unreviewed', label: 'Unreviewed' },
            { value: 'reviewed', label: 'Reviewed' },
          ]}
          onChange={(value) => set('review', ReviewFilter.safeParse(value).data)}
        />
        <button
          type="button"
          className="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setChosenOpen(!open)}
        >
          <Icon name="filter" />
          More filters
        </button>
        <button type="button" className="button" onClick={() => onFiltersChange({})}>
          Clear filters
        </button>
      </div>
      <div id={panelId} className={styles.row} hidden={!open}>
        <SelectFilter
          label="Procedure"
          anyLabel="All procedures"
          value={filters.procedureLinked === false ? NO_PROCEDURE : String(filters.wpsId ?? '')}
          choices={[...procedures, { value: NO_PROCEDURE, label: 'No procedure linked' }]}
          onChange={(value) => onFiltersChange(withProcedure(filters, value))}
        />
        <SelectFilter
          label="Software version"
          anyLabel="All versions"
          value={filters.software ?? ''}
          choices={(filterOptions?.softwareVersions ?? []).map((version) => ({
            value: version,
            label: version,
          }))}
          onChange={(value) => set('software', value)}
        />
        <SelectFilter
          label="Wire batch"
          anyLabel="All batches"
          value={filters.wire ?? ''}
          choices={(filterOptions?.wireBatches ?? []).map((batch) => ({ value: batch, label: batch }))}
          onChange={(value) => set('wire', value)}
        />
        <SelectFilter
          label="Finding"
          anyLabel="Any"
          value={filters.finding?.join(',') ?? ''}
          choices={findingChoices(filters.finding)}
          onChange={(value) => set('finding', Finding.array().safeParse(value?.split(',')).data)}
        />
        <SelectFilter
          label="Check scope"
          anyLabel="Any"
          value={filters.scope ?? ''}
          choices={CheckScope.options.map((scope) => ({ value: scope, label: SCOPE_LABEL[scope] }))}
          onChange={(value) => set('scope', CheckScope.safeParse(value).data)}
        />
        <DateFilter label="From date" edge="start" value={filters.from} onChange={(v) => set('from', v)} />
        <DateFilter label="To date" edge="end" value={filters.to} onChange={(v) => set('to', v)} />
        <SelectFilter
          label="Has video"
          anyLabel="Any"
          value={String(filters.hasVideo ?? '')}
          choices={[
            { value: 'true', label: 'With clip' },
            { value: 'false', label: 'Without clip' },
          ]}
          onChange={(value) => set('hasVideo', value === undefined ? undefined : value === 'true')}
        />
      </div>
    </div>
  )
}
