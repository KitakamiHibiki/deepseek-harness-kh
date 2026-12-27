/** Bounded execution of Git commands through the Host subprocess service. */

import type { SubprocessHandle, SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { GitOperation } from './types.ts'

/** Milliseconds a terminated Git child gets to exit. */
const TERMINATE_GRACE_MS = 2_000
/** Retained stderr bytes for diagnostics. */
const STDERR_MAX_BYTES = 32 * 1024

/** Settled Git process facts; a nonzero exit is a result, not an exception. */
export interface GitRunResult {
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
  /** True when stdout exceeded its cap. */
  readonly stdoutTruncated: boolean
}

/** One bounded Git command. */
export interface GitRunOptions {
  readonly cwd: string
  readonly operation: GitOperation
  readonly signal: AbortSignal
  readonly timeoutMs: number
  readonly maxBytes: number
  readonly env?: Readonly<Record<string, string>>
}

/** What the command runner needs from the Workspace Git configuration. */
export interface GitCommandConfig {
  readonly gitCommand: string
}

/** Runs resolved Git commands with hooks and optional locks disabled and bounded output. */
export class GitCommandRunner {
  private resolvedExecutable: Promise<string> | undefined

  /** @param subprocess - Host process provider. @param config - configured executable name or path. */
  constructor(
    private readonly subprocess: SubprocessRuntime,
    private readonly config: GitCommandConfig,
  ) {}

  /**
   * Run one Git command and collect its bounded output.
   * @param args - Git subcommand and arguments, passed without shell interpretation.
   * @param options - working directory, operation name, deadline, output cap, and cancellation.
   * @returns process facts, including a nonzero exit code.
   * @throws RemoteError when Git cannot start, exceeds the deadline, or the caller cancels.
   */
  async run(args: readonly string[], options: GitRunOptions): Promise<GitRunResult> {
    const executable = await this.executable()
    const timeout = AbortSignal.timeout(options.timeoutMs)
    const signal = AbortSignal.any([options.signal, timeout])
    let handle: SubprocessHandle
    try {
      handle = this.subprocess.spawn({
        argv: [executable, '--no-pager', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args],
        cwd: options.cwd,
        stdio: {
          stdin: 'ignore',
          stdout: { maxBytes: options.maxBytes },
          stderr: { maxBytes: STDERR_MAX_BYTES },
        },
        graceMs: TERMINATE_GRACE_MS,
        signal,
        env: {
          GIT_CONFIG: undefined,
          GIT_CONFIG_COUNT: '0',
          GIT_TERMINAL_PROMPT: '0',
          GIT_OPTIONAL_LOCKS: '0',
          LC_ALL: 'C',
          ...options.env,
        },
      })
    } catch (cause) {
      throw this.aborted(options, timeout) ?? this.unavailable(cause)
    }
    let exitCode: number | null
    try {
      exitCode = (await handle.done).exitCode
    } catch (cause) {
      throw this.aborted(options, timeout) ?? this.unavailable(cause)
    }
    const aborted = this.aborted(options, timeout)
    if (aborted !== undefined) throw aborted
    /* v8 ignore start -- collect-mode stdio always yields both readers. */
    const stdout = handle.collected.stdout?.readFrom(0) ?? { text: '', lossy: false }
    const stderr = handle.collected.stderr?.readFrom(0).text ?? ''
    /* v8 ignore stop */
    return { exitCode, stdout: stdout.text, stderr, stdoutTruncated: stdout.lossy }
  }

  private executable(): Promise<string> {
    this.resolvedExecutable ??= this.subprocess.resolveExecutable(this.config.gitCommand).catch((cause: unknown) => {
      this.resolvedExecutable = undefined
      throw this.unavailable(cause)
    })
    return this.resolvedExecutable
  }

  private aborted(options: GitRunOptions, timeout: AbortSignal): RemoteError | undefined {
    if (options.signal.aborted) {
      return new RemoteError(
        'workspace-git/cancelled',
        `git ${options.operation} was cancelled`,
        { operation: options.operation },
        { cause: options.signal.reason },
      )
    }
    if (timeout.aborted) {
      return new RemoteError(
        'workspace-git/timeout',
        `git ${options.operation} timed out after ${String(options.timeoutMs)}ms`,
        { operation: options.operation, timeoutMs: options.timeoutMs },
      )
    }
    return undefined
  }

  private unavailable(cause: unknown): RemoteError<'workspace-git/git-unavailable'> {
    return new RemoteError(
      'workspace-git/git-unavailable',
      `could not run git executable "${this.config.gitCommand}"`,
      { command: this.config.gitCommand },
      { cause },
    )
  }
}

/** Most diagnostic bytes retained in one command failure. */
const DIAGNOSTIC_MAX_CHARS = 4_000

/**
 * Convert a nonzero Git exit into the package's structured failure.
 * @param operation - capability operation the command served.
 * @param result - settled process facts.
 * @returns the Remote failure carrying the exit code and bounded diagnostic.
 */
export function gitCommandFailed(
  operation: GitOperation,
  result: GitRunResult,
): RemoteError<'workspace-git/command-failed'> {
  const diagnostic = [result.stderr.trim(), result.stdout.trim()].filter(Boolean).join('\n')
    .slice(0, DIAGNOSTIC_MAX_CHARS)
  return new RemoteError(
    'workspace-git/command-failed',
    diagnostic === '' ? `git ${operation} failed` : `git ${operation} failed: ${diagnostic}`,
    { operation, exitCode: result.exitCode, diagnostic },
  )
}

/**
 * Require a zero exit from one Git command.
 * @param operation - capability operation the command served.
 * @param result - settled process facts.
 * @returns the same result when Git exited zero.
 * @throws RemoteError with the package's command failure when Git exited nonzero.
 */
export function requireGitSuccess(
  operation: GitOperation,
  result: GitRunResult,
): GitRunResult {
  if (result.exitCode !== 0) throw gitCommandFailed(operation, result)
  return result
}
