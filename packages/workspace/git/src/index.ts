/**
 * Workspace Git Host service and `workspaceGit` Remote owner. The service
 * resolves the authorized Workspace directory on the Host, runs Git without a
 * shell or repository hooks, and returns bounded status, history, diffs, and
 * explicit branch, index, and network-operation acknowledgements.
 * @module @deepseek-ai/dsh-workspace-git
 */

import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-subprocess'
import type {} from '@deepseek-ai/dsh-workspace'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import {
  emptyBranchState, parseBranches, parseCommitRecord, parseHistory, parseNameStatus, parseStatus,
} from './parse.ts'
import {
  gitCommandFailed, GitCommandRunner, requireGitSuccess, type GitRunOptions,
} from './runner.ts'
import type {
  GitBranches, GitBranchRequest, GitCommitDetail, GitCommitDetailRequest, GitCommitFileDiff, GitCommitFileDiffRequest,
  GitCommitRequest, GitDiff, GitDiffRequest, GitHistory, GitHistoryRequest, GitOperation, GitOperationValue,
  GitPathRequest, GitStatus, GitStatusRequest, GitWorkspaceRequest, WorkspaceId,
} from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Host Git capability backing the generated `ctx.remote.workspaceGit` namespace. */
    workspaceGit: WorkspaceGitController
  }
}

/** Deployment limits and the Git executable used by the Workspace Git Remote. */
export interface Config {
  /** Git executable name or fully qualified path resolved by the Host subprocess provider. */
  readonly gitCommand?: string
  /** Deadline for read commands such as status, history, branches, and diffs. */
  readonly queryTimeoutMs?: number
  /** Deadline for fetch, pull, push, checkout, index changes, commit, and init. */
  readonly operationTimeoutMs?: number
  /** Commits requested per history page, including the look-ahead row that decides `hasMore`. */
  readonly historyPageSize?: number
  /** Maximum patch bytes returned by one commit or working-tree diff. */
  readonly maxDiffBytes?: number
  /** Maximum stdout bytes requested for status, branch, and history queries. */
  readonly maxStatusBytes?: number
}

type ResolvedConfig = Config & {
  readonly gitCommand: string
  readonly queryTimeoutMs: number
  readonly operationTimeoutMs: number
  readonly historyPageSize: number
  readonly maxDiffBytes: number
  readonly maxStatusBytes: number
}

/** Maximum commit message characters accepted by the Host. */
const MAX_COMMIT_MESSAGE_LENGTH = 10_000

interface ActiveMutation {
  readonly operation: GitOperation
  readonly token: symbol
}

/**
 * Host owner of the `workspaceGit` Remote. Each call names a Workspace and is
 * checked against that Workspace resource before invocation; this service
 * never accepts a caller-supplied filesystem path or arbitrary Git arguments.
 */
export default class WorkspaceGitController extends TypertRemoteService {
  static inject = ['subprocess', 'workspaceRegistry']

  static Config: z<Config, ResolvedConfig> = z.object({
    gitCommand: z.string().min(1).default('git'),
    queryTimeoutMs: z.natural().min(1).max(600_000).default(15_000),
    operationTimeoutMs: z.natural().min(1).max(600_000).default(120_000),
    historyPageSize: z.natural().min(1).max(100).default(50),
    maxDiffBytes: z.natural().min(1_024).max(16 * 1024 * 1024).default(256 * 1024),
    maxStatusBytes: z.natural().min(16 * 1024).max(64 * 1024 * 1024).default(1024 * 1024),
  })

  private readonly config: ResolvedConfig
  private readonly git: GitCommandRunner
  private readonly mutations = new Map<WorkspaceId, ActiveMutation>()

  /**
   * @param ctx - Host context with Workspace registry and subprocess services.
   * @param config - deployment Git executable and command limits.
   */
  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'workspaceGit')
    this.config = WorkspaceGitController.Config(config)
    this.git = new GitCommandRunner(ctx.subprocess, this.config)
  }

  /**
   * Read the enclosing repository, branch, remotes, and working changes.
   * @param request - Workspace to inspect.
   * @param signal - caller cancellation for both Git queries.
   * @returns the repository summary; `repository` is null outside a Git working tree.
   */
  @Remote({ resources: { workspace: request => request.workspaceId } })
  async status(request: GitStatusRequest, signal: AbortSignal): Promise<GitStatus> {
    const cwd = await this.workspaceDirectory(request.workspaceId)
    const root = await this.locate(cwd, 'status', this.config.queryTimeoutMs, signal)
    if (root === null) {
      return {
        repository: null, branch: emptyBranchState(), changes: [], changesTruncated: false, remotes: [],
      }
    }
    const options = this.commandOptions(root, 'status', signal, this.config.queryTimeoutMs, this.config.maxStatusBytes)
    const [statusResult, remotesResult] = await Promise.all([
      this.git.run(['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'], options),
      this.git.run(['remote'], options),
    ])
    requireGitSuccess('status', statusResult)
    requireGitSuccess('status', remotesResult)
    if (remotesResult.stdoutTruncated) {
      throw new RemoteError('workspace-git/output-too-large', 'remote list exceeded its configured cap', {
        operation: 'status', limit: this.config.maxStatusBytes,
      })
    }
    const parsed = parseStatus(statusResult.stdout)
    return {
      repository: { root },
      branch: parsed.branch,
      changes: parsed.changes,
      changesTruncated: statusResult.stdoutTruncated,
      remotes: remotesResult.stdout.split(/\r?\n/).filter(line => line !== ''),
    }
  }

  /**
   * Read one page of commit history in topological order, with children before parents.
   * @param request - Workspace and number of leading commits to skip.
   * @param signal - caller cancellation.
   * @returns the page and whether an older commit remains.
   */
  @Remote({ resources: { workspace: request => request.workspaceId } })
  async history(request: GitHistoryRequest, signal: AbortSignal): Promise<GitHistory> {
    const skip = request.skip ?? 0
    if (!Number.isSafeInteger(skip) || skip < 0) {
      throw new RemoteError('gateway/bad-request', 'history skip must be a non-negative safe integer', {})
    }
    const root = await this.repositoryRoot(request.workspaceId, 'history', signal)
    const options = this.commandOptions(root, 'history', signal, this.config.queryTimeoutMs, this.config.maxStatusBytes)
    const head = await this.git.run(['rev-parse', '--verify', '--quiet', 'HEAD'], options)
    if (head.exitCode !== 0) {
      if (head.stdout.trim() === '' && head.stderr.trim() === '') return { commits: [], hasMore: false }
      throw gitCommandFailed('history', head)
    }
    const limit = this.config.historyPageSize
    const result = await this.git.run([
      'log', '--topo-order', '-z', '--no-color', '--format=%H%n%h%n%P%n%an%n%aI%n%D%n%s',
      '-n', String(limit + 1), `--skip=${String(skip)}`, 'HEAD',
    ], options)
    requireGitSuccess('history', result)
    if (result.stdoutTruncated) {
      throw new RemoteError('workspace-git/output-too-large', 'history output exceeded its configured cap', {
        operation: 'history', limit: this.config.maxStatusBytes,
      })
    }
    const commits = parseHistory(result.stdout)
    return { commits: commits.slice(0, limit), hasMore: commits.length > limit }
  }

  /**
   * List local branches for the branch selector.
   * @param request - Workspace to inspect.
   * @param signal - caller cancellation.
   * @returns local branches with their current and upstream markers.
   */
  @Remote({ resources: { workspace: request => request.workspaceId } })
  async branches(request: GitWorkspaceRequest, signal: AbortSignal): Promise<GitBranches> {
    const root = await this.repositoryRoot(request.workspaceId, 'branches', signal)
    const result = await this.git.run([
      'branch', '--no-color', '--format=%(HEAD)%00%(refname:short)%00%(upstream:short)',
    ], this.commandOptions(root, 'branches', signal, this.config.queryTimeoutMs, this.config.maxStatusBytes))
    requireGitSuccess('branches', result)
    if (result.stdoutTruncated) {
      throw new RemoteError('workspace-git/output-too-large', 'branch output exceeded its configured cap', {
        operation: 'branches', limit: this.config.maxStatusBytes,
      })
    }
    return { branches: parseBranches(result.stdout) }
  }

  /**
   * Read one commit's metadata, message, and changed files.
   * @param request - Workspace and full commit object id.
   * @param signal - caller cancellation.
   * @returns the commit detail with paths relative to the first parent, or all root paths.
   */
  @Remote({ resources: { workspace: request => request.workspaceId } })
  async commitDetail(request: GitCommitDetailRequest, signal: AbortSignal): Promise<GitCommitDetail> {
    const commit = this.commitHash(request.commit)
    const root = await this.repositoryRoot(request.workspaceId, 'commit-detail', signal)
    const options = this.commandOptions(root, 'commit-detail', signal, this.config.queryTimeoutMs, this.config.maxStatusBytes)
    const exists = await this.git.run(['cat-file', '-e', `${commit}^{commit}`], options)
    if (exists.exitCode !== 0) {
      throw new RemoteError('workspace-git/bad-commit', `unknown commit ${commit}`, { commit })
    }
    const metadata = await this.git.run([
      'show', '-s', '--no-color', '--format=%H%n%h%n%P%n%an%n%aI%n%D%n%s%n%b', commit,
    ], options)
    requireGitSuccess('commit-detail', metadata)
    const parsed = parseCommitRecord(metadata.stdout)
    if (parsed === undefined) {
      throw new RemoteError('workspace-git/command-failed', 'git returned incomplete commit metadata', {
        operation: 'commit-detail', exitCode: 0, diagnostic: '',
      })
    }
    const firstParent = parsed.summary.parents[0]
    const files = firstParent === undefined
      ? await this.git.run([
        'show', '--format=', '--name-status', '-z', '--find-renames', '--no-ext-diff', '--no-textconv', commit,
      ], options)
      : await this.git.run([
        'diff', '--name-status', '-z', '--find-renames', '--no-color', '--no-ext-diff', '--no-textconv',
        firstParent, commit,
      ], options)
    requireGitSuccess('commit-detail', files)
    if (files.stdoutTruncated) {
      throw new RemoteError('workspace-git/output-too-large', 'commit file list exceeded its configured cap', {
        operation: 'commit-detail', limit: this.config.maxStatusBytes,
      })
    }
    return { summary: parsed.summary, body: parsed.body, files: parseNameStatus(files.stdout) }
  }

  /**
   * Read one changed file's unified diff within a commit, relative to its first parent.
   * @param request - Workspace, full commit id, and the path and optional original path from the commit's file list.
   * @param signal - caller cancellation.
   * @returns the bounded single-file patch.
   */
  @Remote({ resources: { workspace: request => request.workspaceId } })
  async commitFileDiff(request: GitCommitFileDiffRequest, signal: AbortSignal): Promise<GitCommitFileDiff> {
    const commit = this.commitHash(request.commit)
    const path = this.relativePath(request.path)
    const previousPath = request.previousPath === undefined ? undefined : this.relativePath(request.previousPath)
    const paths = previousPath === undefined || previousPath === path ? [path] : [previousPath, path]
    const root = await this.repositoryRoot(request.workspaceId, 'commit-file-diff', signal)
    const exists = await this.git.run(['cat-file', '-e', `${commit}^{commit}`], this.commandOptions(
      root, 'commit-file-diff', signal, this.config.queryTimeoutMs, this.config.maxStatusBytes,
    ))
    if (exists.exitCode !== 0) {
      throw new RemoteError('workspace-git/bad-commit', `unknown commit ${commit}`, { commit })
    }
    const parents = await this.git.run(['rev-list', '-n', '1', '--parents', commit], this.commandOptions(
      root, 'commit-file-diff', signal, this.config.queryTimeoutMs, this.config.maxStatusBytes,
    ))
    requireGitSuccess('commit-file-diff', parents)
    const firstParent = parents.stdout.trim().split(/\s+/)[1]
    const options = this.commandOptions(
      root, 'commit-file-diff', signal, this.config.queryTimeoutMs, this.config.maxDiffBytes,
      { GIT_LITERAL_PATHSPECS: '1' },
    )
    const result = firstParent === undefined
      ? await this.git.run([
        'show', '--no-color', '--format=', '--patch', '--no-ext-diff', '--no-textconv', '--no-notes',
        '--find-renames', '--unified=3', commit, '--', ...paths,
      ], options)
      : await this.git.run([
        'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--find-renames', '--unified=3',
        firstParent, commit, '--', ...paths,
      ], options)
    requireGitSuccess('commit-file-diff', result)
    return { path, patch: result.stdout, truncated: result.stdoutTruncated }
  }

  /**
   * Read the unified diff for one staged or unstaged working change.
   * @param request - Workspace, repository-relative path, and index side.
   * @param signal - caller cancellation.
   * @returns the bounded patch.
   */
  @Remote({ resources: { workspace: request => request.workspaceId } })
  async diff(request: GitDiffRequest, signal: AbortSignal): Promise<GitDiff> {
    const path = this.relativePath(request.path)
    const root = await this.repositoryRoot(request.workspaceId, 'diff', signal)
    const result = await this.git.run([
      'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--unified=3',
      ...(request.staged ? ['--cached'] : []), '--', path,
    ], this.commandOptions(
      root, 'diff', signal, this.config.queryTimeoutMs, this.config.maxDiffBytes,
      { GIT_LITERAL_PATHSPECS: '1' },
    ))
    requireGitSuccess('diff', result)
    return { path, staged: request.staged, patch: result.stdout, truncated: result.stdoutTruncated }
  }

  /**
   * Initialize a Git working tree in the Workspace's main directory when none encloses it.
   * @param request - Workspace to initialize.
   * @param signal - caller cancellation.
   * @returns the operation acknowledgement.
   */
  @Remote({ resources: { workspace: request => request.workspaceId } })
  init(request: GitWorkspaceRequest, signal: AbortSignal): Promise<GitOperationValue> {
    return this.mutation(request.workspaceId, 'init', signal, async () => {
      const cwd = await this.workspaceDirectory(request.workspaceId)
      const root = await this.locate(cwd, 'init', this.config.queryTimeoutMs, signal)
      if (root === null) {
        const result = await this.git.run(['init', '--quiet'], this.operationOptions(cwd, 'init', signal))
        requireGitSuccess('init', result)
      }
      return { operation: 'init' }
    })
  }

  /**
   * Fetch every configured remote and prune deleted remote-tracking refs.
   * @param request - Workspace whose repository to fetch.
   * @param signal - caller cancellation.
   * @returns the operation acknowledgement.
   */
  @Remote({ resources: { workspace: request => request.workspaceId } })
  fetch(request: GitWorkspaceRequest, signal: AbortSignal): Promise<GitOperationValue> {
    return this.mutation(request.workspaceId, 'fetch', signal, async () => {
      const root = await this.repositoryRoot(request.workspaceId, 'fetch', signal)
      const result = await this.git.run(['fetch', '--all', '--prune'], this.operationOptions(root, 'fetch', signal))
      requireGitSuccess('fetch', result)
      return { operation: 'fetch' }
    })
  }

  /**
   * Pull the current branch with fast-forward history only.
   * @param request - Workspace whose current branch to pull.
   * @param signal - caller cancellation.
   * @returns the operation acknowledgement.
   * @throws RemoteError `workspace-git/no-upstream` when the branch has no upstream.
   */
  @Remote({ resources: { workspace: request => request.workspaceId } })
  pull(request: GitWorkspaceRequest, signal: AbortSignal): Promise<GitOperationValue> {
    return this.mutation(request.workspaceId, 'pull', signal, async () => {
      const root = await this.repositoryRoot(request.workspaceId, 'pull', signal)
      await this.requireUpstream(root, 'pull', signal)
      const result = await this.git.run(['pull', '--ff-only'], this.operationOptions(root, 'pull', signal))
      requireGitSuccess('pull', result)
      return { operation: 'pull' }
    })
  }

  /**
   * Push the current branch to its configured upstream.
   * @param request - Workspace whose current branch to push.
   * @param signal - caller cancellation.
   * @returns the operation acknowledgement.
   * @throws RemoteError `workspace-git/no-upstream` when the branch has no upstream.
   */
  @Remote({ resources: { workspace: request => request.workspaceId } })
  push(request: GitWorkspaceRequest, signal: AbortSignal): Promise<GitOperationValue> {
    return this.mutation(request.workspaceId, 'push', signal, async () => {
      const root = await this.repositoryRoot(request.workspaceId, 'push', signal)
      await this.requireUpstream(root, 'push', signal)
      const result = await this.git.run(['push'], this.operationOptions(root, 'push', signal))
      requireGitSuccess('push', result)
      return { operation: 'push' }
    })
  }

  /**
   * Switch to a local branch known to the repository.
   * @param request - Workspace and local branch name.
   * @param signal - caller cancellation.
   * @returns the operation acknowledgement; the current branch is a no-op.
   */
  @Remote({ resources: { workspace: request => request.workspaceId } })
  checkout(request: GitBranchRequest, signal: AbortSignal): Promise<GitOperationValue> {
    return this.mutation(request.workspaceId, 'checkout', signal, async () => {
      const root = await this.repositoryRoot(request.workspaceId, 'checkout', signal)
      const branchList = await this.git.run([
        'branch', '--no-color', '--format=%(HEAD)%00%(refname:short)%00%(upstream:short)',
      ], this.commandOptions(root, 'checkout', signal, this.config.queryTimeoutMs, this.config.maxStatusBytes))
      requireGitSuccess('checkout', branchList)
      if (!parseBranches(branchList.stdout).some(branch => branch.name === request.branch)) {
        throw new RemoteError('workspace-git/bad-branch', `unknown local branch ${request.branch}`, { branch: request.branch })
      }
      const result = await this.git.run(['switch', '--no-guess', '--', request.branch], this.operationOptions(root, 'checkout', signal))
      requireGitSuccess('checkout', result)
      return { operation: 'checkout' }
    })
  }

  /**
   * Stage one repository-relative working change.
   * @param request - Workspace and path returned by status.
   * @param signal - caller cancellation.
   * @returns the operation acknowledgement.
   */
  @Remote({ resources: { workspace: request => request.workspaceId } })
  stage(request: GitPathRequest, signal: AbortSignal): Promise<GitOperationValue> {
    const path = this.relativePath(request.path)
    return this.mutation(request.workspaceId, 'stage', signal, async () => {
      const root = await this.repositoryRoot(request.workspaceId, 'stage', signal)
      const result = await this.git.run(['add', '--', path], this.operationOptions(
        root, 'stage', signal, { GIT_LITERAL_PATHSPECS: '1' },
      ))
      requireGitSuccess('stage', result)
      return { operation: 'stage' }
    })
  }

  /**
   * Move one staged change back to the working tree.
   * @param request - Workspace and path returned by status.
   * @param signal - caller cancellation.
   * @returns the operation acknowledgement.
   */
  @Remote({ resources: { workspace: request => request.workspaceId } })
  unstage(request: GitPathRequest, signal: AbortSignal): Promise<GitOperationValue> {
    const path = this.relativePath(request.path)
    return this.mutation(request.workspaceId, 'unstage', signal, async () => {
      const root = await this.repositoryRoot(request.workspaceId, 'unstage', signal)
      const head = await this.hasHead(root, 'unstage', signal)
      const env = { GIT_LITERAL_PATHSPECS: '1' }
      const args = head ? ['restore', '--staged', '--', path] : ['rm', '--cached', '--quiet', '--', path]
      const result = await this.git.run(args, this.operationOptions(root, 'unstage', signal, env))
      requireGitSuccess('unstage', result)
      return { operation: 'unstage' }
    })
  }

  /**
   * Stage every tracked, untracked, and deleted path in the repository.
   * @param request - Workspace whose changes to stage.
   * @param signal - caller cancellation.
   * @returns the operation acknowledgement.
   */
  @Remote({ resources: { workspace: request => request.workspaceId } })
  stageAll(request: GitWorkspaceRequest, signal: AbortSignal): Promise<GitOperationValue> {
    return this.mutation(request.workspaceId, 'stage-all', signal, async () => {
      const root = await this.repositoryRoot(request.workspaceId, 'stage-all', signal)
      const result = await this.git.run(['add', '-A'], this.operationOptions(root, 'stage-all', signal))
      requireGitSuccess('stage-all', result)
      return { operation: 'stage-all' }
    })
  }

  /**
   * Move every staged change back to the working tree.
   * @param request - Workspace whose index to clear.
   * @param signal - caller cancellation.
   * @returns the operation acknowledgement.
   */
  @Remote({ resources: { workspace: request => request.workspaceId } })
  unstageAll(request: GitWorkspaceRequest, signal: AbortSignal): Promise<GitOperationValue> {
    return this.mutation(request.workspaceId, 'unstage-all', signal, async () => {
      const root = await this.repositoryRoot(request.workspaceId, 'unstage-all', signal)
      const head = await this.hasHead(root, 'unstage-all', signal)
      const args = head ? ['reset', '--quiet'] : ['rm', '--cached', '-r', '--quiet', '--', '.']
      const result = await this.git.run(args, this.operationOptions(root, 'unstage-all', signal))
      requireGitSuccess('unstage-all', result)
      return { operation: 'unstage-all' }
    })
  }

  /**
   * Commit the currently staged index with a non-empty message.
   * @param request - Workspace and commit message.
   * @param signal - caller cancellation.
   * @returns the operation acknowledgement.
   * @throws RemoteError `workspace-git/nothing-to-commit` when the index has no staged changes.
   */
  @Remote({ resources: { workspace: request => request.workspaceId } })
  commit(request: GitCommitRequest, signal: AbortSignal): Promise<GitOperationValue> {
    const message = request.message.trim()
    return this.mutation(request.workspaceId, 'commit', signal, async () => {
      if (message === '') {
        throw new RemoteError('workspace-git/bad-message', 'commit message must not be empty', { reason: 'empty' })
      }
      if (message.length > MAX_COMMIT_MESSAGE_LENGTH) {
        throw new RemoteError('workspace-git/bad-message', 'commit message is too long', { reason: 'too-long' })
      }
      const root = await this.repositoryRoot(request.workspaceId, 'commit', signal)
      const staged = await this.git.run(['diff', '--cached', '--quiet'], this.commandOptions(
        root, 'commit', signal, this.config.operationTimeoutMs, this.config.maxStatusBytes,
      ))
      if (staged.exitCode === 0) {
        throw new RemoteError('workspace-git/nothing-to-commit', 'the index has no staged changes', {})
      }
      if (staged.exitCode !== 1) throw gitCommandFailed('commit', staged)
      const result = await this.git.run(['commit', '-m', message], this.operationOptions(root, 'commit', signal))
      requireGitSuccess('commit', result)
      return { operation: 'commit' }
    })
  }

  private async mutation<T>(
    workspaceId: WorkspaceId,
    operation: GitOperation,
    signal: AbortSignal,
    task: () => Promise<T>,
  ): Promise<T> {
    const active = this.mutations.get(workspaceId)
    if (active !== undefined) {
      throw new RemoteError(
        'workspace-git/busy',
        `git ${active.operation} is already running for this Workspace`,
        { workspaceId, operation: active.operation },
      )
    }
    if (signal.aborted) {
      throw new RemoteError('workspace-git/cancelled', `git ${operation} was cancelled`, { operation })
    }
    const token = Symbol(operation)
    this.mutations.set(workspaceId, { operation, token })
    try {
      return await task()
    } finally {
      if (this.mutations.get(workspaceId)?.token === token) this.mutations.delete(workspaceId)
    }
  }

  private commandOptions(
    cwd: string,
    operation: GitOperation,
    signal: AbortSignal,
    timeoutMs: number,
    maxBytes: number,
    env?: Readonly<Record<string, string>>,
  ): GitRunOptions {
    return { cwd, operation, signal, timeoutMs, maxBytes, ...(env === undefined ? {} : { env }) }
  }

  private operationOptions(
    cwd: string,
    operation: GitOperation,
    signal: AbortSignal,
    env?: Readonly<Record<string, string>>,
  ): GitRunOptions {
    return this.commandOptions(
      cwd, operation, signal, this.config.operationTimeoutMs, this.config.maxStatusBytes, env,
    )
  }

  private async workspaceDirectory(workspaceId: WorkspaceId): Promise<string> {
    const workspace = this.ctx.workspaceRegistry.get(workspaceId)
    if (workspace === undefined) {
      throw new RemoteError('workspace-git/workspace-not-found', `Workspace ${workspaceId} was not found`, { workspaceId })
    }
    let cwd: string
    try {
      cwd = this.ctx.workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)
    } catch (cause) {
      throw new RemoteError(
        'workspace-git/workspace-unavailable',
        `Workspace ${workspaceId} has no available main directory`,
        { workspaceId, path: '' },
        { cause },
      )
    }
    let info
    try {
      info = await stat(cwd)
    } catch (cause) {
      throw new RemoteError(
        'workspace-git/workspace-unavailable',
        `Workspace directory "${cwd}" is unavailable`,
        { workspaceId, path: cwd },
        { cause },
      )
    }
    if (!info.isDirectory()) {
      throw new RemoteError(
        'workspace-git/workspace-unavailable',
        `Workspace path "${cwd}" is not a directory`,
        { workspaceId, path: cwd },
      )
    }
    return cwd
  }

  private async locate(
    cwd: string,
    operation: GitOperation,
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<string | null> {
    const result = await this.git.run(['rev-parse', '--show-toplevel'], this.commandOptions(
      cwd, operation, signal, timeoutMs, this.config.maxStatusBytes,
    ))
    if (result.exitCode === 0) return resolve(cwd, result.stdout.trim())
    if (result.exitCode === 128
      && /not a git repository|must be run in a work tree/i.test(result.stderr)) return null
    throw gitCommandFailed(operation, result)
  }

  private async repositoryRoot(workspaceId: WorkspaceId, operation: GitOperation, signal: AbortSignal): Promise<string> {
    const cwd = await this.workspaceDirectory(workspaceId)
    const root = await this.locate(cwd, operation, this.config.queryTimeoutMs, signal)
    if (root === null) {
      throw new RemoteError(
        'workspace-git/not-a-repository',
        `Workspace ${workspaceId} is outside a Git working tree`,
        { workspaceId },
      )
    }
    return root
  }

  private async requireUpstream(root: string, operation: GitOperation, signal: AbortSignal): Promise<void> {
    const result = await this.git.run([
      'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}',
    ], this.commandOptions(root, operation, signal, this.config.operationTimeoutMs, this.config.maxStatusBytes))
    if (result.exitCode !== 0) {
      throw new RemoteError('workspace-git/no-upstream', `the current branch has no upstream for ${operation}`, { operation })
    }
  }

  private async hasHead(root: string, operation: GitOperation, signal: AbortSignal): Promise<boolean> {
    const result = await this.git.run(['rev-parse', '--verify', '--quiet', 'HEAD'], this.commandOptions(
      root, operation, signal, this.config.queryTimeoutMs, this.config.maxStatusBytes,
    ))
    return result.exitCode === 0
  }

  private relativePath(path: string): string {
    const segments = path.split(/[\\/]/)
    if (path === '' || path.includes('\0') || segments.some(segment => segment === '' || segment === '.' || segment === '..')
      || /^[A-Za-z]:$/.test(segments[0] ?? '')) {
      throw new RemoteError('workspace-git/bad-path', `invalid repository-relative path "${path}"`, { path })
    }
    return path
  }

  private commitHash(commit: string): string {
    if (!/^[0-9a-f]{40,64}$/.test(commit)) {
      throw new RemoteError('workspace-git/bad-commit', `invalid commit id "${commit}"`, { commit })
    }
    return commit
  }
}
