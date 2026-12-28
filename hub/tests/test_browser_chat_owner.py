"""The live card belongs to the bot using the browser, not all busy chats."""
import asyncio
import json
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from groove_hub import app, takeover


def event(profile, kind='tool.start', name='browser_exec', sid='main', **kw):
    app._watch_pages(profile, {'type': kind, 'session_id': sid, 'payload': {'tool_name': name, **kw}})


@pytest.fixture(autouse=True)
def shared(monkeypatch):
    monkeypatch.setattr(app, 'authorized', lambda obj: True)
    monkeypatch.setattr(app, '_clear_bad_auth', lambda obj: None)
    monkeypatch.setattr(app, 'LAST_PAGE', {})
    monkeypatch.setattr(app, 'roster_rows', AsyncMock(return_value=[{'name': p} for p in ('atlas', 'ghost', 'copper')]))
    monkeypatch.setattr(app.desktop, 'problem', lambda: '')
    monkeypatch.setattr(takeover, 'held', lambda p: False)
    monkeypatch.setattr(takeover, 'browser_port', lambda p: None)
    monkeypatch.setattr(takeover, 'shared_browser_port', lambda p: 7123)
    monkeypatch.setattr(takeover, 'browser_name', lambda port: 'Chrome')
    monkeypatch.setattr(takeover, 'pick_page', lambda *a: 'tab')
    for p in ('atlas', 'ghost', 'copper'):
        event(p, 'message.start')
    yield
    for p in ('atlas', 'ghost', 'copper'):
        event(p, 'message.complete')


def status(p):
    req = SimpleNamespace(query_params={'profile': p})
    result = asyncio.run(app.takeover_status(req))
    assert result.status_code == 200
    return json.loads(result.body)


def test_only_browser_tool_grants_watch():
    event('atlas', name='read_file')
    event('atlas', 'tool.complete', 'web_search', result={'url': 'https://shop.test/'})
    event('ghost')
    assert status('ghost')['watch']
    assert not status('atlas')['watch']
    assert not status('copper')['watch']


@pytest.mark.parametrize('end', ['message.complete', 'error', 'gateway.error', 'message.start'])
def test_no_stale_or_resurrected_owner(end):
    event('ghost')
    event('copper')
    event('copper', 'message.complete', sid='other')
    assert status('copper')['watch']
    assert not status('ghost')['watch']
    event('copper', end)
    assert not status('copper')['watch']
    assert not status('ghost')['watch']


def test_pinned_shared_port_is_not_private(monkeypatch):
    monkeypatch.setattr(takeover, 'browser_port', lambda p: 7123)
    event('ghost')
    state = status('atlas')
    assert not state['open'] and not state['watch']
    assert status('ghost')['watch']


def test_private_browser_can_run_independently(monkeypatch):
    monkeypatch.setattr(takeover, 'browser_port', lambda p: 7410 if p == 'ghost' else None)
    event('ghost')
    event('copper')
    assert status('ghost')['watch'] and status('copper')['watch']
    event('ghost', 'message.complete')
    assert status('ghost')['open'] and not status('ghost')['watch']


@pytest.mark.parametrize('watch', ['1', '0'])
def test_wrong_chat_cannot_open_viewer_even_with_cached_status(monkeypatch, watch):
    event('ghost')
    monkeypatch.setattr(takeover, 'browser_port', lambda p: 7123)
    start = AsyncMock()
    monkeypatch.setattr(takeover.WatchSession, 'run', start)
    monkeypatch.setattr(takeover.Session, 'run', start)
    monkeypatch.setattr(app.action_guard, 'audit', lambda *a: None)
    ws = AsyncMock()
    ws.query_params = {'profile': 'atlas', 'watch': watch}
    asyncio.run(app.takeover_ws(ws))
    start.assert_not_awaited()


def test_connected_viewer_loses_frames_on_handoff(monkeypatch):
    event('ghost')
    ws = AsyncMock()
    ws.query_params = {'profile': 'ghost', 'watch': '1', 'small': '1'}
    async def deliver(session):
        await session.tell({'type': 'frame', 'n': 1})
        event('copper')
        await session.tell({'type': 'frame', 'n': 2})
        event('ghost')
        await session.tell({'type': 'frame', 'n': 3})
    monkeypatch.setattr(takeover.WatchSession, 'run', deliver)
    asyncio.run(app.takeover_ws(ws))
    assert [json.loads(c.args[0]).get('n') for c in ws.send_text.await_args_list] == [1]
