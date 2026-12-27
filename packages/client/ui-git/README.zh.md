---
description: "当前工作区的 Git 浏览器页面：侧栏入口、分支与同步摘要、提交历史、工作区更改、差异及明确的 Git 操作。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-git

[English](README.md) | 中文

## 概述

这个可选的浏览器插件在侧栏的全局面板列表中添加 **Git** 入口，并添加一个读取包住当前工作区的仓库的主面板。历史视图默认打开并以分支图展示提交，更改视图列出已暂存与未暂存的条目，详情栏显示单个提交文件或工作区更改的差异。切换分支、获取/拉取/推送、暂存、取消暂存、初始化仓库以及提交已暂存索引都使用 Host 的 [`workspaceGit` Remote](../../workspace/git/README.zh.md)；页面从不在浏览器中运行 Git。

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

侧栏入口位于 **插件**（order 0）与 **自动化任务**（order 10）之间，order 为 5。选择它保留当前 Session，只切换主面板。页面根据主视图 Session 的列表归属解析当前工作区；子代理或侧聊会话通过最近的已列出祖先行解析。没有主 Session，或没有工作区记账时，页面显示空状态。

存在仓库时，标题区显示工作区标题、仓库根目录与可用操作。仓库配置了远程时才出现 **获取**；当前分支有上游时才出现 **拉取** 与 **推送**。**刷新** 重新加载状态、历史与分支。分支按钮打开本地分支菜单，并显示当前分支、其上游以及已知的领先/落后计数。工作区不在仓库内时出现 **初始化 Git 仓库**。

历史是默认视图。它以分支图绘制每个提交的父提交连线，并把提交主题、短哈希、作者与作者日期列在同一行内，通过 **加载更多** 每次加载一页；选择提交后显示完整提交信息与更改文件列表，再选择文件时才加载该文件的差异。更改视图按索引/工作树的每个变化侧各列一次路径，并显示变更种类与 **已暂存** 或 **未暂存** 标签。**暂存** / **取消暂存** 作用于单个条目；某侧还有工作可做时，顶部出现 **全部暂存** / **全部取消暂存**。提交区接受非空信息，并且只提交已暂存的索引；按钮可用时，Control+Enter 或 Command+Enter 可提交。成功的写操作会刷新受影响的数据，并通过应用级成功 Toast 报告。失败保留已加载的行并显示行内提示；命令失败时，Git 原始诊断可以展开查看。

每次读取和操作都使用框架的 `useWorkspaceAccess` 检查。读取 `workspaceGit/status` 的权限控制页面；每项写操作还需要自己的端点授权。拒绝访问的状态优先于缓存数据。全局面板注册本身始终可见，使 Peer 能看到原因，而不是入口静默消失。

详情栏使用共享的 `CodeBlock` 差异视图渲染单个提交文件或工作区更改。提交详情把更改文件列表与独立滚动的差异区并排显示；容器较窄时，文件列表与差异区改为上下排列。Host 缩短所选文件的补丁时显示截断提示。未跟踪文件的工作区差异在文件暂存前没有文本，因此页面会解释该状态，而不是显示空差异。所有仓库路径、提交信息、作者名称与 Git 诊断都作为数据显示，不翻译为界面文案。

<a id="understand-the-implementation"></a>
## 理解实现

`GitPanelController` 是唯一的状态所有者。它把新的工作区解析为全新状态，发出 `status`、`history`、`branches` 读取（非仓库时跳过后两者），并中止被取代的读取请求。新的工作区会改变 epoch，更新的详情请求会改变请求序号，迟到的结果不能覆盖更新的数据。提交元数据与所选文件的差异使用各自的请求序号与中止控制器，因此切换提交、更改或工作区会使迟到的文件结果失效。

写操作设置一个待处理操作，运行期间拒绝另一个写操作；只有 Remote 确认操作后，才调用应用级 Toast 的回调，然后重新加载受影响的数据。索引操作、获取与推送只刷新状态，并保留已加载的历史与分支引用；提交、切换分支、拉取、初始化与手动刷新重新加载状态、历史与分支。写操作成功后若重新加载失败，已确认的成功仍然保留，并单独显示刷新错误。

组件通过 Slot 注入面接收数据与操作：一个可观察的视图钩子加上普通操作回调。`shell.overlay` 条目观察独立的 Toast 来源，因此操作反馈在页面卸载后仍然存在。`GitPage.tsx` 负责本地草稿文本、打开的分支菜单和选中的标签；这些不属于共享 Git 状态。`workspace.ts` 把主视图中的子代理或侧聊会话映射到其已列出的祖先行，而不导入另一个浏览器插件。浏览器代码不调用 `git`、不自己读取仓库、也不写入 Git 状态；所有仓库工作都留在 Host Remote 之后。

<details>
<summary>源码地图——点击展开</summary>

| 文件 | 职责 |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | 注册词典、侧栏行、`main` 面板与成功 Toast。 |
| [`src/client/GitPage.tsx`](src/client/GitPage.tsx) | 渲染工作区标题区、分支栏、历史/更改列表、提交区和差异详情。 |
| [`src/client/controller.ts`](src/client/controller.ts) | 负责 Remote 读取、写操作顺序、选择、刷新、中止与失败状态。 |
| [`src/client/graph.ts`](src/client/graph.ts) | 为历史行分配分支 lane 与父提交连线。 |
| [`src/client/GitToast.tsx`](src/client/GitToast.tsx) | 保存写操作成功提示，并通过 `shell.overlay` 中的共享 Toast 渲染。 |
| [`src/client/locales.ts`](src/client/locales.ts) | 拥有各随附语言中完整的 `git` 命名空间文案。 |
| [`src/client/workspace.ts`](src/client/workspace.ts) | 将保留的主视图 Session 映射到 Workspace 浏览器行。 |

</details>

<a id="further-exploration"></a>
## 进一步探索

- [工作区 Git Host 包](../../workspace/git/README.zh.md)负责仓库操作、其限制与 Remote 失败词汇。
- [工作区子系统](../../../docs/subsystems/workspace.zh.md)定义工作区标识、归属与环境解析。
- [Slots](../../../docs/subsystems/slots.zh.md)定义此处使用的 `main`、`sidebar.panellist` 与 `shell.overlay` 贡献。

<a id="model-experience"></a>
## 模型体验

无。本浏览器包不注册模型工具、提示词分区或自动消息；查看 Git 数据不发送模型请求。

#### KV Cache 影响

无直接影响。仓库内容不进入模型请求。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延后工作

- 页面只切换到已有的本地分支；不提供分支创建与删除、远程管理、rebase、reset、stash、amend、cherry-pick、标签与子模块控制。
- 没有冲突编辑器、按 hunk 暂存、放弃更改、提交修正或历史搜索。冲突条目在页面之外解决后可以暂存。
- 历史与工作区更改不会从其他进程实时推送；外部更改后请使用 **刷新**。
- 切换分支使用 `git switch --no-guess`，脏工作树可能使其被拒绝；页面显示 Git 诊断，而不是自动解决冲突。
- 尚无提交的仓库没有本地分支行，因此首次提交前分支菜单不可用。缺少所需远程或上游时，获取、拉取与推送会隐藏。
- Host 对所有操作禁用仓库钩子与交互式凭据提示；在此创建的提交不运行仓库钩子。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护上下文——点击展开</summary>

用 `pnpm exec vitest run packages/client/ui-git/tests/controller.client.spec.ts packages/client/ui-git/tests/graph.client.spec.ts` 运行控制器与分支图测试。真实浏览器流程由 `apps/web/tests/git-panel.e2e.ts` 在仓库构建生成客户端产物后覆盖；固定版本的 Playwright 浏览器不可用时，测试通过 `DSH_PLAYWRIGHT_EXECUTABLE_PATH` 指向已安装的 Chrome。页面在全部八套随附词典中保持文案键完整；新增操作需要对应的 `workspaceGit/*` 访问授权与成功提示键。

</details>
