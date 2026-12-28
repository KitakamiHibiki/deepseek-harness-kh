/** Permanent deletion confirmation for one archived Session. */
import { useCallback, useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SessionDeleteConfirmProps } from '../contract/slots.ts'
import css from '../rows/WorkspaceBrowser.module.css'

/**
 * The `shell.overlay` entry: nothing while no confirmation is pending,
 * otherwise one dialog for the archived Session. Confirming permanently
 * deletes it and its subagent and side-conversation descendants; cancelling
 * leaves it archived and unchanged.
 * @param props - the request hook, its settlement, the delete hop, and the locale seat.
 * @returns the open dialog, or null.
 */
export function SessionDeleteConfirmDialog({
  useDeleteRequest, settleSessionDelete, deleteSession, t,
}: SessionDeleteConfirmProps) {
  const request = useDeleteRequest(pending => pending)
  const onConfirm = useCallback((): Promise<void> =>
    request === null ? Promise.resolve() : deleteSession(request.sessionId),
  [deleteSession, request])
  if (request === null) return null
  return (
    <SessionDeleteForm
      key={request.sessionId}
      title={t('delete.session.title')}
      description={t('delete.session.desc', { title: request.displayTitle })}
      onConfirm={onConfirm}
      onClose={settleSessionDelete}
      t={t}
    />
  )
}

/**
 * Shared permanent-deletion dialog body for one Session or an archived selection. In-flight and
 * error state die with the dialog.
 * @param props - dialog copy, confirmation hop, close callback, and locale seat.
 * @returns the deletion confirmation dialog.
 */
export function SessionDeleteForm({ title, description, onConfirm, onClose, t }: {
  title: string
  description: string
  onConfirm: () => Promise<void>
  onClose: () => void
  t: SessionDeleteConfirmProps['t']
}) {
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const close = useCallback((): void => {
    if (deleting) return
    onClose()
  }, [deleting, onClose])
  const confirm = useCallback((): void => {
    setDeleting(true)
    setError(null)
    onConfirm().then(() => {
      setDeleting(false)
      onClose()
    }).catch((reason: unknown) => {
      setDeleting(false)
      setError(reason instanceof Error ? reason.message : String(reason))
    })
  }, [onClose, onConfirm])
  return (
    <Modal
      open
      onClose={close}
      closeLabel={t('close')}
      tone="warning"
      title={title}
      description={description}
      footer={(
        <>
          <Button variant="outline" disabled={deleting} onClick={close}>{t('cancel')}</Button>
          <Button
            variant="outline"
            className={css.deleteAction}
            disabled={deleting}
            onClick={confirm}
          >
            {t('delete')}
          </Button>
        </>
      )}
    >
      {deleting && <div className={css.deleteStatus} role="status">{t('delete.session.pending')}</div>}
      {error !== null && <div className={css.renameError} role="alert">{error}</div>}
    </Modal>
  )
}
