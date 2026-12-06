"""Tauri refuses unknown keys: a `_comment` in a Tauri config stopped the friend's Mac build (6 Dec 2026)."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2] / "app" / "src-tauri"


def test_tauri_configs_have_no_comment_keys():
    for path in ROOT.glob("tauri*.conf.json"):
        data = json.loads(path.read_text(encoding="utf-8"))

        def walk(node):
            if isinstance(node, dict):
                assert not any(k.startswith("_") for k in node), f"{path.name}: Tauri rejects keys like {list(node)}"
                for v in node.values():
                    walk(v)
            elif isinstance(node, list):
                for v in node:
                    walk(v)
        walk(data)


if __name__ == "__main__":
    test_tauri_configs_have_no_comment_keys()
    print("Tauri configs: no comment keys.")
