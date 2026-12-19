"""The byggmötesprotokoll: what a language model reads out of a transcript, checked against it and numbered here.

The model proposes, this module decides what is shown. A point is kept only when its quote is in the transcript, and
then it points at the line where that is said: no source, nothing shown. The numbers (<meeting>.<heading>.<n>) are
set here, never by the model, and a point an earlier meeting left open follows along under its own number until a
meeting closes it. An amount always carries a check with the words the recording has, for a person to confirm.
`protocol.json` is the record, `protocol.md` the same for reading. What a person then changes is in correct.py.

The local model reads a long meeting a part of the transcript at a time (`write`): asked for an hour in one go, its
answer runs to the limit, often writing one point over and over, and nothing comes of the minutes it took."""
import difflib
import json
import re
from datetime import date, datetime
from pathlib import Path

from . import ArgError, Unfinished, areas, atomic_write, knowledge, meeting, people, read_json, series
from .context import key

FILE, TEXT, MARKS = "protocol.json", "protocol.md", "marks.json"
SCHEMA = 1
# The kinds by their code names in Stommen's glossary, and what the protocol calls them.
KINDS = {"decision": "Beslut", "todo": "Att göra", "changeOrder": "ÄTA", "deviation": "Avvikelse",
         "question": "Fråga", "risk": "Risk", "note": "Notering"}
CLOSED = ("decision", "note")  # said and done at the meeting: never on a later agenda
WEEKDAYS = ("måndag", "tisdag", "onsdag", "torsdag", "fredag", "lördag", "söndag")
QUOTE = (3, 15)  # the words and letters a quote needs: a shorter one is in any meeting somewhere
ALIKE = 0.8  # the share of a quote's letters a line must have, in the quote's order
RUN = 5  # in runs of at least this many: shorter runs match by chance
PART = 6000  # the letters of transcript the local model reads at a time: about seven minutes of talk
LIMIT = 4096  # the tokens its answer to a part may take: thirty points and more
LEAST = 8  # a part of this few lines is not halved again when its answer does not finish
AMOUNT = re.compile(r"(?<![\w.,])(?:\d{1,3}(?:[  .]\d{3})+|\d+)(?:,\d+)?\s*(?:kr|kronor|tkr|mkr|sek|tusen|miljoner|miljarder)\b", re.I)

RULES = """Så här gör du:
- Gå igenom dagordningens rubriker i tur och ordning och ta med det som sägs under var och en. Även ett läge eller en upplysning är en punkt: hur tidplanen ligger till, att föregående protokoll är justerat, när nästa möte hålls.
- Ta bara med det som sägs i utskriften. Lägg inte till något och gissa inte.
- En punkt är en sak, skriven som en eller två korta, sakliga meningar på svenska. Belopp skrivs med siffror och enhet, som 86 500 kr.

Fälten i en punkt:
- "heading": numret på rubriken där punkten hör hemma.
- "kind": ett av följande.
  "decision": ett beslut som fattas på mötet.
  "todo": något som någon ska göra.
  "changeOrder": en ÄTA, alltså ett ändrat, tillkommande eller avgående arbete som påverkar pris eller tid.
  "deviation": en avvikelse från handlingarna, till exempel att byta en föreskriven produkt mot en annan, eller en begäran om det.
  "question": en fråga som behöver svar från någon.
  "risk": något som kan gå fel.
  "note": ett läge eller en upplysning.
- "role": den Roll som ska göra det eller svara, skriven precis som i listan över roller. Den som talar är inte alltid den som ansvarar. null om det inte framgår. Aldrig ett personnamn.
- "due": datumet som ÅÅÅÅ-MM-DD om en dag eller ett datum sägs, annars null.
- "open": true om något återstår att göra, besvara eller besluta efter mötet, annars false.
- "time": tidsstämpeln på raden där det sägs.
- "quote": fem till femton ord i följd, ordagrant ur den raden, så att stället går att hitta. Ändra inga ord i citatet.
- Skriv varje sak en gång. Upprepa inte en punkt.

Öppna punkter från tidigare möten:
- När mötet talar om just den sak som en öppen punkt gäller skriver du en post i "carried" i stället för en ny punkt. "no" är punktens nummer. "text" är det som sägs om den på det här mötet, inte punktens gamla text. "open" är false om den är klar eller utgår, annars true. "due" är ett nytt datum om ett sägs.
- En öppen punkt som inte nämns tar du inte med. Det som står i "carried" upprepas inte i "points".

Svara med ett JSON-objekt och inget annat, utan indrag och tomma rader, i den här formen:
{"carried": [{"no": "<punktens nummer>", "text": "…", "role": null, "due": null, "open": true, "time": "<tid>", "quote": "…"}],
 "points": [{"heading": <rubrikens nummer>, "kind": "<typ>", "text": "…", "role": null, "due": null, "open": false, "time": "<tid>", "quote": "…"}]}
"""


def order(no: str) -> tuple:
    """A point's number as it sorts: 3.4.2 before 3.4.10 before 5.1.1."""
    return tuple(int(x) for x in no.split("."))


def load(d: Path) -> dict | None:
    """The meeting's protocol, None when it has none."""
    p = Path(d) / FILE
    return read_json(p, "no", "points") if p.exists() else None


def unchecked(x: dict) -> list[dict]:
    """The point's checks no person has confirmed."""
    return [c for c in x.get("checks", []) if not c.get("confirmed")]


def corrections(p: dict) -> int:
    """How much of the protocol a person has set right (correct.py): the points changed, added, removed or with a check
    confirmed, and who was added as there. All of it is lost when a model writes the protocol again."""
    pts = p.get("points", [])
    return (sum("edited" in x or "added" in x or len(unchecked(x)) < len(x.get("checks", [])) for x in pts)
            + len(p.get("removed", [])) + sum("added" in a for a in p.get("attendees", [])))


def later(area: dict, s: dict, n: int) -> int | None:
    """The first meeting after number `n` that has a protocol: it builds on the ones before it, so they stay as they are."""
    return next((k for k, x in series.meetings(area, s) if k > n and (x / FILE).exists()), None)


def open_points(area: dict, s: dict, before: int) -> list[dict]:
    """The points no meeting before number `before` has closed, as the last meeting that had them left them, by number.
    A protocol that can't be read stops it: a point must not fall off the agenda unseen."""
    state = {}
    for no, d in series.meetings(area, s):
        p = load(d) if no < before else None
        for x in (p or {}).get("points", []):
            if x.get("open"):
                state[x["no"]] = {k: x.get(k) for k in ("no", "heading", "kind", "text", "role", "due")}
            else:
                state.pop(x["no"], None)
    return sorted(state.values(), key=lambda x: order(x["no"]))


def lines(m: dict) -> list[dict]:
    """The transcript's lines as the model reads them; an ignored speaker's are left out."""
    names = {s["id"]: s["name"] for s in m["speakers"]}
    return [{"id": g["id"], "at": g["start"], "who": names[g["speaker"]], "text": g["text"]}
            for g in m["segments"] if names[g["speaker"]] != meeting.IGNORED]


def seconds(stamp) -> int | None:
    """`17:42`, `1:02:03` or `[17:42]` in seconds; None for anything else."""
    hit = re.fullmatch(r"\[?(?:(\d+):)?(\d{1,3}):(\d\d)\]?", stamp.strip()) if isinstance(stamp, str) else None
    return int(hit[1] or 0) * 3600 + int(hit[2]) * 60 + int(hit[3]) if hit else None


def locate(ls: list[dict], stamp, quote) -> dict | None:
    """The line a point's quote is in, the one nearest the time the model gave: the model's time alone proves nothing.
    A quote that runs on into the next line belongs to the first. None when the quote is too short or nowhere."""
    q, t = key(str(quote or "")), seconds(stamp)
    if len(str(quote or "").split()) < QUOTE[0] or len(q) < QUOTE[1]:
        return None
    texts = [key(x["text"]) for x in ls]
    hits = [x for x, a in zip(ls, texts) if _has(a, q)] or [x for x, a, b in zip(ls, texts, texts[1:]) if _has(a + b, q)]
    if not hits:
        return None
    return min(hits, key=lambda x: abs(x["at"] - t)) if t is not None else hits[0]


def _has(text: str, q: str) -> bool:
    """`text` has the quote `q`, both as letters and digits only (86 500 is 86.500): ALIKE of the quote's, in its order,
    in runs of RUN or more. A word the model respelled does not lose the place; other words in another order do."""
    blocks = difflib.SequenceMatcher(None, q, text, autojunk=False).get_matching_blocks()
    return sum(b.size for b in blocks if b.size >= RUN) >= ALIKE * len(q)


def roles(area: dict) -> list[str]:
    """The project's roles, once each. Stommen's own list when the Projekt is Stommen's (stommen.py), where a Roll can
    be vacant; else the roles the project's people have, in their order."""
    if "roles" in area:
        return list(dict.fromkeys(r["name"] for r in area["roles"]))
    return list(dict.fromkeys(x["role"] for x in area.get("people", []) if x.get("role")))


def held(area: dict) -> dict:
    """Each person's Roll in the project, by person. Someone who holds several of Stommen's has them on one line."""
    if "roles" not in area:
        return {x["person"]: x["role"] for x in area.get("people", []) if x.get("role")}
    out = {}
    for r in area["roles"]:
        if r.get("holder"):
            out.setdefault(r["holder"], []).append(r["name"])
    return {p: ", ".join(dict.fromkeys(names)) for p, names in out.items()}


def attendees(m: dict, area: dict, ps: list[dict]) -> list[dict]:
    """Who spoke: a named person with their Roll in the project, anyone else under the name the meeting has."""
    said, names = {g["speaker"] for g in m["segments"]}, {p["id"]: p["name"] for p in ps}
    role = held(area)
    out = []
    for sp in m["speakers"]:
        if sp["id"] not in said or sp["name"] == meeting.IGNORED:
            continue
        pid = sp.get("person") if sp.get("person") in names else None
        e = {"name": names[pid] if pid else sp["name"]} | ({"role": role[pid]} if pid and role.get(pid) else {})
        if e not in out:
            out.append(e)
    return out


def _text(v) -> str:
    return " ".join(v.split()) if isinstance(v, str) else ""


def _role(given, known: dict) -> tuple[str | None, list[dict]]:
    """The Roll the model named, as the project spells it. One the project lacks is a check for a person, never a guess."""
    g = _text(given)
    if not g or key(g) in known:
        return known.get(key(g)), []
    return None, [{"code": "role", "said": g}]


def _due(given) -> str | None:
    try:
        return date.fromisoformat(given).isoformat() if isinstance(given, str) else None
    except ValueError:
        return None


def _checks(text: str, line: dict) -> list[dict]:
    """An amount in a point is read by a person against what the recording has, every time."""
    return [{"code": "amount", "value": " ".join(a.group(0).split()), "said": line["text"]} for a in AMOUNT.finditer(text)]


def _dropped(reason: str, text: str, x: dict) -> dict:
    """What the model proposed and the protocol does not show, with the source it gave, for a person who wonders why."""
    return {"reason": reason, "text": text, "time": _text(x.get("time")) or None, "quote": _text(x.get("quote")) or None}


def build(m: dict, area: dict, s: dict, no: int, answer: dict, prior: list[dict], ps: list[dict], model: str | None = None,
          skip: list[int] = ()) -> dict:
    """The protocol of meeting `no` from the model's `answer` and the points earlier meetings left open (`prior`),
    under the headings its agenda took up (`skip`: those it left out)."""
    on = series.taken(s, list(skip), prior)
    ls, heads, known, dropped = lines(m), {h["no"]: h for h in on}, {key(r): r for r in roles(area)}, []
    new, seen = [], set()
    for x in answer.get("points") or []:
        text = _text(x.get("text")) if isinstance(x, dict) else ""
        if not text:
            continue
        h = x.get("heading")
        if isinstance(h, bool) or h not in heads or heads[h].get("fill"):
            dropped.append(_dropped("heading", text, x))
            continue
        line = locate(ls, x.get("time"), x.get("quote"))
        if not line:
            dropped.append(_dropped("no-source", text, x))
            continue
        kind = x.get("kind") if x.get("kind") in KINDS else "note"
        if (same := (h, kind, line["id"], key(text))) in seen:  # a model that says a thing twice has said it once
            continue
        seen.add(same)
        # A risk is not closed by the words that raise it. Only what stays open has someone to do it and a day.
        still = kind == "risk" or kind not in CLOSED and x.get("open") is not False
        role, checks = _role(x.get("role"), known) if still else (None, [])
        new.append({"heading": h, "kind": kind, "text": text, "role": role, "due": _due(x.get("due")) if still else None,
                    "open": still, "at": line["at"], "line": line["id"],
                    "quote": _text(x.get("quote")), "checks": checks + _checks(text, line)})
    count = {}
    for x in sorted(new, key=lambda x: (x["heading"], x["at"])):
        count[x["heading"]] = count.get(x["heading"], 0) + 1
        x["no"] = f"{no}.{x['heading']}.{count[x['heading']]}"

    by, raised = {p["no"]: p for p in prior}, {}
    for x in answer.get("carried") or []:
        if not isinstance(x, dict):
            continue
        text = _text(x.get("text"))
        if x.get("no") not in by:
            dropped.append(_dropped("unknown-point", text, x) | {"no": x.get("no")})
            continue
        line = locate(ls, x.get("time"), x.get("quote"))
        if not line or not text:
            # A model lists a point that was not taken up, with nothing new and no source the transcript has: that is
            # no proposal. One that closes the point or says something about it is, and a person may wonder where it went.
            if x.get("open") is False or text and key(text) != key(by[x["no"]]["text"]):
                dropped.append(_dropped("no-source", text, x) | {"no": x["no"]})
            continue
        if x["no"] not in raised or line["at"] > raised[x["no"]][2]["at"]:  # taken up twice: what is said last stands
            raised[x["no"]] = (x, text, line)
    carried = []
    for p in prior:
        base = {k: p.get(k) for k in ("no", "heading", "kind", "text", "role", "due")} | {"since": order(p["no"])[0]}
        if p["no"] not in raised:  # not taken up, or nothing said that the transcript has: it stays as it was
            carried.append(base | {"open": True, "raised": False, "follow": None, "said": None, "at": None, "line": None,
                                   "quote": None, "checks": []})
            continue
        x, text, line = raised[p["no"]]
        role, checks = _role(x.get("role"), known)
        # `follow` is what the meeting says about the point. A model that only repeats the point says nothing: the line itself
        # is shown, and the point stays open. Read in parts, each part is one more chance to tie it to a line about something else.
        same = key(text) == key(p["text"])
        carried.append(base | {"role": role or p.get("role"), "due": _due(x.get("due")) or p.get("due"),
                               "open": same or x.get("open") is not False, "raised": True,
                               "follow": None if same else text, "said": line["text"], "at": line["at"],
                               "line": line["id"], "quote": _text(x.get("quote")), "checks": checks + _checks(text, line)})
    return {"schema": SCHEMA, "series": s["id"], "name": s["name"], "no": no, "status": "draft", "model": model,
            "written_at": meeting.now(), "headings": [{k: v for k, v in h.items() if k != "aside"} for h in on], "attendees": attendees(m, area, ps),
            "points": sorted(carried + new, key=lambda x: (x["heading"], order(x["no"]))), "dropped": dropped} \
        | ({"unread": unread} if (unread := [x for x in answer.get("unread") or [] if isinstance(x, (int, float))]) else {})


def _sentence(t: str) -> str:
    return t if t[-1:] in ".!?" else t + "."


def _point(x: dict, name: str) -> list[str]:
    who = (f" Ansvarig: {x['role']}." if x.get("role") else "") + (f" Senast {x['due']}." if x.get("due") else "")
    at = f" [{meeting.clock(x['at'])}]" if x.get("at") is not None else ""
    if "since" in x:
        state = "kvarstår" if x["open"] else "avslutad"
        out = [f"- **{x['no']}** {KINDS[x['kind']]}, {state} från {name} {x['since']}. {_sentence(x['text'])}{who}",
               "  - Togs inte upp på mötet." if not x["raised"] else
               f"  - På mötet: {_sentence(x['follow'])}{at}" if x["follow"] else f"  - På mötet sägs: ”{x['said']}”{at}"]
    else:
        out = [f"- **{x['no']}** {KINDS[x['kind']]}. {_sentence(x['text'])}{who}{at}"]
    for c in unchecked(x):
        if c["code"] == "amount":
            out.append(f"  - Kontrollera beloppet {c['value']}. I inspelningen sägs: ”{c['said']}”")
        elif c["code"] == "role":
            out.append(f"  - Rollen ”{c['said']}” finns inte i projektet. Välj Roll.")
    return out


def render(p: dict, m: dict, project: str) -> str:
    """protocol.md: every heading in order, the points under theirs, each with the time it is said."""
    name = p["name"].lower()
    day = datetime.fromisoformat(m["recorded_at"])
    out = [f"# Protokoll, {name} {p['no']}", "",
           f"{project}. {day:%Y-%m-%d}, {max(1, round(m['duration'] / 60))} minuter."
           + (" Utkast, inte justerat." if p["status"] == "draft" else ""), ""]
    for h in p["headings"]:
        out += [f"## {h['no']}. {h['name']}", ""]
        if h.get("fill") == "attendees":
            out += [f"- {a['name']}" + (f", {a['role']}" if a.get("role") else "") for a in p["attendees"]] or ["Ingen talare i inspelningen."]
        else:
            out += [row for x in p["points"] if x["heading"] == h["no"] for row in _point(x, name)] or ["Inget noterat."]
        out.append("")
    return "\n".join(out).rstrip() + "\n"


def prepare(d: Path, sid: str, no: int | None) -> tuple:
    """What a protocol is written from: the meeting, its project, the series, the meeting's number there (its own
    when filed, else `no` or the next), the points left open before it, and the people."""
    m = meeting.load(d)
    if m.get("status") in ("processing", "failed"):
        raise ValueError("the meeting has no transcript")
    area = areas.get(areas.load(), m["area"])
    s = series.get(series.load(area), sid)
    n = no if no is not None else series.filed(area, s, d) or series.next_no(s)
    return m, area, s, n, open_points(area, s, n), people.load()


def _marks(d: Path) -> dict:
    """What was pressed while recording: {"headings": [{"no", "at"}], "marks": [{"kind", "at"}]}. A help, never needed."""
    try:
        obj = json.loads((d / MARKS).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return obj if isinstance(obj, dict) else {}


def schema(on: list[dict], area: dict, prior: list[dict]) -> dict:
    """The answer's JSON schema, for a model that can be held to one: then a heading, a kind, a Roll and an open point's
    number can only be ones there are. `build` checks the same things for a model that cannot."""
    text, maybe = {"type": "string"}, lambda t: {"anyOf": [t, {"type": "null"}]}
    own = {"text": text, "role": maybe({"type": "string", "enum": roles(area)}) if roles(area) else {"type": "null"},
           "due": maybe({"type": "string", "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$"}), "open": {"type": "boolean"},
           "time": text, "quote": text}

    def item(first: dict) -> dict:
        return {"type": "object", "properties": first | own, "required": [*first, *own], "additionalProperties": False}

    point = item({"heading": {"type": "integer", "enum": [h["no"] for h in on if not h.get("fill")]},
                  "kind": {"type": "string", "enum": list(KINDS)}})
    carried = {"type": "array", "items": item({"no": {"type": "string", "enum": [p["no"] for p in prior]}})} if prior \
        else {"type": "array", "maxItems": 0}
    return {"type": "object", "properties": {"carried": carried, "points": {"type": "array", "items": point}},
            "required": ["carried", "points"], "additionalProperties": False}


END = "\nSvara nu med JSON-objektet.\n"


def _frame(d: Path, sid: str, no: int | None = None) -> tuple:
    """What a model is asked: the meeting's number, the prompt up to the transcript, the transcript's lines with the
    time each starts, and the answer's schema."""
    d = Path(d).expanduser()
    m, area, s, n, prior, ps = prepare(d, sid, no)
    day = datetime.fromisoformat(m["recorded_at"])
    plan = series.kept(d, sid)
    on, items = series.taken(s, plan["skip"], prior), plan["items"]
    heads = {h["no"]: h for h in on}
    agenda = [row for h in on for row in [
        f"{h['no']}. {h['name']}" + (" (fylls i av programmet, skriv inga punkter här)" if h.get("fill")
                                     else f": {h['hint']}" if h.get("hint") else ""),
        *(f"   - Planerad punkt: {x['text']}" for x in items if x["heading"] == h["no"])]]
    still = [f"- {p['no']} (rubrik {p['heading']}, {KINDS[p['kind']]}"
             + (f", ansvarig {p['role']}" if p.get("role") else "") + (f", senast {p['due']}" if p.get("due") else "")
             + f"): {p['text']}" for p in prior]
    who = [f"- {a['name']}" + (f", {a['role']}" if a.get("role") else "") for a in attendees(m, area, ps)]
    pressed = sorted([(x["at"], f"(Här trycktes rubrik {x['no']}. {heads[x['no']]['name']})") for x in _marks(d).get("headings", [])
                      if isinstance(x, dict) and x.get("no") in heads and isinstance(x.get("at"), (int, float))]
                     + [(x["at"], f"(Här sattes märket {KINDS[x['kind']]})") for x in _marks(d).get("marks", [])
                        if isinstance(x, dict) and x.get("kind") in KINDS and isinstance(x.get("at"), (int, float))])
    body = []
    for x in lines(m):
        while pressed and pressed[0][0] <= x["at"]:
            body.append((x["at"], pressed.pop(0)[1] + "\n"))
        body.append((x["at"], f"[{meeting.clock(x['at'])}] {x['who']}: {x['text']}\n"))
    head = "\n".join([
        f"Du skriver protokollet för {s['name'].lower()} {n} i projektet {areas.name(area)}. "
        f"Mötet hölls {WEEKDAYS[day.weekday()]} {day:%Y-%m-%d}.", "",
        "Dagordningens rubriker:" if not items else
        "Dagordningens rubriker. Det som sägs om en planerad punkt skrivs som en punkt under dess rubrik:", *agenda, "",
        "Roller i projektet: " + (", ".join(roles(area)) or "inga angivna"), "",
        "Närvarande:", *(who or ["- okänt"]), "",
        "Öppna punkter från tidigare möten:", *(still or ["- inga"]), "",
        RULES])
    return n, head, body, schema(on, area, prior), heads, lines(m)


def request(d: Path, sid: str, no: int | None = None) -> dict:
    """What a model is asked for the meeting's protocol, the local one or any other: {"no", "prompt", "schema"}."""
    n, head, body, sch, _, _ = _frame(d, sid, no)
    return {"no": n, "prompt": head + "\nUtskrift:\n" + "".join(t for _, t in body) + END, "schema": sch}


def _parts(body: list[tuple], size: int) -> list[list[tuple]]:
    """The transcript's lines in consecutive runs of about `size` letters, as even as they go."""
    total = sum(len(t) for _, t in body)
    k, done, out = max(1, -(-total // size)), 0, [[]]
    for x in body:
        if out[-1] and done >= len(out) * total / k:
            out.append([])
        out[-1].append(x)
        done += len(x[1])
    return out


def salvage(text: str) -> dict:
    """The whole points in an answer that was cut off: {"points", "carried"}."""
    out, dec, i = {"points": [], "carried": []}, json.JSONDecoder(), text.find("{") + 1
    while (i := text.find("{", i)) >= 0:
        try:
            x, j = dec.raw_decode(text, i)
        except json.JSONDecodeError:
            i += 1
            continue
        if isinstance(x, dict) and "quote" in x:
            out["carried" if "no" in x else "points"].append(x)
        i = j
    return out


def write(d: Path, sid: str, ask, no: int | None = None, progress=None) -> str:
    """The local model's answer for the meeting, as `answer` takes it. `ask(prompt, schema, limit)` is the model
    (models.py, `session`). A transcript over PART is read a part at a time, each told where the one before it ended,
    and the answers are put together here. An answer that does not finish keeps its whole points, and the lines after
    the last of them are read next; one with no point to go on from is read as two halves. A few lines that still do
    not finish are left, and the protocol's `unread` has the time where they start, for a person to read them there.
    `progress(fraction)` after each part."""
    _, head, body, sch, heads, ls = _frame(d, sid, no)
    todo, total = _parts(body, PART), max(1, sum(len(t) for _, t in body))
    split, read_so_far, last = len(todo) > 1, 0, None
    found = {"points": [], "carried": [], "unread": []}
    while todo:
        part = todo.pop(0)
        where = "" if not split else "Mötet läses i delar. Det här är början av utskriften.\n" if not read_so_far else \
            ("Mötet läses i delar. Det här är en del ur utskriften, inte början."
             + (f" Delen före slutade under rubrik {last}. {heads[last]['name']}." if last in heads else "") + "\n")
        try:
            got = read(ask(head + "\n" + where + "Utskrift:\n" + "".join(t for _, t in part) + END, sch, LIMIT if split else None))
        except Unfinished as e:
            got, split = salvage(e.text), True
            mine = [x for x in ls if part[0][0] <= x["at"] <= part[-1][0]]
            hits = [hit["at"] for x in got["points"] + got["carried"] if (hit := locate(mine, x.get("time"), x.get("quote")))]
            rest = [x for x in part if x[0] > max(hits)] if hits else part
            if len(rest) < len(part):  # it got somewhere: on from the last thing it wrote down
                todo[:0], part = [rest] if rest else [], part[:len(part) - len(rest)]
            elif len(part) > LEAST:
                todo[:0] = [part[:len(part) // 2], part[len(part) // 2:]]
                continue
            else:
                found["unread"].append(part[0][0])
        for k in ("points", "carried"):
            found[k] += [x for x in got.get(k) or [] if isinstance(x, dict)]
        last = next((x["heading"] for x in reversed(got.get("points") or []) if isinstance(x, dict) and x.get("heading") in heads), last)
        read_so_far += sum(len(t) for _, t in part)
        if progress:
            progress(min(1.0, read_so_far / total))
    return json.dumps(found, ensure_ascii=False) + "\n"


def read(text: str) -> dict:
    """The model's answer as {"points", "carried"}; ValueError when it is not that."""
    i, j = text.find("{"), text.rfind("}")
    try:
        obj = json.loads(text[i:j + 1]) if 0 <= i < j else None
    except json.JSONDecodeError as e:
        raise ValueError(f"the model's answer is not JSON: {e}") from None
    if not isinstance(obj, dict) or not all(isinstance(obj.get(k, []), list) for k in ("points", "carried")):
        raise ValueError("the model's answer has no points")
    return obj


def answer(d: Path, sid: str, text: str, no: int | None = None, model: str | None = None, discard: bool = False) -> dict:
    """The model's answer becomes the meeting's protocol, and the meeting takes its number in the series. A protocol
    a later meeting builds on is not written again: its points' numbers are on that meeting's agenda. Nor is one a
    person has corrected, unless `discard` says the corrections may go."""
    d, found = Path(d).expanduser(), read(text)
    with knowledge.locked(knowledge.folder()):
        m, area, s, n, prior, ps = prepare(d, sid, no)
        if n < 1:
            raise ArgError(f"bad meeting number: {n}")
        if (k := later(area, s, n)) is not None:
            raise ArgError(f"{s['name']} {k} builds on this protocol")
        if ((load(d) or {}).get("stommen") or {}).get("confirmed"):
            raise ArgError("the protocol is justerat in Stommen: a change is a new version asked for there")
        if not discard and (had := corrections(load(d) or {})):
            raise ArgError(f"the protocol has {had} corrections by a person: --discard writes over them")
        n = series.file(area, sid, d, n)
        p = build(m, area, s, n, found, prior, ps, model, series.kept(d, sid)["skip"])
        if was := (load(d) or {}).get("stommen"):  # written again, it is still the protocol Stommen was sent a version of
            p["stommen"] = was
        atomic_write(d / FILE, json.dumps(p, ensure_ascii=False, indent=1) + "\n")
        atomic_write(d / TEXT, render(p, m, areas.name(area)))
    pts = p["points"]
    return {"dir": str(d), "series": sid, "no": n, "points": sum("since" not in x for x in pts),
            "carried": sum("since" in x for x in pts), "open": sum(x["open"] for x in pts),
            "checks": sum(len(x["checks"]) for x in pts), "dropped": p["dropped"]}
