// Writing a protocol, as the window shows it: how far the model has read, and afterwards a stretch it did not get
// through. No model runs. A stand-in for the engine says what the engine says while it writes (`protocol --events`),
// waits to be let go, and then hands the real engine an answer a model could have given. Everything else is the real
// engine's. A recording is "written out" the same way: the stand-in leaves a meeting with a speaker nobody has named,
// as the engine does with voices it has not heard before. The stand-in is a shell script, so not on Windows.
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

// What `byggmote run` leaves: a transcribed meeting, here with one speaker of the project's and one unnamed.
const RUN = `
import json, sys
from byggmote import areas, meeting, people
a = next(a for a in areas.load()["areas"] if a["name"] == "Kv. Eken kontorshus")
maria = next(p["id"] for p in people.load() if p["name"] == "Maria Lindqvist")
m = {"schema": meeting.SCHEMA, "title": sys.argv[1], "area": a["id"], "lang": "sv", "status": "review", "recorded_at": "2026-11-19T09:00:00+01:00", "duration": 1200,
     "speakers": [{"id": "S1", "name": "Maria Lindqvist", "person": maria, "track": "1", "cluster": None, "embedding": None},
                  {"id": "S2", "name": "Talare 1", "person": None, "track": "1", "cluster": None, "embedding": None}],
     "segments": [{"id": 1, "start": 0.0, "end": 4.0, "speaker": "S1", "text": "Då går vi till ekonomin.", "words": []},
                  {"id": 2, "start": 1062.0, "end": 1066.0, "speaker": "S2", "text": "Beställaren godkänner ÄTA 14 till fast pris åttiosex och fem.", "words": []}]}
d = areas.transcripts(a) / sys.argv[1]
d.mkdir(parents=True)
meeting.save(d, m)
print(json.dumps({"event": "done", "dir": str(d)}))
`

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
if [ "$1" = run ]; then
  exec "${python}" -c "$STANDIN_RUN" "$6"
fi
exec "${python}" -m byggmote "$@"
`)
  chmodSync(engine, 0o755)
  const args = process.env.CI && process.platform === 'linux' ? ['--no-sandbox', '.'] : ['.']
  app = await electron.launch({ args, cwd: here, env: { ...process.env, BYGGMOTE_ENGINE: engine, STANDIN_ANSWER: ANSWER, STANDIN_RUN: RUN, BYGGMOTE_CONFIG: config,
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

test('a new recording with a speaker nobody has named asks who it is, and writes the protocol once it knows', async () => {
  await win.getByRole('navigation', { name: 'Huvudmeny' }).getByRole('button', { name: 'Översikt' }).click()
  const file = join(config, 'recording.m4a')
  writeFileSync(file, 'the stand-in does not read it')
  await app.evaluate(({ dialog }, picked) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [picked] })) as unknown as typeof dialog.showOpenDialog
  }, file)
  rmSync(join(config, 'go'), { force: true }) // the protocol waits again, so the test sees that it is not written before the names
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById('addRecording')!.click())

  // the transcript is done: the sheet is there by itself, and no protocol has been asked for
  const card = win.getByRole('dialog', { name: 'Sätt namn på talare' })
  await expect(card).toContainText('En talare har inget namn.')
  await expect(card).toContainText('Protokollet skrivs när alla har fått namn.')
  await expect(win.getByRole('heading', { name: 'Mötet har inget protokoll än' })).toBeVisible()

  // later: the page still asks, with the two ways on
  await card.getByRole('button', { name: 'Senare' }).click()
  await expect(win.getByText('Sätt namn först, så står rätt personer som närvarande och protokollet behöver inte skrivas om.')).toBeVisible()
  await expect(win.getByRole('button', { name: 'Skriv protokollet utan namn' })).toBeVisible()
  await win.getByRole('main').getByRole('button', { name: 'Sätt namn på talare' }).click()

  // the last name set: the protocol is written, and says who was there
  await card.getByRole('group', { name: 'I projektet' }).getByRole('button', { name: 'Anders Holm' }).click()
  await expect(win.getByRole('heading', { name: /^Protokollet för .+ skrivs$/ })).toBeVisible()
  writeFileSync(join(config, 'go'), '')
  await expect(win.getByText('Beställaren godkänner ÄTA 14.')).toBeVisible()
  await expect(win.getByText('Anders Holm, Beställarens ombud')).toBeVisible()
})
