"""Exercise Windows and Web Push routing without sending notifications."""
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
                                    "profile": "annatar", "view": "chat"})
    notifier.set_presence(phone, {"device": "phone", "visible": False, "pushEndpoint": "phone-a"})
    with (
        patch.object(notify, "windows_toast", return_value=(0, "")) as toast,
        patch.object(notify, "send_web_push", return_value=201) as push,
        patch.object(notify, "icon_for", return_value=None),
        patch.object(notify, "_write_log"),
        patch.object(notify, "os", SimpleNamespace(name="nt")),
    ):
        async def deliver() -> None:
            toast.reset_mock()
            push.reset_mock()
            notifier.hub.send.reset_mock()
            await notifier.deliver("annatar", "Annatar", [{"text": "Test", "kind": "reply"}])
            notifier.hub.send.assert_awaited_once()  # the in-app banner always goes out

        notifier.ntfy = AsyncMock(return_value=[])
        # While one device is in use, no other device is alerted.
        await deliver()
        toast.assert_not_called()
        push.assert_not_called()

        notifier.set_presence(desktop, {"device": "desktop", "visible": False})
        notifier.set_presence(phone, {"device": "phone", "visible": True, "pushEndpoint": "phone-a"})
        await deliver()
        toast.assert_not_called()
        push.assert_not_called()

        # Nothing in use: Windows and every subscribed device.
        notifier.set_presence(phone, {"device": "phone", "visible": False, "pushEndpoint": "phone-a"})
        await deliver()
        toast.assert_called_once()
        assert toast.call_args.args[1] == "Annatar"
        assert [call.args[1]["endpoint"] for call in push.call_args_list] == ["phone-a", "phone-b"]
        assert push.call_args.args[2]["title"] == "Annatar"


if __name__ == "__main__":
    asyncio.run(main())
    print("Notification routing passed.")
