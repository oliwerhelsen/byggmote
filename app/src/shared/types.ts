// What the engine's read commands give (engine/src/byggmote/overview.py, series.py, protocol.py) and what the
// window may ask the main process for. One file, so the two sides cannot drift apart.
import type { Mail, MailOpened } from './mail'
import type { UpdateState } from './update'

/** `email`: the person's address when it is known (from Stommen's Kontakt, or typed in here), to mail the protocol to. */
export type Person = { id: string; name: string; role?: string; email?: string }
export type SeriesRef = { id: string; name: string; next: number }
/** `roles`: the Roller a point can be given, a vacant one too. `stommen`: the Projekt's id there, when it is Stommen's. */
export type Project = { id: string; name: string; stommen: string | null; roles: string[]; people: Person[]; series: SeriesRef[] }

export type Kind = 'decision' | 'todo' | 'changeOrder' | 'deviation' | 'question' | 'risk' | 'note'
/** Something for a person to read against the recording. `confirmed`: when a person said the amount is right. */
export type Check = { code: 'amount'; value: string; said: string; confirmed?: string } | { code: 'role'; said: string }
export type Heading = { no: number; name: string; hint?: string; fill?: string; aside?: boolean }

/** What a person may set on a point: the first six on the meeting's own, `follow` and the last three on an earlier meeting's. */
export type PointFields = Partial<{ text: string; kind: Kind; heading: number; role: string | null; due: string | null; open: boolean; follow: string | null }>
/** A point a person writes. `line` is the transcript line where it is said, when the person points at one. */
export type NewPoint = { heading: number; kind: Kind; text: string; open: boolean; role: string | null; due: string | null; line: number | null }

/** A point of a protocol. One an earlier meeting left open has `since`, and `raised` says whether this meeting took it up.
 * `edited`: a person changed it, and `proposed` is what the model wrote. `added`: a person wrote it. */
export type Point = {
  no: string
  heading: number
  kind: Kind
  text: string
  role: string | null
  due: string | null
  open: boolean
  at: number | null
  line: number | null
  quote: string | null
  checks: Check[]
  since?: number
  raised?: boolean
  follow?: string | null
  said?: string | null
  edited?: string
  added?: string
  proposed?: PointFields
}

export type Dropped = { reason: string; text: string; time: string | null; quote: string | null; no?: string }

export type Protocol = {
  series: string
  name: string
  no: number
  status: string
  model: string | null
  written_at: string
  headings: Heading[]
  /** `added`: a person put them there, as someone who was at the meeting and said nothing. */
  attendees: { name: string; role?: string; person?: string; added?: string }[]
  points: Point[]
  dropped: Dropped[]
  /** Where in the recording (seconds) the model did not get through a stretch of the transcript: a person reads it there. */
  unread?: number[]
  /** Points a person took out, kept to put back. */
  removed?: Point[]
}

export type ProtocolAbout = { status: string; points?: number; carried?: number; open?: number; checks?: number }

export type MeetingRow = {
  dir: string
  title: string
  recorded_at: string | null
  duration: number
  status: string
  error?: string | null
  series: string | null
  no: number | null
  unnamed: number
  protocol: ProtocolAbout | null
}

export type Line = { id: number; at: number; speaker: string; who: string; text: string }

export type MeetingDetail = Omit<MeetingRow, 'protocol'> & {
  project: string
  audio: boolean
  /** `voice`: who an unnamed speaker sounds like, from an earlier meeting, when Känn igen röster is on. */
  speakers: { id: string; name: string; person: string | null; voice: { person: string; name: string } | null }[]
  lines: Line[]
  protocol: Protocol | null
  /** How much of the protocol a person has set right: lost if it is written again. */
  corrections: number
  /** The number of the meeting that builds on this protocol, when one does: then it is not changed. */
  later: number | null
  /** Where the protocol stands with Stommen; null without a protocol. */
  stommen: Standing | null
}

/**
 * Whether a protocol can go to Stommen and what stops it: `local`, the project is not Stommen's; `confirmed`, it is
 * justerat there; `checks`, so many (`about`) are left for a person; `role`, a point is for a Roll (`about`) Stommen no
 * longer has. And when it was last sent, as which version, whether it has changed since, and its Justering as Stommen
 * said it when last asked.
 */
export type Standing = {
  possible: boolean
  why: 'local' | 'confirmed' | 'checks' | 'role' | null
  about: number | string | null
  sent_at: string | null
  version: number | null
  changed: boolean
  confirmed: Confirmation | null
}

/** A Justering the projektledare registered in Stommen: the day, how and who justerade (as written there). */
export type Confirmation = { on: string; method: 'next_meeting' | 'email' | 'signed'; by: string }

export type OpenPoint = { no: string; heading: number; kind: Kind; text: string; role: string | null; due: string | null }
/** `items`: what is planned under a heading for this meeting only. `left`: the headings this meeting leaves out;
 * `aside`: those the series has set aside. Both keep their numbers, and neither has an open point under it. */
export type Agenda = { series: string; name: string; no: number; headings: (Heading & { open: OpenPoint[]; items?: string[] })[]; left?: Heading[]; aside?: Heading[] }
/** A change to a series' heading: `name` and `hint` of heading `no`, or a new one without `no`; `aside` sets it aside or brings it back. */
export type HeadingFields = { no?: number; name?: string; hint?: string | null; aside?: boolean }
/** The next meeting's own agenda: the headings it leaves out and the items planned under the others. */
export type AgendaPlan = { skip: number[]; items: { heading: number; text: string }[] }

/** What was pressed while recording, in seconds of recorded sound. */
export type Marks = { headings: { no: number; at: number }[]; marks: { kind: Kind; at: number }[] }

/** A meeting that is there already, worked on again: its transcript from its own sound and then its protocol
 * (`transcript`), or only its protocol. `discard`: the protocol's corrections by a person may go. */
export type Again = { dir: string; what: 'transcript' | 'protocol'; discard?: boolean }
/** A recording on its way to a protocol, or with `again` a meeting already there (then `file` is empty). With no
 * `seriesId` no protocol is written. `agenda`: the one the recording window showed, which the protocol is written against. */
export type Job = { projectId: string; seriesId: string; file: string; title: string; marks?: Marks; again?: Again; agenda?: AgendaPlan }
/** `unnamed`: the transcript is there and the protocol waits, since a speaker has no name yet. */
export type Done = { dir: string; protocolError: string | null; unnamed?: boolean }

/** Where a job is: the engine's own step names while it transcribes, then `llm` while the language model starts and `protocol` while it writes. */
export type Progress = { step: string; state: 'start' | 'progress' | 'done'; fraction?: number }

/** Where the app stands with Stommen. `kept`: the computer can keep the session safely, so it lasts over a restart. */
export type StommenState = { server: string; connected: boolean; user: string; organization: string; syncedAt: string | null; kept: boolean }
/** What a fetch from Stommen brought: the Projekt, the Kontakter in them, and the Roller nobody holds. */
export type StommenSync = { projects: number; people: number; vacant: number }

/** What the person has set in the app itself, kept in the app's own folder. `setUp`: the first-run steps are done.
 * `updates`: Leta efter nya versioner. `skipped`: the newer version the person said Inte nu to. */
export type Settings = { setUp: boolean; name: string; voices: boolean; openAtLogin: boolean; microphone: string; shortcuts: Shortcuts; updates: boolean; skipped: string }
/** The person's own keys for the recording's shortcuts, as Electron writes a combination (`Control+Alt+P`). One that is
 * missing is the standard one (app/src/shared/keys.ts). `mark` is the first of the four marks: the others are 2 to 4. */
export type Shortcuts = Partial<Record<'pause' | 'next' | 'mark', string>>
/** A model the engine knows, as `byggmote models --json` lists it. */
export type ModelRow = { id: string; type: 'asr' | 'diarize' | 'llm'; name: string; langs: string[]; model: string; size: number; license: string; downloaded: boolean; min_ram_gb?: number }
/** This computer as far as the models care: its memory and the free space where the models go, in bytes. */
export type Computer = { memory: number; free: number }
/** What a download says as it goes: bytes of one model, one finished, one failed, and the end. */
export type ModelEvent = { event: 'download' | 'downloaded' | 'error' | 'done'; model?: string; id?: string; done?: number; total?: number; message?: string; failed?: string[] }

export interface Api {
  projects(): Promise<{ folder: string; projects: Project[] }>
  meetings(projectId: string): Promise<MeetingRow[]>
  agenda(projectId: string, seriesId: string): Promise<Agenda>
  meeting(dir: string): Promise<MeetingDetail>
  audio(dir: string): Promise<Uint8Array | null>
  startSeries(projectId: string, name: string): Promise<SeriesRef>
  /** A series' heading renamed, added last, set aside or brought back, from the next meeting on. */
  headingSet(projectId: string, seriesId: string, fields: HeadingFields): Promise<Heading>
  /** The next meeting's own agenda; an empty one gives it the series' headings. */
  agendaPlan(projectId: string, seriesId: string, plan: AgendaPlan): Promise<AgendaPlan>
  pickRecording(): Promise<string | null>
  process(job: Job): Promise<Done>
  nameSpeaker(dir: string, speaker: string, who: { person: string } | { name: string }): Promise<void>
  /** The meeting's title, as the person words it. */
  setTitle(dir: string, title: string): Promise<void>
  changePoint(dir: string, no: string, fields: PointFields): Promise<void>
  addPoint(dir: string, fields: NewPoint): Promise<void>
  removePoint(dir: string, no: string): Promise<void>
  restorePoint(dir: string, no: string): Promise<void>
  /** Check `n` (from 1) of a point is right, or with `undo`, not confirmed after all. */
  confirmCheck(dir: string, no: string, n: number, undo: boolean): Promise<void>
  /** A person of the project was at the meeting and said nothing; `gone`: was not there after all. */
  attend(dir: string, personId: string, gone: boolean): Promise<void>
  stommenState(): Promise<StommenState>
  /** The password goes to the main process and from there to Stommen. It is not kept. */
  stommenSignIn(server: string, email: string, password: string): Promise<StommenState>
  /** The person's Projekt with Roller and Kontakter, from Stommen into the engine. */
  stommenSync(): Promise<StommenSync>
  stommenSignOut(): Promise<StommenState>
  /** The meeting's protocol to Stommen: its points, and for each the time, the line said there and who said it. */
  stommenSend(dir: string): Promise<{ version: number; replaced: boolean }>
  /** Whether Stommen has the meeting's sent protocol as justerat, kept with the protocol. Null while it is not. */
  stommenConfirmation(dir: string): Promise<Confirmation | null>
  /** A project of this computer's own, with its first mötesserie, so a meeting can be recorded at once. Returns its id. */
  projectAdd(name: string): Promise<string>
  projectRename(id: string, name: string): Promise<void>
  /** Refused for one of Stommen's. Its meetings' folders stay. */
  projectDelete(id: string): Promise<void>
  /** A person at the project's meetings, with their Roll if they have one. Refused in one of Stommen's. */
  personAdd(projectId: string, name: string, role: string): Promise<void>
  personRemove(projectId: string, personId: string): Promise<void>
  /** The meeting's protocol as a Word, PDF or Markdown file the person chooses where to keep; false when they cancelled. */
  protocolSave(dir: string, format: 'docx' | 'pdf' | 'md'): Promise<boolean>
  protocolCopy(dir: string): Promise<void>
  /** The protocol as a ready mail in the person's own mail program, its PDF attached (app/src/main/mail.ts). Byggmöte
   * sends nothing: when the program cannot be handed such a mail, it says why and the window offers the fallback. */
  mailOpen(dir: string, mail: Mail): Promise<MailOpened>
  /** The fallback: the PDF saved where the person says, and the addresses on the clipboard. False when they cancelled. */
  mailSave(dir: string, mail: Mail): Promise<boolean>
  /** An address typed in for a person of a project of this computer's own, kept on the person and offered next time. */
  personEmail(projectId: string, personId: string, email: string): Promise<void>
  /** Text the person asked to copy (the fallback's subject, text or addresses). */
  clipboardWrite(text: string): Promise<void>
  recordingStart(): Promise<string>
  recordingChunk(id: string, bytes: Uint8Array): Promise<void>
  recordingStop(id: string): Promise<string>
  recordingDiscard(id: string): Promise<void>
  settings(): Promise<Settings>
  /** Any of the settings but `setUp`. The name and Recognise Voices go on to the engine; opening at login to the system.
   * Of `shortcuts`, the ones named: an empty one goes back to the standard keys. Keys another command has, or that the
   * system does not give the app, are refused with a sentence for the person. */
  settingsSet(patch: Partial<Omit<Settings, 'setUp'>>): Promise<Settings>
  /** The first-run steps are done, or (`false`) are to be shown again. */
  setUp(done: boolean): Promise<Settings>
  models(): Promise<ModelRow[]>
  /** Resolves when the download has ended; `ids` empty means every model the app needs. Progress comes through `onModels`. */
  modelsDownload(ids: string[]): Promise<void>
  modelsCancel(): Promise<void>
  computer(): Promise<Computer>
  /** Where the meetings are kept now, and a way to show or change it. `folderChoose` resolves null when cancelled. */
  folderShow(): Promise<void>
  folderChoose(): Promise<string | null>
  /** A meeting is recorded in a small window of its own, which stays over other programs. One at a time. */
  recordOpen(spec: RecordSpec): Promise<void>
  /** From the recording window: where the recording stands, for the menu, the icon beside the clock and the main window. */
  recordStatus(status: RecordStatus): Promise<void>
  /** From the recording window: the recording is saved. The main window writes it out, and the recording window closes. */
  recordDone(job: Job): Promise<void>
  /** From the recording window: close it (the recording is thrown away, or never began). */
  recordClose(): Promise<void>
  /** Bring the recording window forward. */
  recordShow(): Promise<void>
  /** From the main window: something done to the recording in the other window, as its own button would (the palette). */
  recordCommand(command: RecordCommand): Promise<void>
  /** From the recording window: how tall what it shows is, so the window is as tall. */
  recordFit(height: number): Promise<void>
  /** The open meeting's folder, shown in Finder or Utforskaren. Only a folder the app itself listed. */
  meetingShow(dir: string): Promise<void>
  /** Inställningar, in a window of its own, on the tab named (general, recording, models, stommen, about). */
  settingsOpen(tab?: string): Promise<void>
  /** From the settings window: something the other windows show was changed, so they read it again. */
  changed(): Promise<void>
  /** From the settings window: the next keys pressed are a shortcut being chosen, so no menu and no recording takes them. */
  shortcutListen(on: boolean): Promise<void>
  /** From the settings window on the Mac: how tall its pane is, so the window is as tall. */
  settingsFit(height: number): Promise<void>
  /** What the window can do now, so the application menu greys out the rest. */
  menuState(state: MenuState): Promise<void>
  /** The version installed and a newer one, when the app has found one (app/src/main/update.ts). */
  updateState(): Promise<UpdateState>
  /** The newer version's release page, in the system browser. */
  updateOpen(): Promise<void>
  /** Inte nu: the notice is hidden until a higher version comes. */
  updateDismiss(): Promise<UpdateState>
  onProgress(listener: (p: Progress) => void): () => void
  onModels(listener: (e: ModelEvent) => void): () => void
  /** A choice in the application menu, or its shortcut. */
  onCommand(listener: (c: Command) => void): () => void
  /** In the main window: the recording in the other window, or null when there is none. */
  onRecording(listener: (s: RecordStatus | null) => void): () => void
  /** In the main and the recording window: the settings, the connection to Stommen or the projects were changed in another window. */
  onChanged(listener: () => void): () => void
  /** In the main window: a recording to write out. */
  onJob(listener: (job: Job) => void): () => void
  /** In the recording window: a choice in the menu, by the icon beside the clock, or a shortcut pressed in any program. */
  onRecordCommand(listener: (c: RecordCommand) => void): () => void
  /** A newer version was found, or the person said Inte nu, or turned the looking off. */
  onUpdate(listener: (s: UpdateState) => void): () => void
  /** The computer's kind (`process.platform`): the window keeps to its conventions. */
  platform: string
}

/** What a recording window is opened for. */
export type RecordSpec = { projectId: string; projectName: string; series: SeriesRef; agenda: boolean }
/** Where a recording stands. `seconds`: of recorded sound. `heading` and `next`: the agenda's, as "3. Tidplan". */
export type RecordStatus = { title: string; phase: 'idle' | 'recording' | 'paused' | 'saving'; seconds: number; heading: string | null; next: string | null }
/** What is done to a recording from outside its window. `cancel` asks first. */
export const RECORD_COMMANDS = ['pause', 'next', 'decision', 'todo', 'changeOrder', 'question', 'finish', 'cancel'] as const
export type RecordCommand = (typeof RECORD_COMMANDS)[number]

/** What the application menu asks the window to do. Each is also a shortcut (app/src/main/menu.ts). */
export const COMMANDS = ['settings', 'newProject', 'switchProject', 'addRecording', 'sync', 'overview', 'points', 'agenda', 'record', 'sidebar', 'intro', 'palette', 'shortcuts',
  // about the protocol in the window
  'mail',
  'saveDocx', 'savePdf', 'saveMd', 'copyText', 'reveal', 'find', 'inspector', 'newPoint', 'nextCheck', 'rename', 'rewrite', 'transcribe', 'send',
  'editPoint', 'removePoint', 'nameSpeakers', 'attend', 'play', 'listen', 'back', 'forward', 'confirmation'] as const
export type Command = (typeof COMMANDS)[number]
/** What the menu can do with the meeting in the window. `protocol`: it has one; `free`: that can be corrected;
 * `sendable`: it can go to Stommen; `inspector`: the panel beside the page is shown; `point`: a point is chosen and can
 * be changed; `own`: and removed; `said`: and listened to; `sound`: the recording can be played; `unnamed`: a speaker
 * has no name; `absent`: someone can be added as närvarande; `sent`: Stommen can be asked whether it is justerat;
 * `again`: the meeting can be transcribed again from its sound. */
export type DocState = { protocol: boolean; free: boolean; sendable: boolean; inspector: boolean; point: boolean; own: boolean; said: boolean
  sound: boolean; unnamed: boolean; absent: boolean; sent: boolean; again: boolean }
export const NO_DOC: DocState = { protocol: false, free: false, sendable: false, inspector: true, point: false, own: false, said: false, sound: false, unnamed: false, absent: false, sent: false, again: false }
/** `ready`: past the first run. `held`: a recording or a job is in the window. `sidebar`: it is shown. `meeting`: one is
 * open. `typing`: the keys go to a field or a button, or to another window. `view`: the one in the window, when it is
 * one the Visa menu lists. */
export type MenuState = { ready: boolean; held: boolean; project: boolean; series: boolean; connected: boolean; sidebar: boolean
  meeting: boolean; typing: boolean; view: '' | 'overview' | 'points' | 'agenda' } & DocState

export const CHANNELS = ['projects', 'meetings', 'agenda', 'meeting', 'audio', 'startSeries', 'pickRecording', 'process',
  'nameSpeaker', 'setTitle', 'changePoint', 'addPoint', 'removePoint', 'restorePoint', 'confirmCheck', 'attend', 'stommenState', 'stommenSignIn', 'stommenSync', 'stommenSignOut', 'stommenSend', 'stommenConfirmation', 'projectAdd', 'projectRename', 'projectDelete', 'personAdd', 'personRemove', 'protocolSave', 'protocolCopy', 'recordingStart', 'recordingChunk', 'recordingStop', 'recordingDiscard', 'settings', 'settingsSet', 'setUp', 'models', 'modelsDownload', 'modelsCancel', 'computer', 'folderShow', 'folderChoose', 'menuState', 'recordOpen', 'recordStatus', 'recordDone', 'recordClose', 'recordShow', 'recordCommand', 'recordFit', 'meetingShow', 'settingsOpen', 'changed', 'shortcutListen', 'settingsFit'] as const
/** The calls of mailing a protocol (app/src/main/mail.ts), beside the others. */
export const MAIL_CHANNELS = ['mailOpen', 'mailSave', 'personEmail', 'clipboardWrite'] as const
/** The agenda's changes, beside CHANNELS: the preload exposes both. */
export const AGENDA_CHANNELS = ['headingSet', 'agendaPlan'] as const
/** The calls of the newer-version notice (app/src/main/update.ts), beside the others. */
export const UPDATE_CHANNELS = ['updateState', 'updateOpen', 'updateDismiss'] as const
