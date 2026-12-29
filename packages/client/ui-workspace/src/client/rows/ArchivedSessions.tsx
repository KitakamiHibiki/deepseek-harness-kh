/**
 * Dedicated archived-session section below the workspace list. It owns its grouping and ordering
 * modes independently of the workspace list, limits rows to archived Sessions, and turns Ctrl/Meta
 * and Shift clicks into a selection that the toolbar applies to archived-capable actions in batch.
 */
import { type CSSProperties, type MouseEvent, type ReactNode, useCallback, useMemo, useState } from 'react'
import clsx from 'clsx'
import {
  IconBranchOutlineRegular, IconCloseFillRegular, IconCopyOutlineRegular, IconEditOutlineRegular,
  IconTrashOutlineRegular, IconUnarchiveOutlineRegular, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceBrowserProps } from '../contract/slots.ts'
import type { SessionGroupBy } from '../stores.ts'
import type { GroupNode, SessionNode, SessionOrderBy, SessionRowState } from '../tree.ts'
import {
  deriveFlat, deriveGroups, UNGROUPED_KEY,
} from '../tree.ts'
import { ProjectRowItem, SessionNodeItem } from './Rows.tsx'
import { ViewOptionsMenu } from './ViewOptionsMenu.tsx'
import { groupChildrenByParent, workspaceParents } from './groupHierarchy.ts'
import css from './WorkspaceBrowser.module.css'

type ArchivedSessionsProps = Pick<
  WorkspaceBrowserProps,
  | 'useSessionStatus' | 'useSessionAccess' | 'useWorkspaceAccess' | 'open'
  | 'renderSlot' | 'renderFactorySlot' | 'useContextMenuOpener' | 'useContextMenu'
  | 'unarchiveSession' | 'requestArchivedRename' | 'requestArchivedDelete' | 'forkSessions' | 'copySessionIds' | 't'
> & {
  list: SessionListState
  /** Workspaces in Host group order with caller-projected Session order. */
  workspaces: readonly WorkspaceView[]
  /** Complete flat-list order including hidden archives. */
  orderedFlatSessionIds: readonly SessionId[]
  /** Order for Sessions outside every Workspace. */
  orderedUngroupedSessionIds: readonly SessionId[]
  groupBy: SessionGroupBy
  orderBy: SessionOrderBy
  rowState: SessionRowState
  /** Host account home for POSIX hover-path abbreviation. */
  home?: string | undefined
  /** Open the rename dialog from a row title double-click. */
  onSessionRenameRequest: (sessionId: SessionId, currentTitle: string) => void
  setGroupBy: (mode: SessionGroupBy) => void
  setOrderBy: (mode: SessionOrderBy) => void
}

type BusyAction = 'unarchive' | 'fork' | 'copy'

const noopCreate = (): void => {}

/**
 * Render the archived section: its own group/order menu, selection toolbar, and archived-only rows.
 * @param props - archived rows, section viewing modes, selection actions, and row renderers.
 * @returns the archived section element.
 */
export function ArchivedSessions({
  list, workspaces, orderedFlatSessionIds, orderedUngroupedSessionIds, groupBy, orderBy, rowState,
  useSessionStatus, useSessionAccess, useWorkspaceAccess, open, renderSlot, renderFactorySlot,
  useContextMenuOpener, useContextMenu, home, unarchiveSession, requestArchivedRename, requestArchivedDelete,
  forkSessions, copySessionIds, onSessionRenameRequest, setGroupBy, setOrderBy, t,
}: ArchivedSessionsProps) {
  const statuses = useSessionStatus(state => state)
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(() => new Set())
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<SessionId>>(() => new Set())
  const [anchorId, setAnchorId] = useState<SessionId | undefined>(undefined)
  const [busyAction, setBusyAction] = useState<BusyAction | null>(null)
  const [error, setError] = useState<string | null>(null)

  const archivedRowState = useMemo<SessionRowState>(() => ({
    pinnedSessionIds: rowState.pinnedSessionIds,
    archivedSessionIds: rowState.archivedSessionIds,
    archivedFilter: 'only',
  }), [rowState.archivedSessionIds, rowState.pinnedSessionIds])
  const archivedIds = useMemo(() => new Set<SessionId>(rowState.archivedSessionIds), [rowState.archivedSessionIds])
  const parents = useMemo(() => workspaceParents(workspaces, groupBy === 'workspace-tree'), [groupBy, workspaces])
  const expandedGroups = useMemo(() => [...workspaces.map(workspace => workspace.workspaceId), UNGROUPED_KEY]
    .filter(key => !collapsedGroups.has(key)), [collapsedGroups, workspaces])
  const groups = useMemo(
    () => deriveGroups(list, workspaces, archivedRowState, statuses, {
      expandedGroups,
      ungroupedOrder: orderedUngroupedSessionIds,
    }),
    [archivedRowState, expandedGroups, list, orderedUngroupedSessionIds, statuses, workspaces],
  )
  const flatRows = useMemo(
    () => deriveFlat(list, orderedFlatSessionIds, archivedRowState, statuses),
    [archivedRowState, list, orderedFlatSessionIds, statuses],
  )
  const childrenByParent = useMemo(() => groupChildrenByParent(groups, parents), [groups, parents])
  const rootGroups = childrenByParent.get(undefined) ?? []
  const visibleSessionIds = useMemo(() => {
    if (groupBy === 'flat') return flatRows.map(row => row.id)
    const ids: SessionId[] = []
    const visit = (group: GroupNode): void => {
      if (!collapsedGroups.has(group.key)) {
        for (const child of childrenByParent.get(group.key) ?? []) visit(child)
      }
      for (const session of group.sessions) ids.push(session.id)
    }
    for (const group of rootGroups) visit(group)
    return ids
  }, [childrenByParent, collapsedGroups, flatRows, groupBy, rootGroups])
  const activeSelectedIds = useMemo(
    () => orderedFlatSessionIds.filter(id => selectedIds.has(id) && archivedIds.has(id) && list.byId[id] !== undefined),
    [archivedIds, list.byId, orderedFlatSessionIds, selectedIds],
  )
  const activeSelected = useMemo(() => new Set(activeSelectedIds), [activeSelectedIds])
  const firstSelected = activeSelectedIds[0]
  const now = Date.now()

  const clearSelection = useCallback((): void => {
    setSelectedIds(new Set())
    setAnchorId(undefined)
    setError(null)
  }, [])
  const handleSelect = useCallback((id: SessionId, event: MouseEvent<HTMLDivElement>): void => {
    event.preventDefault()
    setError(null)
    if (event.shiftKey) {
      const targetIndex = visibleSessionIds.indexOf(id)
      if (targetIndex === -1) return
      const anchorIndex = anchorId === undefined ? -1 : visibleSessionIds.indexOf(anchorId)
      if (anchorIndex === -1) {
        setSelectedIds(new Set([id]))
        setAnchorId(id)
        return
      }
      const start = Math.min(anchorIndex, targetIndex)
      const end = Math.max(anchorIndex, targetIndex)
      setSelectedIds(new Set(visibleSessionIds.slice(start, end + 1)))
      return
    }
    if (!event.ctrlKey && !event.metaKey) return
    setSelectedIds((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    setAnchorId(id)
  }, [anchorId, visibleSessionIds])
  const toggleGroup = useCallback((key: string): void => {
    setCollapsedGroups((previous) => {
      const next = new Set(previous)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])
  const unarchiveSelected = useCallback(async (): Promise<void> => {
    if (busyAction !== null) return
    const ids = activeSelectedIds
    if (ids.length === 0) return
    setBusyAction('unarchive')
    setError(null)
    const succeeded = new Set<SessionId>()
    let failed = 0
    for (const id of ids) {
      try {
        await unarchiveSession(id)
        succeeded.add(id)
      } catch (reason: unknown) {
        failed += 1
        console.warn('session unarchive rejected:', reason)
      }
    }
    if (succeeded.size > 0) {
      setSelectedIds((previous) => {
        const next = new Set(previous)
        for (const id of succeeded) next.delete(id)
        return next
      })
      if (anchorId !== undefined && succeeded.has(anchorId)) setAnchorId(undefined)
    }
    if (failed > 0) setError(t('archived.selection.failed', { n: failed }))
    setBusyAction(null)
  }, [activeSelectedIds, anchorId, busyAction, t, unarchiveSession])
  const renameSelected = useCallback((): void => {
    const ids = activeSelectedIds
    const first = ids[0]
    if (first === undefined) return
    const currentTitle = ids.length === 1 ? (list.byId[first]?.title?.trim() ?? '') : ''
    requestArchivedRename(ids, currentTitle)
    setError(null)
  }, [activeSelectedIds, list.byId, requestArchivedRename])
  const deleteSelected = useCallback((): void => {
    const sessions = activeSelectedIds.map((sessionId) => {
      const summary = list.byId[sessionId]
      const title = summary?.title?.trim() ?? ''
      return {
        sessionId,
        displayTitle: title === '' ? t('session.untitled') : title,
      }
    })
    if (sessions.length === 0) return
    requestArchivedDelete(sessions)
    setError(null)
  }, [activeSelectedIds, list.byId, requestArchivedDelete, t])
  const forkSelected = useCallback(async (): Promise<void> => {
    if (busyAction !== null) return
    const ids = activeSelectedIds
    if (ids.length === 0) return
    setBusyAction('fork')
    setError(null)
    try {
      const failed = await forkSessions(ids)
      if (failed.length > 0) setError(t('archived.selection.failed', { n: failed.length }))
    } catch (reason: unknown) {
      console.warn('session fork rejected:', reason)
      setError(t('archived.selection.failed', { n: ids.length }))
    }
    setBusyAction(null)
  }, [activeSelectedIds, busyAction, forkSessions, t])
  const copySelected = useCallback(async (): Promise<void> => {
    if (busyAction !== null) return
    const ids = activeSelectedIds
    if (ids.length === 0) return
    setBusyAction('copy')
    setError(null)
    try {
      await copySessionIds(ids)
    } catch (reason: unknown) {
      console.warn('session ids copy rejected:', reason)
      setError(t('archived.selection.failed', { n: ids.length }))
    }
    setBusyAction(null)
  }, [activeSelectedIds, busyAction, copySessionIds, t])

  const renderRow = (node: SessionNode) => (
    <SessionNodeItem
      key={node.id}
      node={node}
      currentId={undefined}
      now={now}
      onOpen={open}
      onRenameRequest={onSessionRenameRequest}
      renderSlot={renderSlot}
      renderFactorySlot={renderFactorySlot}
      useContextMenu={useContextMenu}
      useContextMenuOpener={useContextMenuOpener}
      useSessionAccess={useSessionAccess}
      selection={{ selected: activeSelected.has(node.id), onSelect: handleSelect }}
      contextMenuSessionIds={activeSelected.has(node.id) && activeSelectedIds.length > 1 ? activeSelectedIds : undefined}
      home={home}
      t={t}
    />
  )
  const renderGroup = (group: GroupNode, depth: number): ReactNode => {
    const children = collapsedGroups.has(group.key) ? [] : (childrenByParent.get(group.key) ?? [])
    return (
      <div
        key={group.key}
        style={{ '--dsh-workspace-indent': `${depth * 12}px` } as CSSProperties}
        className={css.groupSection}
      >
        <ArchivedGroupRow
          group={group}
          toggleGroup={toggleGroup}
          renderFactorySlot={renderFactorySlot}
          useContextMenu={useContextMenu}
          useContextMenuOpener={useContextMenuOpener}
          useWorkspaceAccess={useWorkspaceAccess}
          home={home}
          t={t}
        />
        {children.length > 0 && (
          <div role="group">
            {children.map(child => renderGroup(child, depth + 1))}
          </div>
        )}
        {group.sessions.map(renderRow)}
      </div>
    )
  }

  return (
    <section className={css.archivedSection} data-archived-section="">
      <div className={css.archivedHeader}>
        <span className={css.archivedTitle}>{t('section.archived')}</span>
        <ViewOptionsMenu
          groupBy={groupBy}
          orderBy={orderBy}
          onGroupPick={setGroupBy}
          onOrderPick={setOrderBy}
          showFilter={false}
          label={t('archived.viewOptions.label')}
          t={t}
        />
      </div>
      {firstSelected !== undefined && (
        <SelectionToolbar
          firstSelected={firstSelected}
          count={activeSelectedIds.length}
          busy={busyAction}
          useSessionAccess={useSessionAccess}
          onUnarchive={unarchiveSelected}
          onRename={renameSelected}
          onFork={forkSelected}
          onCopy={copySelected}
          onDelete={deleteSelected}
          onClear={clearSelection}
          t={t}
        />
      )}
      {error !== null && <div className={css.selectionError} role="alert">{error}</div>}
      <div className={clsx(css.list, css.archivedList)} role="tree" aria-label={t('section.archived')}>
        {groupBy === 'flat' ? flatRows.map(renderRow) : rootGroups.map(group => renderGroup(group, 0))}
      </div>
    </section>
  )
}

/** One archived group header: grouping only, with local expansion independent of the workspace list. */
function ArchivedGroupRow({
  group, toggleGroup, renderFactorySlot, useContextMenu, useContextMenuOpener, useWorkspaceAccess, home, t,
}: Pick<WorkspaceBrowserProps,
  'renderFactorySlot' | 'useContextMenu' | 'useContextMenuOpener' | 'useWorkspaceAccess' | 't'
> & {
  group: GroupNode
  toggleGroup: (key: string) => void
  home?: string | undefined
}) {
  const toggle = useCallback((): void => { toggleGroup(group.key) }, [group.key, toggleGroup])
  return (
    <ProjectRowItem
      group={group}
      readOnly
      onToggle={toggle}
      onCreate={noopCreate}
      renderFactorySlot={renderFactorySlot}
      useContextMenu={useContextMenu}
      useContextMenuOpener={useContextMenuOpener}
      useWorkspaceAccess={useWorkspaceAccess}
      home={home}
      t={t}
    />
  )
}

/** Batch controls for the archived selection; each action is gated by the first selected Session. */
function SelectionToolbar({
  firstSelected, count, busy, useSessionAccess, onUnarchive, onRename, onFork, onCopy, onDelete, onClear, t,
}: {
  firstSelected: SessionId
  count: number
  busy: BusyAction | null
  useSessionAccess: WorkspaceBrowserProps['useSessionAccess']
  onUnarchive: () => Promise<void>
  onRename: () => void
  onFork: () => Promise<void>
  onCopy: () => Promise<void>
  onDelete: () => void
  onClear: () => void
  t: WorkspaceBrowserProps['t']
}) {
  const canUnarchive = useSessionAccess(firstSelected, 'workspace/unarchiveSession')
  const canRename = useSessionAccess(firstSelected, 'session/rename')
  const canFork = useSessionAccess(firstSelected, 'session/fork')
  const canDelete = useSessionAccess(firstSelected, 'workspace/deleteSession')
  const disabled = busy !== null
  const runUnarchive = useCallback((): void => { void onUnarchive() }, [onUnarchive])
  const runFork = useCallback((): void => { void onFork() }, [onFork])
  const runCopy = useCallback((): void => { void onCopy() }, [onCopy])
  return (
    <div className={css.selectionToolbar} role="toolbar" aria-label={t('archived.selection.toolbar')} aria-busy={disabled}>
      <span className={css.selectionCount}>{t('archived.selection.count', { n: count })}</span>
      <span className={css.selectionActions}>
        {canUnarchive && (
          <SelectionButton label={t('menu.unarchiveSession')} disabled={disabled} onClick={runUnarchive}
            icon={<IconUnarchiveOutlineRegular size={14} />} />
        )}
        {canRename && (
          <SelectionButton label={t('rename')} disabled={disabled} onClick={onRename}
            icon={<IconEditOutlineRegular size={14} />} />
        )}
        {canFork && (
          <SelectionButton label={t('menu.fork')} disabled={disabled} onClick={runFork}
            icon={<IconBranchOutlineRegular size={14} />} />
        )}
        <SelectionButton label={t('menu.sessionId')} disabled={disabled} onClick={runCopy}
          icon={<IconCopyOutlineRegular size={14} />} />
        {canDelete && (
          <SelectionButton label={t('menu.deleteSession')} disabled={disabled} onClick={onDelete}
            icon={<IconTrashOutlineRegular size={14} />} danger />
        )}
        <SelectionButton label={t('archived.selection.clear')} disabled={disabled} onClick={onClear}
          icon={<IconCloseFillRegular size={14} />} />
      </span>
    </div>
  )
}

/** One compact toolbar action with its tooltip and accessible label. */
function SelectionButton({ label, icon, disabled, danger = false, onClick }: {
  label: string
  icon: ReactNode
  disabled: boolean
  danger?: boolean
  onClick: () => void
}) {
  return (
    <Tooltip label={label} side="bottom" align="end" delayMs={500} portal>
      <button
        type="button"
        className={clsx(css.selectionButton, danger && css.selectionDanger)}
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
      >
        {icon}
      </button>
    </Tooltip>
  )
}
