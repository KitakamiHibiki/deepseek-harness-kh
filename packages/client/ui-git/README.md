---
description: "Current-Workspace Git browser page: sidebar entry, branch and sync summary, commit history, working changes, diffs, and explicit Git operations."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-git

English | [中文](README.zh.md)

## Summary

This optional browser plugin adds a **Git** row to the sidebar's global panel list and a main panel that reads the repository enclosing the current Workspace. The history view opens first with a branch graph, the Changes view lists staged and unstaged entries, and the detail pane renders one commit file's diff or a working change's diff. Branch switching, fetch/pull/push, staging, unstaging, repository initialization, and committing the staged index use the Host's [`workspaceGit` Remote](../../workspace/git/README.md); the page never runs Git in the browser.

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

The sidebar entry sits between **Plugins** (order 0) and **Automation tasks** (order 10), at order 5. Selecting it keeps the current Session and changes only the main panel. The page resolves the current Workspace from the main-view Session's list membership; a subagent or side conversation resolves through its nearest listed ancestor row. When no main Session or no Workspace accounts for it, the page shows its empty state.

With a repository, the header shows the Workspace title, repository root, and available actions. **Fetch** appears only when the repository has a configured remote; **Pull** and **Push** appear only when the current branch has an upstream. **Refresh** reloads status, history, and branches. The branch button opens a local-branch menu and shows the current branch, its upstream, and its ahead/behind counts when known. **Initialize Git repository** appears for a Workspace outside a repository.

History is the default view. It draws each commit's parent connections in a branch graph and lists the subject, short hash, author, and author date on one line, loads one page at a time with **Load more**, and shows a commit's complete message and changed-file list after selection; selecting one file loads only that file's diff. The Changes view lists each changed path once per changed index/working side, with its kind and a **Staged** or **Unstaged** tag. **Stage** / **Unstage** act on one entry, and **Stage all** / **Unstage all** appear at the top when more work remains on that side. The commit dock accepts a non-empty message and commits only the staged index; Control+Enter or Command+Enter submits when the button is enabled. A successful mutation refreshes the affected data and reports through the app-wide success toast. Failures keep the loaded rows and show an inline notice, with collapsible Raw Git diagnostics for a command failure.

Every read and action uses the framework's `useWorkspaceAccess` checks. Read access to `workspaceGit/status` controls the page; each mutation additionally needs its own endpoint grant. The access-denied state takes precedence over cached data. The global panel registration itself remains visible so a Peer sees the reason instead of a silently missing entry.

The detail pane renders one commit file or one working change in the shared `CodeBlock` diff view. A commit lists its changed files beside a separately scrollable diff pane; the file list and diff pane stack when their container is narrow. Its truncation notice appears when the Host shortened the selected file's patch. An untracked file's working diff has no text until the file is staged, so the page explains that state instead of showing an empty diff. All repository paths, commit messages, author names, and Git diagnostics are displayed as data, not translated UI copy.

<a id="understand-the-implementation"></a>
## Understand the implementation

`GitPanelController` is the single state owner. It resolves a new Workspace into a fresh state, issues `status`, `history`, and `branches` reads (skipping the latter two for a non-repository), and aborts superseded read requests. A new Workspace changes its epoch, a newer detail request changes its request ordinal, and late results cannot replace newer data. Commit metadata and a selected file's diff use separate request ordinals and abort controllers, so switching commit, change, or Workspace invalidates late file results.

Mutations set a single pending operation, reject another while it runs, call the callback for the app-wide toast only after the Remote approves the operation, then reload the affected data. Index operations, fetch, and push refresh only status and preserve loaded history and branch references; commits, branch switches, pulls, initialization, and manual refresh reload status, history, and branches. A failed post-operation reload keeps the acknowledged success and surfaces a separate refresh error.

The component receives its data and actions through its Slot injection face: one observable view hook plus plain action callbacks. A `shell.overlay` entry observes the separate toast source, so operation feedback survives a page unmount. `GitPage.tsx` owns local draft text, the open branch menu, and the selected tab; these do not belong to the shared Git state. `workspace.ts` maps a main-view subagent or side conversation to its listed ancestor row without importing another browser plugin. No browser code invokes `git`, reads a repository itself, or writes Git state; all repository work stays behind the Host Remote.

<details>
<summary>Source map — click to expand</summary>

| File | Role |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Registers dictionaries, the sidebar row, the `main` panel, and the success toast. |
| [`src/client/GitPage.tsx`](src/client/GitPage.tsx) | Renders the Workspace header, branch bar, history/changes lists, commit dock, and diff detail. |
| [`src/client/controller.ts`](src/client/controller.ts) | Owns Remote reads, mutation sequencing, selections, refresh, abort, and failure state. |
| [`src/client/graph.ts`](src/client/graph.ts) | Assigns history rows to branch lanes and parent connections. |
| [`src/client/GitToast.tsx`](src/client/GitToast.tsx) | Holds the mutation success notice and renders it through the shared Toast in `shell.overlay`. |
| [`src/client/locales.ts`](src/client/locales.ts) | Owns the complete `git` namespace copy in each shipped language. |
| [`src/client/workspace.ts`](src/client/workspace.ts) | Maps the retained main-view Session to the Workspace browser row. |

</details>

<a id="further-exploration"></a>
## Further Exploration

- [Workspace Git Host package](../../workspace/git/README.md) owns the repository operations, their limits, and the Remote failure vocabulary.
- [Workspaces subsystem](../../../docs/subsystems/workspace.md) owns Workspace identity, membership, and environment resolution.
- [Slots](../../../docs/subsystems/slots.md) defines the `main`, `sidebar.panellist`, and `shell.overlay` contributions used here.

<a id="model-experience"></a>
## Model Experience

None, as this browser package registers no model tools, prompt sections, or automatic messages; viewing Git data does not send a model request.

#### KV Cache effect

No direct effect. Repository content does not enter model requests.

## Known Limitations and Deferred Work

- The page switches only to existing local branches; branch creation and deletion, remote management, rebase, reset, stash, amend, cherry-pick, tags, and submodule controls are not offered.
- There is no conflict editor, hunk-level staging, discard action, commit amend, or history search. Conflict entries can be staged after they are resolved outside the page.
- History and working changes are not pushed live from another process; use **Refresh** after external changes.
- Branch switching uses `git switch --no-guess`, so a dirty working tree may refuse it; the Git diagnostic is shown rather than resolving the conflict.
- A repository with no commits has no local branch rows, so the branch menu is disabled until its first commit. Fetch, pull, and push are hidden when their required remote or upstream is absent.
- The Host disables repository hooks and interactive credential prompts for every operation; commits made here run no repository hooks.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Maintenance context — click to expand</summary>

Run controller and graph tests with `pnpm exec vitest run packages/client/ui-git/tests/controller.client.spec.ts packages/client/ui-git/tests/graph.client.spec.ts`. The real browser flow is covered by `apps/web/tests/git-panel.e2e.ts` after the repository build creates the client artifacts; the test points Playwright at an installed Chrome with `DSH_PLAYWRIGHT_EXECUTABLE_PATH` when its pinned browser is unavailable. The page keeps its locale keys complete across all eight shipped dictionaries; new operations require their matching `workspaceGit/*` access grant and success notice key.

</details>
