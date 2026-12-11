# Byggmöte on a computer: a security note for IT

[Svenska](security.md) · Contact and reporting: [SECURITY.md](../SECURITY.md)

Written from the code as it is. What the code does not do is not promised here; gaps are under **Gaps**. It covers
`app/` (Electron) and `engine/` (Python), version 0.1.0, as installers (Windows `.exe`, Linux `.deb` and AppImage, Mac
`.dmg`; `README.md`, Installing). The installers are not signed yet (see Gaps).

Sound and the whole transcript never leave the computer. Speech recognition, speakers and the protocol are all done
locally. All that goes to Stommen is the sign-in and, when the person presses Send and approves the list, the
protocol's points. The protocol leaves the computer by mail only through the person's own mail program, when they
send it from there: Byggmöte opens a ready mail with the PDF and sends nothing itself. Until then the mail program
may keep the unsent mail, with the PDF, as a draft in the person's own account.

## What is stored, and where

| What | Where | Contents |
| --- | --- | --- |
| The app's settings | The app's own folder (`userData`, for an installed app `Byggmote`): macOS `~/Library/Application Support/Byggmote`, Windows `%APPDATA%\Byggmote`, Linux `~/.config/Byggmote` | `settings.json`: name, microphone, Recognise Voices on/off, open at login, Leta efter nya versioner (look for new versions) on/off and the version the person said Inte nu (not now) to, whether first run is done. No secret. If the person turns on "open at login", an installed app registers itself as a login item with the operating system (Windows and Mac; on Linux the app does nothing). |
| The Stommen connection | Same folder, `stommen.json` (mode 0600) | Stommen's address, the person's and the organization's name, time of the last fetch, and the session token. The token is encrypted with the operating system's keychain (macOS Keychain, Windows DPAPI, Linux libsecret). Where there is no keychain, or only Linux's fixed-key fallback, no token is saved: it lives until the app quits. The password is never kept. |
| The knowledge base | `Documents/Byggmöte` (or the folder the person chooses; the pointer is `~/.config/byggmote/byggmote.json`, Linux `$XDG_CONFIG_HOME/byggmote`) | `areas.json` (projects), `people.json` (names, e-mail, links to Stommen), `learning.json`, and a folder per meeting: `meeting.json` (speakers, transcript, and voice prints when Recognise Voices is on), `transcript.txt`, `audio.m4a`, `protocol.json`, `protocol.md`, `marks.json` (what was marked during recording). Not encrypted, protected by the file system's permissions. Can be a shared folder (OneDrive, Teams) if the person chooses so. |
| A saved Word or PDF file | The path the person chooses in the dialog | The protocol, with the project's logo and header. Written only when the person saves; the app keeps no copy. |
| A protocol to mail | Temp folder, `byggmote-mail-<random>/Protokoll ….pdf` (a folder made new each time, readable by the person only) | The same PDF as Spara som, for the mail program to attach. Left for the mail program to read, and removed by the next mail once it is a day old. |
| A PDF being made | Temp folder, `byggmote-pdf-*` | The protocol text as HTML, to print it; removed right afterwards. |
| A recording in progress | Temp folder, `byggmote-recordings/<id>.webm` | Written a second at a time, removed once the meeting has its own copy. |
| Models | Hugging Face's cache: `~/.cache/huggingface/hub` (or `HF_HOME` / `HF_HUB_CACHE`) | See `NOTICE.md`: five models, 30 MB to 6 GB each, fetched at a fixed commit. |
| The window's own files | `userData` | Chromium's usual cache and storage. The window reads only the app's local files. |

## What is sent, and where to

| To | When | What |
| --- | --- | --- |
| Stommen, `https://app.stommen.io` (the person can give another address; https only, or http for the computer itself) | Sign-in, "Hämta från Stommen", app start when signed in, sign-out | `POST /api/auth/sign-in/email` (e-mail, password), `GET /api/mobile/v1/me`, `/projects`, `/projects/<id>/roles`, `POST /api/auth/sign-out`. Headers `X-App: byggmote` and `X-App-Version`. No redirect is followed. |
| Stommen, `GET /api/mobile/v1/projects/<id>/minutes` | When a sent protocol is opened, and on request | Nothing is sent but the token. The answer says whether the protocol is justerat there, when and by whom. |
| Stommen, `POST /api/mobile/v1/projects/<id>/minutes` | Only when the person presses Send and approves the list, and no check is left | Meeting series and meeting (number, date, length), attendees (name, role), headings, the protocol text, and per point: number, heading, kind, text, role, date, open, how many seconds into the recording it was said, **the line said there** and **who said it**, whether the model wrote it, a person changed it or added it, confirmed amounts. |
| `huggingface.co` (and Hugging Face's own download addresses, which they change as needed) | Only when models are fetched: "Modeller" in first run and Settings, or when a meeting is run and a speech or speaker model is missing. A run never fetches the protocol model. | A request for a fixed commit of a repo, and its files. Nothing about the person or the meeting. Uses the operating system's certificate store, so a company's TLS inspection works. |
| GitHub, `GET https://api.github.com/repos/oliwerhelsen/byggmote/releases` | When the app starts and then once a day while it runs, as long as Leta efter nya versioner is on (the default). A development run never asks. | Nothing about the person or the meetings: a plain GET with the headers `Accept` and `User-Agent: Byggmote/<version>`, no cookies. Through Electron's `net`, so the computer's proxy and certificate store apply. The answer is the repo's public releases; the app takes the highest published `vX.Y.Z` version (not prereleases or model releases) and compares it with its own. No answer, an error or a rate limit shows nothing. |
| The system browser | The person clicks an https link in the window, or Hämta at a new version (only a page under `https://github.com/oliwerhelsen/byggmote/releases/`, the one GitHub gave for the release) | Nothing from the app. |
| The person's own mail program | Only when the person presses "Skicka per e-post", picks the recipients and opens the mail | A new mail, unsent, with the recipients, the subject, the text and the protocol as a PDF. The mail program shows it; it goes out only if the person presses send there, through their own mail account, though the program may save it as a draft in that account first (Outlook saves as it goes, Mail can keep drafts on the IMAP server). Byggmöte has no mail account, password, SMTP or mail service. |

Nothing else goes out from Byggmöte's own code. The window cannot call out (`Content-Security-Policy: connect-src 'self'`), loads no fonts or scripts
from outside, and the app installs no updates, has no crash reporting and no analytics (searched in the code). It only asks GitHub whether a newer version is out (see Updating). The language
model's server listens on `127.0.0.1` only, with a key made per run, `--offline`, and bypasses the computer's proxy.

**Telemetry.** None. Byggmöte sends no usage statistics anywhere. pyannote-audio 4.0.7 (Mac) would send its own to
`otel.pyannote.ai` if nothing stopped it; the engine sets `PYANNOTE_METRICS_ENABLED=false` when it starts (in
`byggmote/__init__.py`, so it holds for `run`, `serve` and every other command, and the app sets it in the engine's
environment), and a test fails if it is missing. Checked: with it set nothing is looked up, without it
`otel.pyannote.ai` is. Windows and Linux do not use pyannote.

**Network capture, 2026-11-25 (macOS, development run, partial).** The app was started with no models and
`HF_HUB_OFFLINE=1`, and left running for 40 seconds with Chromium's network log on (`--log-net-log`, everything) and
`lsof -i` of the app's and the engine's processes every two seconds. Seen: **no remote hosts**, no name lookups, no
open sockets, no requests from Chromium. Not captured: a meeting running (the speaker model is not in that computer's
cache), the packaged app, and a packet capture with `tcpdump` (needs root). So "no telemetry" rests on the code, on the
one known source being switched off and checked, and on this capture of an idle app; see Gaps.

## Processes the app starts

| Process | How | Note |
| --- | --- | --- |
| The engine `byggmote` (Python) | One command per task. An installed app starts its own Python (`resources/engine/python`); otherwise `BYGGMOTE_ENGINE` or `engine/.venv`; inherits the app's environment; stopped when the app quits | Does all processing of recordings, the knowledge base and the model fetch. |
| `ffmpeg`, `ffprobe` | By the engine. An installed app puts its own copy (`resources/engine/bin`) first on the path; a development run uses the computer's | In the installers, pinned builds with a checksum: BtbN (LGPL 2.1) on Windows and Linux, Martin Riedl (GPL 3.0) on the Mac. |
| `llama-server` (llama.cpp) | By the engine, once per protocol; `BYGGMOTE_LLAMA_SERVER`, the installed app's own (`resources/engine/bin/llama`), else `engine/bin`, else `PATH` | `127.0.0.1`, random port, `--offline --no-webui`. In the Windows and Linux installers, build b12590 with a checksum. The Mac installer has none: the Mac uses `mlx-lm` in Python. |
| `taskkill` | Windows, to stop the engine | |
| `osascript` | macOS, on "Skicka per e-post", when Mail or Outlook opens mailto links | Asks Mail or Outlook (Apple Events) to make a new mail with the PDF. The Mac asks the person once whether Byggmöte may steer that program (Integritet och säkerhet, Automatisering); the app has the entitlement `com.apple.security.automation.apple-events` for it. |
| `reg` | Windows, on "Skicka per e-post" | Reads which program is the MAPI client (`HKCU`, then `HKLM`, `Software\Clients\Mail`, its default value). Only reads. |
| `powershell.exe` | Windows, on "Skicka per e-post" | `-NoProfile -NonInteractive -Command`, no change to the execution policy. Calls Simple MAPI (`MAPISendMailW` in `MAPI32.DLL`, through `Add-Type`), as Windows' own "Send to, Mail recipient" does, so the MAPI client (classic Outlook, Thunderbird and others; not necessarily the program for mailto links) shows the mail. The mail goes in an environment variable, not on the command line. Where `Add-Type` is not allowed (Constrained Language Mode, AppLocker) the person gets the fallback. |
| `xdg-email` | Linux, on "Skicka per e-post", when Thunderbird, Evolution or KMail opens mailto links | Opens a new mail with the PDF attached. |
| `id -F` | macOS, for the person's full name | |

The app asks for the microphone and nothing else a page can ask for. The window runs sandboxed, without Node.

## Models and libraries

Name, version, commit and licence: [NOTICE.md](../NOTICE.md). `python3 scripts/check-notice.py` fails when the list does
not match the code, and CI runs it. CI also makes a software bill of materials (SBOM, CycloneDX) for each release:
`scripts/sbom.py`, attached to the release as `byggmote-sbom.cdx.json` when the release is published (the installers are
built by `release.yml` as a draft release). It has every locked package and the models, but not the bundled `ffmpeg`,
`llama-server` and Python: they are in NOTICE.md with version and licence, and in `app/scripts/bundle-engine.sh`.

## Updating

The app does not update itself and downloads no new version. It only says when there is one: when it starts and then once a
day it asks GitHub for the repo's releases, and when one is higher than the installed version it shows a quiet line (the Mac's
sidebar, Windows' status bar) with the version, Hämta (get), which opens the release's page in the browser, and Inte nu (not
now), which hides the line until a still newer version comes. Om Byggmöte shows the same. For IT to turn it off: Settings,
General, "Leta efter nya versioner" (then no request is made at all), or block `api.github.com`. The app works the same without it.

IT installs a new version (silently: Windows `/S /allusers`, Linux `apt install`, Mac copy from
the disk image; the commands are in `README.md`). An uninstall removes the program only, not meetings, settings or models. A model changes only when a new version changes its commit
in `models.py`, and it is then fetched at next use.

## Turning Stommen off

- Do not sign in. Without a sign-in the app never calls Stommen, and the step can be skipped in first run.
- Signed in: **Logga ut** in the Stommen view ends the session at Stommen and removes the token from the computer.
- Hard: block `app.stommen.io` (and any other address the person may have given) in the firewall. The app then works
  without Stommen.
- There is no setting that turns the connection off for good for all users (see Gaps).

## Blocking the model download, or using your own copy

1. Block `huggingface.co` and its download addresses, or set `HF_HUB_OFFLINE=1` in the app's environment. Nothing is then fetched; a missing model gives an error.
2. Put the models where the engine looks: the Hugging Face cache, in its folder layout `models--<owner>--<name>/snapshots/<commit>/` with the files for the commit named in `NOTICE.md`. Move the cache with `HF_HOME` or `HF_HUB_CACHE`, or point at your own mirror with `HF_ENDPOINT`.
3. A model counts as fetched when its files are in the cache at exactly that commit. The speaker model on the Mac can also be put in `BYGGMOTE_MODELS/pyannote-community-1` (with `config.yaml`).

The environment variables apply to the engine, which inherits the app's environment. An app started from Finder or the
Start menu does not see a shell's variables: set them in the system (MDM, `launchctl setenv`, a system variable).

## Gaps

Found when this was written. None of it is promised as fixed.

1. **No switch to turn Stommen off for everyone.** The sign-in form is always there; no policy or configuration file closes it.
2. **The network capture of the whole app is only partial.** See Telemetry: the app idle is captured, not a meeting running and not the packaged app.
3. **The knowledge base is not encrypted.** Sound, transcripts, names and voice prints are plain files. The protection is the computer's disk encryption and file permissions.
4. **Development runs** (not installed) use the computer's `ffmpeg` and `llama-server`, so their version and licence depend on the computer.
5. **The installers are not signed.** Mac: ad hoc only (not notarised), so Gatekeeper warns. Windows: no code signing, so SmartScreen warns and AppLocker may block. Linux: no signatures. Signing happens only when the certificates are in the repo's secrets (`release.yml`); as of `README.md` today they are not.
6. **Hugging Face's download addresses** (CDN) are not pinned by us and may change; the list of them has not been checked.
