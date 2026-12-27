/** Remote-backed state controller for the current Workspace's Git panel. */

import { createSnapshotStore, type ObservableSnapshot, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { RemoteFailure, RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type {
  GitBranches, GitBranchRequest, GitCommitDetail, GitCommitDetailRequest, GitCommitFile, GitCommitFileDiff,
  GitCommitFileDiffRequest, GitCommitRequest, GitDiff, GitDiffRequest, GitHistory, GitHistoryRequest, GitOperation,
  GitOperationValue, GitPathRequest, GitStatus, GitStatusRequest, GitWorkspaceRequest, WorkspaceId,
} from '@deepseek-ai/dsh-workspace-git/types'

/** Operations that acknowledge success and can report an app-wide toast. */
export type GitMutationOperation = Extract<
  GitOperation, 'init' | 'fetch' | 'pull' | 'push' | 'checkout' | 'stage' | 'unstage' | 'stage-all' | 'unstage-all' | 'commit'
>

/** Which list the left pane currently shows. */
export type GitView = 'history' | 'changes'

/** Stable failure data retained for localized rendering. */
export interface GitFailure {
  readonly code: string
  readonly message: string
  /** Structured reason for failures whose recovery copy depends on it. */
  readonly reason?: string | undefined
}

/** One commit or working change selected in the detail pane. */
export type GitSelection =
  | { readonly kind: 'commit'; readonly hash: string }
  | { readonly kind: 'change'; readonly id: string; readonly path: string; readonly staged: boolean }

/** Detail-pane state, including the request that produced or failed it. */
export interface GitDetailState {
  readonly selection: GitSelection
  readonly loading: boolean
  readonly commit?: GitCommitDetail | undefined
  readonly diff?: GitDiff | undefined
  readonly error?: GitFailure | undefined
  /** File selected from the commit's changed-file list. */
  readonly selectedFile?: GitCommitFile | undefined
  readonly fileDiff?: GitCommitFileDiff | undefined
  readonly fileLoading?: boolean | undefined
  readonly fileError?: GitFailure | undefined
}

/** Observable Git panel state shared by the page and its app-wide toast registration. */
export interface GitPanelState {
  readonly workspaceId?: WorkspaceId | undefined
  readonly phase: 'idle' | 'loading' | 'ready' | 'error'
  readonly status?: GitStatus | undefined
  readonly branches?: GitBranches | undefined
  readonly history?: GitHistory | undefined
  readonly view: GitView
  readonly detail?: GitDetailState | undefined
  readonly pending?: GitOperation | undefined
  readonly loadError?: GitFailure | undefined
  readonly actionError?: { readonly operation: GitMutationOperation; readonly failure: GitFailure } | undefined
  readonly historyMore?: boolean | undefined
}

/** Generated Workspace Git Remote operations used by this panel. */
export interface GitRemote {
  readonly status: (request: GitStatusRequest, signal?: AbortSignal) => Promise<RemoteResult<GitStatus>>
  readonly history: (request: GitHistoryRequest, signal?: AbortSignal) => Promise<RemoteResult<GitHistory>>
  readonly branches: (request: GitWorkspaceRequest, signal?: AbortSignal) => Promise<RemoteResult<GitBranches>>
  readonly commitDetail: (request: GitCommitDetailRequest, signal?: AbortSignal) => Promise<RemoteResult<GitCommitDetail>>
  readonly commitFileDiff: (request: GitCommitFileDiffRequest, signal?: AbortSignal) => Promise<RemoteResult<GitCommitFileDiff>>
  readonly diff: (request: GitDiffRequest, signal?: AbortSignal) => Promise<RemoteResult<GitDiff>>
  readonly init: (request: GitWorkspaceRequest, signal?: AbortSignal) => Promise<RemoteResult<GitOperationValue>>
  readonly fetch: (request: GitWorkspaceRequest, signal?: AbortSignal) => Promise<RemoteResult<GitOperationValue>>
  readonly pull: (request: GitWorkspaceRequest, signal?: AbortSignal) => Promise<RemoteResult<GitOperationValue>>
  readonly push: (request: GitWorkspaceRequest, signal?: AbortSignal) => Promise<RemoteResult<GitOperationValue>>
  readonly checkout: (request: GitBranchRequest, signal?: AbortSignal) => Promise<RemoteResult<GitOperationValue>>
  readonly stage: (request: GitPathRequest, signal?: AbortSignal) => Promise<RemoteResult<GitOperationValue>>
  readonly unstage: (request: GitPathRequest, signal?: AbortSignal) => Promise<RemoteResult<GitOperationValue>>
  readonly stageAll: (request: GitWorkspaceRequest, signal?: AbortSignal) => Promise<RemoteResult<GitOperationValue>>
  readonly unstageAll: (request: GitWorkspaceRequest, signal?: AbortSignal) => Promise<RemoteResult<GitOperationValue>>
  readonly commit: (request: GitCommitRequest, signal?: AbortSignal) => Promise<RemoteResult<GitOperationValue>>
}

/** Actions injected into the Git page. */
export interface GitActions {
  /** Load or refresh the Git data for the current Workspace. */
  syncWorkspace(workspaceId: WorkspaceId): void
  /** Refresh the current Workspace's data, keeping existing rows visible until the response arrives. */
  refresh(): void
  /** Change the left list; changes and commits have separate detail selections. */
  setView(view: GitView): void
  /** Load and show one commit's metadata and changed-file list. */
  selectCommit(hash: string): void
  /** Load and show one commit file's diff. */
  selectCommitFile(file: GitCommitFile): void
  /** Load and show one working change's diff. */
  selectChange(change: { readonly id: string; readonly path: string; readonly staged: boolean }): void
  /** Retry the detail currently displayed or waiting for its failure notice. */
  retryDetail(): void
  /** Append the next commit page. */
  loadMoreHistory(): void
  /** Initialize a repository in a Workspace that is outside one. */
  init(): void
  /** Fetch all configured remotes. */
  fetch(): void
  /** Fast-forward pull the current branch. */
  pull(): void
  /** Push the current branch. */
  push(): void
  /** Switch to a local branch. */
  checkout(branch: string): void
  /** Stage one file. */
  stage(path: string): void
  /** Unstage one file. */
  unstage(path: string): void
  /** Stage every change. */
  stageAll(): void
  /** Unstage every change. */
  unstageAll(): void
  /**
   * Commit the staged index.
   * @param message - commit message.
   * @returns whether the Git commit command succeeded, independent of the following refresh.
   */
  commit(message: string): Promise<boolean>
}

interface FetchOutcome {
  readonly ok: true
  readonly status: GitStatus
  readonly history?: GitHistory
  readonly branches?: GitBranches
}

interface FailureOutcome {
  readonly ok: false
  readonly failure: GitFailure
}

function initialState(workspaceId: WorkspaceId): GitPanelState {
  return { workspaceId, phase: 'loading', view: 'history' }
}

const TRANSPORT_FAILURE: GitFailure = { code: 'transport', message: '' }

/** Mutations that leave the commit history and local branch list unchanged. */
const STATUS_ONLY_OPERATIONS: ReadonlySet<GitMutationOperation> = new Set([
  'stage', 'unstage', 'stage-all', 'unstage-all', 'fetch', 'push',
])

function failureOf(error: RemoteFailure): GitFailure {
  const reason = error.code === 'workspace-git/bad-message' ? error.details.reason : undefined
  return { code: error.code, message: error.message, ...(reason === undefined ? {} : { reason }) }
}

function sameSelection(left: GitSelection | undefined, right: GitSelection): boolean {
  return left !== undefined && left.kind === right.kind
    && (left.kind === 'commit' ? left.hash === (right as typeof left).hash : left.id === (right as typeof left).id)
}

/**
 * Own the Git panel's Remote reads, mutations, selection, and stale-response rules.
 * One controller instance belongs to the plugin fiber; call {@link dispose} on unload.
 */
export class GitPanelController implements GitActions {
  readonly snapshot: SnapshotStore<GitPanelState> = createSnapshotStore<GitPanelState>({ phase: 'idle', view: 'history' })

  private readonly lifetime = new AbortController()
  private disposed = false
  private epoch = 0
  private queryId = 0
  private queryAbort: AbortController | undefined
  private detailId = 0
  private detailAbort: AbortController | undefined
  private fileId = 0
  private fileAbort: AbortController | undefined
  private dataRevision = 0

  /**
   * @param remote - Workspace Git Remote client.
   * @param onSuccess - app-wide toast sink for each acknowledged mutation.
   */
  constructor(
    private readonly remote: GitRemote,
    private readonly onSuccess: (operation: GitMutationOperation) => void,
  ) {}

  /** Abort pending reads and make late completions inert. */
  dispose(): void {
    this.disposed = true
    this.epoch += 1
    this.lifetime.abort()
    this.queryAbort?.abort()
    this.detailAbort?.abort()
    this.fileAbort?.abort()
  }

  syncWorkspace(workspaceId: WorkspaceId): void {
    if (this.disposed) return
    const current = this.snapshot.getSnapshot()
    if (current.workspaceId === workspaceId) {
      if (current.phase !== 'loading' && current.pending === undefined) this.refresh()
      return
    }
    this.epoch += 1
    this.queryId += 1
    this.queryAbort?.abort()
    this.detailId += 1
    this.detailAbort?.abort()
    this.abortFileRequest()
    this.snapshot.set(initialState(workspaceId))
    void this.loadInitial(workspaceId)
  }

  refresh(): void {
    if (this.disposed) return
    const current = this.snapshot.getSnapshot()
    if (current.workspaceId === undefined || current.pending !== undefined || current.phase === 'loading') return
    this.snapshot.set({
      ...current,
      ...(current.status === undefined ? { phase: 'loading' } : {}),
      pending: 'status',
      loadError: undefined,
      actionError: undefined,
    })
    void this.loadAfterAction(current.workspaceId, 'status', 'full')
  }

  setView(view: GitView): void {
    const current = this.snapshot.getSnapshot()
    if (current.view === view) return
    this.clearDetail()
    this.snapshot.set({ ...this.snapshot.getSnapshot(), view, actionError: undefined })
    if (view === 'history') this.selectLatestCommitIfEmpty()
  }

  selectCommit(hash: string): void {
    this.startDetail({ kind: 'commit', hash })
  }

  selectCommitFile(file: GitCommitFile): void {
    this.startFileDiff(file)
  }

  selectChange(change: { readonly id: string; readonly path: string; readonly staged: boolean }): void {
    this.startDetail({ kind: 'change', id: change.id, path: change.path, staged: change.staged })
  }

  retryDetail(): void {
    const detail = this.snapshot.getSnapshot().detail
    if (detail === undefined) return
    if (detail.selectedFile !== undefined && detail.fileError !== undefined) {
      this.startFileDiff(detail.selectedFile)
      return
    }
    this.startDetail(detail.selection)
  }

  loadMoreHistory(): void {
    if (this.disposed) return
    const current = this.snapshot.getSnapshot()
    const workspaceId = current.workspaceId
    const history = current.history
    if (workspaceId === undefined || current.pending !== undefined || history === undefined
      || !history.hasMore || current.historyMore === true) return
    const epoch = this.epoch
    const revision = this.dataRevision
    this.snapshot.set({ ...current, historyMore: true })
    void (async () => {
      const result = await this.call(() => this.remote.history(
        { workspaceId, skip: history.commits.length }, this.lifetime.signal,
      ))
      if (this.disposed || epoch !== this.epoch || revision !== this.dataRevision) return
      const latest = this.snapshot.getSnapshot()
      if (result === undefined || !result.ok) {
        this.snapshot.set({
          ...latest, historyMore: false,
          loadError: result === undefined ? TRANSPORT_FAILURE : failureOf(result.error),
        })
        return
      }
      const existing = latest.history
      this.snapshot.set({
        ...latest,
        historyMore: false,
        history: {
          commits: [...(existing?.commits ?? []), ...result.value.commits],
          hasMore: result.value.hasMore,
        },
      })
    })()
  }

  init(): void { void this.perform('init', (request, signal) => this.remote.init(request, signal)) }

  fetch(): void { void this.perform('fetch', (request, signal) => this.remote.fetch(request, signal)) }

  pull(): void { void this.perform('pull', (request, signal) => this.remote.pull(request, signal)) }

  push(): void { void this.perform('push', (request, signal) => this.remote.push(request, signal)) }

  checkout(branch: string): void {
    void this.perform('checkout', (request, signal) => this.remote.checkout({ ...request, branch }, signal))
  }

  stage(path: string): void {
    void this.perform('stage', (request, signal) => this.remote.stage({ ...request, path }, signal))
  }

  unstage(path: string): void {
    void this.perform('unstage', (request, signal) => this.remote.unstage({ ...request, path }, signal))
  }

  stageAll(): void { void this.perform('stage-all', (request, signal) => this.remote.stageAll(request, signal)) }

  unstageAll(): void { void this.perform('unstage-all', (request, signal) => this.remote.unstageAll(request, signal)) }

  commit(message: string): Promise<boolean> {
    return this.perform('commit', (request, signal) => this.remote.commit({ ...request, message }, signal))
  }

  private async loadInitial(workspaceId: WorkspaceId): Promise<void> {
    const epoch = this.epoch
    const query = ++this.queryId
    this.queryAbort?.abort()
    const controller = new AbortController()
    this.queryAbort = controller
    const signal = AbortSignal.any([this.lifetime.signal, controller.signal])
    const outcome = await this.fetchWorkspace(workspaceId, signal, 'full')
    if (this.disposed || epoch !== this.epoch || query !== this.queryId) return
    if (!outcome.ok) {
      this.snapshot.set({ ...initialState(workspaceId), phase: 'error', loadError: outcome.failure })
      return
    }
    this.dataRevision += 1
    this.snapshot.set({
      workspaceId, phase: 'ready', view: 'history', status: outcome.status,
      ...(outcome.history === undefined ? {} : { history: outcome.history }),
      ...(outcome.branches === undefined ? {} : { branches: outcome.branches }),
    })
    this.selectLatestCommitIfEmpty()
  }

  private async loadAfterAction(
    workspaceId: WorkspaceId,
    pending: GitOperation,
    scope: 'status' | 'full',
  ): Promise<void> {
    const epoch = this.epoch
    const query = ++this.queryId
    this.queryAbort?.abort()
    const controller = new AbortController()
    this.queryAbort = controller
    const signal = AbortSignal.any([this.lifetime.signal, controller.signal])
    const outcome = await this.fetchWorkspace(workspaceId, signal, scope)
    if (this.disposed || epoch !== this.epoch || query !== this.queryId) return
    const current = this.snapshot.getSnapshot()
    const clears = current.pending === pending
    if (!outcome.ok) {
      this.snapshot.set({
        ...current,
        ...(current.status === undefined ? { phase: 'error' } : {}),
        ...(clears ? { pending: undefined } : {}),
        loadError: outcome.failure,
      })
      return
    }
    if (scope === 'full') this.dataRevision += 1
    this.snapshot.set({
      ...current,
      phase: 'ready',
      status: outcome.status,
      ...(scope === 'full' ? { history: outcome.history, branches: outcome.branches } : {}),
      loadError: undefined,
      ...(clears ? { pending: undefined } : {}),
    })
    if (scope === 'full') this.selectLatestCommitIfEmpty()
  }

  private async perform(
    operation: GitMutationOperation,
    call: (request: GitWorkspaceRequest, signal: AbortSignal) => Promise<RemoteResult<GitOperationValue>>,
  ): Promise<boolean> {
    if (this.disposed) return false
    const current = this.snapshot.getSnapshot()
    const workspaceId = current.workspaceId
    if (workspaceId === undefined || current.pending !== undefined) return false
    const epoch = this.epoch
    this.snapshot.set({ ...current, pending: operation, actionError: undefined })
    const result = await this.call(() => call({ workspaceId }, this.lifetime.signal))
    if (this.lifetime.signal.aborted) return false
    if (result === undefined || !result.ok) {
      if (epoch === this.epoch) {
        const latest = this.snapshot.getSnapshot()
        this.snapshot.set({
          ...latest,
          pending: undefined,
          actionError: {
            operation,
            failure: result === undefined ? TRANSPORT_FAILURE : failureOf(result.error),
          },
        })
      }
      return false
    }
    this.onSuccess(operation)
    if (epoch !== this.epoch) return true
    this.clearDetail()
    const latest = this.snapshot.getSnapshot()
    this.snapshot.set({
      ...latest,
      actionError: undefined,
      ...(operation === 'commit' ? { view: 'history' as const } : {}),
    })
    await this.loadAfterAction(workspaceId, operation, STATUS_ONLY_OPERATIONS.has(operation) ? 'status' : 'full')
    return true
  }

  private startDetail(selection: GitSelection): void {
    if (this.disposed) return
    const current = this.snapshot.getSnapshot()
    const workspaceId = current.workspaceId
    if (workspaceId === undefined) return
    const epoch = this.epoch
    const request = ++this.detailId
    this.detailAbort?.abort()
    this.abortFileRequest()
    const controller = new AbortController()
    this.detailAbort = controller
    const signal = AbortSignal.any([this.lifetime.signal, controller.signal])
    this.snapshot.set({ ...current, detail: { selection, loading: true } })
    void (async () => {
      if (selection.kind === 'commit') {
        const result = await this.call(() => this.remote.commitDetail(
          { workspaceId, commit: selection.hash }, signal,
        ))
        if (this.disposed || epoch !== this.epoch || request !== this.detailId) return
        const latest = this.snapshot.getSnapshot()
        if (latest.detail === undefined || !sameSelection(latest.detail.selection, selection)) return
        if (result === undefined || !result.ok) {
          this.snapshot.set({
            ...latest,
            detail: {
              selection,
              loading: false,
              error: result === undefined ? TRANSPORT_FAILURE : failureOf(result.error),
            },
          })
          return
        }
        this.snapshot.set({
          ...latest,
          detail: { selection, loading: false, commit: result.value },
        })
        return
      }
      const result = await this.call(() => this.remote.diff(
        { workspaceId, path: selection.path, staged: selection.staged }, signal,
      ))
      if (this.disposed || epoch !== this.epoch || request !== this.detailId) return
      const latest = this.snapshot.getSnapshot()
      if (latest.detail === undefined || !sameSelection(latest.detail.selection, selection)) return
      if (result === undefined || !result.ok) {
        this.snapshot.set({
          ...latest,
          detail: {
            selection,
            loading: false,
            error: result === undefined ? TRANSPORT_FAILURE : failureOf(result.error),
          },
        })
        return
      }
      this.snapshot.set({
        ...latest,
        detail: { selection, loading: false, diff: result.value },
      })
    })()
  }

  private startFileDiff(file: GitCommitFile): void {
    if (this.disposed) return
    const current = this.snapshot.getSnapshot()
    const workspaceId = current.workspaceId
    const detail = current.detail
    if (workspaceId === undefined || detail === undefined || detail.selection.kind !== 'commit') return
    const selection = detail.selection
    if (detail.commit === undefined || detail.commit.summary.hash !== selection.hash) return
    const epoch = this.epoch
    const request = ++this.fileId
    this.fileAbort?.abort()
    const controller = new AbortController()
    this.fileAbort = controller
    const signal = AbortSignal.any([this.lifetime.signal, controller.signal])
    this.snapshot.set({
      ...current,
      detail: {
        ...detail,
        selectedFile: file,
        fileLoading: true,
        fileDiff: undefined,
        fileError: undefined,
      },
    })
    void (async () => {
      const result = await this.call(() => this.remote.commitFileDiff({
        workspaceId,
        commit: selection.hash,
        path: file.path,
        ...(file.previousPath === undefined ? {} : { previousPath: file.previousPath }),
      }, signal))
      if (this.disposed || epoch !== this.epoch || request !== this.fileId) return
      const latest = this.snapshot.getSnapshot()
      const latestDetail = latest.detail
      if (latestDetail === undefined || !sameSelection(latestDetail.selection, selection)
        || latestDetail.selectedFile?.path !== file.path) return
      if (result === undefined || !result.ok) {
        this.snapshot.set({
          ...latest,
          detail: {
            ...latestDetail,
            fileLoading: false,
            fileError: result === undefined ? TRANSPORT_FAILURE : failureOf(result.error),
          },
        })
        return
      }
      this.snapshot.set({
        ...latest,
        detail: { ...latestDetail, fileLoading: false, fileDiff: result.value, fileError: undefined },
      })
    })()
  }

  private clearDetail(): void {
    this.detailId += 1
    this.detailAbort?.abort()
    this.abortFileRequest()
    const current = this.snapshot.getSnapshot()
    if (current.detail !== undefined) this.snapshot.set({ ...current, detail: undefined })
  }

  private abortFileRequest(): void {
    this.fileId += 1
    this.fileAbort?.abort()
  }

  /** Show the newest commit when History has rows and the detail pane is empty. */
  private selectLatestCommitIfEmpty(): void {
    const current = this.snapshot.getSnapshot()
    if (current.view !== 'history' || current.detail !== undefined) return
    const first = current.history?.commits[0]
    if (first !== undefined) this.startDetail({ kind: 'commit', hash: first.hash })
  }

  private async fetchWorkspace(
    workspaceId: WorkspaceId,
    signal: AbortSignal,
    scope: 'status' | 'full',
  ): Promise<FetchOutcome | FailureOutcome> {
    const status = await this.call(() => this.remote.status({ workspaceId }, signal))
    if (status === undefined || !status.ok) {
      return { ok: false, failure: status === undefined ? TRANSPORT_FAILURE : failureOf(status.error) }
    }
    if (status.value.repository === null || scope === 'status') {
      return { ok: true, status: status.value }
    }
    const [history, branches] = await Promise.all([
      this.call(() => this.remote.history({ workspaceId }, signal)),
      this.call(() => this.remote.branches({ workspaceId }, signal)),
    ])
    if (history === undefined || !history.ok) {
      return { ok: false, failure: history === undefined ? TRANSPORT_FAILURE : failureOf(history.error) }
    }
    if (branches === undefined || !branches.ok) {
      return { ok: false, failure: branches === undefined ? TRANSPORT_FAILURE : failureOf(branches.error) }
    }
    return { ok: true, status: status.value, history: history.value, branches: branches.value }
  }

  private async call<T>(request: () => Promise<RemoteResult<T>>): Promise<RemoteResult<T> | undefined> {
    try {
      return await request()
    } catch (_error: unknown) {
      // A rejected carrier call leaves the outcome unknown, so callers show the same retryable failure.
      return undefined
    }
  }
}

/** The observable state face used by the page's injected hook. */
export type GitViewSource = ObservableSnapshot<GitPanelState>
