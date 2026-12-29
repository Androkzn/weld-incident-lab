import type { EditPlaybook } from '@weld/contracts'
import { useEditPlaybookMutation, usePlaybookQuery } from '../api/api.ts'
import { describeError } from '../api/errors.ts'
import { useAppSelector } from '../app/hooks.ts'
import { PlaybookView } from '../features/playbook/index.tsx'

/** What this shop does about each kind of trouble (R19). */
export function PlaybookPage() {
  const user = useAppSelector((state) => state.session.session?.user)
  const playbook = usePlaybookQuery()
  const [editPlaybook] = useEditPlaybookMutation()

  async function save(edit: EditPlaybook): Promise<void> {
    const { error } = await editPlaybook(edit)
    if (error) throw new Error(describeError(error))
    // The form closes over the new text, not over the one before it.
    await playbook.refetch()
  }

  return (
    <div className="page">
      <PlaybookView
        playbook={playbook.data}
        errorMessage={playbook.isError ? describeError(playbook.error) : undefined}
        onRetry={() => void playbook.refetch()}
        shop={user?.tenant.name ?? 'this shop'}
        // AC19.2: the other roles read it.
        onSave={user?.role === 'qa' ? save : undefined}
      />
    </div>
  )
}
