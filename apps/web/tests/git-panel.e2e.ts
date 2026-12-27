// Open the current Workspace's Git page, review history and working changes,
// stage and commit through the page, and switch local branches. No model calls.
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import { launchWebScaffold, watchConsole, type WebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage, saveFailureShot } from './support.ts'

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

describe('web e2e: the sidebar Git page works on the current Workspace', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>
  let repository: string

  beforeAll(async () => {
    scaffold = await launchWebScaffold({})
    repository = join(scaffold.workspaceCwd, 'workspace')
    await mkdir(repository, { recursive: true })
    git(repository, 'init', '-q', '-b', 'main')
    git(repository, 'config', 'user.name', 'Git Test')
    git(repository, 'config', 'user.email', 'git-test@example.com')
    await writeFile(join(repository, 'notes.txt'), 'one\n')
    git(repository, 'add', 'notes.txt')
    git(repository, 'commit', '-q', '-m', 'Initial notes')
    await writeFile(join(repository, 'notes.txt'), 'two\n')
    git(repository, 'add', 'notes.txt')
    git(repository, 'commit', '-q', '-m', 'Update notes')
    git(repository, 'branch', 'feature')
    await writeFile(join(repository, 'notes.txt'), 'working change\n')
    await writeFile(join(repository, 'draft.txt'), 'draft\n')

    // CI uses Playwright's pinned browser. A developer may point this one
    // scenario at an installed Chromium when the matching browser download
    // is temporarily unavailable.
    const executablePath = process.env.DSH_PLAYWRIGHT_EXECUTABLE_PATH
    browser = await chromium.launch(executablePath === undefined ? {} : { executablePath })
    page = await newEnglishPage(browser)
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    await connectFreshWorkspace(page, scaffold.workspaceCwd)
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
  })

  it('shows the current repository, commits staged changes, and switches branches', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-git-panel'))
    // The Git flow begins once the fixture workspace is connected; a startup
    // connection retry while the scaffold boots is not part of this scenario.
    const warningStart = tripwire.warnings.length
    const navigation = page.getByRole('navigation', { name: 'Global panels' })
    const labels = await navigation.getByRole('button').evaluateAll(buttons => buttons
      .map(button => button.getAttribute('aria-label') ?? ''))
    const plugins = labels.indexOf('Plugins')
    const gitIndex = labels.indexOf('Git')
    const tasks = labels.indexOf('Automation tasks')
    expect(plugins).toBeGreaterThanOrEqual(0)
    expect(gitIndex).toBeGreaterThan(plugins)
    expect(tasks).toBeGreaterThan(gitIndex)

    await navigation.getByRole('button', { name: 'Git', exact: true }).click()
    await page.getByRole('heading', { name: 'Git', exact: true }).waitFor()
    await page.getByRole('tab', { name: 'History', selected: true }).waitFor()
    const update = page.getByRole('button', { name: /^Update notes/ })
    await update.waitFor()
    expect(await page.getByText('No upstream branch', { exact: true }).count()).toBeGreaterThan(0)
    expect(await page.getByRole('button', { name: 'Fetch', exact: true }).count()).toBe(0)
    expect(await page.getByRole('button', { name: 'Pull', exact: true }).count()).toBe(0)
    expect(await page.getByRole('button', { name: 'Push', exact: true }).count()).toBe(0)

    await update.click()
    await page.locator('pre').filter({ hasText: 'diff --git a/notes.txt b/notes.txt' }).first().waitFor()

    await page.getByRole('tab', { name: /^Changes \(2\)$/ }).click()
    await page.getByText('notes.txt', { exact: true }).waitFor()
    await page.getByText('draft.txt', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Stage draft.txt', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Stage draft.txt', exact: true }).click()
    await page.getByRole('button', { name: 'Unstage draft.txt', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Stage all', exact: true }).click()
    await page.getByRole('button', { name: 'Unstage all', exact: true }).waitFor()
    await expect.poll(() => page.getByRole('button', { name: 'Stage all', exact: true }).count()).toBe(0)

    await page.getByRole('textbox', { name: 'Commit message', exact: true }).fill('Working changes')
    await page.getByRole('button', { name: 'Commit', exact: true }).click()
    await page.getByText('Committed the staged changes.', { exact: true }).waitFor()
    await page.getByRole('tab', { name: 'History', selected: true }).waitFor()
    await page.getByRole('button', { name: /^Working changes/ }).waitFor()

    await page.getByRole('tab', { name: /^Changes \(0\)$/ }).click()
    await page.getByText('Working tree clean', { exact: true }).waitFor()
    await page.getByRole('tab', { name: 'History', exact: true }).click()
    await page.getByRole('button', { name: /^Working changes/ }).waitFor()

    await page.getByRole('button', { name: 'main', exact: true }).click()
    await page.getByRole('menuitem', { name: 'feature', exact: true }).click()
    await page.getByRole('button', { name: 'feature', exact: true }).waitFor()
    await page.getByRole('button', { name: /^Update notes/ }).waitFor()
    await expect.poll(() => page.getByRole('button', { name: /^Working changes/ }).count()).toBe(0)

    await page.getByRole('button', { name: 'feature', exact: true }).click()
    await page.getByRole('menuitem', { name: 'main', exact: true }).click()
    await page.getByRole('button', { name: 'main', exact: true }).waitFor()
    await page.getByRole('button', { name: /^Working changes/ }).waitFor()
    await page.getByRole('button', { name: 'Refresh', exact: true }).click()
    await page.getByRole('button', { name: /^Working changes/ }).waitFor()

    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings.slice(warningStart)).toEqual([])
  }, 120_000)
})
