"""Librarian's search index of khalil's course materials (KHA-130). Read-only on the folder.

    PY=~/GhostHermes/hermes-agent/venv/bin/python
    $PY scripts/bots/materials_index.py build            # (re)index ~/Desktop/studies, only changed files
    $PY scripts/bots/materials_index.py search "regression assumptions" [--limit 8]
    $PY scripts/bots/materials_index.py stats

One row per PDF page, PPTX slide or DOCX part, in an SQLite FTS5 table at
~/GhostHermes/profiles/librarian/index/materials.db. Search hits give the file, the page/slide and a snippet.
PDF text comes from macOS PDFKit (pdftext.swift, compiled on first use); scanned PDFs without text are listed
as "no text" so the Librarian can say so.
"""
from __future__ import annotations

import argparse
import json
import re
import sqlite3
import subprocess
import sys
import time
import zipfile
from pathlib import Path

FOLDER = Path.home() / "Desktop" / "studies"
OUT = Path.home() / "GhostHermes" / "profiles" / "librarian" / "index"
DB = OUT / "materials.db"
SWIFT_SRC = Path(__file__).resolve().parent / "pdftext.swift"
PDFTEXT = OUT / "pdftext"
KINDS = {".pdf", ".pptx", ".docx"}
SKIP_DIRS = (".app", ".git")
PDF_TIMEOUT = 180  # seconds for one PDF (big textbooks)
MAX_CHARS = 20000  # per page/slide row


def pdftext() -> Path:
    if not PDFTEXT.exists() or PDFTEXT.stat().st_mtime < SWIFT_SRC.stat().st_mtime:
        OUT.mkdir(parents=True, exist_ok=True)
        subprocess.run(["swiftc", "-O", str(SWIFT_SRC), "-o", str(PDFTEXT)], check=True, capture_output=True)
    return PDFTEXT


def files() -> list[Path]:
    out = []
    for p in FOLDER.rglob("*"):
        if p.suffix.lower() not in KINDS or p.name.startswith(("~$", ".")):
            continue
        if any(part.endswith(SKIP_DIRS) for part in p.relative_to(FOLDER).parts[:-1]):
            continue
        if p.is_file():
            out.append(p)
    return sorted(out)


def _xml_text(xml: str) -> str:
    """The visible text runs of a PowerPoint (<a:t>) or Word (<w:t>) XML part."""
    runs = re.findall(r"<(?:a|w):t(?:\s[^>]*)?>([^<]*)</(?:a|w):t>", xml)
    return re.sub(r"\s+", " ", " ".join(runs)).strip()


def read_pdf(path: Path) -> list[tuple[str, str]]:
    res = subprocess.run([str(pdftext()), str(path)], capture_output=True, timeout=PDF_TIMEOUT)
    data = json.loads(res.stdout or b"{}")
    if data.get("error"):
        raise ValueError(data["error"])
    return [(f"page {i + 1}", t) for i, t in enumerate(data.get("pages") or [])]


def read_pptx(path: Path) -> list[tuple[str, str]]:
    with zipfile.ZipFile(path) as z:
        names = sorted((n for n in z.namelist() if re.fullmatch(r"ppt/slides/slide\d+\.xml", n)),
                       key=lambda n: int(re.search(r"(\d+)", n.rsplit("/", 1)[1]).group(1)))
        return [(f"slide {int(re.search(r'(\d+)', n.rsplit('/', 1)[1]).group(1))}",
                 _xml_text(z.read(n).decode("utf-8", "replace"))) for n in names]


def read_docx(path: Path) -> list[tuple[str, str]]:
    with zipfile.ZipFile(path) as z:
        xml = z.read("word/document.xml").decode("utf-8", "replace")
    paras = [_xml_text(p) for p in re.split(r"</w:p>", xml)]
    paras = [p for p in paras if p]
    chunks, cur = [], ""
    for p in paras:  # ~2,000-character parts, since a .docx has no fixed pages
        cur = f"{cur} {p}".strip()
        if len(cur) > 2000:
            chunks.append(cur)
            cur = ""
    if cur:
        chunks.append(cur)
    return [(f"part {i + 1} of {len(chunks)}", c) for i, c in enumerate(chunks)]


READERS = {".pdf": read_pdf, ".pptx": read_pptx, ".docx": read_docx}


def connect() -> sqlite3.Connection:
    OUT.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DB)
    db.executescript("""
        CREATE TABLE IF NOT EXISTS files(path TEXT PRIMARY KEY, mtime REAL, size INTEGER, parts INTEGER,
                                         chars INTEGER, status TEXT);
        CREATE VIRTUAL TABLE IF NOT EXISTS pages USING fts5(path UNINDEXED, subject, ref UNINDEXED, text,
                                                            tokenize='porter unicode61');
    """)
    return db


def build() -> dict:
    db = connect()
    known = {r[0]: (r[1], r[2]) for r in db.execute("SELECT path, mtime, size FROM files")}
    seen, done, failed, started = set(), 0, 0, time.time()
    for f in files():
        rel = str(f.relative_to(FOLDER))
        seen.add(rel)
        st = f.stat()
        if known.get(rel) == (st.st_mtime, st.st_size):
            continue
        db.execute("DELETE FROM pages WHERE path = ?", (rel,))
        try:
            parts = READERS[f.suffix.lower()](f)
            chars = sum(len(t) for _, t in parts)
            status = "ok" if chars > 200 else "no text"
        except Exception as exc:  # noqa: BLE001 - one bad file must not stop the index
            parts, chars, status = [], 0, f"error: {type(exc).__name__}: {str(exc)[:80]}"
            failed += 1
        subject = rel.split("/", 1)[0]
        db.executemany("INSERT INTO pages(path, subject, ref, text) VALUES (?,?,?,?)",
                       [(rel, subject, ref, t[:MAX_CHARS]) for ref, t in parts if t.strip()])
        db.execute("REPLACE INTO files VALUES (?,?,?,?,?,?)", (rel, st.st_mtime, st.st_size, len(parts), chars, status))
        db.commit()
        done += 1
        if done % 25 == 0:
            print(f"  {done} files indexed ({time.time() - started:.0f} s)", flush=True)
    gone = set(known) - seen
    for rel in gone:
        db.execute("DELETE FROM pages WHERE path = ?", (rel,))
        db.execute("DELETE FROM files WHERE path = ?", (rel,))
    db.commit()
    return {"indexed": done, "failed": failed, "removed": len(gone), "seconds": round(time.time() - started), **stats(db)}


def stats(db: sqlite3.Connection | None = None) -> dict:
    db = db or connect()
    n_files, n_parts, n_chars = db.execute("SELECT count(*), coalesce(sum(parts),0), coalesce(sum(chars),0) FROM files").fetchone()
    by = dict(db.execute("SELECT status, count(*) FROM files GROUP BY status").fetchall())
    return {"files": n_files, "pagesAndSlides": n_parts, "characters": n_chars, "status": by,
            "dbMB": round(DB.stat().st_size / 1e6, 1) if DB.exists() else 0}


def search(query: str, limit: int = 8) -> list[dict]:
    db = connect()
    words = re.findall(r"[\w-]+", query)
    match = " OR ".join(f'"{w}"' for w in words if len(w) > 2) or '""'
    rows = db.execute(
        "SELECT path, ref, snippet(pages, 3, '[', ']', ' ... ', 24), bm25(pages) FROM pages WHERE pages MATCH ? "
        "ORDER BY bm25(pages) LIMIT ?", (match, limit)).fetchall()
    return [{"file": str(FOLDER / p), "ref": r, "snippet": s} for p, r, s, _ in rows]


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("build")
    sub.add_parser("stats")
    s = sub.add_parser("search")
    s.add_argument("query")
    s.add_argument("--limit", type=int, default=8)
    args = ap.parse_args()
    if args.cmd == "build":
        print(json.dumps(build(), indent=1))
    elif args.cmd == "stats":
        print(json.dumps(stats(), indent=1))
    else:
        hits = search(args.query, args.limit)
        if not hits:
            print("Nothing found in khalil's course materials.")
        for h in hits:
            print(f"{h['file']} | {h['ref']}\n    {h['snippet']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
