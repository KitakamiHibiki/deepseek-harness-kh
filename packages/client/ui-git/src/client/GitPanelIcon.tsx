/** Sidebar glyph for the Git panel entry. */

import type { ReactNode } from 'react'
import { IconGitBranchOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'

/**
 * Draw the Git branch glyph at the sidebar's requested icon size.
 * @param props - the sidebar icon share.
 * @returns the icon element.
 */
export function GitPanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return <IconGitBranchOutlineRegular size={size} />
}
