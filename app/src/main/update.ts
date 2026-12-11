// Whether a newer version of the app is out, and where to get it. The app installs nothing itself: the Mac build is
// not signed, so it cannot replace itself, and IT installs for everyone on a computer. It reads the repo's public
// releases at start and once a day, through Electron's net, so the computer's proxy and certificates apply. Nothing
// about the person or the meetings goes with it. No answer, an error or a rate limit is silent.
import { app, net, shell } from 'electron'
import { newer, RELEASES, type Release, type UpdateState } from '../shared/update'

// The tests point the address at a local answer and name the version installed, so a run never reaches GitHub.
const ADDRESS = process.env['BYGGMOTE_UPDATE_URL'] || 'https://api.github.com/repos/oliwerhelsen/byggmote/releases'
const DAY = 24 * 60 * 60 * 1000
/** package.json's version, which only a build from a tag replaces: a dev run does not look. */
const DEV = '0.1.0'

export const installed = (): string => process.env['BYGGMOTE_VERSION'] || app.getVersion()

let found: Release | null = null
let timer: NodeJS.Timeout | null = null

export const state = (skipped: string): UpdateState => ({ installed: installed(), newer: found, dismissed: Boolean(found && found.version === skipped) })

async function look(): Promise<Release | null> {
  try {
    const res = await net.fetch(ADDRESS, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': `Byggmote/${installed()}` },
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(20_000)
    })
    return res.ok ? newer(await res.json(), installed()) : null
  } catch {
    return null // no network, a proxy that refused, a timeout: nothing to tell
  }
}

/**
 * Looks now and then once a day, telling `heard` when what was found changed; `on` false stops it and forgets what
 * was found. A dev run never looks.
 */
export function watch(on: boolean, heard: () => void): void {
  if (timer) clearInterval(timer)
  timer = null
  if (!on || installed() === DEV) {
    if (found) (found = null), heard()
    return
  }
  const once = async (): Promise<void> => {
    const got = await look()
    // A failed look keeps what an earlier one found: the release is still out.
    if (got && got.version !== found?.version) (found = got), heard()
  }
  void once()
  timer = setInterval(() => void once(), DAY)
}

/** The page of the release that was found, in the system browser. Only the release's own page, as GitHub gave it. */
export async function open(): Promise<void> {
  if (found && found.url === `${RELEASES}tag/v${found.version}`) await shell.openExternal(found.url)
}
