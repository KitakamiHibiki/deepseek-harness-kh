// The right-side Files tree shows dotfiles such as .env by default and still
// lets the reader hide hidden entries with its eye control.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import { launchWebScaffold, seedSession, watchConsole, type WebScaffold } from './scaffold.ts'
import { newEnglishPage, saveFailureShot } from './support.ts'

const SEED = fileURLToPath(new URL('../../../snapshots/web/markdown-file-links/session.v3.jsonl', import.meta.url))

describe('web e2e: Files tree hidden-entry default', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>
  let root: string

  beforeAll(async () => {
    scaffold = await launchWebScaffold({})
    root = scaffold.workspaceCwd
    await writeFile(join(root, '.env'), 'DOTENV_SECRET=1\n')
    await writeFile(join(root, 'README.md'), '# Readme\n')
    await seedSession(scaffold, await readFile(SEED, 'utf8'), 'file-hidden-default')
    const executablePath = process.env.DSH_PLAYWRIGHT_EXECUTABLE_PATH
    browser = await chromium.launch(executablePath === undefined ? {} : { executablePath })
    page = await newEnglishPage(browser)
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.locator('[role="treeitem"]').first().click()
    await page.locator('[role="treeitem"]').nth(1).click()
    await page.getByRole('button', { name: 'src/example.txt:24–30', exact: true }).waitFor()
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
  })

  it('shows .env by default and hides dotfiles after the eye is closed', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-file-hidden-default'))
    await page.locator('[data-sidebar-right-expand]').click()
    const column = page.locator('[data-rightbar-col]')
    await column.locator('[data-sidebar-right-guide-entry="files"]').click()
    const navigator = column.locator('[data-files-navigator]:visible')
    const row = (name: string) => navigator.getByRole('button', { name, exact: true })
    const eye = navigator.locator('[data-files-show-hidden]')
    await row('README.md').waitFor()
    await column.locator('[data-files-search-toggle]').click()
    await eye.waitFor()
    expect(await eye.getAttribute('aria-pressed')).toBe('true')
    await row('.env').waitFor()

    await eye.click()
    await expect.poll(() => eye.getAttribute('aria-pressed')).toBe('false')
    await expect.poll(() => row('.env').count()).toBe(0)
    expect(await row('README.md').count()).toBe(1)
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)
})
