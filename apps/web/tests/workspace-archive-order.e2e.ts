// Archived Sessions move below unarchived rows in automatic and newly changed
// manual orders, while a later manual reorder remains authoritative.
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { Browser, Locator, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { brandString } from '@deepseek-ai/dsh-brand'
import {
  acknowledgeReloadConnectionLoss, launchWebScaffold, seedSession, watchConsole, type WebScaffold,
} from './scaffold.ts'
import { newEnglishPage, saveFailureShot } from './support.ts'

const SEED = fileURLToPath(new URL('../../../snapshots/web/seeded-history/session.v3.jsonl', import.meta.url))
const TITLES = ['Newest conversation', 'Middle conversation', 'Oldest conversation']

describe('web e2e: archived Session order', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>
  let account: string
  let ids: SessionId[]

  async function clickHoverAction(row: Locator, name: string): Promise<void> {
    const button = row.getByRole('button', { name })
    await expect.poll(async () => {
      await row.hover()
      return await button.isVisible()
    }, { timeout: 10_000 }).toBe(true)
    await button.click()
  }

  async function pickViewOption(name: string): Promise<void> {
    await page.getByRole('button', { name: 'View options' }).click()
    await page.getByRole('menuitem', { name, exact: true }).click()
  }

  function rowFor(title: string): Locator {
    return page.getByRole('treeitem').filter({ has: page.getByText(title, { exact: true }) })
  }

  async function archive(title: string): Promise<void> {
    const row = rowFor(title)
    await clickHoverAction(row, `Session actions for ${title}`)
    await page.getByRole('menuitem', { name: 'Archive session', exact: true }).click()
  }

  beforeAll(async () => {
    scaffold = await launchWebScaffold({})
    const fixture = await readFile(SEED, 'utf8')
    const workspace = await scaffold.ctx.workspaceRegistry.create(scaffold.workspaceCwd)
    account = workspace.id
    const now = Date.now()
    ids = []
    for (const [index, title] of TITLES.entries()) {
      const id = await seedSession(scaffold, fixture, `workspace-archive-order-${index}`, undefined, {
        createdAt: now - (index + 1) * 60_000,
      })
      await workspace.attachSession(id)
      await scaffold.ctx.sessionController.rename({ sessionId: id, title })
      ids.push(id)
    }
    const executablePath = process.env.DSH_PLAYWRIGHT_EXECUTABLE_PATH
    browser = await chromium.launch(executablePath === undefined ? {} : { executablePath })
    page = await newEnglishPage(browser)
    tripwire = watchConsole(page)
    await page.clock.setFixedTime(now)
    await page.addInitScript(({ account, ids }) => {
      if (localStorage.getItem('dsh.workspace.view.v5') !== null) return
      localStorage.setItem('dsh.sessions.current', JSON.stringify({ sessionId: ids[0] }))
      localStorage.setItem('dsh.workspace.view.v5', JSON.stringify({
        groupBy: 'workspace', orderBy: 'updated', archivedFilter: 'show',
        groupExpansion: { [account]: true }, sessionOrderByAccount: {},
      }))
    }, { account, ids })
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
  })

  it('moves newly archived Sessions below unarchived rows and keeps a later manual order', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-workspace-archive-order'))
    const titles = (): Promise<string[]> =>
      page.locator('[role="treeitem"]:not([aria-expanded]) [class*="title"]').allTextContents()
    await expect.poll(titles).toEqual(TITLES)

    await archive(TITLES[1]!)
    await expect.poll(titles).toEqual([TITLES[0], TITLES[2], TITLES[1]])
    expect([...scaffold.ctx.workspaceRegistry.archivedSessionIds]).toContain(brandString<SessionId>(ids[1]!))

    await pickViewOption('Manual')
    await expect.poll(titles).toEqual([TITLES[0], TITLES[2], TITLES[1]])
    await archive(TITLES[0]!)
    await expect.poll(titles).toEqual([TITLES[2], TITLES[1], TITLES[0]])
    await expect.poll(() => page.evaluate((key) => {
      const view = JSON.parse(localStorage.getItem('dsh.workspace.view.v5')!) as {
        sessionOrderByAccount: Record<string, string[]>
      }
      return view.sessionOrderByAccount[key]
    }, account)).toEqual([ids[2], ids[1], ids[0]])

    const source = rowFor(TITLES[2]!)
    const target = rowFor(TITLES[0]!)
    const targetBox = await target.boundingBox()
    expect(targetBox).not.toBeNull()
    await source.dragTo(target, { targetPosition: { x: 30, y: targetBox!.height - 3 } })
    const manual = [TITLES[1], TITLES[0], TITLES[2]]
    await expect.poll(titles).toEqual(manual)
    await expect.poll(() => page.evaluate((key) => {
      const view = JSON.parse(localStorage.getItem('dsh.workspace.view.v5')!) as {
        sessionOrderByAccount: Record<string, string[]>
      }
      return view.sessionOrderByAccount[key]
    }, account)).toEqual([ids[1], ids[0], ids[2]])

    const warningStart = tripwire.warnings.length
    await page.reload({ waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    acknowledgeReloadConnectionLoss(tripwire, warningStart)
    await expect.poll(titles).toEqual(manual)
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)
})
