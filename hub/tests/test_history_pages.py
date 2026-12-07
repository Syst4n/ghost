"""Long chats go to the apps in pages. Run: python -m pytest tests/test_history_pages.py"""
import asyncio

from groove_hub import history_pages


def chat(turns: int) -> list:
    rows = []
    for t in range(turns):
        rows += [{"role": "user", "content": f"ask {t}"},
                 {"role": "assistant", "content": "", "tool_calls": [{"id": f"c{t}"}]},
                 {"role": "tool", "tool_call_id": f"c{t}", "content": "ok"},
                 {"role": "user", "display_kind": "steer", "content": f"steer {t}"},
                 {"role": "assistant", "content": f"answer {t}"}]
    return rows


def test_the_newest_page_starts_at_a_turn_and_says_what_came_before():
    rows = chat(10)
    page = history_pages.tail("p", "s1", {"session_id": "s1", "messages": rows}, 12)
    assert page["messages"][0] == {"role": "user", "content": "ask 7"}
    assert page["older"] == 35 and rows[35:] == page["messages"]


def test_a_short_chat_comes_whole():
    rows = chat(2)
    page = history_pages.tail("p", "s2", {"messages": rows}, 50)
    assert page["older"] == 0 and page["messages"] == rows


def test_older_pages_walk_back_to_the_start_from_memory():
    rows = chat(10)
    history_pages.tail("p", "s3", {"session_id": "s3", "messages": rows}, 12)

    async def never(_sid):
        raise AssertionError("read from Hermes although the rows were in memory")

    got, before = [], 35
    while before:
        page = asyncio.run(history_pages.older("p", {"session_id": "s3", "before": before, "keep": 12}, never))
        assert page["messages"][0]["content"].startswith("ask ")
        got = page["messages"] + got
        before = page["older"]
    assert got == rows[:35]


def test_older_reads_hermes_when_the_chat_is_not_in_memory():
    rows = chat(4)

    async def fetch(_sid):
        return rows

    page = asyncio.run(history_pages.older("p", {"session_id": "fresh", "before": 10, "keep": 3}, fetch))
    assert page == {"messages": rows[5:10], "older": 5}
