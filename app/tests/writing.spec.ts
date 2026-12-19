// Writing a protocol, as the window shows it: how far the model has read, and afterwards a stretch it did not get
// through. No model runs. A stand-in for the engine says what the engine says while it writes (`protocol --events`),
// waits to be let go, and then hands the real engine an answer a model could have given. Everything else is the real
// engine's. The stand-in is a shell script, so not on Windows.
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'

const here = join(__dirname, '..')
const python = join(here, '..', 'engine', '.venv', 'bin', 'python')

// What the engine puts together from a long meeting's parts when one of them never finished: the points it got, and
// the second (08:14) where the stretch it left starts.
const ANSWER = JSON.stringify({ carried: [], unread: [494],
  points: [{ heading: 4, kind: 'decision', text: 'Beställaren godkänner ÄTA 14.', time: '17:42', quote: 'Beställaren godkänner ÄTA 14 till fast pris' }] })

let config: string
let app: ElectronApplication
let win: Page

test.skip(process.platform === 'win32', 'the stand-in engine is a shell script')

test.beforeAll(async () => {
  config = mkdtempSync(join(tmpdir(), 'byggmote-app-'))
  execFileSync(python, [join(__dirname, 'fixture.py')], { env: { ...process.env, BYGGMOTE_CONFIG: config } })
  const engine = join(config, 'engine.sh')
  writeFileSync(engine, `#!/bin/sh
if [ "$1" = protocol ]; then
  echo '{"event": "step", "step": "load"}'
  echo '{"event": "step", "step": "write"}'
  echo '{"event": "progress", "step": "write", "fraction": 0.5}'
  while [ ! -e "$BYGGMOTE_CONFIG/go" ]; do sleep 0.1; done
  printf '%s' "$STANDIN_ANSWER" | "${python}" -m byggmote protocol "$2" --series "$4" --answer > /dev/null || exit 1
  echo '{"event": "done"}'
  exit 0
fi
exec "${python}" -m byggmote "$@"
`)
  chmodSync(engine, 0o755)
  const args = process.env.CI && process.platform === 'linux' ? ['--no-sandbox', '.'] : ['.']
  app = await electron.launch({ args, cwd: here, env: { ...process.env, BYGGMOTE_ENGINE: engine, STANDIN_ANSWER: ANSWER, BYGGMOTE_CONFIG: config,
    BYGGMOTE_HIDDEN: '1', BYGGMOTE_USER_DATA: mkdtempSync(join(tmpdir(), 'byggmote-app-user-')), BYGGMOTE_SETUP: '1' } })
  win = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setBounds({ x: 0, y: 0, width: 1360, height: 900 }))
})

test.afterAll(async () => {
  await app?.close()
  rmSync(config, { recursive: true, force: true })
})

test('a protocol being written shows how far the model has read, and then where it did not get through', async () => {
  await win.getByRole('button', { name: 'Byggmöte 4', exact: true }).click()
  await expect(win.getByText('4.4.1')).toBeVisible()
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById('rewrite')!.click())
  await expect(win.getByRole('heading', { name: 'Protokollet för Byggmöte 4 skrivs' })).toBeVisible()
  // half of the transcript is read: the bar says so, and is no longer the one that only slides
  await expect(win.getByRole('progressbar', { name: 'Protokollet skrivs' })).toHaveAttribute('aria-valuenow', '50')
  writeFileSync(join(config, 'go'), '')
  await expect(win.getByText('Beställaren godkänner ÄTA 14.')).toBeVisible()
  await expect(win.getByText('Modellen blev inte klar med hela utskriften.')).toBeVisible()
  await expect(win.getByText('Läs utskriften från 08:14 och lägg till det som saknas i protokollet.')).toBeVisible()
})
