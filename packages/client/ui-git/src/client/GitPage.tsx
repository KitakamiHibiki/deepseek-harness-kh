/** Current-Workspace Git history, working changes, diffs, and explicit operations. */

import { memo, useCallback, useEffect, useId, useMemo, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import clsx from 'clsx'
import {
  Button, CodeBlock, FailureNotice, IconChevronDownOutlineRegular, IconCheckCircleOutlineRegular,
  IconDownloadOutlineRegular, IconFilesDiffOutlineRegular, IconGitBranchOutlineRegular, IconInfoOutlineRegular,
  IconRefreshOutlineRegular, IconUploadOutlineRegular, Menu, SegmentedTabs, Tag, type SegmentedTab,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {
  GitChange, GitChangeKind, GitCommitFile, GitCommitFileDiff, GitCommitSummary,
} from '@deepseek-ai/dsh-workspace-git/types'
import type {
  GitActions, GitDetailState, GitFailure, GitView, GitViewSource,
} from './controller.ts'
import { buildHistoryGraph, type GitGraphRow } from './graph.ts'
import type { GitLocaleKey } from './locales.ts'
import { currentRowSessionId } from './workspace.ts'
import css from './GitPage.module.css'

/** Injected Remote-driven controller face for the Git page. */
export interface GitPageInjected extends GitActions {
  readonly hooks: { readonly view: GitViewSource }
}

/** Root-scoped Git page props derived from the framework, controller, and locale. */
export type GitPageProps = PropsRuntime<'main'>
  & InjectFace<GitPageInjected>
  & PropsLocale<'git'>

type GitTranslate = PropsLocale<'git'>['t']

const FAILURE_KEYS: Record<string, GitLocaleKey> = {
  'transport': 'error.transport',
  'workspace-git/busy': 'error.busy',
  'workspace-git/no-upstream': 'error.noUpstream',
  'workspace-git/nothing-to-commit': 'error.nothingToCommit',
  'workspace-git/not-a-repository': 'error.notRepository',
  'workspace-git/workspace-not-found': 'error.workspaceNotFound',
  'workspace-git/workspace-unavailable': 'error.workspaceUnavailable',
  'workspace-git/timeout': 'error.timeout',
  'workspace-git/git-unavailable': 'error.gitUnavailable',
  'workspace-git/bad-path': 'error.badPath',
  'workspace-git/bad-commit': 'error.badCommit',
  'workspace-git/bad-branch': 'error.badBranch',
  'workspace-git/bad-message': 'error.badMessageEmpty',
  'workspace-git/output-too-large': 'error.outputTooLarge',
  'workspace-git/cancelled': 'error.cancelled',
  'workspace-git/command-failed': 'error.commandFailed',
}

const KIND_KEYS: Record<GitChangeKind, GitLocaleKey> = {
  added: 'kind.added',
  modified: 'kind.modified',
  deleted: 'kind.deleted',
  renamed: 'kind.renamed',
  copied: 'kind.copied',
  'type-changed': 'kind.type-changed',
  untracked: 'kind.untracked',
  conflicted: 'kind.conflicted',
}

function failureMessage(t: GitTranslate, failure: GitFailure): string {
  const key = FAILURE_KEYS[failure.code]
  if (key === 'error.badMessageEmpty' && failure.reason === 'too-long') return t('error.badMessageLong')
  return t(key ?? 'error.generic')
}

function failureDiagnostic(failure: GitFailure): ReactNode {
  if (failure.code !== 'workspace-git/command-failed' || failure.message === '') return undefined
  return <pre className={css.diagnostic}>{failure.message}</pre>
}

function formatGitDate(value: string, formatter: Intl.DateTimeFormat): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : formatter.format(date)
}

function kindTone(kind: GitChangeKind): 'neutral' | 'success' | 'danger' | 'warning' {
  if (kind === 'deleted' || kind === 'conflicted') return 'danger'
  if (kind === 'added' || kind === 'untracked') return 'success'
  if (kind === 'renamed' || kind === 'copied') return 'warning'
  return 'neutral'
}

const GRAPH_ROW_HEIGHT = 56
const GRAPH_NODE_Y = 18
const GRAPH_LANE_CLASSES: readonly (string | undefined)[] = [css.lane0, css.lane1, css.lane2, css.lane3, css.lane4]
const EMPTY_GRAPH_ROW: GitGraphRow = { lane: 0, incoming: [], outgoing: [], passThrough: [] }

function laneClass(lane: number): string | undefined {
  return GRAPH_LANE_CLASSES[lane % GRAPH_LANE_CLASSES.length]
}

function graphGeometry(laneCount: number): { readonly width: number; readonly x: (lane: number) => number } {
  const step = laneCount <= 1 ? 0 : Math.min(12, 108 / (laneCount - 1))
  return { width: Math.max(28, 20 + (laneCount - 1) * step), x: lane => 10 + lane * step }
}

function CommitGraph({ row, laneCount }: {
  readonly row: GitGraphRow
  readonly laneCount: number
}): ReactNode {
  const { width, x } = graphGeometry(laneCount)
  const nodeX = x(row.lane)
  const nodeY = GRAPH_NODE_Y
  return (
    <svg
      className={css.graph}
      width={width}
      height={GRAPH_ROW_HEIGHT}
      viewBox={`0 0 ${width} ${GRAPH_ROW_HEIGHT}`}
      aria-hidden="true"
      focusable="false"
    >
      {row.passThrough.map(lane => (
        <path
          key={`pass-${lane}`}
          className={clsx(css.graphPath, laneClass(lane))}
          d={`M ${x(lane)} 0 L ${x(lane)} ${GRAPH_ROW_HEIGHT}`}
        />
      ))}
      {row.incoming.map(lane => (
        <path
          key={`in-${lane}`}
          className={clsx(css.graphPath, laneClass(lane))}
          d={lane === row.lane
            ? `M ${nodeX} 0 L ${nodeX} ${nodeY}`
            : `M ${x(lane)} 0 L ${x(lane)} ${nodeY - 12} C ${x(lane)} ${nodeY - 6} ${nodeX} ${nodeY - 6} ${nodeX} ${nodeY}`}
        />
      ))}
      {row.outgoing.map((lane, index) => (
        <path
          key={`out-${index}-${lane}`}
          className={clsx(css.graphPath, laneClass(lane))}
          d={lane === row.lane
            ? `M ${nodeX} ${nodeY} L ${nodeX} ${GRAPH_ROW_HEIGHT}`
            : `M ${nodeX} ${nodeY} C ${nodeX} ${nodeY + 6} ${x(lane)} ${nodeY + 6} ${x(lane)} ${nodeY + 12} L ${x(lane)} ${GRAPH_ROW_HEIGHT}`}
        />
      ))}
      <circle className={clsx(css.graphNode, laneClass(row.lane))} cx={nodeX} cy={nodeY} r={3.5} />
    </svg>
  )
}

function Spinner(): ReactNode {
  return <span className={css.spinner} aria-hidden="true" />
}

function EmptyState({ kind, t, onInit, initBusy }: {
  readonly kind: 'noWorkspace' | 'access' | 'notRepository'
  readonly t: GitTranslate
  readonly onInit?: () => void
  readonly initBusy?: boolean
}): ReactNode {
  const title = kind === 'noWorkspace'
    ? t('noWorkspace.title')
    : kind === 'access' ? t('access.title') : t('notRepository.title')
  const description = kind === 'noWorkspace'
    ? t('noWorkspace.description')
    : kind === 'access' ? t('access.description') : t('notRepository.description')
  return (
    <div className={css.emptyState}>
      <span className={css.emptyIcon} aria-hidden="true">
        {kind === 'notRepository'
          ? <IconFilesDiffOutlineRegular size={30} />
          : <IconGitBranchOutlineRegular size={30} />}
      </span>
      <h2>{title}</h2>
      <p>{description}</p>
      {onInit !== undefined && (
        <Button variant="primary" size="sm" className={css.emptyAction} disabled={initBusy} onClick={onInit}>
          {t('init')}
        </Button>
      )}
    </div>
  )
}

function ChangeRow({ change, selected, t, busy, canStage, canUnstage, onSelect, onStage, onUnstage }: {
  readonly change: GitChange
  readonly selected: boolean
  readonly t: GitTranslate
  readonly busy: boolean
  readonly canStage: boolean
  readonly canUnstage: boolean
  readonly onSelect: (change: GitChange) => void
  readonly onStage: (path: string) => void
  readonly onUnstage: (path: string) => void
}): ReactNode {
  const action = change.staged
    ? canUnstage ? { label: t('changes.unstage'), aria: t('changes.unstageAria', { path: change.path }), run: onUnstage } : undefined
    : canStage ? { label: t('changes.stage'), aria: t('changes.stageAria', { path: change.path }), run: onStage } : undefined
  const runAction = useCallback((): void => { action?.run(change.path) }, [action, change.path])
  return (
    <li className={clsx(css.changeItem, selected && css.selectedRow)}>
      <button
        type="button"
        className={css.changeSelect}
        aria-current={selected ? 'true' : undefined}
        onClick={() => { onSelect(change) }}
      >
        <span className={css.changeText}>
          <span className={css.filePath} title={change.path}>{change.path}</span>
          <span className={css.changeBadges}>
            <Tag tone={kindTone(change.kind)}>{t(KIND_KEYS[change.kind])}</Tag>
            <Tag tone={change.staged ? 'info' : 'quiet'}>
              {change.staged ? t('changes.staged') : t('changes.unstaged')}
            </Tag>
          </span>
          {change.previousPath !== undefined && (
            <span className={css.previousPath} title={change.previousPath}>
              {t('changes.previousPath', { path: change.previousPath })}
            </span>
          )}
        </span>
      </button>
      {action !== undefined && (
        <Button
          variant="ghost"
          size="sm"
          className={css.rowAction}
          aria-label={action.aria}
          disabled={busy}
          onClick={runAction}
        >
          {action.label}
        </Button>
      )}
    </li>
  )
}

const HistoryRow = memo(function HistoryRow({ commit, graph, laneCount, selected, dateFormatter, onSelect }: {
  readonly commit: GitCommitSummary
  readonly graph: GitGraphRow
  readonly laneCount: number
  readonly selected: boolean
  readonly dateFormatter: Intl.DateTimeFormat
  readonly onSelect: (commit: GitCommitSummary) => void
}): ReactNode {
  return (
    <li>
      <button
        type="button"
        className={clsx(css.historyRow, selected && css.selectedRow)}
        aria-current={selected ? 'true' : undefined}
        onClick={() => { onSelect(commit) }}
      >
        <CommitGraph row={graph} laneCount={laneCount} />
        <span className={css.commitText}>
          <span className={css.commitSubject} title={commit.subject}>{commit.subject}</span>
          <span className={css.commitMeta}>
            <code className={css.commitHash}>{commit.shortHash}</code>
            <span className={css.commitAuthor}>{commit.author}</span>
            <time dateTime={commit.authoredAt}>{formatGitDate(commit.authoredAt, dateFormatter)}</time>
          </span>
        </span>
      </button>
    </li>
  )
})

function CommitFiles({ files, selectedFile, fileDiff, fileLoading, fileError, t, copyLabel, copiedLabel, onSelectFile, onRetry }: {
  readonly files: readonly GitCommitFile[]
  readonly selectedFile: GitCommitFile | undefined
  readonly fileDiff: GitCommitFileDiff | undefined
  readonly fileLoading: boolean | undefined
  readonly fileError: GitFailure | undefined
  readonly t: GitTranslate
  readonly copyLabel: string
  readonly copiedLabel: string
  readonly onSelectFile: (file: GitCommitFile) => void
  readonly onRetry: () => void
}): ReactNode {
  return (
    <section className={css.commitFiles} aria-label={t('commit.filesLabel')}>
      <h3 className={css.filesHeading}>{t('commit.filesHeading', { count: files.length })}</h3>
      {files.length === 0
        ? <p className={css.detailMessage}>{t('commit.noFiles')}</p>
        : (
          <div className={css.commitBrowser}>
            <ul className={css.fileList}>
              {files.map((file) => {
                const selected = selectedFile?.path === file.path
                return (
                  <li key={file.path}>
                    <button
                      type="button"
                      className={clsx(css.fileRow, selected && css.selectedRow)}
                      aria-current={selected ? 'true' : undefined}
                      title={file.path}
                      onClick={() => { onSelectFile(file) }}
                    >
                      <span className={css.commitFilePath}>{file.path}</span>
                      <Tag tone={kindTone(file.kind)}>{t(KIND_KEYS[file.kind])}</Tag>
                    </button>
                  </li>
                )
              })}
            </ul>
            <div className={css.fileDiffPane}>
              {selectedFile === undefined
                ? (
                  <div className={css.fileDiffPlaceholder}>
                    <IconFilesDiffOutlineRegular size={22} aria-hidden="true" />
                    <p>{t('commit.selectFile')}</p>
                  </div>
                )
                : fileLoading === true
                  ? (
                    <div className={css.fileDiffState} role="status">
                      <Spinner />
                      <span>{t('detail.loading')}</span>
                    </div>
                  )
                  : fileError !== undefined
                    ? (
                      <FailureNotice
                        message={failureMessage(t, fileError)}
                        retryLabel={t('retry')}
                        onRetry={onRetry}
                      >
                        {failureDiagnostic(fileError)}
                      </FailureNotice>
                    )
                    : fileDiff !== undefined
                      ? (
                        <div className={css.fileDiffBody}>
                          <div className={css.fileDiffHeader}>
                            <code className={css.fileDiffPath}>{fileDiff.path}</code>
                            <Tag tone={kindTone(selectedFile.kind)}>{t(KIND_KEYS[selectedFile.kind])}</Tag>
                          </div>
                          {selectedFile.previousPath !== undefined && (
                            <div className={css.previousDetail}>
                              {t('changes.previousPath', { path: selectedFile.previousPath })}
                            </div>
                          )}
                          {fileDiff.patch.trim() === ''
                            ? <p className={css.detailMessage}>{t('detail.noDiff')}</p>
                            : <>
                              {fileDiff.truncated && (
                                <div className={css.inlineNotice} role="status">
                                  <IconInfoOutlineRegular size={14} aria-hidden="true" />
                                  <span>{t('detail.truncated')}</span>
                                </div>
                              )}
                              <CodeBlock
                                code={fileDiff.patch}
                                lang="diff"
                                showHeader={false}
                                copyLabel={copyLabel}
                                copiedLabel={copiedLabel}
                              />
                            </>}
                        </div>
                      )
                      : (
                        <div className={css.fileDiffPlaceholder}>
                          <p>{t('commit.selectFile')}</p>
                        </div>
                      )}
            </div>
          </div>
        )}
    </section>
  )
}

const DetailPane = memo(function DetailPane({
  detail, changes, t, dateFormatter, copyLabel, copiedLabel, onRetry, onSelectFile,
}: {
  readonly detail: GitDetailState | undefined
  readonly changes: readonly GitChange[]
  readonly t: GitTranslate
  readonly dateFormatter: Intl.DateTimeFormat
  readonly copyLabel: string
  readonly copiedLabel: string
  readonly onRetry: () => void
  readonly onSelectFile: (file: GitCommitFile) => void
}): ReactNode {
  if (detail === undefined) {
    return (
      <div className={css.detailPlaceholder}>
        <span className={css.placeholderIcon} aria-hidden="true"><IconFilesDiffOutlineRegular size={28} /></span>
        <h2>{t('detail.placeholder.title')}</h2>
        <p>{t('detail.placeholder.description')}</p>
      </div>
    )
  }
  if (detail.loading) {
    return (
      <div className={css.detailState} role="status">
        <Spinner />
        <span>{t('detail.loading')}</span>
      </div>
    )
  }
  if (detail.error !== undefined) {
    return (
      <div className={css.detailContent}>
        <FailureNotice
          message={failureMessage(t, detail.error)}
          retryLabel={t('retry')}
          onRetry={onRetry}
        >
          {failureDiagnostic(detail.error)}
        </FailureNotice>
      </div>
    )
  }
  if (detail.selection.kind === 'commit' && detail.commit !== undefined) {
    const detailValue = detail.commit
    return (
      <article className={css.detailContent}>
        <h2 className={css.detailTitle}>{detailValue.summary.subject}</h2>
        <div className={css.commitDetailMeta}>
          <span>{detailValue.summary.author}</span>
          <time dateTime={detailValue.summary.authoredAt}>
            {formatGitDate(detailValue.summary.authoredAt, dateFormatter)}
          </time>
          <code className={css.detailHash}>{detailValue.summary.hash}</code>
        </div>
        {detailValue.summary.refs !== '' && <div className={css.commitRefs}>{detailValue.summary.refs}</div>}
        {detailValue.body !== '' && <p className={css.commitBody}>{detailValue.body}</p>}
        <CommitFiles
          files={detailValue.files}
          selectedFile={detail.selectedFile}
          fileDiff={detail.fileDiff}
          fileLoading={detail.fileLoading}
          fileError={detail.fileError}
          t={t}
          copyLabel={copyLabel}
          copiedLabel={copiedLabel}
          onSelectFile={onSelectFile}
          onRetry={onRetry}
        />
      </article>
    )
  }
  const selection = detail.selection
  if (selection.kind === 'change' && detail.diff !== undefined) {
    const entry = changes.find(change => change.id === selection.id)
    return (
      <article className={css.detailContent}>
        <h2 className={css.detailTitle}>{selection.path}</h2>
        <div className={css.changeBadges}>
          {entry !== undefined && <Tag tone={kindTone(entry.kind)}>{t(KIND_KEYS[entry.kind])}</Tag>}
          <Tag tone={selection.staged ? 'info' : 'quiet'}>
            {selection.staged ? t('changes.staged') : t('changes.unstaged')}
          </Tag>
        </div>
        {entry?.previousPath !== undefined && (
          <div className={css.previousDetail}>{t('changes.previousPath', { path: entry.previousPath })}</div>
        )}
        {entry?.kind === 'untracked' && !selection.staged
          ? <p className={css.detailMessage}>{t('detail.untracked')}</p>
          : detail.diff.patch.trim() === ''
            ? <p className={css.detailMessage}>{t('detail.noDiff')}</p>
            : <>
              {detail.diff.truncated && (
                <div className={css.inlineNotice} role="status">
                  <IconInfoOutlineRegular size={14} aria-hidden="true" />
                  <span>{t('detail.truncated')}</span>
                </div>
              )}
              <CodeBlock
                code={detail.diff.patch}
                lang="diff"
                showHeader={false}
                copyLabel={copyLabel}
                copiedLabel={copiedLabel}
              />
            </>}
      </article>
    )
  }
  return null
})

export function GitPage(props: GitPageProps): ReactNode {
  const currentSession = props.useSessions(currentRowSessionId)
  const workspace = props.useWorkspaces(state => currentSession === undefined
    ? undefined
    : state.items.find(item => item.sessionIds.includes(currentSession)))
  if (workspace === undefined) {
    return (
      <section className={css.page} aria-label={props.t('title')}>
        <header className={css.header}>
          <div className={css.headingBlock}><h1>{props.t('title')}</h1></div>
        </header>
        <div className={css.stateBody}>
          <EmptyState kind="noWorkspace" t={props.t} />
        </div>
      </section>
    )
  }
  return <WorkspaceGitPage {...props} workspace={workspace} />
}

function WorkspaceGitPage(props: GitPageProps & { readonly workspace: WorkspaceView }): ReactNode {
  const { workspace, t } = props
  const workspaceId = workspace.workspaceId
  const canRead = props.useWorkspaceAccess(workspaceId, 'workspaceGit/status')
  const canInit = props.useWorkspaceAccess(workspaceId, 'workspaceGit/init')
  const canFetch = props.useWorkspaceAccess(workspaceId, 'workspaceGit/fetch')
  const canPull = props.useWorkspaceAccess(workspaceId, 'workspaceGit/pull')
  const canPush = props.useWorkspaceAccess(workspaceId, 'workspaceGit/push')
  const canCheckout = props.useWorkspaceAccess(workspaceId, 'workspaceGit/checkout')
  const canStage = props.useWorkspaceAccess(workspaceId, 'workspaceGit/stage')
  const canUnstage = props.useWorkspaceAccess(workspaceId, 'workspaceGit/unstage')
  const canStageAll = props.useWorkspaceAccess(workspaceId, 'workspaceGit/stageAll')
  const canUnstageAll = props.useWorkspaceAccess(workspaceId, 'workspaceGit/unstageAll')
  const canCommit = props.useWorkspaceAccess(workspaceId, 'workspaceGit/commit')
  const view = props.useView(snapshot => snapshot)
  const [message, setMessage] = useState('')
  const [branchMenuOpen, setBranchMenuOpen] = useState(false)
  const tabBase = useId()
  const messageId = `${tabBase}-commit-message`
  const timeLocale = t('time.locale')
  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(timeLocale, { year: 'numeric', month: 'short', day: 'numeric' }),
    [timeLocale],
  )
  const dateTimeFormatter = useMemo(
    () => new Intl.DateTimeFormat(timeLocale, {
      year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    }),
    [timeLocale],
  )
  const graph = useMemo(() => buildHistoryGraph(view.history?.commits ?? []), [view.history])
  const active = view.workspaceId === workspaceId
  const status = active ? view.status : undefined
  const repository = status?.repository ?? null
  const busy = !active || view.phase === 'loading' || view.pending !== undefined
  const branch = status?.branch
  const branches = active ? view.branches?.branches ?? [] : []
  const branchMenuDisabled = busy || !canCheckout || branches.length === 0
  const branchLabel = branch === undefined
    ? ''
    : branch.detached ? t('branch.detached') : branch.name ?? t('branch.detached')
  const stagedCount = status?.changes.filter(change => change.staged).length ?? 0
  const unstagedCount = (status?.changes.length ?? 0) - stagedCount
  const hasStaged = stagedCount > 0
  const canSubmitCommit = canCommit && hasStaged && message.trim() !== '' && !busy
  const commitHint = !hasStaged ? t('commit.needStaged') : message.trim() === '' ? t('commit.needMessage') : undefined

  useEffect(() => {
    setMessage('')
    setBranchMenuOpen(false)
    if (canRead) props.syncWorkspace(workspaceId)
  }, [canRead, props.syncWorkspace, workspaceId])

  useEffect(() => {
    if (branchMenuDisabled) setBranchMenuOpen(false)
  }, [branchMenuDisabled])

  const submitCommit = useCallback(async (): Promise<void> => {
    if (!canSubmitCommit) return
    const succeeded = await props.commit(message)
    if (succeeded) setMessage('')
  }, [canSubmitCommit, message, props.commit])

  const commitKeyDown = useCallback((event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      void submitCommit()
    }
  }, [submitCommit])

  const submitCommitClick = useCallback((): void => { void submitCommit() }, [submitCommit])
  const closeBranchMenu = useCallback((): void => { setBranchMenuOpen(false) }, [])
  const selectBranch = useCallback((name: string): void => {
    setBranchMenuOpen(false)
    if (name !== branch?.name) props.checkout(name)
  }, [branch?.name, props.checkout])
  const toggleBranchMenu = useCallback((): void => { setBranchMenuOpen(open => !open) }, [])
  const selectHistory = useCallback((commit: GitCommitSummary): void => {
    props.selectCommit(commit.hash)
  }, [props.selectCommit])
  const selectCommitFile = useCallback((file: GitCommitFile): void => {
    props.selectCommitFile(file)
  }, [props.selectCommitFile])
  const selectChange = useCallback((change: GitChange): void => {
    props.selectChange(change)
  }, [props.selectChange])

  const headerPath = repository?.root ?? workspace.path
  const showBranches = canRead && active && repository !== null
  const showNotices = active && status !== undefined && (view.loadError !== undefined || view.actionError !== undefined)
  const tabItems: [SegmentedTab<GitView>, SegmentedTab<GitView>] = [
    {
      value: 'history' as const,
      label: t('tab.history'),
      id: `${tabBase}-history-tab`,
      panelId: `${tabBase}-history-panel`,
    },
    {
      value: 'changes' as const,
      label: t('changes.heading', { count: status?.changes.length ?? 0 }),
      id: `${tabBase}-changes-tab`,
      panelId: `${tabBase}-changes-panel`,
    },
  ]

  return (
    <section className={css.page} aria-label={t('title')}>
      <header className={css.header}>
        <div className={css.headingBlock}>
          <h1>{t('title')}</h1>
          <div className={css.context}>
            <span className={css.workspaceName} title={workspace.title}>{workspace.title}</span>
            <span className={css.rootPath} title={headerPath}>{headerPath}</span>
          </div>
        </div>
        <div className={css.toolbar}>
          {canRead && active && view.pending !== undefined && (
            <span className={css.working} role="status" aria-label={t('working')}><Spinner /></span>
          )}
          {canRead && (
            <Button
              variant="outline"
              size="sm"
              icon={<IconRefreshOutlineRegular size={14} />}
              disabled={busy}
              onClick={props.refresh}
            >
              {t('refresh')}
            </Button>
          )}
          {repository !== null && status !== undefined && status.remotes.length > 0 && canFetch && (
            <Button
              variant="outline"
              size="sm"
              icon={<IconDownloadOutlineRegular size={14} />}
              disabled={busy}
              onClick={props.fetch}
            >
              {t('fetch')}
            </Button>
          )}
          {repository !== null && status !== undefined && status.branch.upstream !== null && canPull && (
            <Button
              variant="outline"
              size="sm"
              icon={<IconDownloadOutlineRegular size={14} />}
              disabled={busy}
              onClick={props.pull}
            >
              {t('pull')}
            </Button>
          )}
          {repository !== null && status !== undefined && status.branch.upstream !== null && canPush && (
            <Button
              variant="outline"
              size="sm"
              icon={<IconUploadOutlineRegular size={14} />}
              disabled={busy}
              onClick={props.push}
            >
              {t('push')}
            </Button>
          )}
        </div>
      </header>

      {showBranches && branch !== undefined && status !== undefined && status.repository !== null && (
        <div className={css.branchBar}>
          <Menu
            open={branchMenuOpen && !branchMenuDisabled}
            onClose={closeBranchMenu}
            align="start"
            portal
            autoFocus
            selectedId={branch.name ?? undefined}
            items={branches.map(item => ({ id: item.name, label: item.name }))}
            onSelect={selectBranch}
            anchor={(
              <Button
                variant="outline"
                size="sm"
                className={css.branchButton}
                icon={<IconGitBranchOutlineRegular size={14} />}
                aria-haspopup="menu"
                aria-expanded={branchMenuOpen && !branchMenuDisabled}
                disabled={branchMenuDisabled}
                title={branches.length === 0 ? t('branch.none') : t('branch.select')}
                onClick={toggleBranchMenu}
              >
                <span className={css.branchLabel}>{branchLabel}</span>
                <IconChevronDownOutlineRegular size={12} className={css.branchChevron} />
              </Button>
            )}
          />
          <div className={css.syncInfo}>
            {branch.upstream === null
              ? <span>{t('branch.noUpstream')}</span>
              : <>
                <span>{t('branch.upstream', { upstream: branch.upstream })}</span>
                {branch.ahead === 0 && branch.behind === 0
                  ? <span>{t('sync.upToDate')}</span>
                  : <>
                    {branch.ahead > 0 && <span>{t('sync.ahead', { count: branch.ahead })}</span>}
                    {branch.behind > 0 && <span>{t('sync.behind', { count: branch.behind })}</span>}
                  </>}
              </>}
          </div>
        </div>
      )}

      {showNotices && (
        <div className={css.notices}>
          {view.loadError !== undefined && (
            <FailureNotice
              message={failureMessage(t, view.loadError)}
              retryLabel={t('retry')}
              onRetry={props.refresh}
            >
              {failureDiagnostic(view.loadError)}
            </FailureNotice>
          )}
          {view.actionError !== undefined && (
            <FailureNotice message={failureMessage(t, view.actionError.failure)}>
              {failureDiagnostic(view.actionError.failure)}
            </FailureNotice>
          )}
        </div>
      )}

      {!canRead
        ? <div className={css.stateBody}><EmptyState kind="access" t={t} /></div>
        : !active || (view.phase === 'loading' && status === undefined)
          ? (
            <div className={css.stateBody} role="status">
              <Spinner />
              <span>{t('loading')}</span>
            </div>
          )
          : view.phase === 'error' || status === undefined
            ? (
              <div className={css.stateBody}>
                <div className={css.stateNotice}>
                  <FailureNotice
                    message={view.loadError === undefined ? t('error.generic') : failureMessage(t, view.loadError)}
                    retryLabel={t('retry')}
                    onRetry={props.refresh}
                  >
                    {view.loadError === undefined ? undefined : failureDiagnostic(view.loadError)}
                  </FailureNotice>
                </div>
              </div>
            )
            : repository === null
              ? (
                <div className={css.stateBody}>
                  <EmptyState
                    kind="notRepository"
                    t={t}
                    {...(canInit ? { onInit: props.init, initBusy: busy } : {})}
                  />
                </div>
              )
              : (
                <div className={clsx(css.body, view.detail !== undefined && css.hasDetail)}>
                  <div className={css.listPane}>
                    <div className={css.tabsBar}>
                      <SegmentedTabs
                        items={tabItems}
                        value={view.view}
                        onChange={props.setView}
                        label={t('tab.label')}
                        size="sm"
                        className={css.tabs}
                      />
                    </div>
                    {view.view === 'history'
                      ? (
                        view.history !== undefined && view.history.commits.length > 0
                          ? (
                            <div
                              className={css.listScroll}
                              role="tabpanel"
                              id={`${tabBase}-history-panel`}
                              aria-labelledby={`${tabBase}-history-tab`}
                            >
                              <ul className={css.historyList}>
                                {view.history.commits.map((commit, index) => (
                                  <HistoryRow
                                    key={commit.hash}
                                    commit={commit}
                                    graph={graph.rows[index] ?? EMPTY_GRAPH_ROW}
                                    laneCount={graph.laneCount}
                                    selected={view.detail?.selection.kind === 'commit'
                                      && view.detail.selection.hash === commit.hash}
                                    dateFormatter={dateFormatter}
                                    onSelect={selectHistory}
                                  />
                                ))}
                              </ul>
                              {view.history.hasMore && (
                                <div className={css.loadMoreRow}>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={view.historyMore === true}
                                    onClick={props.loadMoreHistory}
                                  >
                                    {view.historyMore === true ? t('history.loadingMore') : t('history.loadMore')}
                                  </Button>
                                </div>
                              )}
                            </div>
                          )
                          : (
                            <div
                              className={css.listEmpty}
                              role="tabpanel"
                              id={`${tabBase}-history-panel`}
                              aria-labelledby={`${tabBase}-history-tab`}
                            >
                              <IconGitBranchOutlineRegular size={24} aria-hidden="true" />
                              <span>{t('history.empty')}</span>
                            </div>
                          )
                      )
                      : status.changes.length === 0
                        ? (
                          <div
                            className={css.listEmpty}
                            role="tabpanel"
                            id={`${tabBase}-changes-panel`}
                            aria-labelledby={`${tabBase}-changes-tab`}
                          >
                            <IconCheckCircleOutlineRegular size={24} aria-hidden="true" />
                            <span>{t('changes.empty')}</span>
                          </div>
                        )
                        : (
                          <div
                            className={css.changesPanel}
                            role="tabpanel"
                            id={`${tabBase}-changes-panel`}
                            aria-labelledby={`${tabBase}-changes-tab`}
                          >
                            <div
                              className={css.changesTools}
                            >
                              {status.changesTruncated && (
                                <div className={css.inlineNotice} role="status">
                                  <IconInfoOutlineRegular size={14} aria-hidden="true" />
                                  <span>{t('changes.truncated')}</span>
                                </div>
                              )}
                              {(canStageAll && unstagedCount > 0 || canUnstageAll && stagedCount > 0) && (
                                <div className={css.bulkActions}>
                                  {canStageAll && unstagedCount > 0 && (
                                    <Button variant="outline" size="sm" disabled={busy} onClick={props.stageAll}>
                                      {t('changes.stageAll')}
                                    </Button>
                                  )}
                                  {canUnstageAll && stagedCount > 0 && (
                                    <Button variant="outline" size="sm" disabled={busy} onClick={props.unstageAll}>
                                      {t('changes.unstageAll')}
                                    </Button>
                                  )}
                                </div>
                              )}
                            </div>
                            <div className={css.listScroll}>
                              <ul className={css.changeList}>
                                {status.changes.map(change => (
                                  <ChangeRow
                                    key={change.id}
                                    change={change}
                                    selected={view.detail?.selection.kind === 'change'
                                      && view.detail.selection.id === change.id}
                                    t={t}
                                    busy={busy}
                                    canStage={canStage}
                                    canUnstage={canUnstage}
                                    onSelect={selectChange}
                                    onStage={props.stage}
                                    onUnstage={props.unstage}
                                  />
                                ))}
                              </ul>
                            </div>
                            {canCommit && (
                              <div className={css.commitDock}>
                                <div className={css.commitHeading}>{t('commit.title')}</div>
                                <label className={css.commitLabel} htmlFor={messageId}>{t('commit.messageLabel')}</label>
                                <textarea
                                  id={messageId}
                                  className={css.commitInput}
                                  rows={3}
                                  value={message}
                                  placeholder={t('commit.messagePlaceholder')}
                                  disabled={busy}
                                  onChange={(event) => { setMessage(event.target.value) }}
                                  onKeyDown={commitKeyDown}
                                />
                                <div className={css.commitFooter}>
                                  {commitHint !== undefined && <span className={css.commitHint}>{commitHint}</span>}
                                  <Button
                                    variant="primary"
                                    size="sm"
                                    disabled={!canSubmitCommit}
                                    onClick={submitCommitClick}
                                  >
                                    {t('commit.submit')}
                                  </Button>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                  </div>
                  <div className={css.detailPane}>
                    <div className={css.detailScroll}>
                      <DetailPane
                        detail={view.detail}
                        changes={status.changes}
                        t={t}
                        dateFormatter={dateTimeFormatter}
                        copyLabel={t('copy')}
                        copiedLabel={t('copied')}
                        onRetry={props.retryDetail}
                        onSelectFile={selectCommitFile}
                      />
                    </div>
                  </div>
                </div>
              )}
    </section>
  )
}
