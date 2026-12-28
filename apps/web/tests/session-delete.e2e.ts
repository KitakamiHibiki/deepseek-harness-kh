// Permanently delete an archived Session through its sidebar row menu. The
// unarchived row offers no deletion; the archived row asks for confirmation
// before removing the stored history and the list row.
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { Browser, Locator, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import { SESSION_FORMAT_VERSION, type SessionId } from '@deepseek-ai/dsh-session'
import { brandString } from '@deepseek-ai/dsh-brand'
import {
  acknowledgeReloadConnectionLoss, launchWebScaffold, seedSession, watchConsole, type WebScaffold,
} from './scaffold.ts'
import { newEnglishPage, saveFailureShot } from './support.ts'

// The seed is another scenario's committed fixture, reused read-only: this
// spec needs any one cold Session row, not new recorded content.
const SEED = fileURLToPath(new URL('../../../snapshots/web/seeded-history/session.v3.jsonl', import.meta.url))
const SEED_ID = 'session-delete-web-e2e'

describe('web e2e: archived Sessions can be permanently deleted from the sidebar', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>

  /** Expand Ungrouped when it renders collapsed and return its section locator. */
  async function ungroupedSection(): Promise<Locator> {
    const header = page.getByText('Ungrouped', { exact: true })
    const groupRow = header.locator('..').locator('..')
    await expect.poll(async () => {
      if (await groupRow.count() === 0) return 'absent'
      if (await groupRow.getAttribute('aria-expanded') !== 'true') {
        await header.click()
        return 'collapsed'
      }
      return 'expanded'
    }, { timeout: 15_000 }).toBe('expanded')
    return groupRow.locator('..')
  }

  /** Reveal and click a row action, re-hovering if a projection update replaces the row. */
  async function clickHoverAction(row: Locator, name: string): Promise<void> {
    const button = row.getByRole('button', { name })
    await expect.poll(async () => {
      await row.hover()
      return await button.isVisible()
    }, { timeout: 10_000 }).toBe(true)
    await button.click()
  }

  beforeAll(async () => {
    scaffold = await launchWebScaffold({})
    await seedSession(scaffold, await readFile(SEED, 'utf8'), SEED_ID)
    // CI uses Playwright's pinned browser. A developer may point this one
    // scenario at an installed Chromium when the matching browser download
    // is temporarily unavailable.
    const executablePath = process.env.DSH_PLAYWRIGHT_EXECUTABLE_PATH
    browser = await chromium.launch(executablePath === undefined ? {} : { executablePath })
    page = await newEnglishPage(browser)
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
  })

  it('offers Delete only after archiving, confirms it, and removes the stored Session', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-session-delete'))
    const seededRow = (await ungroupedSection()).locator('[role="treeitem"]')
      .filter({ has: page.locator('button[aria-label^="Session actions for "]') })
    await expect.poll(() => seededRow.count(), { timeout: 10_000 }).toBe(1)
    await seededRow.click()
    const { title } = await scaffold.ctx.sessionController.rename({
      sessionId: brandString<SessionId>(SEED_ID), title: `Delete target ${SEED_ID}`,
    })
    const sessionRow = page.getByRole('treeitem').filter({ has: page.getByText(title, { exact: true }) })
    await expect.poll(() => sessionRow.count(), { timeout: 10_000 }).toBe(1)

    await clickHoverAction(sessionRow, `Session actions for ${title}`)
    expect(await page.getByRole('menuitem', { name: 'Delete session', exact: true }).count()).toBe(0)
    await page.keyboard.press('Escape')
    await expect.poll(() => page.getByRole('menuitem', { name: 'Delete session', exact: true }).count()).toBe(0)

    await clickHoverAction(sessionRow, `Session actions for ${title}`)
    await page.getByRole('menuitem', { name: 'Archive session', exact: true }).click()
    await expect.poll(() => sessionRow.count(), { timeout: 10_000 }).toBe(0)
    expect([...scaffold.ctx.workspaceRegistry.archivedSessionIds]).toEqual([brandString<SessionId>(SEED_ID)])
    expect((await scaffold.ctx.sessionPersistence.list()).map(snapshot => snapshot.header.id))
      .toContain(brandString<SessionId>(SEED_ID))

    await page.getByRole('button', { name: 'View options' }).click()
    await page.getByRole('menuitem', { name: 'All conversations (show archived)', exact: true }).click()
    await ungroupedSection()
    await expect.poll(() => sessionRow.count(), { timeout: 10_000 }).toBe(1)
    await clickHoverAction(sessionRow, `Session actions for ${title}`)
    await page.getByRole('menuitem', { name: 'Delete session', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Delete this session permanently?' })
    await dialog.waitFor({ timeout: 10_000 })
    expect(await dialog.textContent()).toContain(title)
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click()

    await expect.poll(() => dialog.count(), { timeout: 10_000 }).toBe(0)
    await expect.poll(() => sessionRow.count(), { timeout: 10_000 }).toBe(0)
    await expect.poll(() => page.getByText('Session deleted', { exact: true }).count(), { timeout: 10_000 }).toBeGreaterThan(0)
    await expect.poll(() => [...scaffold.ctx.workspaceRegistry.archivedSessionIds], { timeout: 10_000 }).toEqual([])
    await expect.poll(async () => (await scaffold.ctx.sessionPersistence.list()).map(snapshot => snapshot.header.id))
      .not.toContain(brandString<SessionId>(SEED_ID))

    const warningStart = tripwire.warnings.length
    await page.reload({ waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    acknowledgeReloadConnectionLoss(tripwire, warningStart)
    await expect.poll(() => sessionRow.count(), { timeout: 15_000 }).toBe(0)
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)
})

describe('web e2e: archived Session deletion releases live handles', () => {
  it('deletes a Session whose Agent was resumed while reusing a stored blank', async () => {
    const scaffold = await launchWebScaffold({})
    try {
      const id = brandString<SessionId>('session-delete-resumed')
      const handle = await scaffold.ctx.sessionPersistence.create({
        version: SESSION_FORMAT_VERSION, id, createdAt: Date.now(),
        cwd: scaffold.workspaceCwd, isSeeded: false, delegationDepth: 0,
      })
      await handle.close()
      const created = await scaffold.ctx.sessionController.create({ sessionId: id, cwd: scaffold.workspaceCwd })
      expect(created.sessionId).toBe(id)
      expect(scaffold.ctx.agents.get(id)).toBeDefined()

      await scaffold.ctx.workspaceController.archiveSession({ sessionId: id })
      await expect(scaffold.ctx.workspaceController.deleteSession({ sessionId: id }))
        .resolves.toEqual({ deletedSessionIds: [id] })
      expect(scaffold.ctx.agents.get(id)).toBeUndefined()
      expect(await scaffold.ctx.sessionPersistence.stat(id)).toBeUndefined()
    } finally {
      await scaffold.close()
    }
  }, 120_000)

  it('deletes a forked Session while its live Agent still owns the writer', async () => {
    const scaffold = await launchWebScaffold({})
    try {
      const sourceId = brandString<SessionId>('session-delete-fork-source')
      await seedSession(scaffold, await readFile(SEED, 'utf8'), sourceId)
      const forked = await scaffold.ctx.sessionController.fork({ sessionId: sourceId })
      expect(scaffold.ctx.agents.get(forked.sessionId)).toBeDefined()

      await scaffold.ctx.workspaceController.archiveSession({ sessionId: forked.sessionId })
      await expect(scaffold.ctx.workspaceController.deleteSession({ sessionId: forked.sessionId }))
        .resolves.toEqual({ deletedSessionIds: [forked.sessionId] })
      expect(scaffold.ctx.agents.get(forked.sessionId)).toBeUndefined()
      expect(await scaffold.ctx.sessionPersistence.stat(forked.sessionId)).toBeUndefined()
    } finally {
      await scaffold.close()
    }
  }, 120_000)
})
