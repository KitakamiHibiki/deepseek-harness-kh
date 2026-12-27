/** Branch-graph lane assignment for linear, merged, and octopus history. */

import { describe, expect, it } from 'vitest'
import { buildHistoryGraph } from '../src/client/graph.ts'

function commit(hash: string, parents: string[] = []) {
  return { hash, parents }
}

describe('buildHistoryGraph', () => {
  it('keeps linear history on one lane', () => {
    const graph = buildHistoryGraph([
      commit('c3', ['c2']),
      commit('c2', ['c1']),
      commit('c1'),
    ])
    expect(graph.laneCount).toBe(1)
    expect(graph.rows).toEqual([
      { lane: 0, incoming: [], outgoing: [0], passThrough: [] },
      { lane: 0, incoming: [0], outgoing: [0], passThrough: [] },
      { lane: 0, incoming: [0], outgoing: [], passThrough: [] },
    ])
  })

  it('opens a second lane for a merge and converges both branches at their parent', () => {
    const graph = buildHistoryGraph([
      commit('merge', ['a', 'b']),
      commit('a', ['base']),
      commit('b', ['base']),
      commit('base'),
    ])
    expect(graph.laneCount).toBe(2)
    expect(graph.rows).toEqual([
      { lane: 0, incoming: [], outgoing: [0, 1], passThrough: [] },
      { lane: 0, incoming: [0], outgoing: [0], passThrough: [1] },
      { lane: 1, incoming: [1], outgoing: [0], passThrough: [0] },
      { lane: 0, incoming: [0], outgoing: [], passThrough: [] },
    ])
  })

  it('assigns each parent of an octopus merge its own lane', () => {
    const graph = buildHistoryGraph([commit('merge', ['a', 'b', 'c'])])
    expect(graph.laneCount).toBe(3)
    expect(graph.rows).toEqual([
      { lane: 0, incoming: [], outgoing: [0, 1, 2], passThrough: [] },
    ])
  })

  it('reuses a shared ancestor lane across several branches and closes empty lanes', () => {
    const graph = buildHistoryGraph([
      commit('merge', ['a', 'b', 'd']),
      commit('a', ['base']),
      commit('b', ['base']),
      commit('d', ['base']),
      commit('base'),
    ])
    expect(graph.laneCount).toBe(3)
    expect(graph.rows).toEqual([
      { lane: 0, incoming: [], outgoing: [0, 1, 2], passThrough: [] },
      { lane: 0, incoming: [0], outgoing: [0], passThrough: [1, 2] },
      { lane: 1, incoming: [1], outgoing: [0], passThrough: [0, 2] },
      { lane: 2, incoming: [2], outgoing: [0], passThrough: [0] },
      { lane: 0, incoming: [0], outgoing: [], passThrough: [] },
    ])
  })

  it('records open lanes at the end of a partially loaded history page', () => {
    const graph = buildHistoryGraph([
      commit('merge', ['a', 'b']),
      commit('a', ['base']),
    ])
    expect(graph.laneCount).toBe(2)
    expect(graph.rows[1]).toEqual({ lane: 0, incoming: [0], outgoing: [0], passThrough: [1] })
  })
})
