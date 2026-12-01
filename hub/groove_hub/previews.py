"""Tables for the in-app file viewer: CSV, TSV and Excel (.xlsx) turned into rows, with the standard library only.

Both apps ask for `...?as=table` on a file or upload URL and get {"sheets": [{"name", "rows", "cut"}]}.
Big files are cut to the first rows and columns so the viewer stays quick; the full file still opens in Excel.
"""
from __future__ import annotations

import csv
import io
import posixpath
import re
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

MAX_ROWS = 1000
MAX_COLS = 60
MAX_SHEETS = 12
MAX_BYTES = 40 * 1024 * 1024
TABLE_EXT = {".csv", ".tsv", ".xlsx"}

_NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
       "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
       "pr": "http://schemas.openxmlformats.org/package/2006/relationships"}
_REF = re.compile(r"([A-Z]+)(\d+)")


def _text(data: bytes) -> str:
    for enc in ("utf-8-sig", "cp1252"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace")


def _trim(rows: list[list[str]]) -> tuple[list[list[str]], bool]:
    cut = len(rows) > MAX_ROWS or any(len(r) > MAX_COLS for r in rows[:MAX_ROWS])
    rows = [r[:MAX_COLS] for r in rows[:MAX_ROWS]]
    while rows and not any(c.strip() for c in rows[-1]):
        rows.pop()
    width = max((len(r) for r in rows), default=0)
    return [r + [""] * (width - len(r)) for r in rows], cut


def delimited(data: bytes, tab: bool = False) -> dict:
    text = _text(data)
    delim = "\t" if tab else ","
    if not tab:
        try:
            delim = csv.Sniffer().sniff(text[:4096], delimiters=",;\t|").delimiter
        except csv.Error:
            pass
    rows, cut = _trim([row for _, row in zip(range(MAX_ROWS + 1), csv.reader(io.StringIO(text), delimiter=delim))])
    return {"sheets": [{"name": "Sheet 1", "rows": rows, "cut": cut}]}


def _col(letters: str) -> int:
    n = 0
    for ch in letters:
        n = n * 26 + ord(ch) - 64
    return n - 1


def _number(raw: str) -> str:
    try:
        value = float(raw)
    except ValueError:
        return raw
    if value.is_integer() and abs(value) < 1e15:
        return str(int(value))
    return f"{value:.10g}"


def _strings(z: zipfile.ZipFile) -> list[str]:
    if "xl/sharedStrings.xml" not in z.namelist():
        return []
    root = ET.fromstring(z.read("xl/sharedStrings.xml"))
    return ["".join(t.text or "" for t in si.iter(f"{{{_NS['m']}}}t")) for si in root.findall("m:si", _NS)]


def _sheets(z: zipfile.ZipFile) -> list[tuple[str, str]]:
    book = ET.fromstring(z.read("xl/workbook.xml"))
    rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
    target = {r.get("Id"): r.get("Target", "") for r in rels.findall("pr:Relationship", _NS)}
    out = []
    for sheet in book.iterfind("m:sheets/m:sheet", _NS):
        ref = target.get(sheet.get(f"{{{_NS['r']}}}id"), "")
        path = ref.lstrip("/") if ref.startswith("/") else posixpath.normpath(posixpath.join("xl", ref))
        out.append((sheet.get("name", "Sheet"), path))
    return out[:MAX_SHEETS]


def _sheet_rows(z: zipfile.ZipFile, path: str, strings: list[str]) -> tuple[list[list[str]], bool]:
    rows: list[list[str]] = []
    if path not in z.namelist():
        return rows, False
    root = ET.fromstring(z.read(path))
    for i, row in enumerate(root.iterfind("m:sheetData/m:row", _NS)):
        at = int(row.get("r", i + 1)) - 1
        if at > MAX_ROWS:
            break
        while len(rows) < at:
            rows.append([])
        cells: list[str] = []
        for c in row.findall("m:c", _NS):
            m = _REF.match(c.get("r", ""))
            col = _col(m.group(1)) if m else len(cells)
            if col > MAX_COLS:
                continue
            kind = c.get("t", "n")
            v = c.find("m:v", _NS)
            raw = v.text if v is not None and v.text is not None else ""
            if kind == "s":
                value = strings[int(raw)] if raw.isdigit() and int(raw) < len(strings) else ""
            elif kind == "inlineStr":
                value = "".join(t.text or "" for t in c.iter(f"{{{_NS['m']}}}t"))
            elif kind == "b":
                value = "TRUE" if raw == "1" else "FALSE"
            elif kind in ("str", "e"):
                value = raw
            else:
                value = _number(raw) if raw else ""
            while len(cells) < col:
                cells.append("")
            cells.append(value)
        rows.append(cells)
    return _trim(rows)


def workbook(data: bytes) -> dict:
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        strings = _strings(z)
        sheets = []
        for name, path in _sheets(z):
            rows, cut = _sheet_rows(z, path, strings)
            sheets.append({"name": name, "rows": rows, "cut": cut})
    return {"sheets": sheets}


def table(path: Path) -> dict:
    """Rows of a CSV, TSV or .xlsx file. Raises ValueError for anything else or a broken file."""
    ext = path.suffix.lower()
    if ext not in TABLE_EXT:
        raise ValueError("This file is not a table.")
    if path.stat().st_size > MAX_BYTES:
        raise ValueError("This file is too big to preview. Open it in Excel instead.")
    data = path.read_bytes()
    if ext == ".xlsx":
        try:
            return workbook(data)
        except (zipfile.BadZipFile, KeyError, ET.ParseError) as exc:
            raise ValueError("This Excel file could not be read.") from exc
    return delimited(data, tab=ext == ".tsv")
