from src import notify


def ev(i, kind, severity="notice", **details):
    return {"id": i, "kind": kind, "severity": severity, "entity_type": "launch", "entity_id": f"id{i}", "title": f"Falcon 9 | M{i}", "details": details, "source": "Launch Library 2"}


def test_time_change_message_has_old_new_and_shift():
    msg, buttons = notify.format_event(ev(1, "launch.time_changed", previous_time="2026-11-19T03:00:00Z", new_time="2026-11-18T03:14:00Z", moved_minutes=-1426, status="Go"))
    assert "LAUNCH TIME CHANGED" in msg
    assert "<b>Previous:</b> Thu 19 Nov 2026, 03:00 UTC · 08:30 IST" in msg
    assert "<b>Now:</b> Wed 18 Nov 2026, 03:14 UTC · 08:44 IST" in msg
    assert "23 h 46 min earlier" in msg
    assert "Source: Launch Library 2" in msg
    assert buttons == [("🚀 Open launch", "https://orbica.space/launches/id1")]


def test_values_are_html_escaped():
    msg, _ = notify.format_event({"id": 1, "kind": "launch.new", "title": "A <b> & B", "details": {}})
    assert "A &lt;b&gt; &amp; B" in msg


def test_burst_of_routine_events_becomes_one_digest_but_warnings_stay_alone():
    events = [ev(i, "launch.new", new_time="2026-12-01T00:00:00Z") for i in range(10)]
    events.append(ev(99, "launch.time_changed", severity="warning", previous_time="2026-12-01T00:00:00Z", new_time="2026-12-03T00:00:00Z", moved_minutes=2880))
    plan = notify.plan_messages(events)
    assert len(plan) == 2
    assert plan[0][0] == [99]
    assert sorted(plan[1][0]) == list(range(10))
    assert "10 changes" in plan[1][1][0]


def test_few_routine_events_are_sent_one_by_one():
    plan = notify.plan_messages([ev(1, "launch.new"), ev(2, "launch.status_changed", previous_status="TBD", new_status="Go")])
    assert [ids for ids, _ in plan] == [[1], [2]]
    assert "TBD" in plan[1][1][0] and "Go" in plan[1][1][0]


def test_push_message_lists_commits_and_areas():
    msg, _ = notify.format_event({"id": 1, "kind": "code.push", "severity": "info", "title": "push", "details": {"commits": ["abc1234 Fix sky"], "files_changed": 3, "areas": ["Web", "Database"], "tests": "passed"}})
    assert "PROJECT UPDATE" in msg and "abc1234 Fix sky" in msg and "Web, Database" in msg and "<b>Tests:</b> passed" in msg


def test_daily_digest_counts_and_examples():
    text = notify.build_digest(
        [{"name": "STARLINK-1", "purpose": "Communications"}, {"name": "EOS-09", "purpose": "Earth observation"}],
        [{"title": "Big news", "news_site": "NASA"}],
        [{"name": "Falcon 9 | X", "outcome": "success"}],
        [{"name": "Electron | Y", "launch_time": "2026-11-17T10:00:00Z"}],
        "Tue 17 Nov 2026",
    )
    assert "New satellites catalogued: 2" in text and "e.g. EOS-09" in text and "STARLINK-1" not in text.split("e.g.")[1]
    assert "New articles collected: 1" in text and "Big news (NASA)" in text
    assert "Falcon 9 | X: success" in text and "Electron | Y" in text
    msg, _ = notify.format_event({"id": 1, "kind": "digest.daily", "title": text, "details": {}})
    assert msg == text
