// The sidebar keeps archived Sessions in a section below workspaces, selects them with Ctrl/Shift,
// and applies archived actions to the selection in one batch.
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { Browser, Locator, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { brandString } from '@deepseek-ai/dsh-brand'
import {
  launchWebScaffold, seedSession, watchConsole, type WebScaffold,
} from './scaffold.ts'
import { newEnglishPage, saveFailureShot } from './support.ts'

const SEED = fileURLToPath(new URL('../../../snapshots/web/seeded-history/session.v3.jsonl', import.meta.url))
const TITLES = ['Batch Alpha', 'Batch Beta', 'Batch Gamma']

describe('web e2e: archived selection sections', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>
  let ids: SessionId[]

  function archivedTree(): Locator {
    return page.getByRole('tree', { name: 'Archived' })
  }

  function rowIn(tree: Locator, title: string): Locator {
    return tree.getByRole('treeitem').filter({ has: page.getByText(title, { exact: true }) })
  }

  async function selectRange(): Promise<void> {
    const tree = archivedTree()
    await rowIn(tree, TITLES[0]!).click({ modifiers: ['Control'] })
    await rowIn(tree, TITLES[2]!).click({ modifiers: ['Shift'] })
    await expect.poll(() => page.getByText('3 selected', { exact: true }).count(), { timeout: 10_000 }).toBe(1)
  }

  beforeAll(async () => {
    scaffold = await launchWebScaffold({})
    const fixture = await readFile(SEED, 'utf8')
    const workspace = await scaffold.ctx.workspaceRegistry.create(scaffold.workspaceCwd)
    const now = Date.now()
    ids = []
    for (const [index, title] of TITLES.entries()) {
      const id = await seedSession(scaffold, fixture, `archived-section-${index}`, undefined, {
        createdAt: now - (index + 1) * 60_000,
      })
      await workspace.attachSession(id)
      await scaffold.ctx.sessionController.rename({ sessionId: id, title })
      await scaffold.ctx.workspaceRegistry.archiveSession(id)
      ids.push(id)
    }
    const executablePath = process.env.DSH_PLAYWRIGHT_EXECUTABLE_PATH
    browser = await chromium.launch(executablePath === undefined ? {} : { executablePath })
    page = await newEnglishPage(browser)
    tripwire = watchConsole(page)
    await page.addInitScript(({ account }) => {
      if (localStorage.getItem('dsh.workspace.view.v5') !== null) return
      localStorage.setItem('dsh.workspace.view.v5', JSON.stringify({
        groupBy: 'workspace', orderBy: 'updated', archivedFilter: 'default',
        groupExpansion: { [account]: true }, sessionOrderByAccount: {},
      }))
    }, { account: workspace.id })
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
  })

  it('selects archived rows with Ctrl/Shift and batch-unarchives then batch-deletes them', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-archived-section'))
    const archived = archivedTree()
    await expect.poll(() => archived.count(), { timeout: 15_000 }).toBe(1)
    await expect.poll(() => rowIn(archived, TITLES[2]!).count(), { timeout: 15_000 }).toBe(1)

    const workspaceTree = page.getByRole('tree', { name: 'Sessions' })
    const hasGroups = async (tree: Locator): Promise<boolean> =>
      (await tree.locator('[role="treeitem"][aria-expanded="true"]').count()) > 0
    await expect.poll(() => hasGroups(archived)).toBe(true)
    await page.getByRole('button', { name: 'View options', exact: true }).click()
    await page.getByRole('menuitem', { name: 'In one list', exact: true }).click()
    await expect.poll(() => hasGroups(workspaceTree)).toBe(false)
    await expect.poll(() => hasGroups(archived)).toBe(true)
    await page.getByRole('button', { name: 'Archived view options', exact: true }).click()
    await page.getByRole('menuitem', { name: 'In one list', exact: true }).click()
    await expect.poll(() => hasGroups(archived)).toBe(false)
    await page.getByRole('button', { name: 'View options', exact: true }).click()
    await page.getByRole('menuitem', { name: 'WorkSpace', exact: true }).click()
    await expect.poll(() => hasGroups(workspaceTree)).toBe(true)
    await expect.poll(() => hasGroups(archived)).toBe(false)

    await rowIn(archived, TITLES[0]!).click({ modifiers: ['Control'] })
    expect(await rowIn(archived, TITLES[0]!).getAttribute('aria-selected')).toBe('true')
    await expect.poll(() => page.getByText('1 selected', { exact: true }).count(), { timeout: 10_000 }).toBe(1)

    await rowIn(archived, TITLES[2]!).click({ modifiers: ['Shift'] })
    await expect.poll(() => page.getByText('3 selected', { exact: true }).count(), { timeout: 10_000 }).toBe(1)
    await rowIn(archived, TITLES[1]!).click({ modifiers: ['Control'] })
    await expect.poll(() => page.getByText('2 selected', { exact: true }).count(), { timeout: 10_000 }).toBe(1)
    expect(await rowIn(archived, TITLES[1]!).getAttribute('aria-selected')).toBe('false')

    const toolbar = page.getByRole('toolbar', { name: 'Archived session actions' })
    await toolbar.getByRole('button', { name: 'Unarchive session', exact: true }).click()
    await expect.poll(
      () => [...scaffold.ctx.workspaceRegistry.archivedSessionIds],
      { timeout: 10_000 },
    ).toEqual([brandString<SessionId>(ids[1]!)])
    await expect.poll(() => rowIn(archived, TITLES[1]!).count(), { timeout: 10_000 }).toBe(1)
    await expect.poll(() => rowIn(page.getByRole('tree', { name: 'Sessions' }), TITLES[0]!).count(),
      { timeout: 10_000 }).toBe(1)

    for (const id of ids) await scaffold.ctx.workspaceRegistry.archiveSession(id)
    await expect.poll(() => rowIn(archivedTree(), TITLES[1]!).count(), { timeout: 10_000 }).toBe(1)
    await selectRange()
    await rowIn(archivedTree(), TITLES[0]!).click({ button: 'right' })
    for (const label of [
      'Rename selected sessions', 'Fork selected sessions', 'Copy selected Session IDs',
      'Unarchive selected sessions', 'Delete selected sessions',
    ]) {
      await expect.poll(
        () => page.getByRole('menuitem', { name: label, exact: true }).count(),
        { timeout: 10_000 },
      ).toBe(1)
    }
    await page.getByRole('menuitem', { name: 'Delete selected sessions', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Permanently delete selected sessions?' })
    await dialog.waitFor({ timeout: 10_000 })
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.poll(() => dialog.count(), { timeout: 10_000 }).toBe(0)
    await expect.poll(
      () => [...scaffold.ctx.workspaceRegistry.archivedSessionIds],
      { timeout: 10_000 },
    ).toEqual([])
    await expect.poll(async () => (await scaffold.ctx.sessionPersistence.list()).map(snapshot => snapshot.header.id))
      .not.toContain(ids[0])
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)
})
