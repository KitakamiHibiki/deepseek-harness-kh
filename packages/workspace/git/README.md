---
description: "Host Workspace Git capability: repository status, history, diffs, branch/index/network operations, and the workspaceGit Remote."
kind: "package-reference"
---

# @deepseek-ai/dsh-workspace-git

English | [中文](README.zh.md)

## Summary

This optional Host package exposes `ctx.workspaceGit` and the `workspaceGit` Remote. A call names a Workspace id; the package resolves that Workspace's main directory, finds the Git repository enclosing it, and reads bounded branch, status, topologically ordered commit-history, changed-file, and diff data or performs an explicit repository, index, branch, or network operation. It never accepts a filesystem root, a shell command string, or arbitrary Git arguments from the caller, and it adds no model tool, prompt section, or Session event.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount this plugin in a Host composition beside a Workspace registry and subprocess provider. The Web application mounts it in `packages/bundle/web-app/cordis.patch.yml` as `workspace-git`, beside the `ui-git` browser plugin that consumes the Remote. A query reads the current repository; a mutation returns a `GitOperationValue` acknowledgement and the caller refreshes its own data instead of expecting snapshots from the acknowledgement.

Every endpoint names one Workspace resource. The Gateway checks that resource against the caller's grants before invoking the method, and the package resolves the directory through `ctx.workspaceRegistry.get` and `ctx.workspaceRegistry.environments.mainDirectory`. The shipped Web viewer policy classifies all `workspaceGit/*` endpoints as owner-only; a composition that grants them to another principal owns that policy decision.

### Configuration

| Field | Default | Meaning |
|---|---|---|
| `gitCommand` | `git` | Git executable name or fully qualified path resolved by the Host subprocess provider. |
| `queryTimeoutMs` | `15000` | Deadline for status, history, branch, commit-detail, and diff reads. |
| `operationTimeoutMs` | `120000` | Deadline for fetch, pull, push, checkout, index operations, commit, and init. |
| `historyPageSize` | `50` | Commits returned per history page, with one look-ahead row used to compute `hasMore`. |
| `maxDiffBytes` | `262144` | Maximum patch bytes returned by one commit-file or working-tree diff. |
| `maxStatusBytes` | `1048576` | Maximum stdout bytes collected for status, branch, history, and commit file-list queries. |

The output caps truncate a diff and set its `truncated` flag; a status response sets `changesTruncated` when its file list is incomplete. History, branch, and commit file-list results that exceed their configured cap fail with `workspace-git/output-too-large` instead of returning an incomplete result.

### Operations

| Endpoint | Effect |
|---|---|
| `status` | Returns the enclosing repository, current branch, upstream divergence, configured remotes, and each staged or unstaged working entry. A directory outside a Git working tree returns a null repository without an error. |
| `history` | Returns one page of commit summaries in topological order, children before parents, with each summary's parent ids. `skip` selects a later offset and `hasMore` reports an older page. |
| `branches` | Lists local branches and marks the current branch and each upstream. An unborn repository has no listed local branches. |
| `commitDetail` | Returns one full commit id's summary, message body, and changed-file list relative to the first parent, or every file for a root commit. Renamed and copied entries carry their original path. |
| `commitFileDiff` | Returns one changed file's bounded unified diff relative to the first parent. `path` comes from the commit's file list; `previousPath` pairs a rename or copy so both sides are diffed. |
| `diff` | Returns one working entry's unified diff for either the staged index or the working tree. An untracked file has an empty working diff until staged. |
| `init` | Runs Git initialization in the Workspace's main directory when no repository encloses it; an enclosing repository makes this a no-op. The user's Git configuration chooses the initial branch. |
| `fetch` | Fetches every configured remote and prunes deleted remote-tracking refs. |
| `pull` | Runs `pull --ff-only` for the current branch; a branch without an upstream fails as `workspace-git/no-upstream`, and diverged history fails as a command failure. |
| `push` | Pushes the current branch to its configured upstream; a branch without an upstream fails as `workspace-git/no-upstream`. |
| `checkout` | Switches to a local branch after confirming that the Host branch list contains that exact name. Git refuses a switch that would overwrite local changes. |
| `stage`, `unstage` | Add or remove one validated repository-relative path from the index. The initial repository's staged files are removed with `git rm --cached` because it has no `HEAD` to restore from. |
| `stageAll`, `unstageAll` | Apply the corresponding index operation to the whole repository. |
| `commit` | Commits the currently staged index with a trimmed, non-empty message of at most 10,000 characters. An empty index fails as `workspace-git/nothing-to-commit`. Hooks are not run. |

The package limits each message and path at the Host: paths must be relative to the repository root, may not contain NUL or traverse above it, and commit ids must be full Git object ids. A branch argument is compared with the Host's local branch list before the switch command receives it. Every mutation for one Workspace runs through one in-process guard and a concurrent call fails as `workspace-git/busy`.

### Command safety and failures

Git runs through `ctx.subprocess.spawn` with an argv array, never a shell. The package runs Git with `core.hooksPath=/dev/null`, `core.fsmonitor=false`, `GIT_TERMINAL_PROMPT=0`, and `LC_ALL=C`; working-tree and commit-file diffs disable external diff drivers and textconv. It records timeouts, cancellation, missing executables, nonzero exits, and output overflow as the Remote failures declared in `src/types.ts`: `workspace-git/workspace-not-found`, `workspace-git/workspace-unavailable`, `workspace-git/not-a-repository`, `workspace-git/command-failed`, `workspace-git/timeout`, `workspace-git/cancelled`, `workspace-git/git-unavailable`, `workspace-git/busy`, `workspace-git/no-upstream`, `workspace-git/nothing-to-commit`, `workspace-git/bad-path`, `workspace-git/bad-branch`, `workspace-git/bad-commit`, `workspace-git/bad-message`, and `workspace-git/output-too-large`.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation details — click to expand</summary>

`src/runner.ts` owns the subprocess lifecycle: it resolves `gitCommand` once, bounds stdout and stderr, kills a timed-out or cancelled child, and converts a nonzero exit into the structured failure. `src/parse.ts` parses only the package's own NUL-delimited formats: porcelain v2 status, formatted log records, formatted branch rows, commit metadata, and name-status file lists. `src/index.ts` resolves Workspace directories, enforces the per-Workspace mutation guard, chooses fixed subcommand arguments, and applies the query and operation caps. `commitDetail` returns metadata and files without a patch; `commitFileDiff` reads one file's bounded diff on demand. No module writes Session data or registers a model-facing surface.

</details>

<a id="further-exploration"></a>
## Further Exploration

- [Workspaces subsystem](../../../docs/subsystems/workspace.md) owns the Workspace record and environment contract this package resolves through.
- [Workspace Git browser page](../../client/ui-git/README.md) is the shipped browser consumer.
- [Architecture map](../../../docs/architecture.md) describes where host-only capability plugins sit in the composition.

<a id="model-experience"></a>
## Model Experience

None, as this package registers no model tools, prompt sections, or automatic messages; it only serves explicit browser Remote calls.

#### KV Cache effect

No direct effect. Git data does not enter model requests.

## Known Limitations and Deferred Work

- Git must be installed and resolvable by the Host; authentication prompts are disabled, so a remote operation that needs interactive credentials fails visibly.
- The operation set is intentionally local and explicit: there is no branch creation/deletion, remote management, rebase, reset, stash, cherry-pick, amend, tag management, submodule recursion, or LFS-specific handling.
- Pull is fast-forward only and push always targets the current branch's configured upstream. Diverged histories, missing upstreams, and authentication failures are reported as errors rather than being resolved automatically.
- Repository hooks, external diff drivers, and textconv filters are disabled for every command, so a commit made here does not run the repository's hooks.
- History is topologically ordered commit summaries; commit details list changed files and load one selected file's diff at a time. Conflict resolution, hunk-level staging, and history search are not implemented. Untracked files have no working-tree diff until they are staged.
- Branch and history queries are not live: the browser refreshes them explicitly or after a mutation, and another process's changes appear only after a refresh.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Maintenance context — click to expand</summary>

Run the package tests with `pnpm exec vitest run packages/workspace/git/tests/git.host.spec.ts`; they create temporary repositories, including a local bare remote, and exercise the real subprocess path. The browser consumer's tests live under `packages/client/ui-git/tests`. Type and endpoint generation require the package's `./remote` and `./types` exports to remain present.

</details>
