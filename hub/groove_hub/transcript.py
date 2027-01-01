"""What a person should see of a Hermes chat history.

When a long chat is compacted, Hermes writes a handoff summary for the model into the transcript, as a message of
its own or wrapped around a real one. `session.resume` can return those rows as they are stored, so every app
showed pages of summary as if the user had typed it. The hub removes them before any app, preview or notification
sees the rows.
"""
from __future__ import annotations

import re

_SUMMARY_HEADS = ("[CONTEXT COMPACTION", "[CONTEXT SUMMARY]:")
_PRIOR_HEAD = "[PRIOR CONTEXT — for reference only; not a new message]"
_PRIOR_END = "[END OF PRIOR CONTEXT — COMPACTION SUMMARY BELOW]"
_END = re.compile(r"--- END OF CONTEXT SUMMARY\b[^\n]*?---")
# Written after the summary for the model only: the unfinished request said again (it is already in the chat).
_REPLAY = "[STILL IN PROGRESS"


def without_summary(text: str) -> str:
    """The message with any compaction summary taken out ('' when it was nothing but the summary)."""
    head = text.lstrip()
    if head.startswith(_PRIOR_HEAD):  # a real message with the summary appended to it
        return head[len(_PRIOR_HEAD):].split(_PRIOR_END, 1)[0].strip()
    if not head.startswith(_SUMMARY_HEADS):
        return text
    ends = list(_END.finditer(head))
    if not ends:
        return ""
    rest = head[ends[-1].end():].strip()
    if rest.startswith(_REPLAY):
        return ""
    return rest if re.search(r"\w", rest) else ""


def visible_messages(rows: list) -> list:
    """History rows without compaction summaries. Other rows are returned as they are."""
    out, seen = [], set()
    for row in rows:
        if not isinstance(row, dict):
            out.append(row)
            continue
        key = "content" if isinstance(row.get("content"), str) else "text"
        text = row.get(key)
        if not isinstance(text, str):
            out.append(row)
            continue
        shown = without_summary(text)
        # Compaction can copy a message to a new row with its original timestamp.
        # Stripping notes also changes ordinary questions, including ones asked again days later.
        stamp = row.get("timestamp")
        identity = (row.get("role"), row.get("display_kind") or "", stamp, shown.strip())
        if shown != text:
            if shown and identity in seen:
                shown = ""
            if not shown and not row.get("tool_calls"):
                continue
            row = {**row, key: shown}
        if shown and stamp is not None:
            seen.add(identity)
        out.append(row)
    return out
