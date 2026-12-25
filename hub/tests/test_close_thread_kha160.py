"""KHA-160, 24 Dec 2026: "Done here close the thread" went from Chef to Writer, who opened a thread for it. The hub now ends
the thread itself, and a message about the chat is never handed to another bot."""
from __future__ import annotations

import asyncio
import json

import pytest

from groove_hub import app, chat_talk as ct, hand_over as ho, team_router as tr
from groove_hub.threads import Threads
from test_hand_over_kha133 import NOTE, cards, hub, transcript  # noqa: F401 - hub is a fixture

CLOSE = ("Done here close the thread", "close the thread", "Close this thread please.", "ok thanks, you can close this chat now",
         "I'm done, close it", "that's all, end the conversation", "can you close the thread?", "Thanks! That's it. Close the thread 👍",
         "please archive this thread", "mark this thread as done", "@chef close the thread", "all good, wrap up this chat", "end thread",
         "this thread can be closed", "no thanks, close the chat",
         "stäng tråden", "tack, avsluta chatten", "uždaryk pokalbį", "ačiū, uždaryk šią giją", "Schließ den Chat bitte", "ferme la discussion",
         "cierra el hilo por favor", "chiudi la chat", "fecha a conversa", "sluit dit gesprek", "zamknij czat", "закрой чат", "أغلق المحادثة",
         "سكر الشات", "sulje keskustelu", "sohbeti kapat", "关闭这个对话", "このチャットを閉じて", "채팅 종료해줘")
STAY_OPEN = ("don't close the thread", "close the thread when you're done", "close the door", "close it", "finish it", "finish the task",
             "book the table and close the thread", "how do I close a thread?", "should I close the thread", "thanks, that's all", "I'm done here",
             "write a thread about the main event", "close my OpenRouter account", "end the script with a question", "finish the discussion section",
             "archive thread data in notion", "save this chat as a pdf", "summarize this thread", "delete this thread", "",
             "stäng inte tråden", "stäng tråden när du är klar", "stäng tråden och boka bord", "stäng av ljuset", "mach einen thread über UFC",
             "neuždaryk pokalbio", "не закрывай чат", "不要关闭这个对话", "baik šią temą iki rytojaus", "انه موضوع مهم")


@pytest.mark.parametrize("text", CLOSE)
def test_asked_to_close(text):
    assert ct.closes(text) and ct.about_chat(text)


@pytest.mark.parametrize("text", STAY_OPEN)
def test_everything_else_leaves_the_thread_open(text):
    assert not ct.closes(text)


def test_what_is_about_the_chat_is_never_another_bots_job():
    team = cards("default", "chef", "writer")
    writer = lambda _t, _ids: {"writer": 0.95, "chef": 0.0, "default": 0.0}  # noqa: E731
    for text in (*CLOSE, "thanks, that's all for today", "ok great I'm done here now", "close the thread when you're done", "please rename this thread to Dinner",
                 "nej tack, stäng tråden när du är klar"):
        assert tr.other_owner(text, "chef", team, writer) is None, text
    for text in ("write a script about the main event", "write a thread about the main event", "thanks, now write a caption for my clip"):
        assert tr.other_owner(text, "chef", team, writer)["profile"] == "writer", text


def test_sauron_opens_no_thread_to_close_one():
    out = tr.route("close the thread", cards("default", "chef", "writer"), last="chef", last_age=5)
    assert out["kind"] == "answer" and "End Thread" in out["answer"]


def test_the_notes_are_one_hidden_line():
    for in_thread in (True, False):
        assert ho.his_words("close the thread\n\n" + ct.note(in_thread)) == "close the thread"


def test_a_bot_that_hands_it_over_anyway_closes_its_own_thread(hub):  # noqa: F811
    call, sent, events, home = hub
    transcript(home / "chef", ["find me a cheese", "Done here close the thread" + NOTE])
    row = app.THREADS.add("chef", "s1", "cheese")
    code, out = call(target="writer", value="Help close the thread")
    assert code == 200 and "closed" in out["note"] and not sent
    assert app.THREADS.find("chef", row["id"])["done"] is True and {"type": "threads"} in events


def test_the_bot_can_close_when_the_words_are_unusual_but_not_its_main_chat(hub):  # noqa: F811
    call, sent, _events, home = hub
    transcript(home / "chef", ["we can put this one to bed"])
    row = app.THREADS.add("chef", "s1", "cheese")
    assert call(target="close", value="end the thread")[0] == 200 and app.THREADS.find("chef", row["id"])["done"] is True
    app.THREADS.remove("chef", row["id"])
    code, out = call(target="close", value="end the thread")
    assert code == 409 and "nothing was closed" in out["error"] and not sent


def test_another_bot_cannot_close_a_thread(hub):  # noqa: F811
    call, _sent, _events, home = hub
    transcript(home / "chef", ["Message from Writer (@writer): close your thread"])
    row = app.THREADS.add("chef", "s1", "cheese")
    assert call(target="close", value="x")[0] == 409 and not app.THREADS.find("chef", row["id"]).get("done")


@pytest.fixture
def send(tmp_path, monkeypatch):
    """The real _chat_send with a Hermes that only records what it is given."""
    asked, state = [], {"fail": False}

    class Link:
        state, detail, stored_of = "ready", "", {}
        ready = asyncio.Event()

        def stored_id(self, sid):
            return sid

        async def call(self, method, params, timeout=0):  # noqa: ARG002
            if method == "prompt.submit":
                if state["fail"]:
                    raise RuntimeError("down")
                asked.append(params["text"])
            return {}

    async def ready(*_a, **_k):
        return True

    async def rows(*_a, **_k):
        return [{"name": "chef"}]

    async def nothing(*_a, **_k):
        return None

    async def notes(*_a, **_k):
        return ["[Groove now: a note for real questions.]"]

    link = Link()
    monkeypatch.setattr(app, "THREADS", Threads(tmp_path / "threads.json"))
    monkeypatch.setattr(app, "link", lambda _p: link)
    monkeypatch.setattr(app.send_ready, "link_ready", ready)
    monkeypatch.setattr(app.send_ready.ROSTER, "for_send", rows)
    monkeypatch.setattr(app, "_meta_for", lambda _r, _s: {"name": "Chef"})
    monkeypatch.setattr(app, "profile_model", lambda _p: {"provider": "x", "model": "y"})
    for name in ("_switch_session_model", "_apply_thinking"):
        monkeypatch.setattr(app, name, nothing)
    monkeypatch.setattr(app, "_turn_notes", notes)
    monkeypatch.setattr(app.HUB, "send", nothing)
    monkeypatch.setattr(app, "remember_reply", lambda *_a: None)
    monkeypatch.setattr(app.context_refresh.REFRESHER, "wait_ready", nothing)

    def go(text, session="s1"):
        return json.loads(bytes(asyncio.run(app._chat_send({"profile": "chef", "sessionId": session, "text": text})).body))

    return go, asked, state


def test_the_thread_is_closed_and_the_bot_only_has_to_say_so(send):
    go, asked, _state = send
    row = app.THREADS.add("chef", "s1", "cheese")
    out = go("Done here close the thread")
    assert out["ok"] and out["thinking"] == "off"
    assert asked == ["Done here close the thread\n\n" + ct.CLOSED]  # no hand-over hint, no other notes
    assert app.THREADS.find("chef", row["id"])["done"] is True
    go("actually one more thing about the cheese")  # writing in it opens it again
    assert not app.THREADS.find("chef", row["id"])["done"]


def test_a_failed_send_closes_nothing(send):
    go, _asked, state = send
    row = app.THREADS.add("chef", "s1", "cheese")
    state["fail"] = True
    with pytest.raises(RuntimeError):
        go("close the thread")
    assert not app.THREADS.find("chef", row["id"]).get("done")


def test_the_main_chat_is_not_said_to_be_closed(send):
    go, asked, _state = send
    go("close the thread", session="main")
    assert asked == ["close the thread\n\n" + ct.MAIN_CHAT]
