/** Rename dialog shared by Session menus, shortcuts, and title double-clicks. */
import { useCallback, useRef, useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SessionRenameDialogProps } from '../contract/slots.ts'
import css from '../rows/WorkspaceBrowser.module.css'

/**
 * The `shell.overlay` entry: nothing while no rename is requested, otherwise
 * one dialog per request (keyed by the Session, so a new request starts a
 * fresh draft). Sessions have no client-side name-conflict rule (the host
 * normalizes), and unlike Workspace rename an unchanged title is NOT
 * blocked. An unnamed Session starts with an empty draft and requires a name.
 * @param props - the request hook, its settlement, the rename hop, and the locale seat.
 * @returns the open dialog, or null.
 */
export function SessionRenameDialog({ useRenameRequest, settleSessionRename, renameSession, t }: SessionRenameDialogProps) {
  const request = useRenameRequest(pending => pending)
  const onConfirm = useCallback((title: string): Promise<void> =>
    request === null ? Promise.resolve() : renameSession(request.sessionId, title),
  [renameSession, request])
  if (request === null) return null
  return (
    <SessionRenameForm
      key={request.sessionId}
      currentTitle={request.currentTitle}
      title={t('rename.session.title')}
      onConfirm={onConfirm}
      onClose={settleSessionRename}
      t={t}
    />
  )
}

/**
 * Shared Session rename dialog body for one Session or an archived selection. The draft seeds from
 * the request on mount; in-flight and error state die with the dialog.
 * @param props - initial title, dialog copy, confirmation hop, close callback, and locale seat.
 * @returns the rename dialog.
 */
export function SessionRenameForm({ currentTitle, title, description, onConfirm, onClose, t }: {
  currentTitle: string
  title: string
  description?: string | undefined
  onConfirm: (title: string) => Promise<void>
  onClose: () => void
  t: SessionRenameDialogProps['t']
}) {
  const [draft, setDraft] = useState(currentTitle)
  const [renaming, setRenaming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // IME composition: Enter that commits a composition must not submit.
  const composingRef = useRef(false)
  const trimmed = draft.trim()
  const blocked = renaming || trimmed === ''
  const close = useCallback((): void => {
    if (renaming) return
    onClose()
  }, [onClose, renaming])
  const confirm = useCallback((): void => {
    if (blocked) return
    setRenaming(true)
    setError(null)
    onConfirm(trimmed).then(() => {
      setRenaming(false)
      onClose()
    }).catch((reason: unknown) => {
      setRenaming(false)
      setError(reason instanceof Error ? reason.message : String(reason))
    })
  }, [blocked, onClose, onConfirm, trimmed])
  return (
    <Modal
      open
      onClose={close}
      closeLabel={t('close')}
      title={title}
      {...description === undefined ? {} : { description }}
      footer={(
        <>
          <Button variant="outline" disabled={renaming} onClick={close}>{t('cancel')}</Button>
          <Button variant="primary" disabled={blocked} onClick={confirm}>{t('rename')}</Button>
        </>
      )}
    >
      <input
        className={css.renameInput}
        value={draft}
        aria-label={t('field.sessionName')}
        data-modal-autofocus
        disabled={renaming}
        onFocus={(e) => { e.target.select() }}
        onChange={(e) => { setDraft(e.target.value); setError(null) }}
        onCompositionStart={() => { composingRef.current = true }}
        onCompositionEnd={() => { composingRef.current = false }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !composingRef.current) {
            e.preventDefault()
            confirm()
          }
        }}
      />
      {error !== null && <div className={css.renameError} role="alert">{error}</div>}
    </Modal>
  )
}
