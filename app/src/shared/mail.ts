// A protocol mailed from the person's own mail program: who it goes to, its subject and its text, and which way the
// mail program on this computer can be handed a ready mail with the PDF attached. No Electron here, so a test reads it
// as it is (tests/mail.spec.ts). Byggmöte sends nothing itself: the mail program opens the mail and the person sends it.
import type { Project, Protocol } from './types'

/** Someone of the project the protocol can go to. `attended`: they were at the meeting. `ticked`: it goes to them;
 * at first that is whoever was there and has an address. */
export type Recipient = { id: string; name: string; role?: string; email: string; attended: boolean; ticked: boolean }

/** What the window asks the main process to open: the addresses, the subject and the text. The PDF is made there. */
export type Mail = { to: string[]; subject: string; body: string }

/** How the mail opened. `opened`: the mail program shows the mail; `unsure`, it was asked and has not answered yet
 * (Simple MAPI waits for the person, or hangs), so the window offers the fallback too. Else why not, for the person and the fallback:
 * `none`, no mail program is chosen on the computer; `webmail`, the one chosen is a browser; `unknown`, Byggmöte cannot
 * hand it a mail with an attachment; `refused`, the Mac does not let Byggmöte steer it; `failed`, it was tried and did
 * not open. `program`: the name the computer gives it. */
export type MailOpened = { opened: true; program: string; unsure?: boolean } | { opened: false; program: string; why: 'none' | 'webmail' | 'unknown' | 'refused' | 'failed'; detail?: string }

/** The way to a mail program: AppleScript to Mail or to Outlook on the Mac, Simple MAPI on Windows (Outlook, Thunderbird
 * and others that register for it), `xdg-email` on Linux to the programs it can attach a file in. */
export type Way = 'apple-mail' | 'outlook-mac' | 'mapi' | 'xdg' | 'webmail' | 'none' | 'unknown'

const BROWSER = /chrome|chromium|edge|firefox|safari|brave|opera|vivaldi|\barc\b|gmail|webmail/i

/** Which way to the computer's mail program, from its name: on Windows the MAPI client (Software\Clients\Mail), which
 * is what Simple MAPI opens, elsewhere the program that opens mailto links. */
export function way(program: string, platform: string): Way {
  const name = program.trim()
  if (!name) return 'none'
  if (/outlook/i.test(name)) return platform === 'darwin' ? 'outlook-mac' : platform === 'win32' ? 'mapi' : 'unknown'
  if (BROWSER.test(name)) return 'webmail'
  if (platform === 'darwin') return /^mail(\.app)?$/i.test(name) ? 'apple-mail' : 'unknown'
  if (platform === 'win32') return 'mapi'
  if (platform === 'linux') return /thunderbird|betterbird|icedove|evolution|kmail/i.test(name) ? 'xdg' : 'unknown'
  return 'unknown'
}

export const isAddress = (s: string): boolean => /^[^\s@,;<>"()]+@[^\s@,;<>"()]+\.[^\s@,;<>"()]+$/.test(s.trim())

/** Addresses typed into one field, apart on comma, semicolon or space, with any that are not an address. */
export function typed(text: string): { good: string[]; bad: string[] } {
  const all = text.split(/[\s,;]+/).filter(Boolean)
  return { good: all.filter(isAddress), bad: all.filter((s) => !isAddress(s)) }
}

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

/** The project's people as people to mail: those at the meeting first, ticked when their address is known, then the rest
 * of the project unticked. Someone at the meeting who is not a person of the project has no address to offer. */
export function recipients(project: Project, protocol: Pick<Protocol, 'attendees'>): Recipient[] {
  const there = (name: string): boolean => protocol.attendees.some((a) => same(a.name, name))
  const rows = project.people.map((p) => {
    const email = (p.email ?? '').trim()
    const attended = there(p.name)
    return { id: p.id, name: p.name, ...(p.role ? { role: p.role } : {}), email, attended, ticked: attended && isAddress(email) }
  })
  return [...rows.filter((r) => r.attended), ...rows.filter((r) => !r.attended)]
}

/** Every address the mail goes to: the ticked people's and the ones typed in, each once. */
export function addresses(rows: Recipient[], extra: string): string[] {
  const out: string[] = []
  for (const a of [...rows.filter((r) => r.ticked && isAddress(r.email)).map((r) => r.email.trim()), ...typed(extra).good])
    if (!out.some((x) => same(x, a))) out.push(a)
  return out
}

/** The meeting's day as the subject and the file name have it (2026-11-05), from when it was recorded. */
export const meetingDay = (recordedAt: string | null): string => (recordedAt ?? '').slice(0, 10)

/** "Protokoll Byggmöte 5, Kv. Eken kontorshus, 2026-11-05": the Projekt, the meeting's number and its day. */
export function subject(project: string, series: string, no: number, day: string): string {
  return [`Protokoll ${series} ${no}`, project, day].filter(Boolean).join(', ')
}

/** The text the mail starts with. The person can change it before the mail opens, and again in the mail program. */
export function body(series: string, no: number, day: string, sender: string): string {
  const said = `Hej,\n\nHär kommer protokollet från ${series} ${no}${day ? ` den ${day}` : ''}, bifogat som PDF. Hör av dig om något inte stämmer.`
  return sender.trim() ? `${said}\n\nVänliga hälsningar\n${sender.trim()}` : said
}

/** The PDF's name as the recipient sees it, with nothing a file name cannot carry on any of the three systems. */
export function attachmentName(project: string, series: string, no: number): string {
  return `Protokoll ${series} ${no} ${project}`.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim() + '.pdf'
}

/** What the fallback copies: the addresses as a mail program's To field takes them. */
export const addressLine = (to: string[]): string => to.join('; ')
