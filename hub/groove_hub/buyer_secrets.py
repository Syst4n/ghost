"""The Buyer bot's secrets (KHA-133): Bitwarden access read from macOS Keychain, vault items fetched with the `bw`
command-line tool, and nothing of either ever returned to a caller that talks to a model.

Where things live (per Mac user, so a friend's Mac keeps the friend's own vault):
  Keychain  generic passwords, service ghostbot.buyer.bw.client_id / .client_secret / .master_password, account =
            the Mac user name. Put there by scripts/mac/buyer-keychain-setup.sh, which the owner runs himself.
  bw data   its own folder (BW_DIR below), never the owner's own Bitwarden CLI folder, so his own `bw` is untouched.

How a fetch runs: every `bw` call is a child process. Secrets go to it only through environment variables
(BW_CLIENTID, BW_CLIENTSECRET, BW_PASSWORD, BW_SESSION) or stdin, never its argv, so `ps` never shows them. The
session key lives only in this process's memory for one `vault()` block, and the vault is locked when it ends.
Errors carry plain reasons only, never the tool's output (which could echo a value).
"""
from __future__ import annotations

import base64
import contextlib
import getpass
import json
import os
import shutil
import subprocess
from pathlib import Path
from typing import Iterator
from urllib.parse import urlsplit

from .vault_worker import same_site

SERVER = "https://vault.bitwarden.eu"
SERVICE_PREFIX = "ghostbot.buyer.bw."
KEYS = ("client_id", "client_secret", "master_password")
FOLDER = "Ghost Bot Buyer"     # when this folder exists, only items in it are used
CARD_NAME = "Ghost Bot card"
IDENTITY_NAME = "Delivery"
BW_DIR = Path.home() / "Library" / "Application Support" / "GhostBot" / "buyer-bitwarden"
BW_TIMEOUT = 90
SECURITY = "/usr/bin/security"
LOGIN, CARD, IDENTITY = 1, 3, 4  # Bitwarden item types


class BuyerError(RuntimeError):
    """A plain reason for the owner. Never holds a secret or a tool's raw output."""


def account() -> str:
    return getpass.getuser()


# --------------------------------------------------------------------------- Keychain

def service(key: str) -> str:
    return SERVICE_PREFIX + key


def keychain_has(key: str, run=subprocess.run) -> bool:
    """True when the item is in the Keychain. Reads no value (no -w)."""
    proc = run([SECURITY, "find-generic-password", "-s", service(key), "-a", account()],
               capture_output=True, text=True, timeout=15)
    return proc.returncode == 0


def keychain_read(key: str, run=subprocess.run) -> str:
    proc = run([SECURITY, "find-generic-password", "-s", service(key), "-a", account(), "-w"],
               capture_output=True, text=True, timeout=30)
    value = (proc.stdout or "").rstrip("\n")
    if proc.returncode != 0 or not value:
        raise BuyerError("The Buyer's Bitwarden access isn't set up on this Mac yet. "
                         "Run scripts/mac/buyer-keychain-setup.sh in Terminal.")
    return value


def setup_status(run=subprocess.run) -> dict:
    """Which parts are ready, as yes/no only."""
    keys = {k: keychain_has(k, run) for k in KEYS}
    return {"bw_installed": bool(bw_path()), "keychain": keys, "ready": bool(bw_path()) and all(keys.values())}


# --------------------------------------------------------------------------- bw

def bw_path() -> str:
    return shutil.which("bw") or next((p for p in ("/opt/homebrew/bin/bw", "/usr/local/bin/bw") if Path(p).is_file()), "")


def _base_env() -> dict:
    """A clean environment: PATH and HOME only, plus bw's own folder. No inherited BW_* values."""
    env = {k: v for k, v in os.environ.items() if k in ("PATH", "HOME", "LANG", "TMPDIR", "USER")}
    env["PATH"] = env.get("PATH", "") + ":/opt/homebrew/bin:/usr/local/bin"
    env["BITWARDENCLI_APPDATA_DIR"] = str(BW_DIR)
    env["BW_NOINTERACTION"] = "true"
    env["NODE_NO_WARNINGS"] = "1"
    return env


# Known bw messages turned into plain reasons. Matched in the hub only; the raw text is never passed on.
REASONS = (
    ("client_id or client_secret is incorrect", "Bitwarden refused the API key. Run the Keychain setup again with a fresh key."),
    ("invalid master password", "Bitwarden refused the master password saved in the Keychain. Run the setup again."),
    ("not logged in", "The Buyer is not signed in to Bitwarden."),
    ("rate limit", "Bitwarden is rate-limiting sign-ins. Try again in a few minutes."),
    ("new device", "Bitwarden wants a new-device check. Sign in once at vault.bitwarden.eu, then try again."),
)


class Bw:
    """Runs `bw` with secrets in env vars only. `runner` is swappable for tests."""

    def __init__(self, runner=subprocess.run, exe: str | None = None) -> None:
        self.runner = runner
        self.exe = exe if exe is not None else bw_path()
        self.session = ""

    def run(self, *args: str, env: dict | None = None, stdin: str | None = None, check: bool = True) -> str:
        if not self.exe:
            raise BuyerError("The Bitwarden CLI isn't installed. Run: brew install bitwarden-cli")
        full = {**_base_env(), **(env or {})}
        if self.session:
            full["BW_SESSION"] = self.session
        BW_DIR.mkdir(parents=True, exist_ok=True)
        try:
            proc = self.runner([self.exe, *args], env=full, input=stdin, capture_output=True, text=True,
                               timeout=BW_TIMEOUT)
        except subprocess.TimeoutExpired as exc:
            raise BuyerError(f"Bitwarden took too long ({args[0]}).") from None
        if check and proc.returncode != 0:
            said = f"{proc.stderr or ''} {proc.stdout or ''}".lower()
            reason = next((why for hint, why in REASONS if hint in said), f"Bitwarden could not {args[0]} (exit {proc.returncode}).")
            raise BuyerError(reason)
        return proc.stdout or ""

    def status(self) -> str:
        try:
            return str(json.loads(self.run("status", check=False) or "{}").get("status") or "")
        except ValueError:
            return ""

    def open(self, secrets_for=None) -> None:
        """Log in (API key) if needed and unlock. The session key stays in this object only."""
        secrets_for = secrets_for or keychain_read
        if self.status() == "unauthenticated":
            self.run("config", "server", SERVER)
            self.run("login", "--apikey", env={"BW_CLIENTID": secrets_for("client_id"),
                                               "BW_CLIENTSECRET": secrets_for("client_secret")})
        key = self.run("unlock", "--passwordenv", "BW_PASSWORD", "--raw",
                       env={"BW_PASSWORD": secrets_for("master_password")}).strip()
        if not key:
            raise BuyerError("Bitwarden did not unlock.")
        self.session = key
        self.run("sync", check=False)

    def close(self) -> None:
        """Lock the vault and forget the session key."""
        if self.session:
            with contextlib.suppress(Exception):
                self.run("lock", check=False)
        self.session = ""

    def items(self, *args: str) -> list[dict]:
        try:
            data = json.loads(self.run("list", "items", *args) or "[]")
        except ValueError:
            raise BuyerError("Bitwarden gave an answer the hub could not read.") from None
        return data if isinstance(data, list) else []

    def folder_id(self) -> str | None:
        try:
            folders = json.loads(self.run("list", "folders") or "[]")
        except ValueError:
            return None
        return next((f.get("id") for f in folders if str(f.get("name") or "").strip().lower() == FOLDER.lower()), None)

    def generate_password(self) -> str:
        value = self.run("generate", "--uppercase", "--lowercase", "--number", "--special", "--length", "24").strip()
        if len(value) < 16:
            raise BuyerError("Bitwarden did not make a password.")
        return value

    def create_login(self, name: str, url: str, username: str, password: str, folder: str | None) -> str:
        item = {"type": LOGIN, "name": name, "notes": "Made by the Ghost Bot Buyer for a new shop account.",
                "favorite": False, "folderId": folder, "reprompt": 0,
                "login": {"username": username, "password": password, "totp": None,
                          "uris": [{"match": None, "uri": url}]}}
        encoded = base64.b64encode(json.dumps(item).encode()).decode()
        try:
            made = json.loads(self.run("create", "item", stdin=encoded) or "{}")  # stdin, not argv
        except ValueError:
            raise BuyerError("Bitwarden did not confirm the new login.") from None
        if not made.get("id"):
            raise BuyerError("Bitwarden did not save the new login.")
        return str(made["id"])

    def has_item(self, item_id: str) -> bool:
        try:
            return bool(json.loads(self.run("get", "item", item_id) or "{}").get("id"))
        except (BuyerError, ValueError):
            return False


@contextlib.contextmanager
def vault(bw: Bw | None = None) -> Iterator[Bw]:
    """An unlocked vault for one job; always locked again afterwards."""
    bw = bw or Bw()
    try:
        bw.open()
        yield bw
    finally:
        bw.close()


# --------------------------------------------------------------------------- picking items

def _in_folder(items: list[dict], folder: str | None) -> list[dict]:
    return [i for i in items if i.get("folderId") == folder] if folder else items


def pick_login(items: list[dict], page_url: str, folder: str | None = None) -> dict | None:
    """The saved login for this exact site (same rules as the Hermes vault: same host or a subdomain, https)."""
    for item in _in_folder(items, folder):
        if item.get("type") != LOGIN:
            continue
        for uri in (item.get("login") or {}).get("uris") or []:
            # Logins imported from Chrome are often saved as http://; they are only ever typed on the https site.
            origin = _origin(str(uri.get("uri") or "")).replace("http://", "https://", 1)
            # A login saved on www.shop.com also counts on account.shop.com (Bitwarden's own default, base domain).
            bare = origin.replace("://www.", "://", 1)
            if same_site(origin, page_url) or same_site(bare, page_url):
                return item
    return None


def _norm(name: str) -> str:
    return "".join(c for c in str(name or "").lower() if c.isalnum())


def pick_named(items: list[dict], kind: int, name: str, folder: str | None = None) -> dict | None:
    """The item of this type with this name, ignoring case, spaces and dashes ("ghostbot card" = "Ghost Bot card")."""
    want = _norm(name)
    hits = [i for i in _in_folder(items, folder) if i.get("type") == kind and _norm(i.get("name")) == want]
    return hits[0] if hits else None


def identity_names(items: list[dict], folder: str | None = None) -> list[str]:
    """The saved identities' names only (owner's choice, 20 Dec 2026: he picks the delivery details every order)."""
    return [str(i.get("name") or "")[:40] for i in _in_folder(items, folder) if i.get("type") == IDENTITY]


def pick_identity(items: list[dict], name: str = "", folder: str | None = None) -> dict:
    """The identity the owner chose for this order. There is no default, even with only one saved: with no name, a
    plain error lists the names (names only) so the Buyer asks him."""
    names = ", ".join(f'"{n}"' for n in identity_names(items, folder))
    if not names:
        raise BuyerError("No delivery details (identities) are saved in Bitwarden.")
    if not name:
        raise BuyerError(f"Ask the owner which delivery details to use for this order: {names}. Then pass his choice.")
    hit = pick_named(items, IDENTITY, name, folder)
    if not hit:
        raise BuyerError(f'No delivery details called "{name[:40]}". Saved: {names}.')
    return hit


def _origin(uri: str) -> str:
    uri = uri.strip()
    if uri and "://" not in uri:
        uri = "https://" + uri
    parts = urlsplit(uri)
    return f"{parts.scheme}://{parts.netloc}" if parts.scheme and parts.netloc else ""


# --------------------------------------------------------------------------- values for the page (hub only)

def login_values(item: dict) -> dict:
    login = item.get("login") or {}
    return {k: v for k, v in (("username", login.get("username")), ("password", login.get("password"))) if v}


def card_values(item: dict) -> dict:
    card = item.get("card") or {}
    month = str(card.get("expMonth") or "").zfill(2) if card.get("expMonth") else ""
    year = str(card.get("expYear") or "")
    out = {"cardholder": card.get("cardholderName"), "number": card.get("number"), "cvv": card.get("code"),
           "exp_month": month, "exp_year": year,
           "exp": f"{month}/{year[-2:]}" if month and year else ""}
    return {k: v for k, v in out.items() if v}


def identity_values(item: dict) -> dict:
    who = item.get("identity") or {}
    first, last = who.get("firstName") or "", who.get("lastName") or ""
    out = {"email": who.get("email"), "phone": who.get("phone"), "first_name": first, "last_name": last,
           "full_name": " ".join(x for x in (first, last) if x), "company": who.get("company"),
           "address1": who.get("address1"), "address2": who.get("address2"), "city": who.get("city"),
           "state": who.get("state"), "postal_code": who.get("postalCode"), "country": who.get("country")}
    return {k: v for k, v in out.items() if v}


def mask_email(email: str) -> str:
    name, _, domain = (email or "").partition("@")
    return f"{name[:1]}***@{domain}" if name and domain else ""


def mask_phone(phone: str) -> str:
    digits = "".join(c for c in phone or "" if c.isdigit())
    if len(digits) < 6:
        return ""
    return ("+" if (phone or "").strip().startswith("+") else "") + digits[:3] + " *** " + digits[-2:]
