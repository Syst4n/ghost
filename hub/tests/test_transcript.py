"""Compaction summaries never reach a chat. Run: python -m pytest tests/test_transcript.py"""
from groove_hub.transcript import visible_messages, without_summary

END = "--- END OF CONTEXT SUMMARY — respond to the message below, not the summary above ---"
SUMMARY = "[CONTEXT COMPACTION — REFERENCE ONLY] Earlier turns were compacted.\n## Done\nstuff\n\n" + END


def test_a_summary_alone_is_removed():
    assert without_summary(SUMMARY) == ""
    rows = [{"role": "user", "content": "find a phone"}, {"role": "user", "content": SUMMARY},
            {"role": "assistant", "content": "done"}]
    assert [r["content"] for r in visible_messages(rows)] == ["find a phone", "done"]


def test_the_restated_request_is_not_shown_twice():
    assert without_summary(SUMMARY + "\n\n[STILL IN PROGRESS — restated]\nfind a phone") == ""


def test_a_real_message_after_the_summary_stays():
    assert without_summary(SUMMARY + "\n\nbuy milk") == "buy milk"


def test_a_message_carrying_a_summary_keeps_its_own_text():
    text = ("[PRIOR CONTEXT — for reference only; not a new message]\nHere is the answer.\n\n"
            "[END OF PRIOR CONTEXT — COMPACTION SUMMARY BELOW]\n\n" + SUMMARY)
    assert without_summary(text) == "Here is the answer."


def test_a_summary_row_with_tool_calls_keeps_the_calls():
    row = {"role": "assistant", "content": SUMMARY, "tool_calls": [{"id": "1"}]}
    assert visible_messages([row]) == [{**row, "content": ""}]


def test_normal_messages_are_untouched():
    rows = [{"role": "user", "text": "what is a context summary?"}, {"role": "tool", "content": None}]
    assert visible_messages(rows) == rows
