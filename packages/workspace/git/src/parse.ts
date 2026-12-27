/** Deterministic parsers for the NUL-delimited Git output this package requests. */

import type {
  GitBranchState, GitBranchSummary, GitChange, GitChangeKind, GitCommitFile, GitCommitSummary,
} from './types.ts'

const INACTIVE_BRANCH: GitBranchState = {
  name: null,
  oid: null,
  detached: false,
  upstream: null,
  ahead: 0,
  behind: 0,
}

/**
 * Branch state for a Workspace that is not inside a Git working tree.
 * @returns a fresh state with no branch, head, upstream, or divergence.
 */
export function emptyBranchState(): GitBranchState {
  return { ...INACTIVE_BRANCH }
}

/**
 * Return only records that ended with NUL; a truncated final record is dropped.
 * @param output - NUL-delimited command output.
 * @returns complete records in command order.
 */
function completeRecords(output: string): string[] {
  const records = output.split('\0')
  records.pop()
  return records
}

/**
 * Read the path after a fixed number of single-space-separated fields without
 * collapsing spaces that belong to the path.
 * @param record - one porcelain record.
 * @param fields - number of fields before the path.
 * @returns the remaining text, or undefined when the record is shorter than required.
 */
function afterFields(record: string, fields: number): string | undefined {
  let position = 0
  for (let index = 0; index < fields; index++) {
    position = record.indexOf(' ', position)
    if (position < 0) return undefined
    position += 1
  }
  return record.slice(position)
}

/** Map Git's one-letter change code to the browser-safe classification. */
function kindFor(code: string): GitChangeKind | undefined {
  switch (code) {
    case 'A': return 'added'
    case 'M': return 'modified'
    case 'D': return 'deleted'
    case 'R': return 'renamed'
    case 'C': return 'copied'
    case 'T': return 'type-changed'
    case 'U': return 'conflicted'
    case '?': return 'untracked'
    default: return undefined
  }
}

function changeId(staged: boolean, path: string): string {
  return `${staged ? 'index' : 'worktree'}:${path}`
}

/**
 * Parse `git status --porcelain=v2 --branch -z`. The status lists each file
 * once per changed side; unresolved conflicts collapse into one working entry.
 * @param output - NUL-delimited porcelain v2 output.
 * @returns the branch state and flattened index/working changes.
 */
export function parseStatus(output: string): { branch: GitBranchState; changes: GitChange[] } {
  const branch = { ...INACTIVE_BRANCH } satisfies GitBranchState
  const changes: GitChange[] = []
  const records = completeRecords(output)
  for (let index = 0; index < records.length; index++) {
    const record = records[index]
    if (record === undefined) continue
    if (record.startsWith('# branch.oid ')) {
      const value = record.slice('# branch.oid '.length)
      branch.oid = value === '(initial)' ? null : value
      continue
    }
    if (record.startsWith('# branch.head ')) {
      const value = record.slice('# branch.head '.length)
      branch.detached = value === '(detached)'
      branch.name = branch.detached ? null : value
      continue
    }
    if (record.startsWith('# branch.upstream ')) {
      branch.upstream = record.slice('# branch.upstream '.length)
      continue
    }
    if (record.startsWith('# branch.ab ')) {
      const match = /^# branch\.ab \+(\d+) -(\d+)$/.exec(record)
      if (match !== null) {
        branch.ahead = Number(match[1])
        branch.behind = Number(match[2])
      }
      continue
    }
    if (record.startsWith('1 ')) {
      const xy = record.split(' ', 3)[1]
      const path = afterFields(record, 8)
      if (xy === undefined || path === undefined) continue
      pushPair(changes, xy, path)
      continue
    }
    if (record.startsWith('2 ')) {
      const xy = record.split(' ', 3)[1]
      const path = afterFields(record, 9)
      const previousPath = records[index + 1]
      index += 1
      if (xy === undefined || path === undefined) continue
      pushPair(changes, xy, path, previousPath)
      continue
    }
    if (record.startsWith('u ')) {
      const path = afterFields(record, 10)
      if (path !== undefined) {
        changes.push({
          id: changeId(false, path), path, kind: 'conflicted', staged: false, conflicted: true,
        })
      }
      continue
    }
    if (record.startsWith('? ')) {
      const path = record.slice(2)
      changes.push({
        id: changeId(false, path), path, kind: 'untracked', staged: false, conflicted: false,
      })
    }
  }
  return { branch, changes }
}

function pushPair(changes: GitChange[], xy: string, path: string, previousPath?: string): void {
  const stagedCode = xy[0]
  const unstagedCode = xy[1]
  const stagedKind = stagedCode === undefined || stagedCode === '.' ? undefined : kindFor(stagedCode)
  const unstagedKind = unstagedCode === undefined || unstagedCode === '.' ? undefined : kindFor(unstagedCode)
  if (stagedKind !== undefined) {
    changes.push({
      id: changeId(true, path), path, kind: stagedKind, staged: true,
      conflicted: stagedKind === 'conflicted',
      ...(previousPath === undefined ? {} : { previousPath }),
    })
  }
  if (unstagedKind !== undefined) {
    changes.push({
      id: changeId(false, path), path, kind: unstagedKind, staged: false,
      conflicted: unstagedKind === 'conflicted',
      ...(previousPath === undefined ? {} : { previousPath }),
    })
  }
}

/**
 * Parse local branches printed with NUL-separated HEAD, name, and upstream fields.
 * @param output - one branch per line.
 * @returns branch rows in Git's display order.
 */
export function parseBranches(output: string): GitBranchSummary[] {
  const branches: GitBranchSummary[] = []
  for (const line of output.split(/\r?\n/)) {
    if (line === '') continue
    const [head, name, upstream] = line.split('\0')
    if (head === undefined || name === undefined || name === '') continue
    branches.push({
      name,
      current: head === '*',
      upstream: upstream === undefined || upstream === '' ? null : upstream,
    })
  }
  return branches
}

/**
 * Parse one formatted commit record: seven header lines and an optional message body.
 * @param record - one commit record without its NUL terminator.
 * @returns the summary and trimmed body, or undefined when a required field is absent.
 */
export function parseCommitRecord(record: string): { summary: GitCommitSummary; body: string } | undefined {
  const lines = record.split('\n')
  const [hash, shortHash, parents, author, authoredAt, refs, subject] = lines
  if (hash === undefined || shortHash === undefined || parents === undefined || author === undefined
    || authoredAt === undefined || refs === undefined || subject === undefined) return undefined
  return {
    summary: {
      hash, shortHash,
      parents: parents.split(' ').filter(parent => parent !== ''),
      author, authoredAt, refs, subject,
    },
    body: lines.slice(7).join('\n').trim(),
  }
}

/**
 * Parse commit records delivered by `git log -z`.
 * @param output - NUL-delimited formatted records.
 * @returns commit summaries in Git's output order; malformed records are omitted.
 */
export function parseHistory(output: string): GitCommitSummary[] {
  const commits: GitCommitSummary[] = []
  for (const record of completeRecords(output)) {
    const parsed = parseCommitRecord(record)
    if (parsed !== undefined) commits.push(parsed.summary)
  }
  return commits
}

/**
 * Parse `git diff --name-status -z` into commit file entries. Rename and copy
 * records carry their original path before the new path; incomplete records are omitted.
 * @param output - NUL-delimited status and path fields.
 * @returns the changed files in Git's output order.
 */
export function parseNameStatus(output: string): GitCommitFile[] {
  const files: GitCommitFile[] = []
  const fields = output.split('\0')
  for (let index = 0; index < fields.length; index++) {
    const code = fields[index]
    if (code === undefined || code === '') continue
    const kind = kindFor(code[0] ?? '')
    const paired = kind === 'renamed' || kind === 'copied'
    const first = fields[index + 1]
    index += paired ? 2 : 1
    const second = paired ? fields[index] : first
    if (kind === undefined || first === undefined || second === undefined) continue
    files.push({
      path: second,
      kind,
      ...(paired ? { previousPath: first } : {}),
    })
  }
  return files
}
