/** Lane assignment for rendering topologically ordered commit history as a branch graph. */

import type { GitCommitSummary } from '@deepseek-ai/dsh-workspace-git/types'

/** One history row's lane connections, using zero-based lane indices. */
export interface GitGraphRow {
  /** Lane that carries this row's commit node. */
  readonly lane: number
  /** Lanes entering from above that end at this node. */
  readonly incoming: readonly number[]
  /** Lanes leaving below for this node's parents. */
  readonly outgoing: readonly number[]
  /** Lanes that continue from above to below without touching this node. */
  readonly passThrough: readonly number[]
}

/** Lane rows aligned with the commits used to build them. */
export interface GitHistoryGraph {
  readonly rows: readonly GitGraphRow[]
  /** Number of lanes needed by the widest row. */
  readonly laneCount: number
}

/**
 * Reserve the nearest free lane at or after `from`, then any free lane, and
 * finally report that a new lane must be appended.
 * @param lanes - current lane assignments; null marks a free slot.
 * @param from - first lane to try for a new branch.
 * @returns the lane index, or -1 when every slot is occupied.
 */
function firstFreeLane(lanes: readonly (string | null)[], from: number): number {
  for (let index = Math.max(1, from); index < lanes.length; index++) {
    if (lanes[index] === null) return index
  }
  for (let index = 0; index < lanes.length; index++) {
    if (lanes[index] === null) return index
  }
  return -1
}

/**
 * Build lane connections for a history page or any contiguous loaded prefix.
 * Input must list every child before its parents, as `git log --topo-order`
 * does; a parent already reserved by an earlier child reuses that lane, so
 * branches converge at a shared ancestor instead of opening duplicate lanes.
 * @param commits - commits in topological order.
 * @returns one lane row per commit and the widest lane count.
 */
export function buildHistoryGraph(commits: readonly Pick<GitCommitSummary, 'hash' | 'parents'>[]): GitHistoryGraph {
  const lanes: (string | null)[] = []
  const rows: GitGraphRow[] = []
  let laneCount = 0
  for (const commit of commits) {
    const before = [...lanes]
    const incoming: number[] = []
    for (let index = 0; index < before.length; index++) {
      if (before[index] === commit.hash) incoming.push(index)
    }
    let nodeLane = incoming[0]
    if (nodeLane === undefined) {
      nodeLane = before.indexOf(null)
      if (nodeLane < 0) {
        nodeLane = before.length
        before.push(null)
        lanes.push(null)
      }
    }
    for (const index of incoming) lanes[index] = null
    lanes[nodeLane] = null
    const outgoing: number[] = []
    for (let parentIndex = 0; parentIndex < commit.parents.length; parentIndex++) {
      const parent = commit.parents[parentIndex]
      if (parent === undefined) continue
      let lane = lanes.indexOf(parent)
      if (lane < 0 && parentIndex === 0) {
        lane = nodeLane
        lanes[nodeLane] = parent
      } else if (lane < 0) {
        lane = firstFreeLane(lanes, nodeLane + 1)
        if (lane < 0) {
          lane = lanes.length
          lanes.push(parent)
        } else {
          lanes[lane] = parent
        }
      }
      outgoing.push(lane)
    }
    while (lanes.length > 0 && lanes[lanes.length - 1] === null) lanes.pop()
    const passThrough: number[] = []
    for (let index = 0; index < before.length; index++) {
      const expected = before[index]
      if (expected !== null && expected !== undefined && expected !== commit.hash && lanes[index] === expected) {
        passThrough.push(index)
      }
    }
    laneCount = Math.max(
      laneCount, before.length, lanes.length, nodeLane + 1,
      ...incoming, ...outgoing, ...passThrough,
    )
    rows.push({ lane: nodeLane, incoming, outgoing, passThrough })
  }
  return { rows, laneCount }
}
