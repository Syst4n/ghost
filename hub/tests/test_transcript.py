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


def test_repeated_question_survives_resume_even_when_both_have_notes():
    def ask(ts, note):
        return {"role": "user", "content": f"what time is it?\n\n[Groove memory: saved lines {note}]", "timestamp": ts}

    rows = [ask(100, "old"), {"role": "assistant", "content": "Earlier"},
            ask(2600, "new"), {"role": "assistant", "content": "Later"}]
    assert [r["content"].split("\n\n[Groove ")[0] for r in visible_messages(rows)] == ["what time is it?", "Earlier", "what time is it?", "Later"]
    assert visible_messages(rows)[-2:] == visible_messages(rows[-2:])


def test_a_compacted_copy_keeps_the_original_timestamp():
    original = {"role": "user", "content": "check again", "timestamp": 100}
    copy = {**original, "content": SUMMARY + "\n\ncheck again"}
    assert visible_messages([original, copy, {**copy, "timestamp": 200}]) == [original, {**original, "timestamp": 200}]


def test_missing_timestamps_or_hidden_rows_do_not_suppress_the_owner():
    row = {"role": "user", "text": "yes\n\n[Groove memory: saved lines here]"}
    assert [r["text"].split("\n\n[Groove ")[0] for r in visible_messages([row, row])] == ["yes", "yes"]
    stamped = {**row, "timestamp": 100}
    assert len(visible_messages([{**stamped, "display_kind": "hidden"}, stamped])) == 2
