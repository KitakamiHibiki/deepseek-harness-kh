/** Git panel controller behavior: reads, stale responses, mutations, and toast reporting. */

import { describe, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type {
  GitBranches, GitCommitDetail, GitCommitDetailRequest, GitCommitFileDiff, GitCommitSummary, GitDiff, GitHistory,
  GitStatus, WorkspaceId,
} from '@deepseek-ai/dsh-workspace-git/types'
import { GitPanelController, type GitMutationOperation, type GitRemote } from '../src/client/controller.ts'

const workspaceId = brandString<WorkspaceId>('workspace')
const firstCommit: GitCommitSummary = {
  hash: 'a'.repeat(40),
  shortHash: 'aaaaaaa',
  parents: ['b'.repeat(40)],
  author: 'Git Test',
  authoredAt: '2026-01-02T03:04:05.000Z',
  refs: 'HEAD -> main',
  subject: 'Add feature',
}
const secondCommit: GitCommitSummary = {
  ...firstCommit,
  hash: 'b'.repeat(40),
  shortHash: 'bbbbbbb',
  parents: [],
  subject: 'Initial commit',
  refs: '',
}

function ok<T>(value: T): RemoteResult<T> {
  return { ok: true, value }
}

function failed(): RemoteResult<never> {
  return { ok: false, error: new RemoteError('gateway/internal', 'Unavailable', {}) }
}

function status(overrides: Partial<GitStatus> = {}): GitStatus {
  return {
    repository: { root: '/repo' },
    branch: { name: 'main', oid: 'b'.repeat(40), detached: false, upstream: 'origin/main', ahead: 1, behind: 0 },
    changes: [
      {
        id: 'worktree:src/file.ts', path: 'src/file.ts', kind: 'modified', staged: false, conflicted: false,
      },
    ],
    changesTruncated: false,
    remotes: ['origin'],
    ...overrides,
  }
}

function history(page: GitCommitSummary[] = [firstCommit, secondCommit]): GitHistory {
  return { commits: page, hasMore: false }
}

function branches(): GitBranches {
  return {
    branches: [
      { name: 'main', current: true, upstream: 'origin/main' },
      { name: 'feature', current: false, upstream: null },
    ],
  }
}

function detail(commit: GitCommitSummary = firstCommit): GitCommitDetail {
  return {
    summary: commit,
    body: 'Body text',
    files: [{ path: 'src/file.ts', kind: 'modified' }],
  }
}

function fileDiff(path = 'src/file.ts'): GitCommitFileDiff {
  return { path, patch: 'diff --git a/src/file.ts b/src/file.ts\n-old\n+new\n', truncated: false }
}

function diff(): GitDiff {
  return { path: 'src/file.ts', staged: false, patch: 'diff --git a/src/file.ts b/src/file.ts\n-old\n+new\n', truncated: false }
}

function remote(): GitRemote {
  return {
    status: vi.fn(async () => ok(status())),
    history: vi.fn(async () => ok(history())),
    branches: vi.fn(async () => ok(branches())),
    commitDetail: vi.fn(async (_request: GitCommitDetailRequest) => ok(detail())),
    commitFileDiff: vi.fn(async () => ok(fileDiff())),
    diff: vi.fn(async () => ok(diff())),
    init: vi.fn(async () => ok({ operation: 'init' as const })),
    fetch: vi.fn(async () => ok({ operation: 'fetch' as const })),
    pull: vi.fn(async () => ok({ operation: 'pull' as const })),
    push: vi.fn(async () => ok({ operation: 'push' as const })),
    checkout: vi.fn(async () => ok({ operation: 'checkout' as const })),
    stage: vi.fn(async () => ok({ operation: 'stage' as const })),
    unstage: vi.fn(async () => ok({ operation: 'unstage' as const })),
    stageAll: vi.fn(async () => ok({ operation: 'stage-all' as const })),
    unstageAll: vi.fn(async () => ok({ operation: 'unstage-all' as const })),
    commit: vi.fn(async () => ok({ operation: 'commit' as const })),
  }
}

async function ready(client: GitRemote): Promise<GitPanelController> {
  const controller = new GitPanelController(client, () => {})
  controller.syncWorkspace(workspaceId)
  await vi.waitFor(() => { expect(controller.snapshot.getSnapshot().phase).toBe('ready') })
  return controller
}

describe('GitPanelController', () => {
  it('loads repository data and refreshes when the page syncs the same Workspace again', async () => {
    const client = remote()
    const controller = await ready(client)
    expect(controller.snapshot.getSnapshot()).toMatchObject({
      workspaceId, phase: 'ready', view: 'history', status: status(), history: history(), branches: branches(),
    })
    expect(vi.mocked(client.status)).toHaveBeenCalledWith({ workspaceId }, expect.any(AbortSignal))
    expect(vi.mocked(client.history)).toHaveBeenCalledWith({ workspaceId }, expect.any(AbortSignal))
    expect(vi.mocked(client.branches)).toHaveBeenCalledWith({ workspaceId }, expect.any(AbortSignal))

    controller.syncWorkspace(workspaceId)
    await vi.waitFor(() => { expect(vi.mocked(client.status)).toHaveBeenCalledTimes(2) })
    await vi.waitFor(() => { expect(controller.snapshot.getSnapshot().pending).toBeUndefined() })
    expect(controller.snapshot.getSnapshot().phase).toBe('ready')
  })

  it('does not load history or branches for a directory outside Git', async () => {
    const client = remote()
    vi.mocked(client.status).mockResolvedValueOnce(ok(status({
      repository: null,
      changes: [],
      remotes: [],
      branch: { name: null, oid: null, detached: false, upstream: null, ahead: 0, behind: 0 },
    })))
    const controller = await ready(client)
    expect(controller.snapshot.getSnapshot()).toMatchObject({
      phase: 'ready', status: { repository: null, changes: [] },
    })
    expect(client.history).not.toHaveBeenCalled()
    expect(client.branches).not.toHaveBeenCalled()
  })

  it('loads commit and working-change details and ignores a superseded detail response', async () => {
    const client = remote()
    const controller = await ready(client)
    controller.selectCommit(firstCommit.hash)
    await vi.waitFor(() => {
      expect(controller.snapshot.getSnapshot().detail).toMatchObject({
        loading: false, selection: { kind: 'commit', hash: firstCommit.hash }, commit: detail(),
      })
    })
    expect(vi.mocked(client.commitDetail)).toHaveBeenCalledWith(
      { workspaceId, commit: firstCommit.hash }, expect.any(AbortSignal),
    )

    controller.selectChange({ id: 'worktree:src/file.ts', path: 'src/file.ts', staged: false })
    await vi.waitFor(() => {
      expect(controller.snapshot.getSnapshot().detail).toMatchObject({
        loading: false,
        selection: { kind: 'change', id: 'worktree:src/file.ts', path: 'src/file.ts', staged: false },
        diff: diff(),
      })
    })
    expect(vi.mocked(client.diff)).toHaveBeenCalledWith(
      { workspaceId, path: 'src/file.ts', staged: false }, expect.any(AbortSignal),
    )

    const slow = Promise.withResolvers<RemoteResult<GitCommitDetail>>()
    const fast = Promise.withResolvers<RemoteResult<GitCommitDetail>>()
    vi.mocked(client.commitDetail).mockImplementation(request => request.commit === firstCommit.hash
      ? slow.promise
      : fast.promise)
    controller.selectCommit(firstCommit.hash)
    controller.selectCommit(secondCommit.hash)
    fast.resolve(ok(detail(secondCommit)))
    await vi.waitFor(() => {
      expect(controller.snapshot.getSnapshot().detail).toMatchObject({
        loading: false, selection: { kind: 'commit', hash: secondCommit.hash }, commit: detail(secondCommit),
      })
    })
    slow.resolve(ok(detail(firstCommit)))
    await Promise.resolve()
    expect(controller.snapshot.getSnapshot().detail).toMatchObject({
      loading: false, selection: { kind: 'commit', hash: secondCommit.hash }, commit: detail(secondCommit),
    })
  })

  it('appends history pages and keeps earlier rows when a later page fails', async () => {
    const client = remote()
    vi.mocked(client.history).mockImplementation(async (request) => {
      if ((request.skip ?? 0) === 0) return ok({ commits: [firstCommit], hasMore: true })
      if (request.skip === 1) return ok({ commits: [secondCommit], hasMore: false })
      return failed()
    })
    const controller = await ready(client)
    controller.loadMoreHistory()
    await vi.waitFor(() => {
      expect(controller.snapshot.getSnapshot().history).toEqual({ commits: [firstCommit, secondCommit], hasMore: false })
    })
    expect(vi.mocked(client.history)).toHaveBeenLastCalledWith(
      { workspaceId, skip: 1 }, expect.any(AbortSignal),
    )

    vi.mocked(client.history).mockImplementation(async request => (request.skip ?? 0) === 0
      ? ok({ commits: [firstCommit], hasMore: true })
      : failed())
    controller.refresh()
    await vi.waitFor(() => {
      const snapshot = controller.snapshot.getSnapshot()
      expect(snapshot.pending).toBeUndefined()
      expect(snapshot.history).toEqual({ commits: [firstCommit], hasMore: true })
    })
    controller.loadMoreHistory()
    await vi.waitFor(() => { expect(controller.snapshot.getSnapshot().loadError).toBeDefined() })
    expect(controller.snapshot.getSnapshot().history).toEqual({ commits: [firstCommit], hasMore: true })
    expect(controller.snapshot.getSnapshot().historyMore).toBe(false)
  })

  it('reports a successful mutation, refreshes data, and keeps the message outcome on failure', async () => {
    const client = remote()
    const reported: GitMutationOperation[] = []
    const controller = new GitPanelController(client, operation => reported.push(operation))
    controller.syncWorkspace(workspaceId)
    await vi.waitFor(() => { expect(controller.snapshot.getSnapshot().phase).toBe('ready') })

    await expect(controller.commit('Add feature')).resolves.toBe(true)
    expect(reported).toEqual(['commit'])
    expect(controller.snapshot.getSnapshot()).toMatchObject({
      pending: undefined, actionError: undefined, view: 'history',
    })
    expect(vi.mocked(client.commit)).toHaveBeenCalledWith(
      { workspaceId, message: 'Add feature' }, expect.any(AbortSignal),
    )
    expect(vi.mocked(client.status)).toHaveBeenCalledTimes(2)

    vi.mocked(client.push).mockResolvedValueOnce({
      ok: false,
      error: new RemoteError('workspace-git/no-upstream', 'no upstream', { operation: 'push' }),
    })
    controller.push()
    await vi.waitFor(() => {
      expect(controller.snapshot.getSnapshot().actionError).toMatchObject({
        operation: 'push', failure: { code: 'workspace-git/no-upstream' },
      })
    })
    expect(controller.snapshot.getSnapshot().pending).toBeUndefined()
    expect(controller.snapshot.getSnapshot().status).toEqual(status())

    vi.mocked(client.commit).mockResolvedValueOnce({
      ok: false,
      error: new RemoteError('workspace-git/bad-message', 'message too long', { reason: 'too-long' }),
    })
    await expect(controller.commit('long message')).resolves.toBe(false)
    expect(controller.snapshot.getSnapshot().actionError).toMatchObject({
      operation: 'commit', failure: { code: 'workspace-git/bad-message', reason: 'too-long' },
    })
  })

  it('reports a rejected carrier call without changing loaded rows', async () => {
    const client = remote()
    const controller = await ready(client)
    vi.mocked(client.fetch).mockRejectedValueOnce(new Error('socket closed'))
    controller.fetch()
    await vi.waitFor(() => { expect(controller.snapshot.getSnapshot().actionError).toBeDefined() })
    expect(controller.snapshot.getSnapshot()).toMatchObject({
      phase: 'ready', status: status(), pending: undefined,
      actionError: { operation: 'fetch', failure: { code: 'transport' } },
    })
  })

  it('loads one commit file diff on demand, passes rename paths, and ignores superseded file responses', async () => {
    const client = remote()
    const controller = await ready(client)
    await vi.waitFor(() => {
      expect(controller.snapshot.getSnapshot().detail?.commit).toEqual(detail())
    })
    expect(client.commitFileDiff).not.toHaveBeenCalled()
    expect(controller.snapshot.getSnapshot().detail?.selectedFile).toBeUndefined()
    expect(controller.snapshot.getSnapshot().detail?.fileDiff).toBeUndefined()

    const file = { path: 'src/file.ts', kind: 'modified' as const }
    controller.selectCommitFile(file)
    await vi.waitFor(() => {
      expect(controller.snapshot.getSnapshot().detail).toMatchObject({
        selectedFile: file, fileLoading: false, fileDiff: fileDiff(),
      })
    })
    expect(vi.mocked(client.commitFileDiff)).toHaveBeenCalledWith(
      { workspaceId, commit: firstCommit.hash, path: 'src/file.ts' }, expect.any(AbortSignal),
    )

    const renamed = { path: 'src/new.ts', previousPath: 'src/old.ts', kind: 'renamed' as const }
    vi.mocked(client.commitFileDiff).mockResolvedValueOnce(ok(fileDiff('src/new.ts')))
    controller.selectCommitFile(renamed)
    await vi.waitFor(() => {
      expect(controller.snapshot.getSnapshot().detail).toMatchObject({
        selectedFile: renamed, fileDiff: { path: 'src/new.ts' },
      })
    })
    expect(vi.mocked(client.commitFileDiff)).toHaveBeenLastCalledWith(
      { workspaceId, commit: firstCommit.hash, path: 'src/new.ts', previousPath: 'src/old.ts' },
      expect.any(AbortSignal),
    )

    const slow = Promise.withResolvers<RemoteResult<GitCommitFileDiff>>()
    const fast = Promise.withResolvers<RemoteResult<GitCommitFileDiff>>()
    vi.mocked(client.commitFileDiff).mockImplementation(request => request.path === 'slow.ts'
      ? slow.promise
      : fast.promise)
    controller.selectCommitFile({ path: 'slow.ts', kind: 'modified' })
    controller.selectCommitFile({ path: 'fast.ts', kind: 'modified' })
    fast.resolve(ok(fileDiff('fast.ts')))
    await vi.waitFor(() => {
      expect(controller.snapshot.getSnapshot().detail).toMatchObject({
        selectedFile: { path: 'fast.ts' }, fileLoading: false, fileDiff: { path: 'fast.ts' },
      })
    })
    slow.resolve(ok(fileDiff('slow.ts')))
    await Promise.resolve()
    expect(controller.snapshot.getSnapshot().detail).toMatchObject({
      selectedFile: { path: 'fast.ts' }, fileLoading: false, fileDiff: { path: 'fast.ts' },
    })
  })

  it('retries only the selected file diff after a file failure', async () => {
    const client = remote()
    const controller = await ready(client)
    await vi.waitFor(() => {
      expect(controller.snapshot.getSnapshot().detail?.loading).toBe(false)
    })
    const detailCalls = vi.mocked(client.commitDetail).mock.calls.length
    vi.mocked(client.commitFileDiff).mockResolvedValueOnce(failed())
    controller.selectCommitFile({ path: 'src/file.ts', kind: 'modified' })
    await vi.waitFor(() => {
      expect(controller.snapshot.getSnapshot().detail).toMatchObject({
        selectedFile: { path: 'src/file.ts' },
        fileLoading: false,
        fileError: { code: 'gateway/internal' },
      })
    })
    controller.retryDetail()
    await vi.waitFor(() => {
      expect(controller.snapshot.getSnapshot().detail).toMatchObject({
        selectedFile: { path: 'src/file.ts' }, fileLoading: false, fileDiff: fileDiff(),
      })
    })
    expect(controller.snapshot.getSnapshot().detail?.fileError).toBeUndefined()
    expect(vi.mocked(client.commitDetail)).toHaveBeenCalledTimes(detailCalls)
    expect(vi.mocked(client.commitFileDiff)).toHaveBeenCalledTimes(2)
  })

  it('refreshes only status after index and synchronization mutations and keeps the loaded lists', async () => {
    const client = remote()
    const controller = await ready(client)
    const initial = controller.snapshot.getSnapshot()
    expect(initial.history).toBeDefined()
    expect(initial.branches).toBeDefined()

    await controller.commit('not staged')
    expect(vi.mocked(client.status)).toHaveBeenCalledTimes(2)
    expect(vi.mocked(client.history)).toHaveBeenCalledTimes(2)
    expect(vi.mocked(client.branches)).toHaveBeenCalledTimes(2)

    const beforeIndex = controller.snapshot.getSnapshot()
    controller.stage('src/file.ts')
    await vi.waitFor(() => { expect(controller.snapshot.getSnapshot().pending).toBeUndefined() })
    const afterStage = controller.snapshot.getSnapshot()
    expect(vi.mocked(client.status)).toHaveBeenCalledTimes(3)
    expect(vi.mocked(client.history)).toHaveBeenCalledTimes(2)
    expect(vi.mocked(client.branches)).toHaveBeenCalledTimes(2)
    expect(afterStage.history).toBe(beforeIndex.history)
    expect(afterStage.branches).toBe(beforeIndex.branches)

    controller.fetch()
    await vi.waitFor(() => { expect(controller.snapshot.getSnapshot().pending).toBeUndefined() })
    controller.push()
    await vi.waitFor(() => { expect(controller.snapshot.getSnapshot().pending).toBeUndefined() })
    expect(vi.mocked(client.status)).toHaveBeenCalledTimes(5)
    expect(vi.mocked(client.history)).toHaveBeenCalledTimes(2)
    expect(vi.mocked(client.branches)).toHaveBeenCalledTimes(2)
    expect(controller.snapshot.getSnapshot().history).toBe(beforeIndex.history)
    expect(controller.snapshot.getSnapshot().branches).toBe(beforeIndex.branches)
  })
})
