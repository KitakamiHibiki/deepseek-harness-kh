/** Resolve the Workspace represented by the main-view Session. */

import type { SessionListState, SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/**
 * Find the top-level Session row the main view currently represents: a
 * subagent or side-conversation main reference resolves to its nearest listed
 * non-subagent ancestor, matching the Workspace browser row.
 * @param list - Session Controller list snapshot.
 * @returns current row Session id, or undefined when no main view is retained.
 */
export function currentRowSessionId(list: SessionListState): SessionId | undefined {
  let session: SessionSummary | undefined = Object.values(list.byId).find(row => (row.retainedBy.mainView ?? 0) > 0)
  const seen = new Set<SessionId>()
  while ((session?.origin === 'subagent' || session?.origin === 'side')
    && session.parentId !== undefined && !seen.has(session.id)) {
    seen.add(session.id)
    const parent = list.byId[session.parentId]
    if (parent === undefined) break
    session = parent
  }
  return session?.id
}
