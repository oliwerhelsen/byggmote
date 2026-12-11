// A ready mail with the protocol's PDF attached, opened in the person's own mail program. Byggmöte keeps no mail
// account and sends nothing: the program shows the mail, and the person reads it and presses send. A mailto: link
// cannot carry a file, so each system has its own way, and one that has none gets the fallback in the window.
import { spawn } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { way, type Mail, type MailOpened, type Way } from '../shared/mail'

// The values go to osascript as arguments, never into the script's text, so nothing in a subject or a name is read as
// AppleScript. The PDF's path is the first: it starts with a slash, so osascript cannot take what follows (a subject
// that starts with "-") for an option. Mail: the outgoing message, its recipients and the file; Outlook (the new one
// too) the same.
const APPLE_MAIL = `on run argv
  tell application "Mail"
    set m to make new outgoing message with properties {subject:(item 2 of argv), content:(item 3 of argv) & return & return, visible:true}
    tell m
      repeat with i from 4 to count of argv
        make new to recipient at end of to recipients with properties {address:(item i of argv)}
      end repeat
      make new attachment with properties {file name:((POSIX file (item 1 of argv)) as alias)} at after the last paragraph
    end tell
    activate
  end tell
end run`

const OUTLOOK_MAC = `on run argv
  tell application "Microsoft Outlook"
    set m to make new outgoing message with properties {subject:(item 2 of argv), plain text content:(item 3 of argv)}
    repeat with i from 4 to count of argv
      make new to recipient at m with properties {email address:{address:(item i of argv)}}
    end repeat
    make new attachment at m with properties {file:(POSIX file (item 1 of argv))}
    open m
    activate
  end tell
end run`

// Simple MAPI, which Windows' own "Skicka till, E-postmottagare" uses: the registered MAPI client (classic Outlook,
// Thunderbird and others) answers it. The mail comes in BYGGMOTE_MAIL as JSON, not in the command. MAPI_DIALOG shows
// the mail and waits for the person; the exit code is MAPI's own answer (0 sent, 1 the person closed it, 2 to 26 a
// failure). Anything else that goes wrong (Add-Type refused under Constrained Language Mode, no MAPISendMailW in
// MAPI32.DLL, the JSON) exits with SCRIPT_FAILED, a code MAPI never gives, so it is not read as an answer.
const SCRIPT_FAILED = 90
const MAPI = `$ErrorActionPreference = 'Stop'
trap { [Console]::Error.WriteLine($_); exit ${SCRIPT_FAILED} }
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ByggmoteMapi {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class Message { public int reserved; public string subject; public string noteText; public string messageType; public string dateReceived; public string conversationID; public int flags; public IntPtr originator; public int recipCount; public IntPtr recips; public int fileCount; public IntPtr files; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class Recip { public int reserved; public int recipClass; public string name; public string address; public int eIDSize; public IntPtr entryID; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class FileDesc { public int reserved; public int flags; public int position; public string path; public string name; public IntPtr fileType; }
  [DllImport("MAPI32.DLL", CharSet = CharSet.Unicode)]
  static extern int MAPISendMailW(IntPtr session, IntPtr hwnd, Message message, int flags, int reserved);
  static IntPtr Block<T>(T[] items) {
    int size = Marshal.SizeOf(typeof(T));
    IntPtr p = Marshal.AllocHGlobal(size * Math.Max(items.Length, 1));
    for (int i = 0; i < items.Length; i++) Marshal.StructureToPtr(items[i], new IntPtr(p.ToInt64() + i * size), false);
    return p;
  }
  public static int Send(string subject, string body, string path, string name, string[] to) {
    Recip[] rs = new Recip[to.Length];
    for (int i = 0; i < to.Length; i++) rs[i] = new Recip { recipClass = 1, name = to[i], address = "SMTP:" + to[i] };
    FileDesc[] fs = { new FileDesc { position = -1, path = path, name = name } };
    Message m = new Message { subject = subject, noteText = body, recipCount = rs.Length, recips = Block(rs), fileCount = 1, files = Block(fs) };
    try { return MAPISendMailW(IntPtr.Zero, IntPtr.Zero, m, 0x1 | 0x8, 0); }
    finally { Marshal.FreeHGlobal(m.recips); Marshal.FreeHGlobal(m.files); }
  }
}
'@
$m = $env:BYGGMOTE_MAIL | ConvertFrom-Json
exit [ByggmoteMapi]::Send($m.subject, $m.body, $m.path, $m.name, [string[]]@($m.to))`

/** How long a mail program may take to show the mail before it is taken as open. MAPI waits for the person to send
 * or close it, so a call still running then is a mail on the screen, not a failure. */
const SHOWN_AFTER = 20_000

type Run = { code: number | null; stderr: string; running: boolean }

/** Windows' MAPI client: the default of Software\Clients\Mail, the person's own before the computer's, as `reg query
 * <key> /ve` prints it. That program, not the one for mailto links, is what Simple MAPI opens. Empty with none. */
export function mapiClient(...outputs: string[]): string {
  for (const out of outputs) {
    const hit = /REG_(?:EXPAND_)?SZ[ \t]+(.+?)\s*$/m.exec(out)
    if (hit?.[1].trim()) return hit[1].trim()
  }
  return ''
}

/** The name of the program Simple MAPI opens on this Windows computer. */
export async function mapiProgram(): Promise<string> {
  const ask = (root: string): Promise<string> =>
    new Promise((done) => {
      const child = spawn('reg', ['query', `${root}\\Software\\Clients\\Mail`, '/ve'], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
      let out = ''
      child.stdout.on('data', (b: Buffer) => (out += b.toString()))
      child.on('error', () => done(''))
      child.on('close', () => done(out))
    })
  return mapiClient(await ask('HKCU'), await ask('HKLM'))
}

/** A program run with its arguments, resolved when it ends or, with `patience`, when it is still running after that long. */
function run(file: string, args: string[], env?: NodeJS.ProcessEnv, patience?: number): Promise<Run> {
  return new Promise((done) => {
    // No stdin: Windows PowerShell 5.1 can wait for its end before it runs -Command.
    const child = spawn(file, args, { env: env ?? process.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', (b: Buffer) => (stderr += b.toString()))
    child.on('error', (e) => done({ code: -1, stderr: e.message, running: false }))
    child.on('close', (code) => done({ code, stderr, running: false }))
    if (patience) setTimeout(() => done({ code: null, stderr, running: true }), patience).unref()
  })
}

/** The mail program's name and the way to it, or the fallback's reason. `name` is what the computer calls the program
 * that opens mailto links (Electron's app.getApplicationNameForProtocol). */
export async function open(mail: Mail, pdf: string, attachment: string, name: string, platform: string = process.platform): Promise<MailOpened> {
  const w: Way = way(name, platform)
  const program = name.trim()
  if (w === 'none' || w === 'webmail' || w === 'unknown') return { opened: false, program, why: w }
  if (w === 'apple-mail' || w === 'outlook-mac') {
    const r = await run('osascript', ['-e', w === 'apple-mail' ? APPLE_MAIL : OUTLOOK_MAC, pdf, mail.subject, mail.body, ...mail.to])
    if (r.code === 0) return { opened: true, program }
    // -1743: the person said no, or was never asked, to Byggmöte steering the mail program (Integritet och säkerhet, Automatisering).
    return { opened: false, program, why: /-1743/.test(r.stderr) ? 'refused' : 'failed', detail: r.stderr.trim() }
  }
  if (w === 'mapi') {
    const env = { ...process.env, BYGGMOTE_MAIL: JSON.stringify({ ...mail, path: pdf, name: attachment }) }
    const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', MAPI], env, SHOWN_AFTER)
    if (r.code === 0 || r.code === 1) return { opened: true, program }
    // Still running: MAPI shows the mail and waits for the person, or hangs. The window says it cannot tell, and offers the fallback.
    if (r.running) return { opened: true, program, unsure: true }
    return { opened: false, program, why: 'failed', detail: `MAPI ${r.code}${r.stderr ? `: ${r.stderr.trim()}` : ''}` }
  }
  const r = await run('xdg-email', ['--utf8', '--subject', mail.subject, '--body', mail.body, '--attach', pdf, ...mail.to])
  return r.code === 0 ? { opened: true, program } : { opened: false, program, why: 'failed', detail: r.stderr.trim() }
}

/** A folder of its own (mkdtemp: a new name, only this user can read it) for the PDF the mail program attaches. It
 * stays until a later mail: the program may read the file after it has shown the mail. Folders of earlier mails
 * older than a day go then. */
export async function place(temp: string): Promise<string> {
  const now = Date.now()
  for (const old of (await readdir(temp).catch(() => [] as string[])).filter((n) => n.startsWith(PREFIX))) {
    const at = (await stat(join(temp, old)).catch(() => null))?.mtimeMs ?? now
    if (now - at > 86_400_000) await rm(join(temp, old), { recursive: true, force: true })
  }
  return mkdtemp(join(temp, PREFIX))
}

const PREFIX = 'byggmote-mail-'

/** For the tests (BYGGMOTE_MAIL_OUT): the mail as JSON and its PDF in a folder, in place of a mail program. */
export async function write(out: string, mail: Mail, pdf: string, attachment: string): Promise<MailOpened> {
  await mkdir(out, { recursive: true })
  await writeFile(join(out, 'mail.json'), JSON.stringify({ ...mail, attachment }, null, 2))
  await copyFile(pdf, join(out, attachment))
  return { opened: true, program: 'test' }
}
