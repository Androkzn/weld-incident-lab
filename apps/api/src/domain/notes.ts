export const HIDDEN_NOTE = 'Note hidden: written by another demo visitor.'

/** Every demo sign-in gets its own subject with this prefix. */
export const DEMO_SUBJECT_PREFIX = 'demo:'

/**
 * The demo is open to anyone, so free text typed by one visitor is not shown to another. Notes by
 * seeded reviewers and by people of an identity provider are shown as written.
 */
export function visibleNote(
  note: string,
  authorId: string,
  context: { viewer: { sub: string }; hideDemoNotes: boolean },
): string {
  const othersDemoNote =
    context.hideDemoNotes && authorId.startsWith(DEMO_SUBJECT_PREFIX) && authorId !== context.viewer.sub
  return othersDemoNote && note !== '' ? HIDDEN_NOTE : note
}
