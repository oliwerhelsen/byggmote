<script lang="ts">
  // The next meeting's agenda as an outline: the series' headings as rows, and under each the points earlier meetings
  // left open and what is planned for this meeting. A heading is chosen to change it beside the outline: renamed, set
  // aside or brought back for the series, left out or given planned items for the next meeting only. A heading keeps
  // its number for good (engine/src/byggmote/series.py), so one set aside stays in the list under its number.
  import type { Agenda, AgendaPlan, Heading, Project, SeriesRef } from '../../../shared/types'
  import Icon from '../lib/Icon.svelte'
  import { failure, KINDS, overdue } from '../lib/format'
  import { title } from '../lib/tools'

  // `changed`: the agenda was changed here, so what the window shows of it elsewhere (the status bar, the overview) is read again.
  let { project, series, changed = () => {} }: { project: Project; series: SeriesRef; changed?: () => void } = $props()

  const mac = window.api.platform === 'darwin'
  let agenda = $state<Agenda | null>(null)
  let problem = $state('')
  let folded = $state<number[]>([]) // the headings whose points are put away
  let chosen = $state<number | 'new' | null>(null) // the heading being changed, or a new one
  let refused = $state('') // why the last change was not made
  let busy = $state(false)
  let name = $state('')
  let hint = $state('')
  let planning = $state('')

  function read(): Promise<void> {
    return window.api
      .agenda(project.id, series.id)
      .then((a) => {
        agenda = a
        problem = ''
      })
      .catch((e) => {
        problem = failure(e)
      })
  }

  $effect(() => {
    void read()
  })

  type Row = { h: Heading & { open: Agenda['headings'][number]['open']; items: string[] }; state: 'on' | 'left' | 'aside' }
  // Every heading in number order: the ones the meeting takes up, the ones it leaves out and the ones set aside.
  const rows = $derived.by((): Row[] => {
    if (!agenda) return []
    const out: Row[] = [
      ...agenda.headings.map((h) => ({ h: { ...h, items: h.items ?? [] }, state: 'on' as const })),
      ...(agenda.left ?? []).map((h) => ({ h: { ...h, open: [], items: [] }, state: 'left' as const })),
      ...(agenda.aside ?? []).map((h) => ({ h: { ...h, open: [], items: [] }, state: 'aside' as const }))
    ]
    return out.sort((a, b) => a.h.no - b.h.no)
  })
  const row = $derived(rows.find((r) => r.h.no === chosen) ?? null)
  const last = $derived(rows.reduce((n, r) => Math.max(n, r.h.no), 0))

  const label = $derived(series.name.toLowerCase())
  const meeting = $derived(`${label} ${agenda?.no ?? series.next}`)
  const open = $derived(agenda ? agenda.headings.flatMap((h) => h.open) : [])
  const late = $derived(open.filter((p) => overdue(p.due)).length)
  // How many points each earlier meeting left: a point's number begins with its meeting's.
  const from = $derived.by(() => {
    const n = new Map<number, number>()
    for (const p of open) n.set(Number(p.no.split('.')[0]), (n.get(Number(p.no.split('.')[0])) ?? 0) + 1)
    return [...n].sort((a, b) => a[0] - b[0])
  })

  function fold(no: number): void {
    folded = folded.includes(no) ? folded.filter((x) => x !== no) : [...folded, no]
  }

  function choose(no: number | 'new'): void {
    chosen = no
    refused = ''
    planning = ''
    const r = rows.find((x) => x.h.no === no)
    name = r?.h.name ?? ''
    hint = r?.h.hint ?? ''
  }

  /** "3.4.1", "3.4.1 och 3.4.2", "3.4.1, 3.4.2 och 3.4.5". */
  function listed(nos: string[]): string {
    return nos.length < 2 ? (nos[0] ?? '') : `${nos.slice(0, -1).join(', ')} och ${nos[nos.length - 1]}`
  }

  async function change(work: () => Promise<unknown>): Promise<void> {
    busy = true
    refused = ''
    try {
      await work()
      await read()
      changed()
    } catch (e) {
      refused = failure(e)
    } finally {
      busy = false
    }
  }

  const renamed = $derived(row !== null && (name.trim() !== row.h.name || hint.trim() !== (row.h.hint ?? '')))

  function save(e: SubmitEvent): void {
    e.preventDefault()
    if (chosen === 'new') {
      const no = last + 1
      void change(() => window.api.headingSet(project.id, series.id, { name, hint: hint || null })).then(() => {
        if (!refused) choose(no)
      })
    } else if (row && renamed) {
      void change(() => window.api.headingSet(project.id, series.id, { no: row.h.no, name, hint: hint || null }))
    }
  }

  const aside = (no: number, on: boolean): Promise<void> => change(() => window.api.headingSet(project.id, series.id, { no, aside: on }))

  /** The next meeting's plan as it stands, changed by `edit`, sent whole. */
  function plan(edit: (p: AgendaPlan) => AgendaPlan): Promise<void> {
    const now: AgendaPlan = {
      skip: (agenda?.left ?? []).map((h) => h.no),
      items: (agenda?.headings ?? []).flatMap((h) => (h.items ?? []).map((text) => ({ heading: h.no, text })))
    }
    return change(() => window.api.agendaPlan(project.id, series.id, edit(now)))
  }

  const take = (no: number, on: boolean): Promise<void> =>
    plan((p) => ({ skip: on ? p.skip.filter((x) => x !== no) : [...p.skip, no], items: on ? p.items : p.items.filter((x) => x.heading !== no) }))

  function addItem(e: SubmitEvent, no: number): void {
    e.preventDefault()
    const text = planning.trim()
    if (!text) return
    void plan((p) => ({ ...p, items: [...p.items, { heading: no, text }] })).then(() => {
      if (!refused) planning = ''
    })
  }

  function dropItem(no: number, i: number): void {
    void plan((p) => {
      let k = -1
      return { ...p, items: p.items.filter((x) => x.heading !== no || ++k !== i) }
    })
  }
</script>

<div class="view">
  <div class="bar-title" class:head={!mac} use:title={mac}>
    <h1>Dagordning, {meeting}</h1>
    <p>Rubrikerna är seriens. Välj en rubrik för att ändra den, för serien eller bara för nästa möte.</p>
  </div>

  {#if problem}
    <div class="pad"><div class="note bad" role="alert"><Icon name="alert" /><div><p><strong>Det gick inte att läsa dagordningen.</strong></p><p class="small mono">{problem}</p></div></div></div>
  {:else if !agenda}
    <p class="muted pad">Läser in dagordningen.</p>
  {:else}
    <div class="body">
      <section class="outline" aria-label="Rubriker och punkter">
        <div class="cols" aria-hidden="true"><span class="c1">Rubrik och punkt</span><span class="who">Ansvarig</span><span class="due">Senast</span></div>
        <ol class="headings">
          {#each rows as { h, state } (h.no)}
            {@const shut = folded.includes(h.no)}
            {@const under = h.open.length + h.items.length}
            <li class:off={state !== 'on'} class:chosen={chosen === h.no}>
              <div class="heading">
                <span class="tw">
                  {#if under}
                    <button class="twist" class:shut aria-expanded={!shut} aria-label="{shut ? 'Visa' : 'Dölj'} punkterna under {h.name}" onclick={() => fold(h.no)}>
                      <svg width="8" height="6" viewBox="0 0 8 6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m1 1.5 3 3 3-3" /></svg>
                    </button>
                  {/if}
                </span>
                <span class="n">{h.no}</span>
                <h3><button class="pick" aria-pressed={chosen === h.no} onclick={() => choose(h.no)}>{h.name}</button></h3>
                <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (the heading's button is the way by keys) -->
                <span class="hint" onclick={() => choose(h.no)}>{h.hint ?? ''}</span>
                {#if state === 'left'}<span class="tag">Inte på {meeting}</span>{/if}
                {#if state === 'aside'}<span class="tag">Lagd åt sidan</span>{/if}
                {#if h.open.length}<span class="cnt">{h.open.length === 1 ? '1 öppen punkt' : `${h.open.length} öppna punkter`}</span>{/if}
              </div>
              {#if under && !shut}
                <ul>
                  {#each h.open as p (p.no)}
                    <li class="point">
                      <span class="no">{p.no}</span>
                      <span class="ty">{KINDS[p.kind]}</span>
                      <span class="tx">{p.text}</span>
                      <span class="who">{p.role ?? ''}</span>
                      <span class="due" class:late={overdue(p.due)}>{p.due ? `${overdue(p.due) ? 'Förfallen' : 'Senast'} ${p.due}` : ''}</span>
                    </li>
                  {/each}
                  {#each h.items as item, i (i)}
                    <li class="point planned">
                      <span class="no" aria-hidden="true"></span>
                      <span class="ty">Planerad</span>
                      <span class="tx">{item}</span>
                      <span class="who"></span>
                      <span class="due"></span>
                    </li>
                  {/each}
                </ul>
              {/if}
            </li>
          {/each}
        </ol>
        <div class="add">
          <button class="btn quiet" aria-pressed={chosen === 'new'} onclick={() => choose('new')}>
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
            Ny rubrik
          </button>
        </div>
      </section>

      <aside class="side" aria-label="Om dagordningen">
        {#if chosen === 'new'}
          <section class="edit" aria-labelledby="edit-title">
            <h2 id="edit-title">Ny rubrik {last + 1}</h2>
            <form onsubmit={save}>
              <label class="f"><span>Namn</span><input class="field" bind:value={name} required /></label>
              <label class="f"><span>Beskrivning</span><input class="field" bind:value={hint} placeholder="Det som tas upp här" /></label>
              <p class="muted small">Rubriken kommer sist och får nästa nummer. Den gäller från {meeting}.</p>
              <div class="act">
                <button type="button" class="btn" onclick={() => (chosen = null)}>Avbryt</button>
                <button class="btn primary" disabled={busy || !name.trim()}>Lägg till</button>
              </div>
            </form>
            {#if refused}<p class="bad small" role="alert">Det gick inte. {refused}</p>{/if}
          </section>
        {:else if row}
          {@const h = row.h}
          {@const keeps = h.open.map((p) => p.no)}
          <section class="edit" aria-labelledby="edit-title">
            <div class="top">
              <h2 id="edit-title">Rubrik {h.no}</h2>
              <button class="close" aria-label="Stäng" onclick={() => (chosen = null)}><svg width="10" height="10" viewBox="0 0 10 10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="m1.5 1.5 7 7m0-7-7 7" /></svg></button>
            </div>
            <form onsubmit={save}>
              <label class="f"><span>Namn</span><input class="field" bind:value={name} required /></label>
              <label class="f"><span>Beskrivning</span><input class="field" bind:value={hint} placeholder="Det som tas upp här" /></label>
              <div class="act"><button class="btn" disabled={busy || !renamed || !name.trim()}>Spara</button></div>
            </form>
            <p class="muted small">En ändring gäller från {meeting}. Protokoll som redan är skrivna är som de var.</p>
          </section>

          {#if row.state !== 'aside'}
            <!-- keyed: a box the person clicked shows the next heading's state, not the click -->
            {#key `${h.no}:${row.state}`}
            <section class="edit" aria-labelledby="meeting-title">
              <h2 id="meeting-title">Bara på {meeting}</h2>
              <label class="tick" class:off={busy || !!keeps.length}>
                <input type="checkbox" checked={row.state === 'on'} disabled={busy || !!keeps.length} onchange={(e) => take(h.no, e.currentTarget.checked)} />
                <span>Tas upp på mötet</span>
              </label>
              {#if keeps.length}
                <p class="muted small">Rubriken tas upp så länge {listed(keeps)} är {keeps.length === 1 ? 'öppen' : 'öppna'}.</p>
              {:else if row.state === 'left'}
                <p class="muted small">Rubriken är inte med på dagordningen, i inspelningen eller i protokollet för {meeting}. Mötet efter har den igen.</p>
              {/if}
              {#if row.state === 'on' && !h.fill}
                {#if h.items.length}
                  <ul class="items" aria-label="Planerat under {h.name}">
                    {#each h.items as item, i (i)}
                      <li><span>{item}</span><button class="close" aria-label="Ta bort {item}" disabled={busy} onclick={() => dropItem(h.no, i)}><Icon name="trash" size={13} /></button></li>
                    {/each}
                  </ul>
                {/if}
                <form class="plan" onsubmit={(e) => addItem(e, h.no)}>
                  <label class="f"><span>Planera en punkt</span><input class="field" bind:value={planning} placeholder="Till exempel pris på ÄTA 15" /></label>
                  <div class="act"><button class="btn" disabled={busy || !planning.trim()}>Lägg till</button></div>
                </form>
                <p class="muted small">En planerad punkt tas upp under rubriken och får sitt nummer i protokollet som andra punkter.</p>
              {/if}
            </section>
            {/key}
          {/if}

          <section class="edit" aria-labelledby="series-title">
            <h2 id="series-title">I serien</h2>
            {#if row.state === 'aside'}
              <p class="small">Rubriken är lagd åt sidan. Den behåller nummer {h.no} men kommer inte med på kommande möten.</p>
              <div class="act"><button class="btn" disabled={busy} onclick={() => aside(h.no, false)}>Ta tillbaka</button></div>
            {:else}
              <p class="muted small">En rubrik som projektet inte använder läggs åt sidan. Den behåller sitt nummer och kan tas tillbaka.</p>
              <div class="act"><button class="btn" disabled={busy || !!keeps.length || !!h.items.length} onclick={() => aside(h.no, true)}>Lägg åt sidan</button></div>
              {#if keeps.length}
                <p class="small" role="note">Den kan inte läggas åt sidan medan {listed(keeps)} är {keeps.length === 1 ? 'öppen' : 'öppna'}. Stäng {keeps.length === 1 ? 'punkten' : 'punkterna'} i ett protokoll först.</p>
              {:else if h.items.length}
                <p class="small" role="note">Den kan inte läggas åt sidan medan {listed(h.items.map((x) => `”${x}”`))} är {h.items.length === 1 ? 'planerad' : 'planerade'} för {meeting}. Ta bort {h.items.length === 1 ? 'den' : 'dem'} först.</p>
              {/if}
            {/if}
          </section>
          {#if refused}<div class="pad"><p class="bad small" role="alert">Det gick inte. {refused}</p></div>{/if}
        {/if}

        <section>
          <h2>Följer med från tidigare möten</h2>
          {#if open.length}
            <p class="figure">{open.length === 1 ? '1 öppen punkt' : `${open.length} öppna punkter`}</p>
            {#if late}<p class="flag"><span class="dot"></span><span>{late === 1 ? 'En' : late} har passerat sitt datum.</span></p>{/if}
            <dl>
              {#each from as [no, n] (no)}
                <div><dt>Från {label} {no}</dt><dd>{n}</dd></div>
              {/each}
            </dl>
          {:else}
            <p class="muted">Inga öppna punkter.</p>
          {/if}
        </section>
        <section class="reading">
          <h2>Så läses ett punktnummer</h2>
          <div class="parts" aria-hidden="true">
            <div><b>3</b><span>{series.name} 3</span></div>
            <i>.</i>
            <div><b>4</b><span>Rubrik 4</span></div>
            <i>.</i>
            <div><b>2</b><span>Andra punkten</span></div>
          </div>
          <p class="muted small"><span class="mono">3.4.2</span> är den andra punkten under rubrik 4 från {label} 3.</p>
        </section>
      </aside>
    </div>
  {/if}
</div>

<style>
  /* The drawing's measures: a heading's row, the columns, the small text. The Mac's first, Windows' below. */
  .view { --h: 30px; --who: 124px; --due: 138px; --no: 46px; --ty: 58px; --tiny: 11px; --head: 28px;
    display: flex; flex-direction: column; height: 100%; background: var(--win-bg); }
  :global(:root[data-platform='win']) .view { --h: 32px; --who: 136px; --due: 150px; --no: 50px; --ty: 64px; --tiny: 12px; --head: 30px; }
  .pad { padding: 12px 16px; }
  .head { flex: none; justify-content: center; gap: 2px; height: 64px; padding: 0 16px; border-bottom: 1px solid var(--line); }
  .head h1 { font: 600 18px/1.25 var(--font-ui); }
  .head p { font-size: 12px; }
  .body { flex: 1 1 auto; min-height: 0; display: flex; }
  .outline { flex: 1 1 auto; min-width: 0; overflow-y: auto; }
  .cols { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; gap: 8px; height: var(--head); padding: 0 12px; border-bottom: 1px solid var(--line);
    font-size: var(--ui-small); font-weight: 600; color: var(--ink-500); background: var(--canvas); }
  .cols .c1 { flex: 1 1 auto; padding-left: 44px; }
  .who { flex: none; width: var(--who); }
  .due { flex: none; width: var(--due); }
  .heading { display: flex; align-items: center; gap: 8px; height: var(--h); padding: 0 12px; border-bottom: 1px solid var(--line-soft); white-space: nowrap; }
  .chosen > .heading { background: var(--coral-100); }
  .tw { flex: none; width: 10px; display: grid; place-items: center; }
  .twist { display: grid; place-items: center; width: 18px; height: 18px; margin: 0 -4px; padding: 0; border: 0; border-radius: 4px; background: transparent; color: var(--ink-500); }
  .twist:hover { background: rgb(0 0 0 / 0.06); }
  .twist.shut svg { transform: rotate(-90deg); }
  .pick { padding: 0; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: default; }
  .pick:hover { text-decoration: underline; }
  .n { flex: none; width: 18px; text-align: right; color: var(--ink-500); font-variant-numeric: tabular-nums; }
  h3 { flex: none; font: 600 var(--ui) / 1.35 var(--font-ui); }
  .off h3, .off .hint { color: var(--ink-500); }
  .off h3 { font-weight: 500; }
  .hint { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--ink-500); font-size: var(--tiny); }
  .tag { flex: none; padding: 1px 6px; border-radius: 4px; background: var(--sunken); color: var(--ink-700); font-size: var(--tiny); }
  .cnt { flex: none; margin-left: auto; color: var(--ink-500); font-size: var(--tiny); }
  .point { display: flex; align-items: flex-start; gap: 8px; padding: 6px 12px 6px 56px; border-bottom: 1px solid var(--line-soft); background: var(--canvas); line-height: 1.35; }
  .point .no { flex: none; width: var(--no); font: 500 calc(var(--ui) - 1px) / calc(var(--ui) * 1.35) var(--font-mono); color: var(--ink-700); }
  .ty { flex: none; width: var(--ty); color: var(--ink-500); }
  .tx { flex: 1 1 auto; min-width: 0; }
  .point .due { color: var(--ink-500); }
  .point .due.late { color: var(--bad); font-weight: 600; }
  .planned .ty { color: var(--coral-700); }
  .add { padding: 8px 12px 16px 40px; }

  .side { flex: none; width: 260px; overflow-y: auto; background: var(--canvas); border-left: 1px solid var(--line); }
  .side section { display: flex; flex-direction: column; gap: 6px; padding: 10px 14px; border-bottom: 1px solid var(--line-soft); }
  .side section.reading { gap: 10px; }
  .side h2 { font: 600 var(--ui-small) / 1.35 var(--font-ui); letter-spacing: 0; color: var(--ink-500); }
  .edit { gap: 8px; }
  .edit form { display: flex; flex-direction: column; gap: 8px; }
  .top { display: flex; align-items: center; justify-content: space-between; }
  .f { display: flex; flex-direction: column; gap: 3px; font-size: var(--ui-small); color: var(--ink-700); }
  .f .field { width: 100%; font-size: var(--ui); color: var(--ink-900); }
  .act { display: flex; justify-content: flex-end; gap: 6px; }
  .tick { display: flex; align-items: center; gap: 6px; }
  .tick.off { color: var(--ink-500); }
  .close { display: grid; place-items: center; width: 20px; height: 20px; padding: 0; border: 0; border-radius: 4px; background: transparent; color: var(--ink-500); }
  .close:hover:not(:disabled) { background: rgb(0 0 0 / 0.06); }
  .items { margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
  .items li { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 3px 0 3px 8px; border-left: 2px solid var(--coral-700); line-height: 1.35; }
  .bad { color: var(--bad); }
  .figure { font-size: calc(var(--ui) + 2px); font-weight: 600; }
  .flag { display: flex; align-items: center; gap: 6px; }
  .dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--bad); }
  dl { margin: 4px 0 0; display: flex; flex-direction: column; gap: 6px; }
  dl div { display: flex; justify-content: space-between; gap: 12px; }
  dt { color: var(--ink-500); }
  dd { margin: 0; }
  .parts { display: flex; align-items: flex-start; gap: 6px; }
  .parts div { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 4px; }
  .parts b { width: 100%; height: calc(var(--h) + 2px); display: grid; place-items: center; border-radius: var(--ctl-r); border: 1px solid var(--line); background: var(--surface); font: 500 15px var(--font-mono); }
  .parts span { font-size: var(--tiny); color: var(--ink-500); white-space: nowrap; }
  .parts i { font: 500 12px/calc(var(--h) + 2px) var(--font-mono); color: var(--ink-500); }
  .small { font-size: var(--ui-small); }
</style>
