/**
 * Browser-safe values of the Workspace Git Remote: the current repository,
 * working changes, commit history, diffs, and explicit branch operations.
 * Types only; command execution and Remote decoration live in the package entry.
 * @module @deepseek-ai/dsh-workspace-git/types
 */

import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'

export type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'

/** One Git operation named by a Remote failure or an operation acknowledgement. */
export type GitOperation =
  | 'status'
  | 'history'
  | 'branches'
  | 'commit-detail'
  | 'commit-file-diff'
  | 'diff'
  | 'init'
  | 'fetch'
  | 'pull'
  | 'push'
  | 'checkout'
  | 'stage'
  | 'unstage'
  | 'stage-all'
  | 'unstage-all'
  | 'commit'

/** Git's classification of one working-tree entry. */
export type GitChangeKind =
  | 'added'
  | 'modified'
  | 'deleted'
  | 'renamed'
  | 'copied'
  | 'type-changed'
  | 'untracked'
  | 'conflicted'

/** One Git working tree resolved from a Workspace's main directory. */
export interface GitRepository {
  /** Absolute working-tree root reported by Git; it may contain the Workspace directory. */
  readonly root: string
}

/** Current branch and its relation to its upstream branch. */
export interface GitBranchState {
  /** Short branch name; null when HEAD is detached or has no symbolic branch. */
  readonly name: string | null
  /** Full HEAD commit object id; null before the first commit. */
  readonly oid: string | null
  /** True when HEAD does not point at a branch. */
  readonly detached: boolean
  /** Full upstream ref name such as `origin/main`; null when none is configured. */
  readonly upstream: string | null
  /** Commits reachable from HEAD but not from the upstream branch. */
  readonly ahead: number
  /** Commits reachable from the upstream branch but not from HEAD. */
  readonly behind: number
}

/** One index-side or working-tree-side change entry. */
export interface GitChange {
  /** Stable identity for the entry within one status response. */
  readonly id: string
  /** Path relative to the repository root, using Git's slash-separated spelling. */
  readonly path: string
  /** Original path for a rename or copy in the same side of the index. */
  readonly previousPath?: string
  /** Kind of change on the side this entry describes. */
  readonly kind: GitChangeKind
  /** True for the index-to-HEAD side; false for the index-to-working-tree side. */
  readonly staged: boolean
  /** True for an unresolved merge conflict. */
  readonly conflicted: boolean
}

/** Repository summary, current branch, configured remotes, and bounded working changes. */
export interface GitStatus {
  /** Enclosing repository; null when the Workspace is outside a Git working tree. */
  readonly repository: GitRepository | null
  /** Branch state when `repository` is present; otherwise an empty state. */
  readonly branch: GitBranchState
  /** Index and working-tree changes, each file listed once per changed side. */
  readonly changes: readonly GitChange[]
  /** True when the configured status output cap omitted later changes. */
  readonly changesTruncated: boolean
  /** Configured remote names, in Git's order. */
  readonly remotes: readonly string[]
}

/** Workspace identity shared by every Workspace Git query and mutation. */
export interface GitWorkspaceRequest {
  readonly workspaceId: WorkspaceId
}

/** Request for the current repository status. */
export type GitStatusRequest = GitWorkspaceRequest

/** Request for one page of topologically ordered history. */
export interface GitHistoryRequest extends GitWorkspaceRequest {
  /** Number of leading commits to skip before this page; defaults to zero. */
  readonly skip?: number
}

/** One commit summary shown in the history list. */
export interface GitCommitSummary {
  /** Full commit object id. */
  readonly hash: string
  /** Abbreviated commit id chosen by Git. */
  readonly shortHash: string
  /** Full parent commit ids in Git's order; empty for a root commit. */
  readonly parents: readonly string[]
  /** Author name reported by Git. */
  readonly author: string
  /** Author timestamp in ISO-8601 form. */
  readonly authoredAt: string
  /** Raw branch and tag decorations, empty when none. */
  readonly refs: string
  /** First line of the commit message. */
  readonly subject: string
}

/** One page of history in Git's topological order, with children before their parents. */
export interface GitHistory {
  readonly commits: readonly GitCommitSummary[]
  /** True when at least one older commit remains after this page. */
  readonly hasMore: boolean
}

/** One local branch offered for checkout. */
export interface GitBranchSummary {
  readonly name: string
  /** True for the branch HEAD points at. */
  readonly current: boolean
  /** Full upstream ref name, or null when the branch has no upstream. */
  readonly upstream: string | null
}

/** Local branch list for the branch selector. */
export interface GitBranches {
  readonly branches: readonly GitBranchSummary[]
}

/** Request for one commit's metadata, message, and changed files. */
export interface GitCommitDetailRequest extends GitWorkspaceRequest {
  /** Full commit id returned by {@link GitHistory}. */
  readonly commit: string
}

/** Classification of one path changed by a commit. */
export interface GitCommitFile {
  /** Path relative to the repository root, using Git's slash-separated spelling. */
  readonly path: string
  /** Original path when the commit renamed or copied this path. */
  readonly previousPath?: string
  /** Kind of change the commit made to this path. */
  readonly kind: GitChangeKind
}

/** One commit with its complete message and changed-file list. */
export interface GitCommitDetail {
  readonly summary: GitCommitSummary
  /** Commit message after its subject, trimmed of trailing blank lines. */
  readonly body: string
  /** Files changed relative to the first parent, or all files for a root commit. */
  readonly files: readonly GitCommitFile[]
}

/** Request for one changed file's unified diff within a commit. */
export interface GitCommitFileDiffRequest extends GitWorkspaceRequest {
  /** Full commit id returned by {@link GitHistory}. */
  readonly commit: string
  /** New-side path returned by {@link GitCommitFile.path}. */
  readonly path: string
  /** Original path returned by {@link GitCommitFile.previousPath} for a rename or copy. */
  readonly previousPath?: string
}

/** One commit file's bounded unified diff. */
export interface GitCommitFileDiff {
  readonly path: string
  readonly patch: string
  /** True when the patch exceeded the configured diff cap and was shortened. */
  readonly truncated: boolean
}

/** Request for one side of a working change's unified diff. */
export interface GitDiffRequest extends GitWorkspaceRequest {
  /** Path returned by {@link GitChange.path}. */
  readonly path: string
  /** True for the staged (index-to-HEAD) diff, false for the working-tree diff. */
  readonly staged: boolean
}

/** One working change's bounded unified diff. */
export interface GitDiff {
  readonly path: string
  readonly staged: boolean
  readonly patch: string
  /** True when the patch exceeded the configured diff cap and was shortened. */
  readonly truncated: boolean
}

/** Request for one local branch checkout. */
export interface GitBranchRequest extends GitWorkspaceRequest {
  /** Branch name returned by {@link GitBranches}. */
  readonly branch: string
}

/** Request for staging or unstaging one repository-relative path. */
export interface GitPathRequest extends GitWorkspaceRequest {
  /** Path returned by {@link GitChange.path}. */
  readonly path: string
}

/** Request for one commit of the staged index. */
export interface GitCommitRequest extends GitWorkspaceRequest {
  /** Non-empty commit message. */
  readonly message: string
}

/** Acknowledgement that one named Git operation completed. */
export interface GitOperationValue {
  readonly operation: GitOperation
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** No registered Workspace carries that identity. */
    'workspace-git/workspace-not-found': { readonly workspaceId: WorkspaceId }
    /** The Workspace's main directory is missing, unreadable, or not a directory. */
    'workspace-git/workspace-unavailable': { readonly workspaceId: WorkspaceId; readonly path: string }
    /** The operation needs a Git working tree, but the Workspace is outside one. */
    'workspace-git/not-a-repository': { readonly workspaceId: WorkspaceId }
    /** Git exited nonzero; `diagnostic` keeps its bounded stderr or stdout. */
    'workspace-git/command-failed': {
      readonly operation: GitOperation
      readonly exitCode: number | null
      readonly diagnostic: string
    }
    /** A Git command exceeded its configured deadline and was terminated. */
    'workspace-git/timeout': { readonly operation: GitOperation; readonly timeoutMs: number }
    /** The caller cancelled a Git command. */
    'workspace-git/cancelled': { readonly operation: GitOperation }
    /** The configured Git executable could not be resolved or started. */
    'workspace-git/git-unavailable': { readonly command: string }
    /** Another mutation is already running for this Workspace. */
    'workspace-git/busy': { readonly workspaceId: WorkspaceId; readonly operation: GitOperation }
    /** Pull or push needs a current branch with an upstream. */
    'workspace-git/no-upstream': { readonly operation: GitOperation }
    /** A commit was requested while the index held no staged changes. */
    'workspace-git/nothing-to-commit': {}
    /** A path is absolute, empty, contains NUL, or traverses above the repository. */
    'workspace-git/bad-path': { readonly path: string }
    /** The requested local branch does not exist. */
    'workspace-git/bad-branch': { readonly branch: string }
    /** The requested commit object does not exist. */
    'workspace-git/bad-commit': { readonly commit: string }
    /** The commit message is empty or exceeds the package's message limit. */
    'workspace-git/bad-message': { readonly reason: 'empty' | 'too-long' }
    /** A query result exceeded its configured output cap and cannot be shown completely. */
    'workspace-git/output-too-large': { readonly operation: GitOperation; readonly limit: number }
  }
}
