/** Batch rename and permanent-deletion dialogs for the archived selection toolbar. */
import { useCallback } from 'react'
import type {
  ArchivedBatchDeleteDialogProps, ArchivedBatchRenameDialogProps,
} from '../contract/slots.ts'
import { SessionDeleteForm } from './DeleteSession.tsx'
import { SessionRenameForm } from './RenameSession.tsx'

/**
 * The `shell.overlay` entry for a batch rename request. A single selected Session seeds the draft
 * with its current title; several selected Sessions start empty because one new title applies to all.
 * @param props - pending request hook, settlement, batch rename hop, and locale seat.
 * @returns the open dialog, or null.
 */
export function ArchivedBatchRenameDialog({
  useArchivedRenameRequest, settleArchivedRename, renameSessions, t,
}: ArchivedBatchRenameDialogProps) {
  const request = useArchivedRenameRequest(pending => pending)
  const onConfirm = useCallback((title: string): Promise<void> =>
    request === null ? Promise.resolve() : renameSessions(request.sessionIds, title),
  [renameSessions, request])
  if (request === null) return null
  const count = request.sessionIds.length
  return (
    <SessionRenameForm
      key={request.sessionIds.join(',')}
      currentTitle={request.currentTitle}
      title={count === 1 ? t('rename.session.title') : t('archived.rename.title')}
      {...count > 1 ? { description: t('archived.rename.desc', { n: count }) } : {}}
      onConfirm={onConfirm}
      onClose={settleArchivedRename}
      t={t}
    />
  )
}

/**
 * The `shell.overlay` entry for a batch deletion request. Confirming permanently deletes every
 * selected archived Session and its subagent and side-conversation descendants; cancelling keeps
 * every row unchanged.
 * @param props - pending request hook, settlement, batch delete hop, and locale seat.
 * @returns the open dialog, or null.
 */
export function ArchivedBatchDeleteDialog({
  useArchivedDeleteRequest, settleArchivedDelete, deleteSessions, t,
}: ArchivedBatchDeleteDialogProps) {
  const request = useArchivedDeleteRequest(pending => pending)
  const onConfirm = useCallback((): Promise<void> => request === null
    ? Promise.resolve()
    : deleteSessions(request.sessions.map(session => session.sessionId)), [deleteSessions, request])
  if (request === null) return null
  const count = request.sessions.length
  const first = request.sessions[0]
  return (
    <SessionDeleteForm
      key={request.sessions.map(session => session.sessionId).join(',')}
      title={count === 1 ? t('delete.session.title') : t('archived.delete.title')}
      description={count === 1 && first !== undefined
        ? t('delete.session.desc', { title: first.displayTitle })
        : t('archived.delete.desc', { n: count })}
      onConfirm={onConfirm}
      onClose={settleArchivedDelete}
      t={t}
    />
  )
}
