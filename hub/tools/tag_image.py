"""Write a picture's details into the image file itself, so the chat shows only the picture.

Bots run:  python tag_image.py <image> --title "..." --source "<page link>" --note "..." [--author "..."]
JPEG and WebP get EXIF (ImageDescription, Artist, Windows Title/Comment, UserComment), PNG gets text chunks
(Title, Description, Source, Author, Comment). Windows shows them under the file's Properties > Details, and
iPhone Photos shows the caption. Needs Pillow; without it, or for another format, it leaves the file as it is and
says so (the bot then sends the picture without the details, which is fine).
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

DESCRIPTION, ARTIST, COPYRIGHT, USER_COMMENT = 0x010E, 0x013B, 0x8298, 0x9286
XP_TITLE, XP_COMMENT, XP_SUBJECT = 0x9C9B, 0x9C9C, 0x9C9F


def _xp(text: str) -> bytes:
    return (text + "\0").encode("utf-16-le")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("image")
    ap.add_argument("--title", default="")
    ap.add_argument("--source", default="", help="the page or file the picture came from")
    ap.add_argument("--note", default="", help="anything else worth keeping: date, place, licence")
    ap.add_argument("--author", default="")
    args = ap.parse_args()
    path = Path(args.image)
    if not path.is_file():
        print(f"not found: {path}")
        return 1
    caption = " | ".join(x for x in (args.title, args.note, f"Source: {args.source}" if args.source else "") if x)
    if not caption and not args.author:
        print("nothing to write")
        return 0
    try:
        from PIL import Image, PngImagePlugin
    except ImportError:
        print("Pillow is not installed here: send the picture as it is")
        return 0
    with Image.open(path) as img:
        fmt = (img.format or "").upper()
        img.load()
        if fmt == "PNG":
            info = PngImagePlugin.PngInfo()
            for key, value in (("Title", args.title), ("Description", caption), ("Source", args.source),
                               ("Author", args.author), ("Comment", args.note)):
                if value:
                    info.add_itxt(key, value)
            img.save(path, "PNG", pnginfo=info)
        elif fmt in ("JPEG", "MPO", "WEBP"):
            exif = img.getexif()
            if caption:
                exif[DESCRIPTION] = caption
                exif[XP_COMMENT] = _xp(caption)
                exif[USER_COMMENT] = b"UNICODE\0" + caption.encode("utf-16-be")
            if args.title:
                exif[XP_TITLE] = _xp(args.title)
                exif[XP_SUBJECT] = _xp(args.title)
            if args.author:
                exif[ARTIST] = args.author
            if args.source:
                exif[COPYRIGHT] = f"Source: {args.source}"
            if fmt == "WEBP":
                img.save(path, "WEBP", exif=exif.tobytes(), quality=95)
            else:
                img.save(path, "JPEG", exif=exif.tobytes(), quality="keep" if img.format == "JPEG" else 95)
        else:
            print(f"{fmt or 'this'} images can't hold details: send the picture as it is")
            return 0
    print(f"details saved in {path.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
