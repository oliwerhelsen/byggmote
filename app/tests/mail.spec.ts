// Skicka per e-post: who the protocol goes to, the mail that is built, and the way to the computer's mail program.
// The first tests read src/shared/mail.ts as it is. The last drive the built app against the fixture's project
// (fixture.py) with BYGGMOTE_MAIL_OUT, so the mail lands in a folder as JSON with its PDF and no mail program opens.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { addresses, attachmentName, body, recipients, subject, typed, way } from '../src/shared/mail'
import { mapiClient } from '../src/main/mail'
import type { Project } from '../src/shared/types'

const project: Project = {
  id: 'kv-eken', name: 'Kv. Eken kontorshus', stommen: null, roles: [], series: [],
  people: [
    { id: 'maria', name: 'Maria Lindqvist', role: 'Projektledare', email: 'maria@bygg.se' },
    { id: 'anders', name: 'Anders Holm', role: 'Beställarens ombud' },
    { id: 'sara', name: 'Sara Nyberg', role: 'BAS-U', email: 'sara@bas.se' },
    { id: 'jonas', name: 'Jonas Bergström', role: 'Platschef', email: 'jonas@bergstrom.se' }
  ]
}
const attendees = [{ name: 'Maria Lindqvist', role: 'Projektledare' }, { name: 'jonas bergström' }, { name: 'Anders Holm' }, { name: 'Talare 4' }]

test('the people at the meeting come first, ticked when their address is known; the rest of the project can be ticked', () => {
  const rows = recipients(project, { attendees })
  expect(rows.map((r) => [r.name, r.attended, r.ticked])).toEqual([
    ['Maria Lindqvist', true, true],
    ['Anders Holm', true, false], // there, but no address yet
    ['Jonas Bergström', true, true],
    ['Sara Nyberg', false, false]
  ])
  expect(addresses(rows, '')).toEqual(['maria@bygg.se', 'jonas@bergstrom.se'])
  rows[3].ticked = true
  expect(addresses(rows, 'ombud@bestallaren.se; MARIA@bygg.se, inte-en-adress')).toEqual(['maria@bygg.se', 'jonas@bergstrom.se', 'sara@bas.se', 'ombud@bestallaren.se'])
  expect(typed('ombud@bestallaren.se, inte-en-adress').bad).toEqual(['inte-en-adress'])
})

test('the subject names the Projekt, the meeting number and the day; the text can be signed', () => {
  expect(subject('Kv. Eken kontorshus', 'Byggmöte', 4, '2026-11-05')).toBe('Protokoll Byggmöte 4, Kv. Eken kontorshus, 2026-11-05')
  expect(body('Byggmöte', 4, '2026-11-05', 'Maria Lindqvist')).toBe(
    'Hej,\n\nHär kommer protokollet från Byggmöte 4 den 2026-11-05, bifogat som PDF. Hör av dig om något inte stämmer.\n\nVänliga hälsningar\nMaria Lindqvist')
  expect(attachmentName('Kv. Eken: hus/2', 'Byggmöte', 4)).toBe('Protokoll Byggmöte 4 Kv. Eken- hus-2.pdf')
})

test('each system has its way to the mail program, and a browser or an unknown program gets the fallback', () => {
  expect(way('Mail', 'darwin')).toBe('apple-mail')
  expect(way('Microsoft Outlook', 'darwin')).toBe('outlook-mac')
  expect(way('Outlook', 'win32')).toBe('mapi')
  expect(way('Thunderbird', 'win32')).toBe('mapi')
  expect(way('Thunderbird', 'linux')).toBe('xdg')
  expect(way('Google Chrome', 'darwin')).toBe('webmail')
  expect(way('Microsoft Edge', 'win32')).toBe('webmail')
  expect(way('Spark', 'darwin')).toBe('unknown')
  expect(way('', 'win32')).toBe('none')
  // On Windows the program is the MAPI client, the person's own before the computer's, however reg names (Default)
  expect(mapiClient('\r\nHKEY_CURRENT_USER\\Software\\Clients\\Mail\r\n    (Standard)    REG_SZ    Microsoft Outlook\r\n', 'x REG_SZ    Mozilla Thunderbird')).toBe('Microsoft Outlook')
  expect(mapiClient('', '    (Default)    REG_SZ    Mozilla Thunderbird\r\n')).toBe('Mozilla Thunderbird')
  expect(mapiClient('', '')).toBe('')
})

const here = join(__dirname, '..')
const python = join(here, '..', 'engine', '.venv', ...(process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']))

test.describe('in the app', () => {
  let config: string
  let out: string
  let app: ElectronApplication
  let win: Page

  test.beforeAll(async () => {
    config = mkdtempSync(join(tmpdir(), 'byggmote-mail-'))
    out = mkdtempSync(join(tmpdir(), 'byggmote-mail-out-'))
    execFileSync(python, [join(__dirname, 'fixture.py')], { env: { ...process.env, BYGGMOTE_CONFIG: config } })
    const args = process.env.CI && process.platform === 'linux' ? ['--no-sandbox', '.'] : ['.']
    const none = { BYGGMOTE_MODELS: join(config, 'no-models'), HF_HUB_CACHE: join(config, 'no-models'), HF_HUB_OFFLINE: '1' }
    app = await electron.launch({ args, cwd: here, env: { ...process.env, ...none, BYGGMOTE_CONFIG: config, BYGGMOTE_HIDDEN: '1', BYGGMOTE_MAIL_OUT: out,
      BYGGMOTE_USER_DATA: mkdtempSync(join(tmpdir(), 'byggmote-mail-user-')), BYGGMOTE_SETUP: '1' } })
    win = await app.firstWindow()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setBounds({ x: 0, y: 0, width: 1360, height: 900 }))
    await win.getByRole('button', { name: 'Byggmöte 4', exact: true }).click()
    await expect(win.getByRole('heading', { name: 'Protokoll, byggmöte 4' })).toBeVisible()
  })

  test.afterAll(async () => {
    await app?.close()
    rmSync(config, { recursive: true, force: true })
    rmSync(out, { recursive: true, force: true })
  })

  const sheet = () => win.getByRole('dialog', { name: 'Skicka protokollet per e-post' })

  test('the recipients are picked, an address typed for a person is kept, and the mail carries the PDF', async () => {
    await win.getByRole('button', { name: 'Skicka per e-post' }).click()
    const d = sheet()
    await expect(d.getByRole('list', { name: 'Var på mötet' }).getByRole('listitem')).toHaveCount(3)
    await expect(d.getByRole('list', { name: 'Övriga i projektet' })).toContainText('Sara Nyberg')
    await expect(d.getByText('Ingen mottagare vald')).toBeVisible() // nobody in the fixture has an address yet
    await expect(d.getByRole('button', { name: 'Öppna i e-postprogrammet' })).toBeDisabled()
    await expect(d.getByLabel('Ämne')).toHaveValue('Protokoll Byggmöte 4, Kv. Eken kontorshus, 2026-11-05')

    // a person's address that is not one is said, as in Fler adresser, and the person is not left out unsaid
    await d.getByLabel('E-postadress till Jonas Bergström').fill('jonas@bergstrom')
    await expect(d.getByRole('alert')).toContainText('jonas@bergstrom är ingen e-postadress')
    await expect(d.getByLabel('E-postadress till Jonas Bergström')).toHaveAttribute('aria-invalid', 'true')
    await d.getByLabel('E-postadress till Jonas Bergström').fill('jonas@bergstrom.se')
    await expect(d.getByLabel('Skicka till Jonas Bergström')).toBeChecked()
    await d.getByLabel('Fler adresser').fill('inte-en-adress')
    await expect(d.getByRole('alert')).toContainText('inte-en-adress är ingen e-postadress')
    await d.getByLabel('Fler adresser').fill('ombud@bestallaren.se')
    await d.getByLabel('Text').fill('Hej,\n\nHär är protokollet.')
    await expect(d.getByText('2 mottagare')).toBeVisible()
    await d.getByRole('button', { name: 'Öppna i e-postprogrammet' }).click()
    await expect(d.getByRole('status')).toContainText('Mejlet är öppet i test')

    const mail = JSON.parse(readFileSync(join(out, 'mail.json'), 'utf8'))
    expect(mail).toEqual({ to: ['jonas@bergstrom.se', 'ombud@bestallaren.se'], subject: 'Protokoll Byggmöte 4, Kv. Eken kontorshus, 2026-11-05',
      body: 'Hej,\n\nHär är protokollet.', attachment: 'Protokoll Byggmöte 4 Kv. Eken kontorshus.pdf' })
    expect(readFileSync(join(out, mail.attachment)).subarray(0, 5).toString()).toBe('%PDF-')
    await d.getByRole('button', { name: 'Klar' }).click()

    // next time Jonas's address is there and ticked; the one typed into Fler adresser is not kept
    await win.getByRole('button', { name: 'Skicka per e-post' }).click()
    await expect(d.getByLabel('E-postadress till Jonas Bergström')).toHaveValue('jonas@bergstrom.se')
    await expect(d.getByLabel('Skicka till Jonas Bergström')).toBeChecked()
    await expect(d.getByLabel('Fler adresser')).toHaveValue('')
    // a kept address with a typo is set right in the sheet, and kept so
    await d.getByLabel('E-postadress till Jonas Bergström').fill('jonas@bergstrombygg.se')
    await d.getByRole('button', { name: 'Öppna i e-postprogrammet' }).click()
    await expect(d.getByRole('status')).toContainText('Mejlet är öppet i test')
    expect(JSON.parse(readFileSync(join(out, 'mail.json'), 'utf8')).to).toEqual(['jonas@bergstrombygg.se'])
    await d.getByRole('button', { name: 'Klar' }).click()
    await win.getByRole('button', { name: 'Skicka per e-post' }).click()
    await expect(d.getByLabel('E-postadress till Jonas Bergström')).toHaveValue('jonas@bergstrombygg.se')
    await d.getByRole('button', { name: 'Avbryt' }).click()
  })

  test('a mail program that cannot take a ready mail says so and offers the PDF and the addresses', async () => {
    rmSync(join(out, 'mail.json'))
    await app.evaluate(({ clipboard }) => {
      delete process.env['BYGGMOTE_MAIL_OUT']
      process.env['BYGGMOTE_MAIL_PROGRAM'] = 'Google Chrome'
      // what is copied is kept here, not on the clipboard of whoever runs the tests
      clipboard.writeText = async (text: string) => void ((globalThis as { copied?: string }).copied = text)
    })
    await win.getByRole('button', { name: 'Skicka per e-post' }).click()
    const d = sheet()
    await d.getByRole('button', { name: 'Öppna i e-postprogrammet' }).click()
    await expect(d.getByRole('alert')).toContainText('E-post öppnas i Google Chrome, på webben.')
    await expect(d.getByRole('button', { name: 'Spara PDF och kopiera adresserna' })).toBeVisible()
    await expect(d).toContainText('jonas@bergstrombygg.se')
    await d.getByRole('button', { name: 'Kopiera' }).nth(1).click()
    expect(await app.evaluate(() => (globalThis as { copied?: string }).copied)).toBe('Protokoll Byggmöte 4, Kv. Eken kontorshus, 2026-11-05')
    expect(existsSync(join(out, 'mail.json'))).toBe(false) // nothing was handed on
    await d.getByRole('button', { name: 'Avbryt' }).click()
  })
})
