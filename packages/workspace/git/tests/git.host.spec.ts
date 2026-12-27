/** Workspace Git queries, working index mutations, history, branches, and remotes. */

import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import WorkspaceGitController, { type Config } from '../src/index.ts'

const cleanups: Array<() => Promise<unknown>> = []
const signal = new AbortController().signal

afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
})

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

async function directory(prefix: string): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), prefix)))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  return root
}

async function initializeRepository(root: string): Promise<void> {
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'config', 'user.name', 'Git Test')
  git(root, 'config', 'user.email', 'git-test@example.com')
  await writeFile(join(root, 'readme.md'), 'first\n')
  git(root, 'add', 'readme.md')
  git(root, 'commit', '-q', '-m', 'Initial commit', '-m', 'Longer description')
  await writeFile(join(root, 'readme.md'), 'second\n')
  await writeFile(join(root, 'second.txt'), 'second file\n')
  git(root, 'add', 'second.txt')
  git(root, 'commit', '-q', '-m', 'Add second file')
}

async function service(root: string, overrides: Config = {}) {
  const ctx = new Context()
  cleanups.push(() => ctx.fiber.dispose())
  await ctx.plugin(LocalSubprocessRuntime)
  const workspaceId = WorkspaceId('workspace')
  const missingId = WorkspaceId('missing')
  const directories = new Map([['env', root]])
  ctx.provide('workspaceRegistry', {
    get: (id: WorkspaceId) => id === workspaceId ? { defaultEnvironmentId: 'env' } : undefined,
    environments: {
      mainDirectory: (id: string) => {
        const path = directories.get(id)
        if (path === undefined) throw new Error(`unknown environment ${id}`)
        return path
      },
    },
  } as never)
  const controller = new WorkspaceGitController(ctx, {
    gitCommand: 'git', queryTimeoutMs: 10_000, operationTimeoutMs: 20_000,
    historyPageSize: 2, maxDiffBytes: 64 * 1024, maxStatusBytes: 256 * 1024,
    ...overrides,
  })
  return { controller, workspaceId, missingId }
}

describe('WorkspaceGitController reads', () => {
  it('returns repository, status, branch, history, commit detail, and working diffs', async () => {
    const root = await directory('dsh-workspace-git-read-')
    await initializeRepository(root)
    await writeFile(join(root, 'readme.md'), 'working change\n')
    await writeFile(join(root, 'staged.txt'), 'staged content\n')
    git(root, 'add', 'staged.txt')
    await writeFile(join(root, 'untracked.txt'), 'untracked\n')
    const { controller, workspaceId } = await service(root)

    const status = await controller.status({ workspaceId }, signal)
    expect(status.repository?.root).toBe(root)
    expect(status.branch).toMatchObject({ name: 'main', detached: false, upstream: null, ahead: 0, behind: 0 })
    expect(status.branch.oid).toMatch(/^[0-9a-f]{40}$/)
    expect(status.remotes).toEqual([])
    expect(status.changesTruncated).toBe(false)
    expect(status.changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'readme.md', kind: 'modified', staged: false }),
      expect.objectContaining({ path: 'staged.txt', kind: 'added', staged: true }),
      expect.objectContaining({ path: 'untracked.txt', kind: 'untracked', staged: false }),
    ]))

    const branches = await controller.branches({ workspaceId }, signal)
    expect(branches.branches).toEqual([{ name: 'main', current: true, upstream: null }])

    const history = await controller.history({ workspaceId }, signal)
    expect(history.commits.map(commit => commit.subject)).toEqual(['Add second file', 'Initial commit'])
    expect(history.hasMore).toBe(false)
    expect(history.commits[0]?.parents).toEqual([history.commits[1]?.hash])
    expect(history.commits[1]?.parents).toEqual([])
    const initial = history.commits[1]
    expect(initial).toBeDefined()
    const detail = await controller.commitDetail({ workspaceId, commit: initial!.hash }, signal)
    expect(detail.summary.subject).toBe('Initial commit')
    expect(detail.body).toBe('Longer description')
    expect(detail.files).toEqual([{ path: 'readme.md', kind: 'added' }])
    expect('patch' in detail).toBe(false)

    const working = await controller.diff({ workspaceId, path: 'readme.md', staged: false }, signal)
    expect(working.patch).toContain('-first')
    expect(working.patch).toContain('+working change')
    const staged = await controller.diff({ workspaceId, path: 'staged.txt', staged: true }, signal)
    expect(staged.patch).toContain('+staged content')
    const untracked = await controller.diff({ workspaceId, path: 'untracked.txt', staged: false }, signal)
    expect(untracked.patch).toBe('')
    await expect(controller.diff({ workspaceId, path: '../outside', staged: false }, signal))
      .rejects.toMatchObject({ code: 'workspace-git/bad-path' })
  }, 20_000)

  it('paginates history and reports a missing repository as a null status', async () => {
    const root = await directory('dsh-workspace-git-page-')
    await initializeRepository(root)
    const { controller, workspaceId } = await service(root)
    const first = await controller.history({ workspaceId, skip: 0 }, signal)
    expect(first.commits.map(commit => commit.subject)).toEqual(['Add second file', 'Initial commit'])
    expect(first.hasMore).toBe(false)
    const second = await controller.history({ workspaceId, skip: 1 }, signal)
    expect(second.commits.map(commit => commit.subject)).toEqual(['Initial commit'])
    expect(second.hasMore).toBe(false)

    const plain = await directory('dsh-workspace-git-plain-')
    await mkdir(join(plain, 'folder'))
    const plainService = await service(plain)
    const status = await plainService.controller.status({ workspaceId: plainService.workspaceId }, signal)
    expect(status.repository).toBeNull()
    expect(status.changes).toEqual([])
    expect(status.branch.name).toBeNull()
    await expect(plainService.controller.history({ workspaceId: plainService.workspaceId }, signal))
      .rejects.toMatchObject({ code: 'workspace-git/not-a-repository' })
    await expect(plainService.controller.status({ workspaceId: plainService.missingId }, signal))
      .rejects.toMatchObject({ code: 'workspace-git/workspace-not-found' })
  }, 20_000)

  it('lists merge and rename files relative to the first parent and loads one file diff at a time', async () => {
    const root = await directory('dsh-workspace-git-files-')
    git(root, 'init', '-q', '-b', 'main')
    git(root, 'config', 'user.name', 'Git Test')
    git(root, 'config', 'user.email', 'git-test@example.com')
    await writeFile(join(root, 'base.txt'), 'base\n')
    await writeFile(join(root, 'keep.txt'), 'keep\n')
    git(root, 'add', 'base.txt', 'keep.txt')
    git(root, 'commit', '-q', '-m', 'Root commit')
    const rootHash = git(root, 'rev-parse', 'HEAD')
    git(root, 'branch', 'feature')
    await writeFile(join(root, 'base.txt'), 'base\nmain\n')
    await writeFile(join(root, 'main.txt'), 'main\n')
    git(root, 'add', 'base.txt', 'main.txt')
    git(root, 'commit', '-q', '-m', 'Main changes')
    const mainHash = git(root, 'rev-parse', 'HEAD')
    git(root, 'switch', '-q', 'feature')
    await writeFile(join(root, 'keep.txt'), 'keep\nfeature\n')
    await writeFile(join(root, 'feature.txt'), 'feature\n')
    git(root, 'add', 'keep.txt', 'feature.txt')
    git(root, 'commit', '-q', '-m', 'Feature changes')
    git(root, 'mv', 'feature.txt', 'renamed.txt')
    git(root, 'commit', '-q', '-m', 'Rename feature')
    const featureHash = git(root, 'rev-parse', 'HEAD')
    git(root, 'switch', '-q', 'main')
    git(root, 'merge', '--no-ff', '-q', 'feature', '-m', 'Merge feature')
    const mergeHash = git(root, 'rev-parse', 'HEAD')
    const { controller, workspaceId } = await service(root, { historyPageSize: 10 })
    const request = { workspaceId }

    const history = await controller.history(request, signal)
    const positions = new Map(history.commits.map((commit, index) => [commit.hash, index]))
    const merge = history.commits.find(commit => commit.hash === mergeHash)
    expect(merge?.parents).toEqual([mainHash, featureHash])
    expect(history.commits.find(commit => commit.hash === rootHash)?.parents).toEqual([])
    for (const commit of history.commits) {
      for (const parent of commit.parents) {
        const childIndex = positions.get(commit.hash)
        const parentIndex = positions.get(parent)
        if (childIndex === undefined || parentIndex === undefined) continue
        expect(parentIndex, `${commit.subject} precedes its parent`).toBeGreaterThan(childIndex)
      }
    }

    const rootDetail = await controller.commitDetail({ workspaceId, commit: rootHash }, signal)
    expect(rootDetail.files).toHaveLength(2)
    expect(rootDetail.files).toEqual(expect.arrayContaining([
      { path: 'base.txt', kind: 'added' },
      { path: 'keep.txt', kind: 'added' },
    ]))
    expect('patch' in rootDetail).toBe(false)
    const mainDetail = await controller.commitDetail({ workspaceId, commit: mainHash }, signal)
    expect(mainDetail.files).toEqual(expect.arrayContaining([
      { path: 'base.txt', kind: 'modified' },
      { path: 'main.txt', kind: 'added' },
    ]))
    expect(mainDetail.files).toHaveLength(2)
    const mergeDetail = await controller.commitDetail({ workspaceId, commit: mergeHash }, signal)
    expect(mergeDetail.files).toEqual(expect.arrayContaining([
      { path: 'keep.txt', kind: 'modified' },
      { path: 'renamed.txt', kind: 'added' },
    ]))
    expect(mergeDetail.files.some(file => file.path === 'feature.txt')).toBe(false)
    const renameDetail = await controller.commitDetail({ workspaceId, commit: featureHash }, signal)
    expect(renameDetail.files).toEqual([
      { path: 'renamed.txt', previousPath: 'feature.txt', kind: 'renamed' },
    ])

    const rootFile = await controller.commitFileDiff({ workspaceId, commit: rootHash, path: 'base.txt' }, signal)
    expect(rootFile.patch).toContain('+base')
    expect(rootFile.path).toBe('base.txt')
    expect(rootFile.truncated).toBe(false)
    const renameFile = await controller.commitFileDiff({
      workspaceId, commit: featureHash, path: 'renamed.txt', previousPath: 'feature.txt',
    }, signal)
    expect(renameFile.patch).toContain('rename from feature.txt')
    expect(renameFile.patch).toContain('rename to renamed.txt')
    const mergeFile = await controller.commitFileDiff({
      workspaceId, commit: mergeHash, path: 'renamed.txt',
    }, signal)
    expect(mergeFile.patch).toContain('+feature')
    await expect(controller.commitFileDiff({ workspaceId, commit: mergeHash, path: '../outside' }, signal))
      .rejects.toMatchObject({ code: 'workspace-git/bad-path' })
    await expect(controller.commitFileDiff({ workspaceId, commit: mergeHash, path: 'renamed.txt', previousPath: '../outside' }, signal))
      .rejects.toMatchObject({ code: 'workspace-git/bad-path' })
    await expect(controller.commitFileDiff({ workspaceId, commit: '0'.repeat(40), path: 'base.txt' }, signal))
      .rejects.toMatchObject({ code: 'workspace-git/bad-commit' })
  }, 20_000)

  it('truncates one commit file diff at the configured byte cap', async () => {
    const root = await directory('dsh-workspace-git-bigdiff-')
    git(root, 'init', '-q', '-b', 'main')
    git(root, 'config', 'user.name', 'Git Test')
    git(root, 'config', 'user.email', 'git-test@example.com')
    await writeFile(join(root, 'big.txt'), `${'x'.repeat(5_000)}\n`)
    git(root, 'add', 'big.txt')
    git(root, 'commit', '-q', '-m', 'Big file')
    const commit = git(root, 'rev-parse', 'HEAD')
    const { controller, workspaceId } = await service(root, { maxDiffBytes: 1_024 })
    const diff = await controller.commitFileDiff({ workspaceId, commit, path: 'big.txt' }, signal)
    expect(diff.truncated).toBe(true)
    expect(Buffer.byteLength(diff.patch, 'utf8')).toBeLessThanOrEqual(1_024)
  }, 20_000)
})

describe('WorkspaceGitController mutations', () => {
  it('stages, unstages, commits, and rejects empty or unstaged commits', async () => {
    const root = await directory('dsh-workspace-git-write-')
    await initializeRepository(root)
    await writeFile(join(root, 'readme.md'), 'working change\n')
    await writeFile(join(root, 'extra.txt'), 'extra\n')
    const { controller, workspaceId } = await service(root)
    const request = { workspaceId }

    await controller.stage({ ...request, path: 'readme.md' }, signal)
    expect((await controller.status(request, signal)).changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'readme.md', kind: 'modified', staged: true }),
      expect.objectContaining({ path: 'extra.txt', kind: 'untracked', staged: false }),
    ]))
    await controller.unstage({ ...request, path: 'readme.md' }, signal)
    expect((await controller.status(request, signal)).changes.some(change => change.path === 'readme.md' && change.staged)).toBe(false)

    await controller.stageAll(request, signal)
    const staged = await controller.status(request, signal)
    expect(staged.changes.some(change => change.path === 'extra.txt' && change.kind === 'added' && change.staged)).toBe(true)
    await controller.unstageAll(request, signal)
    expect((await controller.status(request, signal)).changes.every(change => !change.staged)).toBe(true)

    await controller.stage({ ...request, path: 'extra.txt' }, signal)
    await expect(controller.commit({ ...request, message: '   ' }, signal))
      .rejects.toMatchObject({ code: 'workspace-git/bad-message', details: { reason: 'empty' } })
    const committed = await controller.commit({ ...request, message: 'Add extra file' }, signal)
    expect(committed).toEqual({ operation: 'commit' })
    const history = await controller.history(request, signal)
    expect(history.commits[0]?.subject).toBe('Add extra file')
    const after = await controller.status(request, signal)
    expect(after.changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'readme.md', kind: 'modified', staged: false }),
    ]))
    await expect(controller.commit({ ...request, message: 'Nothing here' }, signal))
      .rejects.toMatchObject({ code: 'workspace-git/nothing-to-commit' })
  }, 20_000)

  it('creates a repository, switches local branches, and rejects unknown branch and commit ids', async () => {
    const root = await directory('dsh-workspace-git-branch-')
    const { controller, workspaceId } = await service(root)
    const request = { workspaceId }
    expect((await controller.status(request, signal)).repository).toBeNull()
    await controller.init(request, signal)
    expect((await controller.status(request, signal)).repository?.root).toBe(root)
    expect(await controller.history(request, signal)).toEqual({ commits: [], hasMore: false })

    const initialBranch = (await controller.status(request, signal)).branch.name
    expect(initialBranch).not.toBeNull()
    await writeFile(join(root, 'file.txt'), 'content\n')
    git(root, 'add', 'file.txt')
    git(root, 'commit', '-q', '-m', 'Initial')
    git(root, 'branch', 'feature')
    const branches = await controller.branches(request, signal)
    expect(branches.branches).toEqual(expect.arrayContaining([
      { name: 'feature', current: false, upstream: null },
      { name: initialBranch, current: true, upstream: null },
    ]))
    await controller.checkout({ ...request, branch: 'feature' }, signal)
    expect((await controller.status(request, signal)).branch.name).toBe('feature')
    await expect(controller.checkout({ ...request, branch: 'missing' }, signal))
      .rejects.toMatchObject({ code: 'workspace-git/bad-branch' })
    await expect(controller.commitDetail({ ...request, commit: 'not-a-hash' }, signal))
      .rejects.toMatchObject({ code: 'workspace-git/bad-commit' })
    await expect(controller.commitDetail({ ...request, commit: '0'.repeat(40) }, signal))
      .rejects.toMatchObject({ code: 'workspace-git/bad-commit' })
  }, 20_000)

  it('fetches, fast-forward pulls, and pushes against a local bare remote', async () => {
    const parent = await directory('dsh-workspace-git-remote-')
    const remote = join(parent, 'remote.git')
    const local = join(parent, 'local')
    const other = join(parent, 'other')
    await mkdir(remote)
    await mkdir(local)
    await mkdir(other)
    git(remote, 'init', '--bare', '-q', '-b', 'main')
    git(local, 'init', '-q', '-b', 'main')
    git(local, 'config', 'user.name', 'Git Test')
    git(local, 'config', 'user.email', 'git-test@example.com')
    await writeFile(join(local, 'file.txt'), 'one\n')
    git(local, 'add', 'file.txt')
    git(local, 'commit', '-q', '-m', 'First')
    git(local, 'remote', 'add', 'origin', remote)
    git(local, 'push', '-q', '-u', 'origin', 'main')
    git(parent, 'clone', '-q', remote, other)
    git(other, 'config', 'user.name', 'Git Test')
    git(other, 'config', 'user.email', 'git-test@example.com')
    await writeFile(join(other, 'remote.txt'), 'remote\n')
    git(other, 'add', 'remote.txt')
    git(other, 'commit', '-q', '-m', 'Remote change')
    git(other, 'push', '-q')

    const { controller, workspaceId } = await service(local)
    const request = { workspaceId }
    await controller.fetch(request, signal)
    const fetched = await controller.status(request, signal)
    expect(fetched.branch).toMatchObject({ name: 'main', upstream: 'origin/main', ahead: 0, behind: 1 })
    await controller.pull(request, signal)
    expect((await controller.status(request, signal)).branch).toMatchObject({ ahead: 0, behind: 0 })
    expect(await controller.history(request, signal).then(history => history.commits[0]?.subject)).toBe('Remote change')

    await writeFile(join(local, 'local.txt'), 'local\n')
    await controller.stageAll(request, signal)
    await controller.commit({ ...request, message: 'Local change' }, signal)
    const beforePush = await controller.status(request, signal)
    expect(beforePush.branch.ahead).toBe(1)
    await controller.push(request, signal)
    expect((await controller.status(request, signal)).branch.ahead).toBe(0)
    expect(git(remote, 'log', '-1', '--format=%s')).toBe('Local change')
  }, 20_000)
})
