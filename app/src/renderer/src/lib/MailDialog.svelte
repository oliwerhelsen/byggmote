<script lang="ts">
  // The protocol to the people at the meeting, and anyone else the person picks, as a mail in their own mail program
  // with the PDF attached (app/src/main/mail.ts). Who gets it, the subject and the text are set here first; the mail
  // program then shows the mail and the person sends it from there. When the program cannot be handed such a mail,
  // the sheet says why and offers the fallback: the PDF saved, the addresses copied, the subject and text to copy.
  import type { MeetingDetail, Project } from '../../../shared/types'
  import { addresses, addressLine, body, isAddress, meetingDay, recipients, subject, typed, type Mail, type MailOpened, type Recipient } from '../../../shared/mail'
  import Icon from './Icon.svelte'
  import { failure } from './format'

  type Props = { project: Project; dir: string; meeting: MeetingDetail; refresh: () => Promise<void> }
  let { project, dir, meeting, refresh }: Props = $props()

  let dialog = $state<HTMLDialogElement>()
  let rows = $state<Recipient[]>([])
  let given = $state<Record<string, string>>({}) // an address typed in for a person, or theirs changed
  let extra = $state('')
  let title = $state('')
  let text = $state('')
  let phase = $state<'form' | 'busy' | 'opened' | 'fallback'>('form')
  let answer = $state<MailOpened | null>(null)
  let saved = $state(false)
  let copied = $state('')
  let problem = $state('')

  const stommen = $derived(Boolean(project.stommen))

  /** Opened afresh each time, from the project and protocol as they are now. */
  export async function show(): Promise<void> {
    const p = meeting.protocol
    if (!p) return
    const day = meetingDay(meeting.recorded_at)
    const sender = await window.api.settings().then((s) => s.name, () => '')
    rows = recipients(project, p)
    given = {}
    extra = ''
    title = subject(project.name, p.name, p.no, day)
    text = body(p.name, p.no, day, sender)
    phase = 'form'
    answer = null
    saved = false
    copied = ''
    problem = ''
    dialog?.showModal()
  }

  const there = $derived(rows.filter((r) => r.attended))
  const others = $derived(rows.filter((r) => !r.attended))
  /** A row's address: the one typed for it, else its own. */
  const address = (r: Recipient): string => (given[r.id] ?? r.email).trim()
  const mail = $derived<Mail>({ to: addresses(rows.map((r) => ({ ...r, email: address(r) })), extra), subject: title, body: text })
  // An address typed for a person that is not one is shown, as one in Fler adresser is: the person is not left out unsaid.
  const wrong = $derived([...rows.filter((r) => given[r.id]?.trim() && !isAddress(given[r.id])).map((r) => given[r.id].trim()), ...typed(extra).bad])
  const ready = $derived(mail.to.length > 0 && !wrong.length && title.trim().length > 0 && phase !== 'busy')

  function type(r: Recipient, value: string): void {
    given[r.id] = value
    r.ticked = isAddress(value) // an address written in is meant to be used
  }

  async function open(e: SubmitEvent): Promise<void> {
    e.preventDefault()
    if (!ready) return
    phase = 'busy'
    problem = ''
    try {
      // In a project of this computer's own an address typed in is kept on the person, and offered next time.
      const keep = stommen ? [] : rows.filter((r) => r.ticked && given[r.id] !== undefined && isAddress(given[r.id]) && given[r.id].trim() !== r.email)
      for (const r of keep) await window.api.personEmail(project.id, r.id, given[r.id].trim())
      if (keep.length) void refresh()
      answer = await window.api.mailOpen(dir, $state.snapshot(mail))
      phase = answer.opened ? 'opened' : 'fallback'
    } catch (err) {
      problem = failure(err)
      phase = 'form'
    }
  }

  async function save(): Promise<void> {
    problem = ''
    try {
      saved = await window.api.mailSave(dir, $state.snapshot(mail))
      if (saved) copied = 'to'
    } catch (err) {
      problem = failure(err)
    }
  }

  async function copy(what: 'to' | 'subject' | 'body'): Promise<void> {
    await window.api.clipboardWrite(what === 'to' ? addressLine(mail.to) : what === 'subject' ? mail.subject : mail.body)
    copied = what
  }

  /** Why the mail program got no mail, in the person's words. */
  function why(a: MailOpened): string {
    if (a.opened) return ''
    const name = a.program || 'E-postprogrammet'
    if (a.why === 'none') return 'Datorn har inget e-postprogram valt för e-post.'
    if (a.why === 'webmail') return `E-post öppnas i ${name}, på webben. Dit kan Byggmöte inte lämna ett färdigt mejl med en bifogad fil.`
    if (a.why === 'unknown') return `Byggmöte kan inte lämna ett färdigt mejl med en bifogad fil till ${name}.`
    if (a.why === 'refused') return `Byggmöte får inte öppna mejl i ${name}. Det går att tillåta under Systeminställningar, Integritet och säkerhet, Automatisering.`
    return `${name} öppnade inte mejlet.`
  }
</script>

<dialog bind:this={dialog} aria-labelledby="mail-title" onclose={() => (phase = 'form')}>
  <h2 id="mail-title">Skicka protokollet per e-post</h2>
  {#if phase === 'opened' && answer?.opened && answer.unsure}
    <div class="note warn" role="status">
      <Icon name="alert" size={15} />
      <p>{answer.program} har inte svarat än. Mejlet med protokollet bör vara öppet där. Syns det inte, spara protokollet som PDF i stället.</p>
    </div>
    <div class="foot">
      <button class="btn" onclick={() => (phase = 'fallback')}>Spara PDF i stället</button>
      <button class="btn primary" onclick={() => dialog?.close()}>Klar</button>
    </div>
  {:else if phase === 'opened' && answer}
    <div class="note" role="status"><Icon name="check" size={15} /><p>Mejlet är öppet i {answer.program}, med protokollet bifogat som PDF. Läs det och skicka det därifrån.</p></div>
    <div class="foot"><button class="btn primary" onclick={() => dialog?.close()}>Klar</button></div>
  {:else if phase === 'fallback' && answer}
    {#if !answer.opened}
      <div class="note warn" role="alert">
        <Icon name="alert" size={15} />
        <p>{why(answer)}{#if answer.detail}<span class="mono detail">{answer.detail}</span>{/if}</p>
      </div>
    {/if}
    <p class="lead">Spara protokollet som PDF i stället. Adresserna kopieras samtidigt, så skapar du ett nytt mejl, klistrar in dem och bifogar filen.</p>
    {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
    <dl class="copy">
      <dt>Till</dt><dd>{addressLine(mail.to)}</dd>
      <dd><button class="btn small" onclick={() => copy('to')}>{copied === 'to' ? 'Kopierat' : 'Kopiera'}</button></dd>
      <dt>Ämne</dt><dd>{mail.subject}</dd>
      <dd><button class="btn small" onclick={() => copy('subject')}>{copied === 'subject' ? 'Kopierat' : 'Kopiera'}</button></dd>
      <dt>Text</dt><dd class="text">{mail.body}</dd>
      <dd><button class="btn small" onclick={() => copy('body')}>{copied === 'body' ? 'Kopierat' : 'Kopiera'}</button></dd>
    </dl>
    {#if saved}<p class="done" role="status">PDF:en är sparad och adresserna är kopierade.</p>{/if}
    <div class="foot">
      <button class="btn" onclick={() => dialog?.close()}>{saved ? 'Klar' : 'Avbryt'}</button>
      {#if !saved}<button class="btn primary" onclick={save}><Icon name="file" size={15} /> Spara PDF och kopiera adresserna</button>{/if}
    </div>
  {:else}
    <form onsubmit={open}>
      <p class="muted lead">
        Mejlet öppnas i ditt e-postprogram med protokollet bifogat som PDF. Där läser du det och trycker på skicka. Byggmöte skickar ingenting självt.
      </p>
      {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
      <fieldset>
        <legend class="label">Mottagare</legend>
        {#snippet person(r: Recipient)}
          <li>
            <label class="who">
              <input type="checkbox" bind:checked={r.ticked} disabled={!isAddress(address(r))} aria-label="Skicka till {r.name}" />
              <span class="name">{r.name}{#if r.role}<span class="role">{r.role}</span>{/if}</span>
            </label>
            <input class="field address" type="email" placeholder="Skriv e-postadress" aria-label="E-postadress till {r.name}" autocomplete="off"
              aria-invalid={Boolean(given[r.id]?.trim()) && !isAddress(given[r.id])} value={given[r.id] ?? r.email} oninput={(e) => type(r, e.currentTarget.value)} />
          </li>
        {/snippet}
        {#if there.length}
          <p class="group" id="mail-there">Var på mötet</p>
          <ul aria-labelledby="mail-there">{#each there as r (r.id)}{@render person(r)}{/each}</ul>
        {/if}
        {#if others.length}
          <p class="group" id="mail-others">Övriga i projektet</p>
          <ul aria-labelledby="mail-others">{#each others as r (r.id)}{@render person(r)}{/each}</ul>
        {/if}
        <p class="hint">
          {stommen
            ? 'Adresserna kommer från Projektets Kontakter i Stommen. En adress du skriver in eller ändrar här gäller bara det här mejlet.'
            : 'En adress du skriver in eller ändrar sparas på personen i projektet och finns med nästa gång.'}
        </p>
      </fieldset>
      <label class="label" for="mail-extra">Fler adresser</label>
      <input id="mail-extra" class="field wide" type="text" placeholder="namn@foretag.se" autocomplete="off" bind:value={extra} aria-describedby="mail-extra-hint" />
      <p class="hint" id="mail-extra-hint">Skilj adresserna åt med kommatecken. De gäller bara det här mejlet.</p>
      {#if wrong.length}<p class="bad" role="alert">{wrong.join(', ')} {wrong.length === 1 ? 'är ingen e-postadress' : 'är inga e-postadresser'}.</p>{/if}
      <label class="label" for="mail-subject">Ämne</label>
      <input id="mail-subject" class="field wide" type="text" bind:value={title} />
      <label class="label" for="mail-body">Text</label>
      <textarea id="mail-body" class="field" rows="7" bind:value={text}></textarea>
      <div class="foot">
        <span class="count muted">{mail.to.length === 0 ? 'Ingen mottagare vald' : mail.to.length === 1 ? 'En mottagare' : `${mail.to.length} mottagare`}</span>
        <button class="btn" type="button" onclick={() => dialog?.close()}>Avbryt</button>
        <button class="btn primary" type="submit" disabled={!ready}>{phase === 'busy' ? 'Öppnar mejlet' : 'Öppna i e-postprogrammet'}</button>
      </div>
    </form>
  {/if}
</dialog>

<style>
  /* A sheet, as Speakers.svelte: on the Mac it hangs from the toolbar, on Windows it is a dialog in the middle. */
  dialog { width: min(620px, calc(100vw - 32px)); max-height: calc(100vh - 96px); margin: auto; padding: 16px 18px 14px; border: 1px solid rgb(0 0 0 / 0.16); border-radius: 8px; background: var(--surface); box-shadow: 0 10px 30px rgb(0 0 0 / 0.22); overflow: auto; }
  :global(:root[data-platform='mac']) dialog { margin-top: var(--bar-h); border-top: 0; border-radius: 0 0 10px 10px; }
  dialog::backdrop { background: rgb(0 0 0 / 0.2); }
  h2 { font: 600 var(--ui)/1.4 var(--font-ui); letter-spacing: 0; }
  .lead { margin: 2px 0 12px; font-size: var(--ui-small); }
  .bad { margin-bottom: 8px; padding: 6px 10px; border-radius: var(--ctl-r); background: var(--bad-bg); font-size: var(--ui-small); }
  fieldset { margin: 0 0 12px; padding: 0; border: 0; }
  .group { margin: 6px 0 2px; font-size: var(--ui-small); font-weight: 600; color: var(--ink-500); }
  ul { max-height: 220px; overflow: auto; border-top: 1px solid var(--line); }
  li { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-items: center; gap: 10px; min-height: var(--row-h); padding: 2px 0; border-bottom: 1px solid var(--line); }
  .who { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .role { margin-left: 6px; font-size: var(--ui-small); color: var(--ink-500); }
  input.address[aria-invalid='true'] { border-color: var(--bad); }
  input.address { width: 100%; }
  .hint { margin-top: 4px; font-size: var(--ui-small); color: var(--ink-500); }
  .wide { width: 100%; }
  .label { margin-top: 10px; }
  .foot { display: flex; align-items: center; justify-content: flex-end; gap: 8px; margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--line); }
  .count { margin-right: auto; font-size: var(--ui-small); }
  .note p { font-size: var(--ui-small); }
  .detail { display: block; margin-top: 4px; color: var(--ink-500); word-break: break-word; }
  .copy { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 6px 10px; align-items: start; margin: 0; }
  .copy dt { font-size: var(--ui-small); font-weight: 600; color: var(--ink-500); padding-top: 4px; }
  .copy dd { margin: 0; font-size: var(--ui-small); padding-top: 4px; overflow-wrap: anywhere; }
  .copy .text { white-space: pre-wrap; max-height: 120px; overflow: auto; }
  .done { margin-top: 10px; font-size: var(--ui-small); color: var(--ink-700); }
</style>
