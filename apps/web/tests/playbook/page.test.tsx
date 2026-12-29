import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw/http'
import { describe, expect, it } from 'vitest'
import { renderApp, seedSession, server, setUpMockApi } from '../shell/harness.tsx'

const api = setUpMockApi()

const CELL_OUT = 'One cell, out of window'
const edited = () =>
  api.requests.filter(({ method, url }) => method === 'POST' && url.endsWith('/v1/playbook'))

async function openPlaybook(role: 'qa' | 'manager' | 'auditor') {
  const user = userEvent.setup()
  seedSession(role)
  renderApp('/playbook')
  const cell = within(await screen.findByRole('region', { name: 'One cell' }))
  return { user, cell }
}

async function openForm(title: string) {
  const { user } = await openPlaybook('qa')
  await user.click(screen.getByRole('button', { name: `Edit: ${title}` }))
  return { user, form: within(screen.getByRole('form', { name: `Edit: ${title}` })) }
}

describe('the playbook page', () => {
  it('AC19.1 groups the texts by what is shared, and reads without placeholders', async () => {
    const { cell } = await openPlaybook('manager')
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toEqual([
      'One cell',
      'Software version',
      'Procedure',
      'Wire batch',
    ])
    expect(cell.getByText('The cell itself. Other cells do not show it.')).toBeVisible()
    expect(cell.getByText('Check the contact tip of this cell and its distance to the work.')).toBeVisible()
    expect(cell.getAllByText('Standard text').length).toBeGreaterThan(1)
    expect(screen.queryByText(/\{(name|signals)\}/)).not.toBeInTheDocument()
  })

  it('AC19.1 a wire batch has a text for welds out of window only, and no empty place for the other', async () => {
    await openPlaybook('manager')
    const wire = within(screen.getByRole('region', { name: 'Wire batch' }))
    expect(wire.getAllByRole('article')).toHaveLength(1)
    expect(wire.getByText('Out of window')).toBeVisible()
    expect(wire.queryByText('Not verifiable')).not.toBeInTheDocument()
    expect(wire.getByText('Set this batch aside on every cell until this is clear.')).toBeVisible()
  })

  it('AC19.2 the quality engineer edits the text for a wire batch', async () => {
    const { user, form } = await openForm('Wire batch, out of window')
    expect(form.getByRole('group', { name: 'Preview' })).toHaveTextContent('Set WB-7741 aside on every cell')
    const steps = form.getByRole('textbox', { name: 'Steps, one per line' })
    await user.clear(steps)
    await user.click(steps)
    await user.paste('Return {name}.')
    await user.click(form.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Return this batch.')).toBeVisible()
    expect(await edited()[0]?.json()).toMatchObject({ dimension: 'wire', steps: ['Return {name}.'] })
  })

  it.each(['manager', 'auditor'] as const)('AC19.2 the %s reads and does not edit', async (role) => {
    await openPlaybook(role)
    expect(screen.getByText('Only the quality engineer can edit these texts.')).toBeVisible()
    expect(screen.queryByRole('button', { name: /^Edit/ })).not.toBeInTheDocument()
  })

  it('AC19.3 tells the quality engineer who sees an edit, and for how long', async () => {
    await openPlaybook('qa')
    expect(screen.getByText(/only you see your edits, and they are removed overnight/)).toBeVisible()
  })

  it('AC19.2 the quality engineer edits an entry in its place', async () => {
    const { user, form } = await openForm(CELL_OUT)
    expect(form.getByRole('textbox', { name: 'Where to look first' })).toHaveFocus()
    expect(form.getByRole('button', { name: 'Save' })).toBeDisabled()

    const steps = form.getByRole('textbox', { name: 'Steps, one per line' })
    await user.clear(steps)
    await user.click(steps)
    await user.paste('Stop {name}.\n\n  Ask about {signals}.  ')
    expect(form.getByRole('group', { name: 'Preview' })).toHaveTextContent(
      'Stop C-01.Ask about current and voltage.',
    )
    await user.click(form.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Stop this cell.')).toBeVisible()
    expect(screen.getByText(/^Edited by Quality engineer, \d{4}-\d\d-\d\d$/)).toBeVisible()
    expect(screen.getByRole('button', { name: `Edit: ${CELL_OUT}` })).toHaveFocus()
    expect(await edited()[0]?.json()).toMatchObject({
      dimension: 'cell',
      status: 'out_of_window',
      finding: null,
      steps: ['Stop {name}.', 'Ask about {signals}.'],
    })
  })

  it('AC19.2 an entry for one finding has steps only', async () => {
    const { user, form } = await openForm(`${CELL_OUT}, current`)
    expect(form.getAllByRole('textbox')).toHaveLength(1)
    await user.type(form.getByRole('textbox'), ' Twice.')
    await user.click(form.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/distance to the work\. Twice\.$/)).toBeVisible()
    expect(await edited()[0]?.json()).toMatchObject({ finding: 'current', look: null, example: null })
  })

  it('AC19.2 says why a text cannot be saved', async () => {
    const { user, form } = await openForm(CELL_OUT)
    const steps = form.getByRole('textbox', { name: 'Steps, one per line' })
    const write = async (text: string) => {
      await user.clear(steps)
      if (text === '') return
      await user.click(steps)
      await user.paste(text)
    }
    await write('')
    expect(form.getByRole('status')).toHaveTextContent('Write at least one step.')
    await write('1\n2\n3\n4\n5\n6\n7')
    expect(form.getByRole('status')).toHaveTextContent('Use 6 steps at most. There are 7.')
    await write(`Short.\n${'x'.repeat(201)}`)
    expect(form.getByRole('status')).toHaveTextContent('Step 2 is longer than 200 characters.')
    expect(form.getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  it('AC19.2 cancelling changes nothing and gives the focus back', async () => {
    const { user, form } = await openForm(CELL_OUT)
    await user.type(form.getByRole('textbox', { name: 'Where to look first' }), ' More.')
    await user.click(form.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByText('The cell itself. Other cells do not show it.')).toBeVisible()
    expect(screen.getByRole('button', { name: `Edit: ${CELL_OUT}` })).toHaveFocus()
    expect(edited()).toHaveLength(0)
  })

  it('AC19.2 keeps what was written when saving fails', async () => {
    const busy = { error: { code: 'overloaded', message: 'The service is busy.', requestId: 'req-7' } }
    server.use(http.post('*/v1/playbook', () => HttpResponse.json(busy, { status: 503 })))
    const { user, form } = await openForm(CELL_OUT)
    const look = form.getByRole('textbox', { name: 'Where to look first' })
    await user.type(look, ' More.')
    await user.click(form.getByRole('button', { name: 'Save' }))
    expect(await form.findByRole('alert')).toHaveTextContent('The service is busy. (request req-7)')
    expect(look).toHaveValue('The cell itself. Other cells do not show it. More.')
    expect(form.getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('AC19.1 says when the playbook cannot be loaded, and tries again', async () => {
    server.use(http.get('*/v1/playbook', () => HttpResponse.json({}, { status: 500 }), { once: true }))
    const user = userEvent.setup()
    seedSession('auditor')
    renderApp('/playbook')
    await user.click(within(await screen.findByRole('alert')).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('region', { name: 'One cell' })).toBeVisible()
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })
})
