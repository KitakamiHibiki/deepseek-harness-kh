// Open the current Workspace's Git page, review the merge graph and commit
// files one at a time, stage and commit through the page, and switch branches.
// No model calls.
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
    await writeFile(join(repository, 'guide.txt'), 'guide\n')
    git(repository, 'add', 'notes.txt', 'guide.txt')
    git(repository, 'commit', '-q', '-m', 'Initial notes')
    await writeFile(join(repository, 'notes.txt'), 'two\n')
    await writeFile(join(repository, 'extra.txt'), 'extra\n')
    git(repository, 'add', 'notes.txt', 'extra.txt')
    git(repository, 'commit', '-q', '-m', 'Update notes')
    git(repository, 'branch', 'feature')
    git(repository, 'switch', '-q', 'feature')
    await writeFile(join(repository, 'notes.txt'), 'feature notes\n')
    await writeFile(join(repository, 'feature.txt'), 'feature\n')
    git(repository, 'add', 'notes.txt', 'feature.txt')
    git(repository, 'commit', '-q', '-m', 'Feature note')
    git(repository, 'switch', '-q', 'main')
    await writeFile(join(repository, 'main.txt'), 'main\n')
    git(repository, 'add', 'main.txt')
    git(repository, 'commit', '-q', '-m', 'Main change')
    git(repository, 'merge', '--no-ff', '-q', 'feature', '-m', 'Merge feature')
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

  it('shows merge lanes, loads commit files individually, commits staged changes, and switches branches', async () => {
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
    const mergeRow = page.getByRole('button', { name: /^Merge feature/ })
    await mergeRow.waitFor()
    expect(await page.getByText('No upstream branch', { exact: true }).count()).toBeGreaterThan(0)
    expect(await page.getByRole('button', { name: 'Fetch', exact: true }).count()).toBe(0)
    expect(await page.getByRole('button', { name: 'Pull', exact: true }).count()).toBe(0)
    expect(await page.getByRole('button', { name: 'Push', exact: true }).count()).toBe(0)

    // The merge row draws two outgoing paths from one node across two lanes.
    const mergeGraph = mergeRow.locator('svg')
    await mergeGraph.waitFor()
    expect(await mergeGraph.getAttribute('aria-hidden')).toBe('true')
    expect(await mergeGraph.locator('circle').count()).toBe(1)
    const mergePaths = await mergeGraph.locator('path').evaluateAll(paths => paths
      .map(path => path.getAttribute('d') ?? ''))
    expect(mergePaths).toHaveLength(2)
    expect(mergePaths.some(path => path.includes(' C '))).toBe(true)

    // The newest commit opens as metadata and a file list, not a combined patch.
    await page.getByRole('heading', { name: 'Merge feature', exact: true }).waitFor()
    await page.getByRole('heading', { name: 'Files (2)', exact: true }).waitFor()
    await page.getByText('Select a file to view its diff.', { exact: true }).waitFor()
    expect(await page.locator('pre').filter({ hasText: 'diff --git' }).count()).toBe(0)

    await page.getByRole('button', { name: /^notes\.txt/ }).click()
    await page.locator('pre').filter({ hasText: 'diff --git a/notes.txt b/notes.txt' }).first().waitFor()
    await page.locator('pre').filter({ hasText: '+feature notes' }).first().waitFor()
    await page.getByRole('button', { name: /^feature\.txt/ }).click()
    await page.locator('pre').filter({ hasText: 'diff --git a/feature.txt b/feature.txt' }).first().waitFor()
    await expect.poll(() => page.locator('pre').filter({ hasText: 'diff --git a/notes.txt b/notes.txt' }).count()).toBe(0)

    await page.getByRole('button', { name: /^Update notes/ }).click()
    await page.getByRole('heading', { name: 'Update notes', exact: true }).waitFor()
    await page.getByRole('button', { name: /^extra\.txt/ }).waitFor()
    await page.getByText('Select a file to view its diff.', { exact: true }).waitFor()
    await page.getByRole('button', { name: /^extra\.txt/ }).click()
    await page.locator('pre').filter({ hasText: 'diff --git a/extra.txt b/extra.txt' }).first().waitFor()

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
    await page.getByRole('button', { name: /^Feature note/ }).waitFor()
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
