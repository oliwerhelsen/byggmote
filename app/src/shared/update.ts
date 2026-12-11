// Which of the repo's releases is a version of the app, and whether it is newer than the one installed. Pure, so the
// tests read it as it is; the request itself is app/src/main/update.ts.

/** Where a release's page must be, for the app to open it in the browser. */
export const RELEASES = 'https://github.com/oliwerhelsen/byggmote/releases/'

/** A newer version and the page GitHub gave for it. */
export type Release = { version: string; url: string }
/** What the windows show: the version installed, a newer one when there is one, and whether the person said Inte nu to it. */
export type UpdateState = { installed: string; newer: Release | null; dismissed: boolean }

const TAG = /^v(\d+)\.(\d+)\.(\d+)$/

const parts = (v: string): number[] => v.split('.').map(Number)

/** Whether version `a` (as 0.1.7) is higher than `b`. */
export function higher(a: string, b: string): boolean {
  const x = parts(a)
  const y = parts(b)
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  return false
}

/**
 * The highest version among GitHub's answer: published, not a prerelease, tagged `vX.Y.Z` (so a model release such as
 * `models-pyannote-community-1` is never one), with its page exactly RELEASES/tag/<its tag>. Null when there is none, or the answer
 * is not a list.
 */
export function highest(answer: unknown): Release | null {
  if (!Array.isArray(answer)) return null
  let best: Release | null = null
  for (const r of answer as Record<string, unknown>[]) {
    if (!r || typeof r !== 'object' || r.draft !== false || r.prerelease !== false) continue
    const tag = typeof r.tag_name === 'string' ? TAG.exec(r.tag_name) : null
    const url = typeof r.html_url === 'string' ? r.html_url : ''
    if (!tag || url !== `${RELEASES}tag/${r.tag_name}`) continue
    const version = tag.slice(1).map(Number).join('.')
    if (!best || higher(version, best.version)) best = { version, url }
  }
  return best
}

/** The release to tell of, when it is higher than the one installed. */
export function newer(answer: unknown, installed: string): Release | null {
  const r = highest(answer)
  return r && higher(r.version, installed) ? r : null
}
