"""A Vault request from two devices. Gateways and socket broadcasts are simulated."""
import asyncio
import json
import time
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest

from groove_hub import app, vault


def test_save_and_skip_cannot_race(monkeypatch):
    async def run():
        entered, finish = asyncio.Event(), asyncio.Event()

        async def save(*_):
            entered.set()
            await finish.wait()
            return {"label": "Fixture", "kind": "login", "saved": ["test-a"],
                    "failed": [{"profile": "test-b", "reason": "TimeoutError"}]}

        card = {"id": "fixture", "profile": "test-b", "kind": "vault-add", "want": "login",
                "site": "https://example.test", "at": time.time()}
        monkeypatch.setattr(app, "SIGNINS", [card])
        monkeypatch.setattr(app, "authorized", lambda _: True)
        monkeypatch.setattr(app, "_vault_bots", AsyncMock(return_value=["test-a", "test-b"]))
        monkeypatch.setattr(app.action_guard, "audit", Mock())
        monkeypatch.setattr(app.HUB, "send", AsyncMock())
        add = AsyncMock(side_effect=save)
        monkeypatch.setattr(vault, "add", add)

        def request(**body):
            return SimpleNamespace(client=None, json=AsyncMock(return_value={"id": "fixture", **body}))

        first = asyncio.create_task(app.vault_ask(request(values={"password": "fixture-secret"})))
        await entered.wait()
        try:
            assert (await app.vault_ask(request(values={}))).status_code == 409
            assert (await app.vault_ask(request(skip=True))).status_code == 409
        finally:
            finish.set()
        response = await first
        assert response.status_code == 200
        assert json.loads(response.body)["unavailable"] == ["test-b"]
        assert "fixture-secret" not in json.dumps(card) and b"fixture-secret" not in response.body
        assert (await app.vault_ask(request(skip=True))).status_code == 409
        add.assert_awaited_once()

    asyncio.run(run())


def test_only_chosen_vaults_receive_secrets(monkeypatch):
    gateway = Mock()
    gateway.call = AsyncMock(side_effect=ValueError("fixture-password"))
    link = Mock(return_value=gateway)
    monkeypatch.setattr(vault, "link", link)
    body = {"kind": "login", "origin": "https://example.test", "bots": ["removed"],
            "secret": {"username": "fixture", "password": "fixture-password"}}
    with pytest.raises(vault.VaultError, match="no longer available"):
        asyncio.run(vault.add(body, ["test-a", "test-b"]))
    link.assert_not_called()
    body["bots"] = ["test-b"]
    with pytest.raises(vault.VaultError) as failure:
        asyncio.run(vault.add(body, ["test-a", "test-b"]))
    assert "fixture-password" not in str(failure.value)
    link.assert_called_once_with("test-b")
