"""Skills on and off per bot, and who uses which connector (1 Jan 2027). Needs Hermes (the app module), so it runs on the PC."""
import pytest

from groove_hub import app, heic


@pytest.fixture
def home(tmp_path, monkeypatch):
    monkeypatch.setattr(app, "profile_home", lambda profile: tmp_path / profile)
    monkeypatch.setattr(app, "SHARED_SKILLS", tmp_path / "shared")
    monkeypatch.setattr(app, "mcp_needs_oauth", lambda *a: False)
    for path, name in (("coach/skills/productivity/docx", "docx"), ("coach/skills/plan-week", "plan-week"), ("shared/humanizer", "humanizer")):
        (tmp_path / path).mkdir(parents=True)
        (tmp_path / path / "SKILL.md").write_text(f"---\nname: {name}\ndescription: x\n---\n", encoding="utf-8")
    (tmp_path / "coach/skills/.bundled_manifest").write_text("docx:abc\n", encoding="utf-8")
    (tmp_path / "coach/config.yaml").write_text(
        "skills: {disabled: [docx]}\nplugins: {enabled: [gmail, ghost-browser], disabled: [camofox]}\n"
        "mcp_servers:\n  notes: {url: 'https://mcp.notes.example/x'}\n  lights: {command: python, enabled: false}\n  home: {url: 'http://192.168.1.4/mcp'}\n", encoding="utf-8")
    return tmp_path


def test_skills_say_where_they_come_from_and_whether_they_are_on(home):
    rows = {s["name"]: (s["source"], s["builtin"], s["on"]) for s in app._skills("coach")}
    assert rows == {"docx": ("bot", True, False), "plan-week": ("bot", False, True), "humanizer": ("shared", False, True)}


def test_overview_keeps_what_is_off_and_hides_our_own_plugins(home):
    rows = {(r["kind"], r["name"]): (r["site"], r["bots"][0]["on"]) for r in app._who_has(["coach"])}
    assert rows == {("mcp", "notes"): ("notes.example", True), ("mcp", "lights"): ("", False), ("mcp", "home"): ("", True),
                    ("plugin", "gmail"): ("", True), ("plugin", "camofox"): ("", False)}


def test_a_photo_nobody_can_read_goes_out_as_it_is(tmp_path, monkeypatch):
    photo = tmp_path / "a.heic"
    photo.write_bytes(b"x" * 500)

    def broken(src, dst):
        raise OSError("no decoder")
    monkeypatch.setattr(heic, "_convert", broken)
    assert heic.jpeg(photo, tmp_path / "cache") is None and not list((tmp_path / "cache").iterdir())
    calls = []
    monkeypatch.setattr(heic, "_convert", lambda src, dst: (calls.append(src), dst.write_bytes(b"j" * 900)))
    first = heic.jpeg(photo, tmp_path / "cache")
    assert first and first == heic.jpeg(photo, tmp_path / "cache") and len(calls) == 1
