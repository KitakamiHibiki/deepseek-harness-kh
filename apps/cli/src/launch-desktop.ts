/** Open the installed DeepSeek Harness desktop application from the dsh command line. */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Environment override naming the desktop executable to open. */
export const DESKTOP_EXECUTABLE_ENV = 'DSH_DESKTOP_EXECUTABLE'

/** Inputs that select which installed Desktop application a CLI invocation opens. */
export interface DesktopLaunchOptions {
  /** Desktop executable supplied by an installed Desktop carrier. */
  readonly executable?: string | undefined
  /** Environment used for installation lookup and inherited by the new process. */
  readonly environment?: NodeJS.ProcessEnv
  /** Operating system whose installed application locations are checked. */
  readonly platform?: NodeJS.Platform
}

function installedDesktopExecutables(platform: NodeJS.Platform, environment: NodeJS.ProcessEnv): string[] {
  if (platform === 'win32') {
    const localAppData = environment.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local')
    const programFiles = environment.ProgramFiles ?? 'C:\\Program Files'
    return [
      join(localAppData, 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe'),
      join(programFiles, 'DeepSeek Harness', 'DeepSeek Harness.exe'),
    ]
  }
  if (platform === 'darwin') {
    return [
      '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness',
      join(homedir(), 'Applications', 'DeepSeek Harness.app', 'Contents', 'MacOS', 'DeepSeek Harness'),
    ]
  }
  return []
}

/**
 * Resolve the executable that opens the installed desktop application.
 * @param options - Desktop executable source, environment, and target platform.
 * @returns Absolute path to the installed desktop executable.
 * @throws When the configured executable is missing or no desktop installation is found.
 */
export function resolveDesktopExecutable(options: DesktopLaunchOptions = {}): string {
  const environment = options.environment ?? process.env
  if (options.executable !== undefined) return options.executable
  const configured = environment[DESKTOP_EXECUTABLE_ENV]
  if (configured !== undefined && configured !== '') {
    if (!existsSync(configured)) throw new Error(`${DESKTOP_EXECUTABLE_ENV} points to a missing file: ${configured}`)
    return configured
  }
  const platform = options.platform ?? process.platform
  const candidate = installedDesktopExecutables(platform, environment).find(path => existsSync(path))
  if (candidate === undefined) {
    throw new Error('DeepSeek Harness Desktop is not installed; install it or set DSH_DESKTOP_EXECUTABLE')
  }
  return candidate
}

function desktopEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(environment)
    .filter(([name]) => name.toUpperCase() !== 'ELECTRON_RUN_AS_NODE'))
}

/**
 * Start the installed desktop application and return without waiting for it to exit.
 * @param options - Desktop executable source, environment, and target platform.
 * @returns Resolves once the operating system has created the desktop process.
 * @throws When the desktop executable cannot be resolved or started.
 */
export async function launchDesktop(options: DesktopLaunchOptions = {}): Promise<void> {
  const environment = options.environment ?? process.env
  const executable = resolveDesktopExecutable(options)
  const child = spawn(executable, [], {
    detached: true,
    stdio: 'ignore',
    env: desktopEnvironment(environment),
  })
  await new Promise<void>((resolve, reject) => {
    const fail = (error: Error): void => { reject(new Error(`cannot open DeepSeek Harness Desktop: ${error.message}`)) }
    child.once('error', fail)
    child.once('spawn', () => {
      child.off('error', fail)
      child.unref()
      resolve()
    })
  })
}
