// The projektledare makes the agenda their own: a heading of the series is renamed, added, set aside and brought back,
// and the next meeting leaves one out and plans items under another. Against the real engine and a knowledge base of
// its own (fixture.py), so the changes here do not reach app.spec.ts's.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'

const here = join(__dirname, '..')
const python = join(here, '..', 'engine', '.venv', ...(process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']))

let config: string
let app: ElectronApplication
let win: Page

test.beforeAll(async () => {
  config = mkdtempSync(join(tmpdir(), 'byggmote-agenda-'))
  execFileSync(python, [join(__dirname, 'fixture.py')], { env: { ...process.env, BYGGMOTE_CONFIG: config } })
  const args = process.env.CI && process.platform === 'linux' ? ['--no-sandbox', '.'] : ['.']
  const none = { BYGGMOTE_MODELS: join(config, 'no-models'), HF_HUB_CACHE: join(config, 'no-models'), HF_HUB_OFFLINE: '1' }
  app = await electron.launch({ args, cwd: here, env: { ...process.env, ...none, BYGGMOTE_CONFIG: config, BYGGMOTE_HIDDEN: '1',
    BYGGMOTE_USER_DATA: mkdtempSync(join(tmpdir(), 'byggmote-agenda-user-')), BYGGMOTE_SETUP: '1' } })
  win = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setBounds({ x: 0, y: 0, width: 1360, height: 900 }))
})

test.afterAll(async () => {
  await app?.close()
  rmSync(config, { recursive: true, force: true })
})

/** What the engine itself says the next meeting's agenda is. */
function engineAgenda(): { headings: { no: number; name: string; items: string[] }[]; left: { no: number }[]; aside: { no: number }[] } {
  const env = { ...process.env, BYGGMOTE_CONFIG: config }
  const projects = JSON.parse(execFileSync(python, ['-m', 'byggmote', 'projects'], { env, encoding: 'utf8' }))
  const p = projects.projects[0]
  return JSON.parse(execFileSync(python, ['-m', 'byggmote', 'agenda', p.id, p.series[0].id], { env, encoding: 'utf8' }))
}

const heading = (name: string | RegExp): Locator => win.locator('.headings > li').filter({ has: win.getByRole('heading', { name }) })
const edit = (): Locator => win.getByRole('complementary', { name: 'Om dagordningen' })

test('the projektledare changes the agenda for the series and for the next meeting', async () => {
  await win.getByRole('button', { name: 'Se dagordningen' }).click()
  await expect(win.getByRole('heading', { name: 'Dagordning, byggmöte 5' })).toBeVisible()
  await expect(win.locator('.headings > li')).toHaveCount(11)

  // a heading renamed, under its number
  await win.getByRole('button', { name: 'Myndigheter', exact: true }).click()
  await expect(edit().getByRole('heading', { name: 'Rubrik 9' })).toBeVisible()
  await edit().getByLabel('Namn').fill('Myndigheter och tillstånd')
  await edit().getByRole('button', { name: 'Spara' }).click()
  await expect(heading('Myndigheter och tillstånd')).toContainText('9')

  // set aside it keeps its number and stays in the list, and it is brought back
  await edit().getByRole('button', { name: 'Lägg åt sidan' }).click()
  await expect(heading('Myndigheter och tillstånd')).toContainText('Lagd åt sidan')
  expect(engineAgenda().aside.map((h) => h.no)).toEqual([9])
  await edit().getByRole('button', { name: 'Ta tillbaka' }).click()
  await expect(heading('Myndigheter och tillstånd')).not.toContainText('Lagd åt sidan')

  // a heading with an open point is not set aside, and the app names the point that keeps it
  await win.getByRole('button', { name: 'Ekonomi', exact: true }).click()
  await expect(edit().getByRole('button', { name: 'Lägg åt sidan' })).toBeDisabled()
  await expect(edit()).toContainText('Den kan inte läggas åt sidan medan 3.4.1 är öppen.')
  await expect(edit().getByRole('checkbox', { name: 'Tas upp på mötet' })).toBeDisabled()

  // a new heading goes last with the next number
  await win.getByRole('button', { name: 'Ny rubrik' }).click()
  await edit().getByLabel('Namn').fill('Samordning installationer')
  await edit().getByLabel('Beskrivning').fill('El, rör och ventilation')
  await edit().getByRole('button', { name: 'Lägg till' }).click()
  await expect(win.locator('.headings > li')).toHaveCount(12)
  await expect(heading('Samordning installationer')).toContainText('12')

  // for the next meeting only: a heading left out, an item planned under another
  await win.getByRole('button', { name: 'Kvalitet och miljö', exact: true }).click()
  await edit().getByRole('checkbox', { name: 'Tas upp på mötet' }).uncheck()
  await expect(heading('Kvalitet och miljö')).toContainText('Inte på byggmöte 5')
  await win.getByRole('button', { name: 'Tidplan', exact: true }).click()
  await expect(edit().getByRole('checkbox', { name: 'Tas upp på mötet' })).toBeChecked()
  await edit().getByLabel('Planera en punkt').fill('Leverans av fönster till plan tre')
  await edit().getByRole('button', { name: 'Lägg till' }).click()
  await expect(heading('Tidplan').locator('.point.planned')).toHaveText(/Planerad\s*Leverans av fönster till plan tre/)

  const a = engineAgenda()
  expect(a.headings.map((h) => h.no)).toEqual([1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12])
  expect(a.left.map((h) => h.no)).toEqual([7])
  expect(a.headings.find((h) => h.no === 3)?.items).toEqual(['Leverans av fönster till plan tre'])
  expect(a.headings.find((h) => h.no === 9)?.name).toBe('Myndigheter och tillstånd')

  // the planned item is taken away again
  await edit().getByRole('button', { name: 'Ta bort Leverans av fönster till plan tre' }).click()
  await expect(heading('Tidplan').locator('.point.planned')).toHaveCount(0)
})

test('the recording has the next meeting\'s own agenda', async () => {
  await win.getByRole('button', { name: 'Tidplan', exact: true }).click()
  await edit().getByLabel('Planera en punkt').fill('Leverans av fönster till plan tre')
  await edit().getByRole('button', { name: 'Lägg till' }).click()
  await expect(heading('Tidplan').locator('.point.planned')).toHaveCount(1)
  await win.getByRole('button', { name: 'Spela in', exact: true }).click()
  await win.getByRole('checkbox', { name: 'Alla i rummet vet att mötet spelas in' }).check()
  const [rec] = await Promise.all([app.waitForEvent('window'), win.getByRole('button', { name: 'Börja spela in' }).click()])
  await rec.waitForLoadState()
  await rec.getByRole('button', { name: 'Alla rubriker' }).click()
  await expect(rec.locator('.heading')).toHaveCount(11)
  await expect(rec.locator('.heading').filter({ hasText: 'Kvalitet och miljö' })).toHaveCount(0)
  await expect(rec.locator('.heading').filter({ hasText: 'Tidplan' })).toContainText('1 planerad')
  rec.on('dialog', (d) => void d.accept())
  await Promise.all([rec.waitForEvent('close'), rec.getByRole('button', { name: /Stäng|Avbryt inspelningen/ }).click().catch(() => {})])
})
