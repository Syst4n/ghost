"""Check the default bot's live chat pin without modifying its Hermes profile."""
from __future__ import annotations

import asyncio
import sys
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from groove_hub import app  # noqa: E402


async def main() -> None:
    target = {"provider": "ollama", "model": "qwen-hauhau-9b-64k"}

    class Bot:
        model = {"provider": "custom", "model": "qwen-hauhau-9b-local"}
        writes = 0

        async def call(self, method, params, **kwargs):
            if method == "session.list":
                assert params["title"] == "Bot Chat"
                return {"sessions": [{"id": "bot-chat"}]}
            assert params["session_id"] == "bot-chat"
            if method == "session.resume":
                return {"session_id": "bot-chat", "info": self.model, "revision": 2, "execution_generation": 1}
            assert params["operation"] == "model"
            self.writes += 1
            self.model = params["payload"]
            return {"operation": "model", **self.model}

    bot = Bot()
    # This stale desired value used to bypass the live model check.
    state = {"sessionModels": {"default": target}}
    with patch.object(app, "link", return_value=bot), patch.object(app, "STATE", state):
        assert await app.set_bot_model("default", **target) == "Bot Chat only"
        assert await app.set_bot_model("default", **target) == "unchanged"
        assert bot.model == target and bot.writes == 1


if __name__ == "__main__":
    asyncio.run(main())
    print("the default bot's live Bot Chat model recovery passed.")
