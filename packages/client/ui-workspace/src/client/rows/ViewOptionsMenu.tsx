/** Grouping, ordering, and optional archived-filter menu shared by the workspace and archived headers. */
import { useCallback, useState } from 'react'
import clsx from 'clsx'
import {
  IconArchiveCheckOutlineRegular, IconArchiveOffOutlineRegular, IconChevronsUpDownOutlineRegular,
  IconClockOutlineRegular, IconFlatListOutlineRegular, IconFolderCloseRegular, IconQueueOutlineRegular,
  IconSlidersTwoOutlineRegular, IconWorkspaceTreeOutlineRegular, Menu, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ArchivedFilter, SessionOrderBy } from '../tree.ts'
import type { SessionGroupBy } from '../stores.ts'
import css from './WorkspaceBrowser.module.css'

/**
 * Grouping, ordering, and optional archived-filter menu. The archived section shows only the
 * grouping and ordering choices, using the same modes and callbacks as the workspace section.
 * @param props - current modes, their callbacks, and the locale seat.
 * @returns the view-options trigger and its menu.
 */
export function ViewOptionsMenu({
  groupBy, orderBy, archivedFilter, onGroupPick, onOrderPick, onArchivedFilterPick, showFilter = true, label, t,
}: {
  groupBy: SessionGroupBy
  orderBy: SessionOrderBy
  archivedFilter?: ArchivedFilter | undefined
  onGroupPick: (mode: SessionGroupBy) => void
  onOrderPick: (mode: SessionOrderBy) => void
  onArchivedFilterPick?: ((filter: ArchivedFilter) => void) | undefined
  /** Show the archived-visibility choices offered by the workspace header. */
  showFilter?: boolean | undefined
  /** Accessible trigger label; the workspace header uses the shared view-options label. */
  label?: string | undefined
  t: PropsLocale<'workspace'>['t']
}) {
  const triggerLabel = label ?? t('viewOptions.label')
  const [open, setOpen] = useState(false)
  const closeOptions = useCallback((): void => { setOpen(false) }, [])
  const selectOption = useCallback((id: string): void => {
    if (id === 'workspace' || id === 'workspace-tree' || id === 'flat') onGroupPick(id)
    else if (id === 'manual' || id === 'updated') onOrderPick(id)
    else if (id === 'hide-archived') onArchivedFilterPick?.('default')
    else if (id === 'show-archived') onArchivedFilterPick?.('show')
    else if (id === 'only-archived') onArchivedFilterPick?.('only')
    setOpen(false)
  }, [onArchivedFilterPick, onGroupPick, onOrderPick])
  const selectedIds = showFilter
    ? [groupBy, orderBy, { default: 'hide-archived', show: 'show-archived', only: 'only-archived' }[archivedFilter ?? 'default']]
    : [groupBy, orderBy]
  return (
    <Menu
      open={open}
      onClose={closeOptions}
      items={[
        { type: 'label' as const, id: 'group-by', text: t('groupBy.label') },
        { id: 'workspace', label: t('groupBy.workspace'), icon: <IconFolderCloseRegular /> },
        { id: 'workspace-tree', label: t('groupBy.workspaceTree'), icon: <IconWorkspaceTreeOutlineRegular /> },
        { id: 'flat', label: t('groupBy.flat'), icon: <IconFlatListOutlineRegular /> },
        { type: 'separator' as const, id: 'order-by-separator' },
        { type: 'label' as const, id: 'order-by', text: t('orderBy.label') },
        { id: 'manual', label: t('orderBy.manual'), icon: <IconChevronsUpDownOutlineRegular /> },
        { id: 'updated', label: t('orderBy.updated'), icon: <IconClockOutlineRegular /> },
        ...showFilter
          ? [
            { type: 'separator' as const, id: 'archived-filter-separator' },
            { type: 'label' as const, id: 'filter-by', text: t('filterBy.label') },
            { id: 'hide-archived', label: t('viewOptions.hideArchived'), icon: <IconArchiveOffOutlineRegular /> },
            { id: 'show-archived', label: t('viewOptions.showArchived'), icon: <IconQueueOutlineRegular /> },
            { id: 'only-archived', label: t('viewOptions.onlyArchived'), icon: <IconArchiveCheckOutlineRegular /> },
          ]
          : [],
      ]}
      selectedIds={selectedIds}
      onSelect={selectOption}
      align="end"
      dense
      listClassName={css.viewOptionsMenu}
      // Portal: the section header clips overflow, so an in-place list would
      // be cut off at the header's bounds.
      portal
      anchor={(
        <Tooltip label={triggerLabel} side="bottom" delayMs={500} portal>
          <button
            type="button"
            className={clsx(css.iconButton, css.wide)}
            aria-label={triggerLabel}
            onClick={() => { setOpen(v => !v) }}
          >
            <IconSlidersTwoOutlineRegular />
          </button>
        </Tooltip>
      )}
    />
  )
}
