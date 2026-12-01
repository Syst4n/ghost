"""Exercise independent Windows and Web Push routing without sending notifications."""
from __future__ import annotations

import asyncio
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from groove_hub import notify  # noqa: E402


async def main() -> None:
    notifier = notify.Notifier.__new__(notify.Notifier)
    notifier.hub = SimpleNamespace(send=AsyncMock())
    notifier.store = SimpleNamespace(data={
        "desktop": True, "muted": {},
        "subs": [{"endpoint": "phone-a", "device": "a"}, {"endpoint": "phone-b", "device": "b"}],
    })
    notifier.presence = {}
    notifier.log = []

    desktop, phone = object(), object()
    notifier.set_presence(desktop, {"device": "desktop", "visible": True, "focused": True,
                                    "profile": "coordinator", "view": "chat"})
    notifier.set_presence(phone, {"device": "phone", "visible": True, "pushEndpoint": "phone-a"})
    with (
        patch.object(notify, "windows_toast", return_value=(0, "")) as toast,
        patch.object(notify, "send_web_push", return_value=201) as push,
        patch.object(notify, "icon_for", return_value=None),
        patch.object(notify, "os", SimpleNamespace(name="nt")),
    ):
        await notifier.deliver("coordinator", "Coordinator", [{"text": "Test", "kind": "reply"}])
        toast.assert_not_called()
        assert [call.args[1]["endpoint"] for call in push.call_args_list] == ["phone-b"]
        assert push.call_args.args[2]["title"] == "Coordinator"
        notifier.hub.send.assert_awaited_once()

        notifier.set_presence(desktop, {"device": "desktop", "visible": False})
        push.reset_mock()
        await notifier.deliver("coordinator", "Coordinator", [{"text": "Test", "kind": "reply"}])
        toast.assert_called_once()
        assert toast.call_args.args[1] == "Coordinator"
        assert [call.args[1]["endpoint"] for call in push.call_args_list] == ["phone-b"]


if __name__ == "__main__":
    asyncio.run(main())
    print("Independent notification routing passed.")
