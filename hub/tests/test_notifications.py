"""Exercise Windows and Web Push routing without sending notifications."""
from __future__ import annotations

import asyncio
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from groove_hub import notify  # noqa: E402

notify.ALERT_GRACE_S = 0  # the wait for a fresh presence (KHA-59) is real time; not needed to check routing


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
    notifier.set_presence(phone, {"device": "phone", "visible": False, "pushEndpoint": "phone-a"})
    with (
        patch.object(notify, "windows_toast", return_value=(0, "")) as toast,
        patch.object(notify, "send_web_push", return_value=201) as push,
        patch.object(notify, "icon_for", return_value=None),
        patch.object(notify, "_write_log"),
        patch.object(notify, "os", SimpleNamespace(name="nt")),
        patch.object(notify, "DESKTOP", "windows"),
    ):
        async def deliver() -> None:
            toast.reset_mock()
            push.reset_mock()
            notifier.hub.send.reset_mock()
            await notifier.deliver("coordinator", "Coordinator", [{"text": "Test", "kind": "reply"}])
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
        assert toast.call_args.args[1] == "Coordinator"
        assert [call.args[1]["endpoint"] for call in push.call_args_list] == ["phone-a", "phone-b"]
        assert push.call_args.args[2]["title"] == "Coordinator"


async def mac() -> None:
    """On a Mac the same moment shows a macOS notification through the bundled helper, never a Windows toast."""
    from groove_hub import mac_notify
    notifier = notify.Notifier.__new__(notify.Notifier)
    notifier.hub = SimpleNamespace(send=AsyncMock())
    notifier.store = SimpleNamespace(data={"desktop": True, "muted": {}, "subs": []})
    notifier.presence, notifier.log = {}, []
    notifier.ntfy = AsyncMock(return_value=[])
    with (
        patch.object(notify, "DESKTOP", "mac"),
        patch.object(notify, "windows_toast") as toast,
        patch.object(mac_notify, "show", return_value=(0, "shown")) as shown,
        patch.object(notify, "icon_for", return_value=None),
        patch.object(notify, "_write_log"),
    ):
        await notifier.deliver("coordinator", "Coordinator", [{"text": "Hi **there**", "kind": "reply"}])
        toast.assert_not_called()
        shown.assert_called_once()
        assert shown.call_args.args[:3] == ("coordinator", "Coordinator", "Hi there")
        assert "mac" in notifier.log[-1]["sent"]

        notifier.store.data["desktop"] = False  # the Settings switch turns the Mac banner off
        shown.reset_mock()
        await notifier.deliver("coordinator", "Coordinator", [{"text": "Again", "kind": "reply"}])
        shown.assert_not_called()

        out = await notifier.test("coordinator", "Coordinator")
        assert "mac" not in out
        notifier.store.data["desktop"] = True
        out = await notifier.test("coordinator", "Coordinator")
        assert out["mac"] == "shown"

    # The helper is missing: AppleScript still shows the message, with quotes escaped.
    with (
        patch.object(mac_notify, "IS_MAC", True),
        patch.object(mac_notify, "helper", return_value=None),
        patch.object(mac_notify.subprocess, "run", return_value=SimpleNamespace(returncode=0, stdout="", stderr="")) as run,
    ):
        code, _ = mac_notify.show("coordinator", 'Say "hi"', "back\\slash", None)
        assert code == 0
        script = run.call_args.args[0][2]
        assert 'with title "Say \\"hi\\""' in script and '"back\\\\slash"' in script


async def ask_box() -> None:
    """An answer the Ask box is showing gets no Mac notification and no push; another bot's answer still does, and so
    does this one once the box is put away (the app clears `box`)."""
    from groove_hub import mac_notify
    notifier = notify.Notifier.__new__(notify.Notifier)
    notifier.hub = SimpleNamespace(send=AsyncMock())
    notifier.store = SimpleNamespace(data={"desktop": True, "muted": {}, "subs": []})
    notifier.presence, notifier.log = {}, []
    notifier.ntfy = AsyncMock(return_value=[])
    notifier.push_all = AsyncMock(return_value=[])
    desktop = object()
    notifier.set_presence(desktop, {"device": "desktop", "visible": False, "focused": False, "box": "coordinator"})
    with (
        patch.object(notify, "DESKTOP", "mac"),
        patch.object(mac_notify, "show", return_value=(0, "shown")) as shown,
        patch.object(notify, "icon_for", return_value=None),
        patch.object(notify, "_write_log"),
    ):
        await notifier.deliver("coordinator", "Coordinator", [{"text": "The answer", "kind": "reply"}])
        shown.assert_not_called()
        notifier.push_all.assert_not_called()
        assert "quiet (answer shown in the Ask box)" in notifier.log[-1]["sent"]

        await notifier.deliver("gandalf", "Gandalf", [{"text": "Other news", "kind": "reply"}])
        shown.assert_called_once()

        shown.reset_mock()
        notifier.set_presence(desktop, {"device": "desktop", "visible": False, "focused": False, "box": ""})
        await notifier.deliver("coordinator", "Coordinator", [{"text": "Later", "kind": "reply"}])
        shown.assert_called_once()


if __name__ == "__main__":
    asyncio.run(main())
    asyncio.run(mac())
    asyncio.run(ask_box())
    print("Notification routing passed.")
