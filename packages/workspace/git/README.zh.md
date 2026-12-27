---
description: "Host 工作区 Git 能力：仓库状态、历史、差异、分支、索引与网络操作，以及 workspaceGit Remote。"
kind: "package-reference"
---

# @deepseek-ai/dsh-workspace-git

[English](README.md) | 中文

## 概述

这个可选的 Host 包提供 `ctx.workspaceGit` 与 `workspaceGit` Remote。调用方只提交工作区 id；包解析该工作区的主目录，找到包住它的 Git 仓库，读取有上限的分支、状态、拓扑排序的提交历史、文件列表与差异数据，或执行明确的仓库、索引、分支与网络操作。它从不接受调用方提供的文件系统根目录、shell 命令字符串或任意 Git 参数，也不增加模型工具、提示词分区或会话事件。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在 Host 组合中把此插件与 Workspace 注册表和子进程提供方一起挂载。Web 应用在 `packages/bundle/web-app/cordis.patch.yml` 中将它挂载为 `workspace-git`，与消费该 Remote 的 `ui-git` 浏览器插件相邻。查询会读取当前仓库；写操作返回 `GitOperationValue` 确认，调用方随后刷新自己的数据，而不是等待确认消息中的快照。

每个端点都指明一个 Workspace 资源。Gateway 在调用前按调用方的授权检查该资源；包通过 `ctx.workspaceRegistry.get` 与 `ctx.workspaceRegistry.environments.mainDirectory` 解析目录。随附的 Web 查看方策略把所有 `workspaceGit/*` 端点归为仅所有者可用；若某个组合要将其授予其他 principal，应由该组合负责这项策略决定。

### 配置

| 字段 | 默认值 | 含义 |
|---|---|---|
| `gitCommand` | `git` | 由 Host 子进程提供方解析的 Git 可执行文件名或完整路径。 |
| `queryTimeoutMs` | `15000` | 状态、历史、分支、提交详情与差异读取的截止时间。 |
| `operationTimeoutMs` | `120000` | 获取、拉取、推送、切换分支、索引操作、提交与初始化的截止时间。 |
| `historyPageSize` | `50` | 每页历史返回的提交数，另取一行前瞻提交用于计算 `hasMore`。 |
| `maxDiffBytes` | `262144` | 单个提交文件或工作区差异返回的补丁字节上限。 |
| `maxStatusBytes` | `1048576` | 状态、分支、历史与提交文件列表查询收集的标准输出字节上限。 |

输出上限截断差异并把其 `truncated` 设为 true；状态响应的文件列表不完整时设置 `changesTruncated`。历史、分支与提交文件列表结果超过各自配置上限时会以 `workspace-git/output-too-large` 失败，而不是返回不完整的结果。

### 操作

| 端点 | 作用 |
|---|---|
| `status` | 返回包住工作区的仓库、当前分支、上游分歧、已配置的远程，以及每个已暂存或未暂存的工作区条目。不在 Git 工作树内的目录返回空仓库，不报错。 |
| `history` | 返回一页按拓扑顺序排列的提交摘要（子提交在父提交之前），每条摘要包含父提交 id。`skip` 选择后续偏移，`hasMore` 表示是否还有更旧的一页。 |
| `branches` | 列出本地分支，并标记当前分支和各分支的上游。尚无提交的仓库没有可列出的本地分支。 |
| `commitDetail` | 返回一个完整提交 id 的摘要、提交信息正文，以及相对于第一父提交的文件变更列表（根提交则列出全部文件）。重命名与复制条目携带原路径。 |
| `commitFileDiff` | 返回一个提交文件的统一差异，相对第一父提交计算并受补丁上限约束。`path` 来自该提交的文件列表；`previousPath` 为对应的重命名或复制配对原路径，使两侧一起参与差异。 |
| `diff` | 返回一个工作区条目在已暂存索引或工作树一侧的统一差异。未跟踪文件在暂存前没有工作树差异。 |
| `init` | 工作区主目录外没有仓库时，在其中执行 Git 初始化；若已有仓库包住目录，则不执行任何操作。初始分支由用户的 Git 配置决定。 |
| `fetch` | 获取所有已配置的远程，并清理已删除的远程跟踪引用。 |
| `pull` | 对当前分支运行 `pull --ff-only`；没有上游的分支以 `workspace-git/no-upstream` 失败，发散的历史以命令失败报告。 |
| `push` | 将当前分支推送到已配置的上游；没有上游的分支以 `workspace-git/no-upstream` 失败。 |
| `checkout` | 确认 Host 的分支列表包含该精确名称后切换到本地分支。Git 会拒绝覆盖本地更改的切换。 |
| `stage`、`unstage` | 将一个经过校验的仓库相对路径加入或移出索引。初始仓库没有 `HEAD`，取消暂存时使用 `git rm --cached`。 |
| `stageAll`、`unstageAll` | 对整个仓库执行相应的索引操作。 |
| `commit` | 使用去掉首尾空白、非空且不超过 10,000 个字符的提交信息提交当前已暂存的索引。索引为空时以 `workspace-git/nothing-to-commit` 失败。不运行钩子。 |

包在 Host 上校验每条提交信息与路径：路径须相对于仓库根目录，不得包含 NUL 或向上穿越；提交 id 必须是完整的 Git 对象 id。分支参数在交给切换命令前会与 Host 的本地分支列表比较。同一工作区的每个写操作都经过一个进程内守卫，并发调用以 `workspace-git/busy` 失败。

### 命令安全与失败

Git 通过 `ctx.subprocess.spawn` 以 argv 数组执行，不经过 shell。包以 `core.hooksPath=/dev/null`、`core.fsmonitor=false`、`GIT_TERMINAL_PROMPT=0` 与 `LC_ALL=C` 运行 Git；工作树差异与提交文件差异禁用外部 diff 驱动与 textconv。包把超时、取消、可执行文件缺失、非零退出和输出溢出记录为 `src/types.ts` 中声明的 Remote 失败：`workspace-git/workspace-not-found`、`workspace-git/workspace-unavailable`、`workspace-git/not-a-repository`、`workspace-git/command-failed`、`workspace-git/timeout`、`workspace-git/cancelled`、`workspace-git/git-unavailable`、`workspace-git/busy`、`workspace-git/no-upstream`、`workspace-git/nothing-to-commit`、`workspace-git/bad-path`、`workspace-git/bad-branch`、`workspace-git/bad-commit`、`workspace-git/bad-message` 与 `workspace-git/output-too-large`。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

`src/runner.ts` 负责子进程生命周期：它只解析一次 `gitCommand`，限制标准输出与标准错误，终止超时或被取消的子进程，并把非零退出转换为结构化失败。`src/parse.ts` 只解析本包自己请求的以 NUL 分隔的格式：porcelain v2 状态、格式化日志记录、格式化分支行、提交元数据与 name-status 文件列表。`src/index.ts` 解析工作区目录，强制按工作区限制写操作并发，选择固定的子命令参数，并应用查询与操作上限。`commitDetail` 只返回元数据与文件列表，不附带补丁；`commitFileDiff` 按需读取单个文件的受限差异。本包不写任何会话数据，也不注册模型可见内容。

</details>

<a id="further-exploration"></a>
## 进一步探索

- [工作区子系统](../../../docs/subsystems/workspace.zh.md)定义本包解析所依据的 Workspace 记录与环境约定。
- [工作区 Git 浏览器页面](../../client/ui-git/README.zh.md)是随附的浏览器消费方。
- [架构地图](../../../docs/architecture.zh.md)说明仅宿主能力插件在组合中的位置。

<a id="model-experience"></a>
## 模型体验

无。本包不注册模型工具、提示词分区或自动消息，只响应明确的浏览器 Remote 调用。

#### KV Cache 影响

无直接影响。Git 数据不进入模型请求。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延后工作

- 必须安装 Git 且 Host 能解析它；交互式凭据提示已禁用，因此需要人工输入的远程操作会明确失败。
- 操作集合刻意保持本地且明确：不提供分支创建或删除、远程管理、rebase、reset、stash、cherry-pick、amend、标签管理、递归子模块或 LFS 专属处理。
- 拉取仅允许快进，推送始终针对当前分支配置的上游。发散的历史、缺失的上游与认证失败会作为错误报告，不会自动解决。
- 所有命令都禁用仓库钩子、外部 diff 驱动与 textconv，因此在此创建的提交不会运行仓库钩子。
- 历史是按拓扑顺序排列的提交摘要；提交详情列出更改的文件，并一次加载一个所选文件的差异。不提供冲突解决、按 hunk 暂存或历史搜索。未跟踪文件在暂存前没有工作树差异。
- 分支与历史查询不是实时的：浏览器会明确刷新或在写操作后刷新，其他进程的更改只有刷新后才可见。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者上下文——点击展开</summary>

用 `pnpm exec vitest run packages/workspace/git/tests/git.host.spec.ts` 运行本包测试；测试会创建临时仓库（包括本地裸远程仓库）并走真实的子进程路径。浏览器消费方的测试位于 `packages/client/ui-git/tests`。类型与端点生成要求本包继续提供 `./remote` 与 `./types` 导出。

</details>
