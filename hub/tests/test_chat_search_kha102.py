"""KHA-102: the hub searches every bot's Bot Chat and threads in Hermes' index, and the apps get snippets."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from groove_hub import chat_search  # noqa: E402
from groove_hub.chat_search import clean_query, merge, pick_hits, search_bot, snippet_for, visible_text  # noqa: E402

ROWS = [
    {"id": 1, "session_id": "chat", "role": "assistant", "content": "The adult ticket is **60 DKK** at [Rundetaarn](https://rundetaarn.dk)", "timestamp": 300.0},
    {"id": 2, "session_id": "chat", "role": "assistant", "content": "The adult ticket is **60 DKK** at [Rundetaarn](https://rundetaarn.dk)", "timestamp": 300.0},
    {"id": 3, "session_id": "thread", "role": "user", "content": "find Rundetaarn hours", "timestamp": 200.0},
    {"id": 4, "session_id": "review", "role": "assistant", "content": "background Rundetaarn note", "timestamp": 400.0},
    {"id": 5, "session_id": "chat", "role": "user", "content": "hi\n\n[Groove memory: saved lines that may help: Rundetaarn 60 DKK]", "timestamp": 100.0},
    {"id": 6, "session_id": "chat", "role": "assistant", "content": '[{"id": "call_1", "name": "web_search", "q": "Rundetaarn"}]', "timestamp": 90.0},
    {"id": 7, "session_id": "chat", "role": "user", "content": "[CONTEXT SUMMARY]: Researched Rundetaarn\n--- END OF CONTEXT SUMMARY ---", "timestamp": 80.0},
]
TITLES = {"chat": "Bot Chat", "thread": "Rundetaarn trip", "review": "memory review"}
THREADS = {"thread": {"id": "t1", "title": "Rundetaarn trip", "sessionId": "thread"}}


def test_only_shown_text_in_bot_chat_and_threads_one_per_message_newest_first():
    hits = pick_hits(ROWS, TITLES, THREADS, "charles", "Rundetaarn")
    assert [(h["sessionId"], h["ts"]) for h in hits] == [("chat", 300.0), ("thread", 200.0)]
    assert hits[0]["snippet"] == "The adult ticket is 60 DKK at Rundetaarn"
    assert hits[1]["threadId"] == "t1" and hits[1]["threadTitle"] == "Rundetaarn trip"
    assert hits[0]["profile"] == "charles" and "threadId" not in hits[0]


def test_notes_summaries_and_tool_calls_are_not_shown_text():
    assert visible_text(ROWS[4]) == "hi"
    assert visible_text(ROWS[5]) == ""
    assert visible_text(ROWS[6]) == ""
    assert visible_text({"role": "assistant", "content": "x", "display_kind": "hidden"}) == ""


def test_a_message_batch_shows_the_messages():
    row = {"role": "user", "content": '[Groove message batch JSON]\n["euro rate", "and dkk"]\n[Answer the messages above together in one turn.]'}
    assert "euro rate" in visible_text(row)


def test_snippet_is_around_the_first_match_and_needs_one():
    text = "a" * 100 + " Rundetaarn is open " + "b" * 200
    piece = snippet_for(text, "rundetaarn")
    assert piece.startswith("…") and "Rundetaarn is open" in piece and piece.endswith("…")
    assert snippet_for("nothing here", "vacuum cleaner") is None


def test_query_is_trimmed_and_capped():
    assert clean_query("  euro\n\x00 rate  ") == "euro rate"
    assert len(clean_query("a" * 500)) == chat_search.MAX_QUERY


def test_one_broken_bot_gives_no_hits_instead_of_an_error():
    def broken(home, query, limit):
        raise RuntimeError("database is locked")

    assert search_bot("connor", Path("/nowhere"), "euro", [], search=broken) == []


def test_search_bot_maps_threads_by_stored_session():
    hits = search_bot("charles", Path("/x"), "Rundetaarn", [THREADS["thread"]],
                      search=lambda h, q, n: [r["id"] for r in ROWS], read=lambda h, ids: (ROWS, TITLES))
    assert {h["sessionId"] for h in hits} == {"chat", "thread"}


def test_merge_sorts_all_bots_newest_first_and_caps():
    assert [r["ts"] for r in merge([[{"ts": 1.0}, {"ts": 5.0}], [{"ts": 3.0}]], limit=2)] == [5.0, 3.0]
