"""A project's meeting series and their agendas (dagordning).

A series is one kind of recurring meeting in a project: Byggmöte, Samordningsmöte. A point (punkt) is numbered
<meeting>.<heading>.<n> and follows along from meeting to meeting until one closes it, so a heading (rubrik) keeps its
number for good: it can be renamed and new ones go last, never moved or removed. A heading the project does not use is
set aside (`aside`): it keeps its number and is left out of the agendas to come, until it is brought back. The coming
meeting's agenda can leave out a heading and plan items under one (`plan`). A meeting recorded with the agenda keeps
the one its window showed in its own folder (`take`), and its protocol is written against that. A heading with open
points is never left out: a point must not fall off the agenda unseen.
`series.json` in the project's folder has the series; the points are in each meeting's protocol.json (protocol.py)."""
import json
from pathlib import Path

from . import ArgError, areas, atomic_write, knowledge, read_json
from .people import slug

FILE = "series.json"
AGENDA = "agenda.json"  # in a meeting's folder: the agenda it was recorded with
# A byggmöte's headings when none are given. `fill`: what the engine writes under the heading itself, where the language
# model writes no points.
BYGGMOTE = [
    {"name": "Närvarande", "hint": "Fylls i från inspelningen", "fill": "attendees"},
    {"name": "Föregående protokoll", "hint": "Justering och det som kvarstår"},
    {"name": "Tidplan", "hint": "Tidsläge, avvikelser mot tidplanen, leveranser"},
    {"name": "Ekonomi", "hint": "ÄTA, betalningsplan, mängdreglering"},
    {"name": "Handlingar", "hint": "Ritningar, revideringar, handlingar som saknas"},
    {"name": "Arbetsmiljö", "hint": "BAS-U, skyddsronder, tillbud"},
    {"name": "Kvalitet och miljö", "hint": "Egenkontroller, fukt, avfall"},
    {"name": "Hinder och störningar", "hint": "Det som försenar eller stör arbetet"},
    {"name": "Myndigheter", "hint": "Bygglov, startbesked, kontrollansvarig"},
    {"name": "Övriga frågor", "hint": "Det som inte hör hemma under en annan rubrik"},
    {"name": "Nästa möte", "hint": "Tid och plats"},
]
# Construction terms speech recognition writes as ordinary words: into the project's vocabulary with its first series.
VOCABULARY = [("ÄTA", ["äta"]), ("BAS-U", ["bas u", "basu"]), ("BAS-P", ["bas p", "basp"]),
              ("AB 04", ["ab noll fyra"]), ("ABT 06", ["abt noll sex"])]
FILLS = ("attendees",)


def path(area: dict) -> Path:
    return areas.transcripts(area) / FILE


def load(area: dict) -> dict:
    p = path(area)
    return read_json(p, "series") if p.exists() else {"series": []}


def _save(area: dict, data: dict):
    path(area).parent.mkdir(parents=True, exist_ok=True)
    atomic_write(path(area), json.dumps(data, ensure_ascii=False, indent=2) + "\n")


def get(data: dict, sid: str) -> dict:
    s = next((s for s in data["series"] if s["id"] == sid), None)
    if not s:
        raise ArgError(f"unknown series: {sid}")
    return s


def _heading(x, no: int) -> dict:
    """A heading from {"name", "hint", "fill"}, checked, with its number."""
    if not isinstance(x, dict) or set(x) - {"name", "hint", "fill"} or not isinstance(x.get("name"), str) \
            or not isinstance(x.get("hint") or "", str):
        raise ArgError("headings: expected [{\"name\": TEXT, \"hint\": TEXT}]")
    name = " ".join(x["name"].split())
    if not name:
        raise ArgError("headings: missing name")
    if x.get("fill") not in (None, *FILLS):
        raise ArgError(f"headings: unknown fill: {x['fill']}")
    h = {"no": no, "name": name}
    if (x.get("hint") or "").strip():
        h["hint"] = x["hint"].strip()
    if x.get("fill"):
        h["fill"] = x["fill"]
    return h


def start(area_id: str, given) -> dict:
    """A new series in the project from {"name", "headings"}; without headings, a byggmöte's. The project's vocabulary
    gets the construction terms it lacks."""
    from . import terms
    f = areas.fields(given, {"name": str, "headings": list}, ("name",))
    if "headings" in f and not f["headings"]:
        raise ArgError("headings: expected at least one")
    with knowledge.locked(knowledge.folder()):
        cfg = areas.load()
        area = areas.get_known(cfg, area_id)
        data = load(area)
        name = " ".join(f["name"].split())
        stem, n, taken = slug(name, "series"), 2, {s["id"] for s in data["series"]}
        sid = stem
        while sid in taken:
            sid, n = f"{stem}-{n}", n + 1
        s = {"id": sid, "name": name, "headings": [_heading(x, i) for i, x in enumerate(f.get("headings") or BYGGMOTE, 1)],
             "meetings": []}
        data["series"].append(s)
        _save(area, data)
        had = list(area.get("vocabulary") or [])
        for term, heard in VOCABULARY:
            terms._put(area, term, heard)
        if area.get("vocabulary") != had:
            areas.save(cfg)
    return s


def heading(area_id: str, sid: str, given) -> dict:
    """{"no", "name", "hint"} renames heading `no`; without `no`, a new heading with the next number. {"no", "aside"}
    sets it aside from the next meeting on, or brings it back. Nothing else: a point's number names its heading."""
    allowed = {"no": int, "name": str, "hint": (str, type(None)), "aside": bool}
    f = areas.fields(given, allowed)
    if isinstance(f.get("no"), bool):
        raise ArgError("wrong type for no")
    if "no" not in f or "name" in f:
        areas.fields(f, allowed, ("name",))
    if "aside" in f and "no" not in f:
        raise ArgError("aside: a new heading is not set aside")
    with knowledge.locked(knowledge.folder()):
        area = areas.get_known(areas.load(), area_id)
        data = load(area)
        s = get(data, sid)
        if "no" in f:
            h = next((h for h in s["headings"] if h["no"] == f["no"]), None)
            if not h:
                raise ArgError(f"no heading {f['no']}")
            if f.get("aside") and not h.get("aside"):
                _free(area, s, h["no"])
                if mine := [x["text"] for x in planned(s)["items"] if x["heading"] == h["no"]]:
                    raise ArgError(f"heading {h['no']} has planned items: {'; '.join(mine)}")
                if not [x for x in s["headings"] if x is not h and not x.get("aside") and not x.get("fill")]:
                    raise ArgError("the series needs a heading for points")
            new = _heading({"name": f.get("name", h["name"]), "hint": f["hint"] if "hint" in f else h.get("hint"),
                            "fill": h.get("fill")}, h["no"])
            if f.get("aside", h.get("aside")):
                new["aside"] = True
            h.clear()
            h.update(new)
        else:
            h = _heading({"name": f["name"], "hint": f.get("hint")}, max(h["no"] for h in s["headings"]) + 1)
            s["headings"].append(h)
        _save(area, data)
    return h


def _free(area: dict, s: dict, no: int):
    """Heading `no` can be left out of the next meeting: no point is open under it."""
    from . import protocol
    still = [p["no"] for p in protocol.open_points(area, s, next_no(s)) if p["heading"] == no]
    if still:
        raise ArgError(f"heading {no} has open points: {', '.join(still)}")


def _plan(area: dict, s: dict, given, free: bool = True) -> dict:
    """{"skip": [heading], "items": [{"heading", "text"}]}, checked against the series: a heading left out is one of
    its own, and with `free` has no open point; an item is under a heading the meeting takes up."""
    f = areas.fields(given, {"skip": list, "items": list})
    heads = {h["no"]: h for h in s["headings"] if not h.get("aside")}
    skip = []
    for x in f.get("skip") or []:
        if isinstance(x, bool) or x not in heads:
            raise ArgError(f"skip: no heading {x}")
        if x not in skip:
            if free:
                _free(area, s, x)
            skip.append(x)
    if not [h for k, h in heads.items() if k not in skip and not h.get("fill")]:
        raise ArgError("the meeting needs a heading for points")
    items = []
    for x in f.get("items") or []:
        if not isinstance(x, dict) or set(x) - {"heading", "text"} or not isinstance(x.get("text"), str):
            raise ArgError('items: expected [{"heading": N, "text": TEXT}]')
        h, text = x.get("heading"), " ".join(x["text"].split())
        if isinstance(h, bool) or h not in heads or heads[h].get("fill") or h in skip:
            raise ArgError(f"items: no heading for points: {h}")
        if not text:
            raise ArgError("items: missing text")
        items.append({"heading": h, "text": text})
    return {"skip": sorted(skip), "items": items}


def plan(area_id: str, sid: str, given) -> dict:
    """The coming meeting's own agenda from {"skip", "items"}: the headings it leaves out and the items planned under
    the others. It replaces the plan there was; an empty one removes it. A meeting recorded with the agenda takes it
    with it (`take`), so this is always the meeting not yet recorded."""
    with knowledge.locked(knowledge.folder()):
        area = areas.get_known(areas.load(), area_id)
        data = load(area)
        s = get(data, sid)
        p = _plan(area, s, given)
        s.pop("plan", None)
        if p["skip"] or p["items"]:
            s["plan"] = p
        _save(area, data)
    return p


def planned(s: dict) -> dict:
    """The coming meeting's plan: {"skip", "items"}, both empty when it has none."""
    return s.get("plan") or {"skip": [], "items": []}


def take(area_id: str, sid: str, d: Path, given) -> dict:
    """The meeting in `d` was recorded with the agenda {"skip", "items"} its window showed: it is filed as the series'
    next meeting, and that agenda is kept in its folder (AGENDA) for its protocol to be written against, whenever that
    is. The series' plan was that meeting's, so it goes, unless it was changed meanwhile for the meeting after."""
    with knowledge.locked(knowledge.folder()):
        area = areas.get_known(areas.load(), area_id)
        p = _plan(area, get(load(area), sid), given, free=False)
        no = file(area, sid, d)
        atomic_write(Path(d) / AGENDA, json.dumps({"series": sid, "no": no} | p, ensure_ascii=False, indent=1) + "\n")
        data = load(area)
        s = get(data, sid)
        if planned(s) == p and "plan" in s:
            del s["plan"]
            _save(area, data)
    return {"no": no} | p


def kept(d: Path, sid: str) -> dict:
    """The agenda the meeting in `d` was recorded with, {"skip", "items"}; both empty when it was recorded without one."""
    p = Path(d) / AGENDA
    try:
        obj = json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}
    except (OSError, ValueError):
        obj = {}
    if not isinstance(obj, dict) or obj.get("series") != sid:
        return {"skip": [], "items": []}
    return {"skip": [x for x in obj.get("skip") or [] if isinstance(x, int)],
            "items": [x for x in obj.get("items") or [] if isinstance(x, dict) and isinstance(x.get("heading"), int) and isinstance(x.get("text"), str)]}


def taken(s: dict, skip: list[int], still: list[dict]) -> list[dict]:
    """The headings a meeting takes up: the series' own but those set aside and those its agenda leaves out (`skip`).
    A heading with a point open under it (`still`) is always there."""
    under = {p["heading"] for p in still}
    return [h for h in s["headings"] if h["no"] in under or not h.get("aside") and h["no"] not in skip]


def meetings(area: dict, s: dict) -> list[tuple[int, Path]]:
    """The series' meetings as (number, folder), in order. A folder is named from the project's folder."""
    root = areas.transcripts(area)
    return sorted((x["no"], root / x["dir"] if not Path(x["dir"]).expanduser().is_absolute() else Path(x["dir"]).expanduser())
                  for x in s["meetings"])


def next_no(s: dict) -> int:
    return max((x["no"] for x in s["meetings"]), default=0) + 1


def file(area: dict, sid: str, d: Path, no: int | None = None) -> int:
    """The meeting in `d` is the series' meeting `no`, the next without one. A meeting already filed keeps its number.
    Under the knowledge base's lock."""
    data = load(area)
    s = get(data, sid)
    d, root = Path(d).expanduser().resolve(), areas.transcripts(area).resolve()
    name = d.name if d.parent == root else knowledge.tilde(d)
    have = next((x for x in s["meetings"] if x["dir"] == name), None)
    if have and no in (None, have["no"]):
        return have["no"]
    no = next_no(s) if no is None else no
    if no < 1:
        raise ArgError(f"bad meeting number: {no}")
    if any(x["no"] == no and x["dir"] != name for x in s["meetings"]):
        raise ArgError(f"{s['name']} {no} is another meeting")
    if have:
        have["no"] = no
    else:
        s["meetings"].append({"no": no, "dir": name})
    _save(area, data)
    return no


def filed(area: dict, s: dict, d: Path) -> int | None:
    """The number the meeting in `d` has in the series, None when it is not filed."""
    d = Path(d).expanduser().resolve()
    return next((no for no, x in meetings(area, s) if x.resolve() == d), None)


def agenda(area_id: str, sid: str) -> dict:
    """The next meeting's agenda: its number, the headings it takes up, and under each the points earlier meetings
    left open and the items planned for it. `left`: the headings this meeting leaves out; `aside`: those set aside."""
    from . import protocol
    area = areas.get_known(areas.load(), area_id)
    s = get(load(area), sid)
    no = next_no(s)
    still, p = protocol.open_points(area, s, no), planned(s)
    items, on = p["items"], taken(s, p["skip"], still)
    return {"series": s["id"], "name": s["name"], "no": no,
            "headings": [h | {"open": [p for p in still if p["heading"] == h["no"]],
                              "items": [x["text"] for x in items if x["heading"] == h["no"]]} for h in on],
            "left": [h for h in s["headings"] if h not in on and not h.get("aside")],
            "aside": [h for h in s["headings"] if h not in on and h.get("aside")]}
