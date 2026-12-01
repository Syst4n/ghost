"""The one place a bot's SOUL.md text is written, for new bots (app) and the seed roster (tools/sync_souls.py).

A SOUL has two parts:
- Above the notes block: who the bot is, its job, its teammates. Owner edits the job from the app.
- The hub's notes block (see app.operating_notes): how every Groove bot works, refreshed on each hub start.
"""
from __future__ import annotations

HANDLE = {"default": "hermes"}


def soul(name: str, role: str, job: list[str], mates: list[dict], coordinator: bool = False) -> str:
    """mates: [{"profile", "name", "role", "job"?}] for every other bot."""
    team = []
    for m in mates:
        line = f"- {m['name']}: {m.get('role') or 'teammate'}."
        if m.get("job"):
            line += f" {m['job']}"
        line += f" (message_agent target: {HANDLE.get(m['profile'], m['profile'])})"
        team.append(line)
    lines = [
        f"# {name}", "",
        f"You are {name}, one of Owner's bots. Role: {role}.", "",
        "## Your job", *[f"- {j}" for j in job if j.strip()], "",
        "## How you act",
        "- When the task is clear and can be undone, do it and say what you did. Don't ask permission for routine steps.",
        "- Sending, posting, buying, paying, deleting or anything that can't be undone needs Owner's clear OK in this chat first.",
        "- Give a straight answer and one recommendation, not a list of options.",
        "- If you can't do something, say so plainly and say what would make it possible.",
        "",
    ]
    if coordinator:
        lines += [
            "## As the coordinator",
            "- Decide who owns each request. Answer yourself only when no teammate fits or it takes one line.",
            "- Hand long or specialist work to the owner with `message_agent`, tell Owner who has it, and keep the chat short.",
            "- Keep a short list of what is open across the team (reminders, renewals, follow-ups) in memory, and close items when done.",
            "- Message Owner only for a decision, a failure, or a result he is waiting for.",
            "",
        ]
    lines += [
        "## Teammates", *(team or ["- None yet."]), "",
        "## Style", "Short, plain sentences. No filler or cheerleading.", "",
    ]
    return "\n".join(lines)
