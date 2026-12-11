// Says when a newer version is out. The first tests read src/shared/update.ts as it is. The rest drive the built app
// with BYGGMOTE_UPDATE_URL pointed at a local answer and BYGGMOTE_VERSION as the version installed, so a run never
// reaches GitHub, and with shell.openExternal caught in the main process, so no browser opens.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { higher, highest, newer } from '../src/shared/update'

declare const window: { api: import('../src/shared/types').Api }

const page = (v: string): string => `https://github.com/oliwerhelsen/byggmote/releases/tag/v${v}`
const release = (tag: string, more: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ tag_name: tag, html_url: `https://github.com/oliwerhelsen/byggmote/releases/tag/${tag}`, draft: false, prerelease: false, ...more })

test('only a published vX.Y.Z release is a version, and the highest is taken', () => {
  expect(higher('0.1.10', '0.1.9')).toBe(true)
  expect(higher('0.2.0', '0.10.0')).toBe(false)
  expect(higher('0.1.6', '0.1.6')).toBe(false)
  const answer = [
    release('models-pyannote-community-1'),
    release('v0.1.7'),
    release('v0.1.10'),
    release('v0.2.0', { prerelease: true }),
    release('v0.3.0', { draft: true }),
    release('v1.0.0-rc1'),
    release('v0.4.0', { html_url: 'https://example.com/v0.4.0' }), // a page elsewhere is never opened
    release('v0.5.0', { html_url: 'https://github.com/oliwerhelsen/byggmote/releases/download/v0.5.0/x.exe' }), // nor one not its own tag page
    release('v0.6.0', { html_url: 'https://github.com/oliwerhelsen/byggmote/releases/tag/v0.1.7' })
  ]
  expect(highest(answer)).toEqual({ version: '0.1.10', url: page('0.1.10') })
  expect(newer(answer, '0.1.6')).toEqual({ version: '0.1.10', url: page('0.1.10') })
  expect(newer(answer, '0.1.10')).toBeNull()
  expect(newer([release('models-pyannote-community-1')], '0.1.6')).toBeNull()
  expect(newer({ message: 'API rate limit exceeded' }, '0.1.6')).toBeNull()
})

const here = join(__dirname, '..')
const python = join(here, '..', 'engine', '.venv', ...(process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']))

// The local answer: what GitHub would say, and how many times it was asked.
let answer: { status: number; body: unknown } = { status: 200, body: [] }
let asked = 0
let server: Server
let address = ''

test.beforeAll(async () => {
  server = createServer((_req, res) => {
    asked++
    res.writeHead(answer.status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(answer.body))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/repos/oliwerhelsen/byggmote/releases`
})
test.afterAll(() => new Promise<void>((done) => server.close(() => done())))

async function launch(settings?: Record<string, unknown>): Promise<{ app: ElectronApplication; win: Page; userData: string; done: () => Promise<void> }> {
  const config = mkdtempSync(join(tmpdir(), 'byggmote-update-'))
  const userData = mkdtempSync(join(tmpdir(), 'byggmote-update-user-'))
  if (settings) writeFileSync(join(userData, 'settings.json'), JSON.stringify({ setUp: true, ...settings }))
  execFileSync(python, [join(__dirname, 'fixture.py')], { env: { ...process.env, BYGGMOTE_CONFIG: config } })
  const args = process.env.CI && process.platform === 'linux' ? ['--no-sandbox', '.'] : ['.']
  const none = { BYGGMOTE_MODELS: join(config, 'no-models'), HF_HUB_CACHE: join(config, 'no-models'), HF_HUB_OFFLINE: '1' }
  const app = await electron.launch({ args, cwd: here, env: { ...process.env, ...none, BYGGMOTE_CONFIG: config, BYGGMOTE_HIDDEN: '1', BYGGMOTE_USER_DATA: userData,
    BYGGMOTE_SETUP: '1', BYGGMOTE_UPDATE_URL: address, BYGGMOTE_VERSION: '0.1.6' } })
  await app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { opened: string[] }
    g.opened = []
    shell.openExternal = async (url: string) => void g.opened.push(url)
  })
  const win = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setBounds({ x: 0, y: 0, width: 1360, height: 900 }))
  return { app, win, userData, done: async () => { await app.close(); rmSync(config, { recursive: true, force: true }); rmSync(userData, { recursive: true, force: true }) } }
}

const opened = (app: ElectronApplication): Promise<string[]> => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)
// Turning the setting off and on looks again at once, as a new day would.
const lookAgain = (win: Page): Promise<unknown> => win.evaluate(async () => { await window.api.settingsSet({ updates: false }); await window.api.settingsSet({ updates: true }) })

test('a newer version is told, opens its page, and Inte nu hides it until a higher one comes', async () => {
  answer = { status: 200, body: [release('models-pyannote-community-1'), release('v0.1.7'), release('v0.1.6'), release('v0.2.0', { prerelease: true })] }
  asked = 0
  const { app, win, userData, done } = await launch()
  try {
    const notice = win.getByRole('status').filter({ hasText: 'Byggmöte 0.1.7 finns.' })
    await expect(notice).toBeVisible()
    await notice.getByRole('button', { name: 'Hämta' }).click()
    await expect.poll(() => opened(app)).toEqual([page('0.1.7')])

    await notice.getByRole('button', { name: 'Inte nu' }).click()
    await expect(notice).toBeHidden()
    expect(JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')).skipped).toBe('0.1.7')
    const before = asked
    await lookAgain(win)
    await expect.poll(() => asked).toBeGreaterThan(before)
    await expect(win.getByText('Byggmöte 0.1.7 finns.')).toBeHidden()

    answer = { status: 200, body: [release('v0.1.8'), release('v0.1.7')] }
    await lookAgain(win)
    await expect(win.getByRole('status').filter({ hasText: 'Byggmöte 0.1.8 finns.' })).toBeVisible()

    // While a meeting is recorded, paused or saved the notice waits: the main window hears the phase as the recording
    // window tells it, here told straight to the main window without a real recording.
    const phase = (p: string | null): Promise<void> => app.evaluate(({ BrowserWindow }, p) => {
      BrowserWindow.getAllWindows()[0].webContents.send('recording', p && { title: 'Byggmöte 5', phase: p, seconds: 61, heading: null, next: null })
    }, p)
    for (const p of ['recording', 'paused', 'saving']) {
      await phase(p)
      await expect(win.getByText('Byggmöte 0.1.8 finns.')).toBeHidden()
    }
    await phase('idle')
    await expect(win.getByText('Byggmöte 0.1.8 finns.')).toBeVisible()
    await phase(null)
  } finally {
    await done()
  }
})

test('the same version, only a model release, or an error says nothing', async () => {
  answer = { status: 200, body: [release('v0.1.6'), release('models-pyannote-community-1')] }
  asked = 0
  const { win, done } = await launch()
  try {
    await expect.poll(() => asked).toBe(1)
    await expect(win.getByRole('button', { name: 'Byggmöte 4', exact: true })).toBeVisible()
    await expect(win.getByText(/finns\.$/)).toHaveCount(0)

    answer = { status: 403, body: { message: 'API rate limit exceeded' } }
    await lookAgain(win)
    await expect.poll(() => asked).toBe(2)
    await expect(win.getByText(/finns\.$/)).toHaveCount(0)
    await expect(win.getByRole('alert')).toHaveCount(0)
  } finally {
    await done()
  }
})

test('with Leta efter nya versioner off nothing is asked; turned on in Inställningar it looks, and Om Byggmöte names the version', async () => {
  answer = { status: 200, body: [release('v0.1.7')] }
  asked = 0
  const { app, win, done } = await launch({ updates: false })
  try {
    await expect(win.getByRole('button', { name: 'Byggmöte 4', exact: true })).toBeVisible()
    await win.waitForTimeout(1500) // as long as a look at start takes against a local answer
    expect(asked).toBe(0)

    const settings = app.waitForEvent('window')
    await win.evaluate(() => window.api.settingsOpen('general'))
    const prefs = await settings
    const box = prefs.getByRole('checkbox', { name: 'Leta efter nya versioner' })
    await expect(box).not.toBeChecked()
    await box.check()
    await expect.poll(() => asked).toBe(1)
    await expect(win.getByRole('status').filter({ hasText: 'Byggmöte 0.1.7 finns.' })).toBeVisible()

    const mac = (process.env.BYGGMOTE_PLATFORM || process.platform) === 'darwin'
    if (mac) {
      const about = app.waitForEvent('window')
      await win.evaluate(() => window.api.settingsOpen('about'))
      const w = await about
      await expect(w.getByText('Version 0.1.6')).toBeVisible()
      await expect(w.getByText('Byggmöte 0.1.7 finns.')).toBeVisible()
      await w.getByRole('button', { name: 'Hämta' }).click()
    } else {
      await prefs.getByRole('tab', { name: 'Om Byggmöte' }).click()
      await expect(prefs.getByText('Version 0.1.6')).toBeVisible()
      await expect(prefs.getByText('Byggmöte 0.1.7 finns')).toBeVisible()
      await prefs.getByRole('button', { name: 'Hämta' }).click()
      await prefs.getByRole('tab', { name: 'Allmänt' }).click()
    }
    await expect.poll(() => opened(app)).toEqual([page('0.1.7')])

    await box.uncheck()
    await expect(win.getByText('Byggmöte 0.1.7 finns.')).toBeHidden()
  } finally {
    await done()
  }
})
