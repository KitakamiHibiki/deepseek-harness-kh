import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DESKTOP_EXECUTABLE_ENV, launchDesktop, resolveDesktopExecutable } from '../src/launch-desktop.ts'

describe('resolveDesktopExecutable', () => {
  it('prefers the executable supplied by an installed Desktop carrier', () => {
    expect(resolveDesktopExecutable({
      executable: '/app/DeepSeek Harness',
      environment: { [DESKTOP_EXECUTABLE_ENV]: '/other/DeepSeek Harness' },
      platform: 'linux',
    })).toBe('/app/DeepSeek Harness')
  })

  it('uses an existing configured executable and rejects a missing one', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-desktop-launch-'))
    try {
      const executable = join(root, 'DeepSeek Harness')
      await writeFile(executable, '')
      expect(resolveDesktopExecutable({
        environment: { [DESKTOP_EXECUTABLE_ENV]: executable },
        platform: 'linux',
      })).toBe(executable)
      expect(() => resolveDesktopExecutable({
        environment: { [DESKTOP_EXECUTABLE_ENV]: join(root, 'missing') },
        platform: 'linux',
      })).toThrow(/DSH_DESKTOP_EXECUTABLE points to a missing file/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('finds the per-user Windows installation', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-desktop-launch-'))
    try {
      const executable = join(root, 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe')
      await mkdir(dirname(executable), { recursive: true })
      await writeFile(executable, '')
      expect(resolveDesktopExecutable({ environment: { LOCALAPPDATA: root }, platform: 'win32' })).toBe(executable)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('reports a missing installation', () => {
    expect(() => resolveDesktopExecutable({ environment: {}, platform: 'linux' }))
      .toThrow(/DeepSeek Harness Desktop is not installed/)
  })
})

describe('launchDesktop', () => {
  it('starts a detached process and resolves after spawn', async () => {
    const executable = process.platform === 'win32'
      ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'where.exe')
      : '/bin/true'
    await expect(launchDesktop({ executable })).resolves.toBeUndefined()
  })

  it('reports a spawn failure', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-desktop-launch-'))
    try {
      await expect(launchDesktop({ executable: join(root, 'missing-desktop') }))
        .rejects.toThrow(/cannot open DeepSeek Harness Desktop/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
