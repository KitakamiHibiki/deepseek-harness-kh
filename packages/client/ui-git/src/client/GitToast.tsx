/** App-wide success notice for acknowledged Workspace Git mutations. */

import type { ReactNode } from 'react'
import { Toast } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { GitMutationOperation } from './controller.ts'
import type { GitLocaleKey } from './locales.ts'

/** One successful mutation reported to the overlay. */
export interface GitToastState {
  readonly operation: GitMutationOperation
  /** Sequence that remounts the Toast when the same operation repeats. */
  readonly seq: number
}

/** Store the Git controller reports successful mutations into. */
export interface GitToastSource {
  readonly hooks: { readonly toast: HostObservable<GitToastState | null> }
  /** Show one success notice. @param operation - acknowledged mutation. */
  readonly report: (operation: GitMutationOperation) => void
  /** Clear the shown notice. */
  readonly dismiss: () => void
}

const NOTICE_KEYS: Record<GitMutationOperation, GitLocaleKey> = {
  init: 'notice.init',
  fetch: 'notice.fetch',
  pull: 'notice.pull',
  push: 'notice.push',
  checkout: 'notice.checkout',
  stage: 'notice.stage',
  unstage: 'notice.unstage',
  'stage-all': 'notice.stageAll',
  'unstage-all': 'notice.unstageAll',
  commit: 'notice.commit',
}

/**
 * Create the one success-notice store shared by the Git page and its overlay.
 * @returns the observable notice with its report and dismiss actions.
 */
export function createGitToastSource(): GitToastSource {
  let state: GitToastState | null = null
  let seq = 0
  const listeners = new Set<() => void>()
  const publish = (next: GitToastState | null): void => {
    state = next
    for (const listener of listeners) listener()
  }
  return {
    hooks: {
      toast: {
        getSnapshot: () => state,
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
      },
    },
    report: (operation) => { publish({ operation, seq: ++seq }) },
    dismiss: () => { publish(null) },
  }
}

/** Props of the `shell.overlay` entry: the notice hook, dismissal, and localized copy. */
export type GitToastProps = PropsRuntime<'shell.overlay'>
  & PropsLocale<'git'>
  & InjectFace<Omit<GitToastSource, 'report'>>

/**
 * Render the latest successful Git operation notice.
 * @param props - overlay hook, dismiss callback, and locale translator.
 * @returns the success banner, or null while none is reported.
 */
export function GitToast({ useToast, dismiss, t }: GitToastProps): ReactNode {
  const toast = useToast(current => current)
  if (toast === null) return null
  return (
    <Toast
      key={`git-toast-${String(toast.seq)}`}
      text={t(NOTICE_KEYS[toast.operation])}
      tone="success"
      onDone={dismiss}
    />
  )
}
