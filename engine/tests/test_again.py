"""Writing a protocol with the app watching, and transcribing a meeting again (once the right models are there)."""
import json
from contextlib import contextmanager

from byggmote import cli, meeting, models, protocol

from test_protocol import SAID, point, write


class Model:
    """A language model that answers at once, after saying it is ready as the real ones do."""

    def __init__(self, entry):
        pass

    def load(self):
        pass

    @contextmanager
    def session(self, ready=None):
        ready()
        yield lambda prompt, schema=None, limit=None: json.dumps({"points": [point()], "carried": []})


def test_the_protocol_says_where_the_model_is_then_what_it_wrote(project, held, capsys, monkeypatch):
    d = held("Byggmöte 3", SAID)
    monkeypatch.setattr(models, "REGISTRY", [{"id": "test", "type": "llm"}])
    monkeypatch.setattr(models, "downloaded", lambda e: True)
    monkeypatch.setattr(models, "adapter", Model)
    assert cli.main(["protocol", str(d), "--series", project[1], "--events"]) == 0
    lines = [json.loads(x) for x in capsys.readouterr().out.splitlines()]
    assert [x["event"] for x in lines] == ["step", "step", "progress", "done"]
    assert [x["step"] for x in lines[:2]] == ["load", "write"] and lines[2]["fraction"] == 1
    assert lines[3]["points"] == 1 and protocol.load(d)


def test_a_meeting_transcribed_again_keeps_its_transcript_when_that_fails(project, held, capsys):
    d = held("Byggmöte 3", SAID)
    before = (d / "meeting.json").read_text(encoding="utf-8")
    assert cli.main(["run", str(d / "missing.m4a"), "--into", str(d)]) == 1
    lines = [json.loads(x) for x in capsys.readouterr().out.splitlines()]
    assert lines[-1]["event"] == "error"
    assert (d / "meeting.json").read_text(encoding="utf-8") == before
    assert meeting.load(d)["status"] == "review"


def test_a_meeting_justerat_in_stommen_is_not_transcribed_again(project, held, capsys):
    d = held("Byggmöte 3", SAID)
    write(d, project[1], [point()])
    p = protocol.load(d) | {"stommen": {"confirmed": {"on": "2026-11-26", "method": "signed", "by": "Anders Holm"}}}
    (d / protocol.FILE).write_text(json.dumps(p), encoding="utf-8")
    assert cli.main(["run", str(d / "audio.m4a"), "--into", str(d)]) == 2
    assert "justerat" in json.loads(capsys.readouterr().out.splitlines()[-1])["message"]
