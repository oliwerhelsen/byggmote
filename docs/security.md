# Byggmöte på en dator: säkerhetsnotis för IT

[English](security.en.md) · Kontakt och rapportering: [SECURITY.md](../SECURITY.md)

Skriven från koden som den är. Det koden inte gör står inte här som ett löfte; luckor står under **Luckor**. Gäller
`app/` (Electron) och `engine/` (Python), version 0.1.0, som installerare (Windows `.exe`, Linux `.deb` och AppImage, Mac
`.dmg`; `README.md`, Installing). Installerarna är ännu inte signerade (se Luckor).

Ljudet och hela transkriptet lämnar aldrig datorn. Tal, talare och protokoll görs lokalt. Det enda som går till Stommen
är inloggningen och, när personen trycker på Skicka och godkänner listan, protokollets punkter. Per e-post lämnar
protokollet datorn bara genom personens eget e-postprogram, när personen skickar det därifrån: Byggmöte öppnar ett
färdigt mejl med PDF:en och skickar ingenting självt. Till dess kan e-postprogrammet spara det oskickade mejlet, med
PDF:en, som ett utkast i personens eget konto.

## Vad som lagras och var

| Vad | Var | Innehåll |
| --- | --- | --- |
| Appens inställningar | Appens egen mapp (`userData`, för en installerad app `Byggmote`): macOS `~/Library/Application Support/Byggmote`, Windows `%APPDATA%\Byggmote`, Linux `~/.config/Byggmote` | `settings.json`: namn, mikrofon, Känn igen röster av/på, starta vid inloggning, Leta efter nya versioner av/på och den version personen svarade Inte nu på, om första start är gjord. Ingen hemlighet. Slår personen på "starta vid inloggning" registrerar en installerad app sig som inloggningsobjekt i operativsystemet (Windows och Mac; på Linux gör appen inget). |
| Stommen-anslutningen | Samma mapp, `stommen.json` (rättighet 0600) | Stommens adress, personens namn och organisationens namn, tid för senaste hämtning och sessionstoken. Token är krypterad med operativsystemets nyckelring (macOS Nyckelring, Windows DPAPI, Linux libsecret). Finns ingen nyckelring, eller är den Linux-reservens fasta nyckel, sparas ingen token: den lever tills appen stängs. Lösenordet sparas aldrig. |
| Kunskapsbasen | `Dokument/Byggmöte` (eller mappen personen väljer; pekaren ligger i `~/.config/byggmote/byggmote.json`, Linux `$XDG_CONFIG_HOME/byggmote`) | `areas.json` (projekt), `people.json` (namn, e-post, kopplingar till Stommen), `learning.json`, och en mapp per möte: `meeting.json` (talare, transkript, och röstavtryck när Känn igen röster är på), `transcript.txt`, `audio.m4a`, `protocol.json`, `protocol.md`, `marks.json` (vad som markerades under inspelningen). Okrypterat, med filsystemets rättigheter. Kan ligga i en delad mapp (OneDrive, Teams) om personen väljer det. |
| Sparad Word- eller PDF-fil | Den sökväg personen väljer i dialogen | Protokollet, med projektets logotyp och sidhuvud. Skrivs bara när personen sparar; appen håller ingen kopia. |
| Protokoll att mejla | Tillfällig mapp, `byggmote-mail-<slump>/Protokoll ….pdf` (en ny mapp varje gång, som bara personen kan läsa) | Samma PDF som Spara som, för e-postprogrammet att bifoga. Ligger kvar så att programmet hinner läsa den, och tas bort av nästa mejl när den är en dag gammal. |
| PDF under tillverkning | Tillfällig mapp, `byggmote-pdf-*` | Protokolltexten som HTML, för att skriva ut den; tas bort direkt efteråt. |
| Inspelning under pågående möte | Tillfällig mapp, `byggmote-recordings/<id>.webm` | Skrivs en sekund i taget, tas bort när mötet har sin egen kopia. |
| Modeller | Hugging Faces cache: `~/.cache/huggingface/hub` (eller `HF_HOME` / `HF_HUB_CACHE`) | Se `NOTICE.md`: fem modeller, 30 MB till 6 GB styck, hämtade på en fast commit. |
| Fönstrets egna filer | `userData` | Chromiums vanliga cache och lagring. Fönstret läser bara appens lokala filer. |

## Vad som skickas, och vart

| Till | När | Vad |
| --- | --- | --- |
| Stommen, `https://app.stommen.io` (personen kan ange en annan adress; bara https, eller http för den egna datorn) | Inloggning, "Hämta från Stommen", appstart när personen är inloggad, utloggning | `POST /api/auth/sign-in/email` (e-post, lösenord), `GET /api/mobile/v1/me`, `/projects`, `/projects/<id>/roles`, `POST /api/auth/sign-out`. Rubrikerna `X-App: byggmote` och `X-App-Version`. Ingen omdirigering följs. |
| Stommen, `GET /api/mobile/v1/projects/<id>/minutes` | När ett skickat protokoll öppnas, och på begäran | Ingenting skickas utom token. Svaret säger om protokollet är justerat där, när och av vem. |
| Stommen, `POST /api/mobile/v1/projects/<id>/minutes` | Bara när personen trycker Skicka och godkänner listan, och inga kontroller återstår | Möteserie och möte (nummer, datum, längd), deltagare (namn, roll), rubriker, protokolltexten, och per punkt: nummer, rubrik, typ, text, roll, datum, öppen, hur många sekunder in i inspelningen den sades, **raden som sades där** och **vem som sa den**, om den skrevs av modellen, ändrades eller lades till av en person, bekräftade belopp. |
| `huggingface.co` (och Hugging Faces egna nedladdningsadresser, som de byter vid behov) | Bara när modeller hämtas: "Modeller" i första start och Inställningar, eller när ett möte körs och en tal- eller talarmodell saknas. Protokollmodellen hämtas aldrig av en körning. | Förfrågan om en fast commit av ett repo, och filerna. Inget om personen eller mötet. Använder operativsystemets certifikatlager, så en TLS-inspektion i företaget fungerar. |
| GitHub, `GET https://api.github.com/repos/oliwerhelsen/byggmote/releases` | När appen startar och sedan en gång om dygnet medan den är igång, så länge Leta efter nya versioner är på (standard). En utvecklingskörning frågar aldrig. | Ingenting om personen eller mötena: en vanlig GET med rubrikerna `Accept` och `User-Agent: Byggmote/<version>`, utan kakor. Går genom Electrons `net`, så datorns proxy och certifikatlager gäller. Svaret är repots publika releaser; appen tar den högsta publicerade versionen `vX.Y.Z` (inte förhandsversioner eller modellreleaser) och jämför med sin egen. Inget svar, ett fel eller en hastighetsgräns syns inte. |
| Systemets webbläsare | Personen klickar en https-länk i fönstret, eller Hämta vid en ny version (bara en sida under `https://github.com/oliwerhelsen/byggmote/releases/`, den GitHub angav för releasen) | Ingenting från appen. |
| Personens eget e-postprogram | Bara när personen trycker på "Skicka per e-post", väljer mottagare och öppnar mejlet | Ett nytt mejl, inte skickat, med mottagarna, ämnet, texten och protokollet som PDF. E-postprogrammet visar det; det går ut bara om personen trycker på skicka där, genom sitt eget e-postkonto, men programmet kan först spara det som utkast i det kontot (Outlook sparar medan man skriver, Mail kan spara utkast på IMAP-servern). Byggmöte har inget e-postkonto, lösenord, SMTP eller e-posttjänst. |

Inget annat går ut från Byggmötes egen kod. Fönstret kan inte kalla ut (`Content-Security-Policy: connect-src 'self'`), laddar inga teckensnitt eller
skript utifrån, och appen installerar inga uppdateringar, har ingen kraschrapportering och ingen analys (sökt i koden). Den frågar bara GitHub om det finns en nyare version (se Uppdatering).
Språkmodellens server lyssnar bara på `127.0.0.1`, med en nyckel per körning, `--offline`, och förbigår datorns proxy.

**Telemetri.** Ingen. Byggmöte skickar ingen användningsstatistik någonstans. pyannote-audio 4.0.7 (Mac) skulle
skicka sin egen till `otel.pyannote.ai` om inget stängde det; motorn sätter `PYANNOTE_METRICS_ENABLED=false` när den startar
(i `byggmote/__init__.py`, så det gäller `run`, `serve` och alla andra kommandon, och appen sätter det i motorns miljö),
och ett test fallerar om det saknas. Kontrollerat: med den satt slås inget upp, utan den slås `otel.pyannote.ai` upp.
Windows och Linux använder inte pyannote.

**Nätverksfångst, 2026-11-25 (macOS, utvecklingskörning, delvis).** Appen startades utan modeller och med
`HF_HUB_OFFLINE=1`, och lämnades gå i 40 sekunder med Chromiums nätverksloggning på (`--log-net-log`, allt) och `lsof -i`
av appens och motorns processer varannan sekund. Sett: **inga fjärrvärdar**, inga namnuppslagningar, inga öppna
uttag, inga begäranden från Chromium. Inte fångat: ett möte som körs (talarmodellen finns inte i den datorns cache),
den paketerade appen, och paketfångst med `tcpdump` (kräver root). Påståendet "ingen telemetri" bygger alltså på koden,
på att den enda kända källan är avstängd och kontrollerad, och på denna fångst av en app i vila; se Luckor.

## Processer appen startar

| Process | Hur | Anmärkning |
| --- | --- | --- |
| Motorn `byggmote` (Python) | Ett kommando per uppgift. En installerad app startar sin egen Python (`resources/engine/python`); annars `BYGGMOTE_ENGINE` eller `engine/.venv`; ärver appens miljö; stängs när appen stängs | Gör all inspelningsbearbetning, kunskapsbasen och modellhämtningen. |
| `ffmpeg`, `ffprobe` | Av motorn. Den installerade appen lägger sin egen kopia (`resources/engine/bin`) först på sökvägen; en utvecklingskörning använder datorns | I installeraren fastlåsta byggen med kontrollsumma: BtbN (LGPL 2.1) på Windows och Linux, Martin Riedl (GPL 3.0) på Mac. |
| `llama-server` (llama.cpp) | Av motorn, en gång per protokoll; `BYGGMOTE_LLAMA_SERVER`, den installerade appens egen (`resources/engine/bin/llama`), annars `engine/bin`, annars `PATH` | `127.0.0.1`, slumpad port, `--offline --no-webui`. Med i installerarna för Windows och Linux, build b12590 med kontrollsumma. Mac-installeraren har ingen: på Mac används `mlx-lm` i Python. |
| `taskkill` | Windows, för att stoppa motorn | |
| `osascript` | macOS, vid "Skicka per e-post", när Mail eller Outlook öppnar mailto-länkar | Ber Mail eller Outlook (Apple Events) göra ett nytt mejl med PDF:en. Macen frågar personen en gång om Byggmöte får styra det programmet (Integritet och säkerhet, Automatisering); appen har rättigheten `com.apple.security.automation.apple-events` för det. |
| `reg` | Windows, vid "Skicka per e-post" | Läser vilket program som är MAPI-klient (`HKCU`, sedan `HKLM`, `Software\Clients\Mail`, standardvärdet). Läser bara. |
| `powershell.exe` | Windows, vid "Skicka per e-post" | `-NoProfile -NonInteractive -Command`, utan att ändra körningsprincipen. Anropar Simple MAPI (`MAPISendMailW` i `MAPI32.DLL`, via `Add-Type`), som Windows egen "Skicka till, E-postmottagare" gör, så att MAPI-klienten (klassiska Outlook, Thunderbird med flera; inte nödvändigtvis programmet för mailto-länkar) visar mejlet. Mejlet går i en miljövariabel, inte på kommandoraden. Där `Add-Type` inte är tillåtet (Constrained Language Mode, AppLocker) får personen reservvägen. |
| `xdg-email` | Linux, vid "Skicka per e-post", när Thunderbird, Evolution eller KMail öppnar mailto-länkar | Öppnar ett nytt mejl med PDF:en bifogad. |
| `id -F` | macOS, för personens fulla namn | |

Appen ber om mikrofonen och inget annat som en sida kan be om. Fönstret körs i sandlåda, utan Node.

## Modeller och bibliotek

Namn, version, commit och licens: [NOTICE.md](../NOTICE.md). `python3 scripts/check-notice.py` misslyckas när listan
inte stämmer med koden, och CI kör den. CI gör också en programvarulista (SBOM, CycloneDX) för varje release:
`scripts/sbom.py`, bifogad releasen som `byggmote-sbom.cdx.json` när releasen publiceras (installerarna byggs av
`release.yml` som ett utkast till release). Den har alla låsta paket och modellerna, men inte de inbyggda `ffmpeg`,
`llama-server` och Python: de står med version och licens i NOTICE.md och i `app/scripts/bundle-engine.sh`.

## Uppdatering

Appen uppdaterar sig inte och hämtar ingen ny version. Den säger bara till när det finns en: när den startar och sedan en gång om
dygnet frågar den GitHub om repots releaser, och finns en högre version än den installerade visar den en diskret rad (Macens
sidopanel, Windows statusfält) med versionen, Hämta, som öppnar releasens sida i webbläsaren, och Inte nu, som döljer raden tills
en ännu nyare version kommer. Om Byggmöte visar samma. Vill IT stänga av det: slå av Inställningar, Allmänt, "Leta efter nya
versioner" (då görs ingen förfrågan alls), eller blockera `api.github.com`. Appen fungerar likadant utan.

IT installerar en ny version (tyst: Windows `/S /allusers`, Linux `apt install`, Mac kopiera från
diskavbilden; kommandona står i `README.md`). En avinstallation tar bara bort programmet, inte möten, inställningar eller modeller. Modellerna byts bara när en ny version ändrar commiten i
`models.py`, och hämtas då vid nästa användning.

## Stäng av Stommen

- Logga inte in. Utan inloggning ringer appen aldrig till Stommen, och steget går att hoppa över i första start.
- Inloggad: **Logga ut** i Stommen-vyn avslutar sessionen hos Stommen och tar bort token från datorn.
- Hårt: blockera `app.stommen.io` (och en annan adress personen kan ha angett) i brandväggen. Appen fungerar då utan
  Stommen.
- Det finns ingen inställning som stänger anslutningen permanent för alla användare (se Luckor).

## Blockera modellhämtningen, eller använd en egen kopia

1. Blockera `huggingface.co` och dess nedladdningsadresser, eller sätt `HF_HUB_OFFLINE=1` i appens miljö. Då hämtas inget; en modell som saknas ger ett fel.
2. Lägg modellerna där motorn letar: Hugging Face-cachen, i dess mappformat `models--<ägare>--<namn>/snapshots/<commit>/` med filerna för den commit som står i `NOTICE.md`. Flytta cachen med `HF_HOME` eller `HF_HUB_CACHE`, eller peka på en egen spegel med `HF_ENDPOINT`.
3. En modell räknas som hämtad när dess filer finns i cachen på just den committen. Talarmodellen på Mac kan också läggas i `BYGGMOTE_MODELS/pyannote-community-1` (med `config.yaml`).

Miljövariablerna gäller motorn, som ärver appens miljö. En app som startas från Finder eller Start ser inte ett
skals variabler: sätt dem i systemet (MDM, `launchctl setenv`, systemvariabel).

## Luckor

Funna när detta skrevs. Inget av det här lovas som rättat.

1. **Ingen avstängning av Stommen för alla.** Inloggningsformuläret finns alltid; ingen policy eller konfigurationsfil stänger det.
2. **Nätverksfångsten av hela appen är bara delvis.** Se Telemetri: appen i vila är fångad, inte ett möte under körning och inte den paketerade appen.
3. **Okrypterad kunskapsbas.** Ljud, transkript, namn och röstavtryck ligger som vanliga filer. Skyddet är datorns diskkryptering och filrättigheter.
4. **Utvecklingskörningar** (inte installerade) använder datorns `ffmpeg` och `llama-server`, så deras version och licens beror på datorn.
5. **Installerarna är inte signerade.** Mac: bara ad hoc (inte notariserad), så Gatekeeper varnar. Windows: ingen kodsignering, så SmartScreen varnar och AppLocker kan blockera. Linux: inga signaturer. Signering görs bara när certifikaten finns som hemligheter i repot (`release.yml`); så ser det ut i dag enligt `README.md`.
6. **Hugging Faces nedladdningsadresser** (CDN) är inte fastlåsta av oss och kan byta; listan över dem är inte kontrollerad.
