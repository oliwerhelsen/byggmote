import pytest

from byggmote import ArgError, areas, knowledge, series


def test_a_new_series_gets_the_byggmote_headings_numbered_from_one(project):
    aid, sid = project
    s = series.get(series.load(areas.get(areas.load(), aid)), sid)
    assert [h["no"] for h in s["headings"]] == list(range(1, 12))
    assert s["headings"][3]["name"] == "Ekonomi"
    assert s["headings"][0]["fill"] == "attendees"


def test_the_first_series_teaches_the_project_construction_terms(project):
    aid, _ = project
    assert "ÄTA = äta" in areas.get(areas.load(), aid)["vocabulary"]


def test_a_second_series_with_the_same_name_gets_its_own_id(project):
    aid, sid = project
    assert series.start(aid, {"name": "Byggmöte"})["id"] == f"{sid}-2"


def test_a_heading_is_renamed_under_its_number(project):
    aid, sid = project
    h = series.heading(aid, sid, {"no": 4, "name": "Ekonomi och ÄTA"})
    assert h == {"no": 4, "name": "Ekonomi och ÄTA", "hint": "ÄTA, betalningsplan, mängdreglering"}
    assert series.heading(aid, sid, {"no": 1, "name": "Deltagare"})["fill"] == "attendees"


def test_a_new_heading_goes_last(project):
    aid, sid = project
    assert series.heading(aid, sid, {"name": "Samordning installationer", "hint": "El, rör, vent"})["no"] == 12


def test_a_heading_that_is_not_there_cannot_be_renamed(project):
    aid, sid = project
    with pytest.raises(ArgError):
        series.heading(aid, sid, {"no": 40, "name": "Ekonomi"})


def test_a_meeting_takes_the_next_number_and_keeps_it(project, held):
    aid, sid = project
    area = areas.get(areas.load(), aid)
    first, second = held("Byggmöte 1", [(0, "Maria Lindqvist", "Välkomna.")]), held("Byggmöte 2", [(0, "Maria Lindqvist", "Välkomna.")])
    with knowledge.locked(knowledge.folder()):
        assert series.file(area, sid, first) == 1
        assert series.file(area, sid, second) == 2
        assert series.file(area, sid, first) == 1
        with pytest.raises(ArgError):
            series.file(area, sid, second, 1)


def test_a_heading_set_aside_keeps_its_number_and_is_left_out_of_the_agenda(project):
    aid, sid = project
    assert series.heading(aid, sid, {"no": 9, "aside": True}) == {
        "no": 9, "name": "Myndigheter", "hint": "Bygglov, startbesked, kontrollansvarig", "aside": True}
    a = series.agenda(aid, sid)
    assert 9 not in [h["no"] for h in a["headings"]]
    assert [h["no"] for h in a["aside"]] == [9]
    assert series.heading(aid, sid, {"name": "Samordning"})["no"] == 12  # a number is never given again
    assert series.heading(aid, sid, {"no": 9, "name": "Myndighetsfrågor"})["aside"] is True  # renamed, still aside


def test_a_heading_set_aside_is_brought_back_under_its_number(project):
    aid, sid = project
    series.heading(aid, sid, {"no": 9, "aside": True})
    assert "aside" not in series.heading(aid, sid, {"no": 9, "aside": False})
    a = series.agenda(aid, sid)
    assert [h["no"] for h in a["headings"]] == list(range(1, 12))
    assert a["aside"] == [] and a["left"] == []


def test_a_series_without_any_heading_for_points_is_refused(project):
    aid, sid = project
    for no in range(2, 11):
        series.heading(aid, sid, {"no": no, "aside": True})
    with pytest.raises(ArgError):
        series.heading(aid, sid, {"no": 11, "aside": True})


def test_the_next_meeting_leaves_out_a_heading_and_plans_items(project):
    aid, sid = project
    p = series.plan(aid, sid, {"skip": [9], "items": [{"heading": 4, "text": "  Pris på ÄTA 15 "}, {"heading": 4, "text": "Betalningsplan"}]})
    assert p == {"skip": [9], "items": [{"heading": 4, "text": "Pris på ÄTA 15"}, {"heading": 4, "text": "Betalningsplan"}]}
    a = series.agenda(aid, sid)
    assert [h["no"] for h in a["left"]] == [9]
    assert 9 not in [h["no"] for h in a["headings"]]
    assert a["headings"][3]["items"] == ["Pris på ÄTA 15", "Betalningsplan"]
    assert series.plan(aid, sid, {}) == {"skip": [], "items": []}
    assert "plan" not in series.get(series.load(areas.get(areas.load(), aid)), sid)


def test_a_heading_with_a_planned_item_is_not_set_aside(project):
    aid, sid = project
    series.plan(aid, sid, {"items": [{"heading": 3, "text": "Leverans av fönster"}]})
    with pytest.raises(ArgError, match="planned items: Leverans av fönster"):
        series.heading(aid, sid, {"no": 3, "aside": True})
    assert series.agenda(aid, sid)["headings"][2]["items"] == ["Leverans av fönster"]


def test_a_meeting_recorded_with_the_agenda_takes_it_and_the_next_meeting_is_planned(project, held):
    aid, sid = project
    shown = {"skip": [9], "items": [{"heading": 4, "text": "Pris på ÄTA 15"}]}
    series.plan(aid, sid, shown)
    d = held("Byggmöte 1", [(0, "Maria Lindqvist", "Välkomna.")])
    assert series.take(aid, sid, d, shown) == {"no": 1} | shown
    assert series.kept(d, sid) == shown
    a = series.agenda(aid, sid)
    assert a["no"] == 2 and a["left"] == [] and not any(h["items"] for h in a["headings"])
    # a plan changed while the meeting was recorded is for the meeting after: it stays
    series.plan(aid, sid, {"skip": [7]})
    series.take(aid, sid, held("Byggmöte 2", [(0, "Maria Lindqvist", "Välkomna.")]), shown)
    assert [h["no"] for h in series.agenda(aid, sid)["left"]] == [7]


@pytest.mark.parametrize("bad", [{"skip": [40]}, {"skip": [True]}, {"items": [{"heading": 1, "text": "Närvaro"}]},
                                 {"items": [{"heading": 9, "text": "Bygglov"}], "skip": [9]}, {"items": [{"heading": 4, "text": " "}]},
                                 {"skip": list(range(2, 12))}])
def test_a_plan_the_meeting_cannot_take_up_is_refused(project, bad):
    aid, sid = project
    with pytest.raises(ArgError):
        series.plan(aid, sid, bad)


def test_a_series_json_from_before_loads_as_it_was(project):
    aid, sid = project
    s = series.get(series.load(areas.get(areas.load(), aid)), sid)
    assert set(s) == {"id", "name", "headings", "meetings"}
    assert series.taken(s, series.planned(s)["skip"], []) == s["headings"]
