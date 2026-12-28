/** Shared Workspace hierarchy projection for the workspace and archived sections. */
import type { WorkspaceId, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { GroupNode } from '../tree.ts'
import { owningParentFolder } from '../tree.ts'

/**
 * Resolve each Workspace's nearest registered parent when tree grouping is active.
 * @param workspaces - Workspaces in Host group order.
 * @param nest - whether Workspaces nest under registered ancestors.
 * @returns parent Workspace per key, empty when grouping stays flat between Workspaces.
 */
export function workspaceParents(
  workspaces: readonly WorkspaceView[],
  nest: boolean,
): Map<string, WorkspaceId | undefined> {
  if (!nest) return new Map()
  const keysByPath = new Map(workspaces.map(workspace => [workspace.path, workspace.workspaceId]))
  const paths = [...keysByPath.keys()]
  return new Map(workspaces.map((workspace): [string, WorkspaceId | undefined] => {
    const path = owningParentFolder(workspace.path, paths)
    return [workspace.workspaceId, path === undefined ? undefined : keysByPath.get(path)]
  }))
}

/**
 * Nest rendered groups under the nearest rendered ancestor, skipping groups filtered out of the view.
 * @param groups - rendered group nodes in Host order.
 * @param parents - parent Workspace per group key.
 * @returns child groups keyed by their rendered parent, or undefined for roots.
 */
export function groupChildrenByParent(
  groups: readonly GroupNode[],
  parents: ReadonlyMap<string, WorkspaceId | undefined>,
): Map<string | undefined, GroupNode[]> {
  const rendered = new Set(groups.map(group => group.key))
  const children = new Map<string | undefined, GroupNode[]>()
  for (const group of groups) {
    let parent: string | undefined = parents.get(group.key)
    while (parent !== undefined && !rendered.has(parent)) parent = parents.get(parent)
    const siblings = children.get(parent)
    if (siblings === undefined) children.set(parent, [group])
    else siblings.push(group)
  }
  return children
}
