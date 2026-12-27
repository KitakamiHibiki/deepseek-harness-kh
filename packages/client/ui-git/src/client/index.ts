/**
 * Git browser plugin: the sidebar Git entry and the current-Workspace Git
 * panel over the generated `workspaceGit` Remote. The page keeps the current
 * Session selected, shows commit history and working changes, and offers
 * explicit repository, branch, index, commit, and network operations.
 * @module @deepseek-ai/dsh-client-ui-git/client
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { GitActions } from './controller.ts'
import { GitPage, type GitPageInjected } from './GitPage.tsx'
import { GitPanelIcon } from './GitPanelIcon.tsx'
import { GitToast, createGitToastSource } from './GitToast.tsx'
import { GitPanelController } from './controller.ts'
import { de, en, es, fr, ja, pt, ru, zh, NS, type GitLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Current-Workspace Git page and operation notices. */
    'git': GitLocaleKey
  }
}

/** The sidebar row and main panel share this id. */
const PANEL_ID = 'git' as MainPanelId

/** Services required before resolving Workspaces, registering views, or calling the Git Remote. */
export const inject = [
  'slots', 'locale', 'remote', 'remote:workspaceGit', 'remoteAccess', 'uiSession', 'uiWorkspace',
]

/**
 * Register the dictionaries, sidebar entry, main Git page, and success toast.
 * @param ctx - browser root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-git: dictionaries')
  const t = ctx.locale.bind(NS)
  const toast = createGitToastSource()
  const controller = new GitPanelController(ctx.remote.workspaceGit, toast.report)
  ctx.effect(() => () => { controller.dispose() }, 'ui-git: controller')

  const actions: GitActions = {
    syncWorkspace: (workspaceId) => { controller.syncWorkspace(workspaceId) },
    refresh: () => { controller.refresh() },
    setView: (view) => { controller.setView(view) },
    selectCommit: (hash) => { controller.selectCommit(hash) },
    selectCommitFile: (file) => { controller.selectCommitFile(file) },
    selectChange: (change) => { controller.selectChange(change) },
    retryDetail: () => { controller.retryDetail() },
    loadMoreHistory: () => { controller.loadMoreHistory() },
    init: () => { controller.init() },
    fetch: () => { controller.fetch() },
    pull: () => { controller.pull() },
    push: () => { controller.push() },
    checkout: (branch) => { controller.checkout(branch) },
    stage: (path) => { controller.stage(path) },
    unstage: (path) => { controller.unstage(path) },
    stageAll: () => { controller.stageAll() },
    unstageAll: () => { controller.unstageAll() },
    commit: message => controller.commit(message),
  }

  ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
    locale: NS,
    inject: (): GitPageInjected => ({ ...actions, hooks: { view: controller.snapshot } }),
  }, GitPage)), 'ui-git: main panel')

  ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 5,
    locale: NS,
    label: () => t('panel'),
  }, GitPanelIcon)), 'ui-git: sidebar entry')

  ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'git.operation-toast',
    locale: NS,
    inject: () => ({ hooks: toast.hooks, dismiss: toast.dismiss }),
  }, GitToast)), 'ui-git: operation toast')
}
