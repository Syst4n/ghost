"""Tool servers survive a Hermes update. Run: python -m pytest tests/test_mcp_repair.py"""
from groove_hub import mcp_repair


def test_a_removed_interpreter_is_replaced_and_a_live_one_kept(tmp_path):
    home, agent = tmp_path / "hermes", tmp_path / "hermes" / "hermes-agent"
    good = agent / "venv" / "Scripts" / "python.exe"
    live = home / "installs" / "ab12" / "environments" / "cd34" / "venv" / "Scripts" / "python.exe"
    for path in (good, live):
        path.parent.mkdir(parents=True)
        path.write_text("")
    dead = str(live).replace("cd34", "ee99")
    bot = home / "profiles" / "lumen"
    bot.mkdir(parents=True)
    (bot / "config.yaml").write_text(f"mcp_servers:\n  a:\n    command: {dead}\n  b:\n    command: {live}\n", encoding="utf-8")
    assert mcp_repair.repair(home, agent) == {"lumen": ["a"]}
    text = (bot / "config.yaml").read_text(encoding="utf-8")
    assert dead not in text and f"command: {good}" in text and f"command: {live}" in text
    assert list(bot.glob("config.yaml.before-repair-*"))
    assert mcp_repair.repair(home, agent) == {}
