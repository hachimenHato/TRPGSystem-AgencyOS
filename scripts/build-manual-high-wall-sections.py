#!/usr/bin/env python3
"""Rebuild high-wall tag regions in pdfbook/reader-config.json.

The Triangle Agency manual prints a marker such as T3 or U2 in the outer page
margin.  This script reads those markers from the source PDF and turns them
into server-side access regions.  The generated JSON remains intentionally
editable: rerun this script only when the source PDF or the mapping needs to be
rebuilt.
"""

from __future__ import annotations

import argparse
import json
import re
from collections import Counter
from pathlib import Path

import pdfplumber


TAG_PATTERN = re.compile(r"^[A-Z](?:[1-9]|1\d)$")
TOP_SNAP = 0.04


def tag_rank(tag: str) -> int:
    return (ord(tag[0]) - ord("A")) * 100 + int(tag[1:])


def detect_page_tags(page: pdfplumber.page.Page) -> list[dict]:
    tags = []
    for word in page.extract_words(extra_attrs=["size"]):
        text = str(word.get("text", "")).strip().upper()
        size = float(word.get("size") or 0)
        x0 = float(word.get("x0") or 0)
        x1 = float(word.get("x1") or 0)
        if not TAG_PATTERN.fullmatch(text):
            continue
        if not 18 <= size <= 30:
            continue
        if x0 > 88 and x1 < page.width - 88:
            continue
        tags.append({"tag": text, "top": float(word["top"]) / float(page.height)})
    tags.sort(key=lambda item: item["top"])
    return tags


def monotonic_filter(pages: dict[int, list[dict]]) -> dict[int, list[dict]]:
    """Discard hidden/bleed-through text while preserving continuation labels."""
    highest_rank = -1
    filtered: dict[int, list[dict]] = {}
    for page_number in sorted(pages):
        page_tags = []
        seen = set()
        for item in pages[page_number]:
            tag = item["tag"]
            rank = tag_rank(tag)
            if tag in seen or rank < highest_rank:
                continue
            seen.add(tag)
            page_tags.append(item)
            highest_rank = max(highest_rank, rank)
        filtered[page_number] = page_tags
    return filtered


def append_section(sections: list[dict], tag: str, page: int, y0: float, y1: float) -> None:
    y0 = max(0.0, min(1.0, y0))
    y1 = max(y0, min(1.0, y1))
    if not tag or y1 - y0 < 0.002:
        return
    sections.append({
        "tag": tag,
        "physicalPage": page,
        "region": {
            "x": 0,
            "y": round(y0, 4),
            "width": 1,
            "height": round(y1 - y0, 4),
        },
    })


def build_sections(pages: dict[int, list[dict]], start_page: int, end_page: int) -> list[dict]:
    sections: list[dict] = []
    current_tag = ""
    for page_number in range(start_page, end_page + 1):
        tags = pages.get(page_number, [])
        if not tags:
            append_section(sections, current_tag, page_number, 0, 1)
            continue

        first = tags[0]
        first_y = 0.0 if first["top"] <= TOP_SNAP else first["top"]
        if current_tag and first_y > 0 and first["tag"] != current_tag:
            append_section(sections, current_tag, page_number, 0, first_y)

        for index, item in enumerate(tags):
            y0 = item["top"]
            if index == 0 and item["top"] <= TOP_SNAP:
                y0 = 0.0
            y1 = tags[index + 1]["top"] if index + 1 < len(tags) else 1.0
            append_section(sections, item["tag"], page_number, y0, y1)
        current_tag = tags[-1]["tag"]
    return sections


def validate_catalog(sections: list[dict]) -> None:
    tags = sorted({section["tag"] for section in sections}, key=tag_rank)
    if not tags:
        raise RuntimeError("No high-wall tags were detected")
    missing = []
    by_letter: dict[str, list[int]] = {}
    for tag in tags:
        by_letter.setdefault(tag[0], []).append(int(tag[1:]))
    for letter, values in by_letter.items():
        expected = set(range(min(values), max(values) + 1))
        missing.extend(f"{letter}{number}" for number in sorted(expected - set(values)))
    if missing:
        raise RuntimeError(f"Detected catalog has gaps: {', '.join(missing)}")


def main() -> None:
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser()
    parser.add_argument("--pdf", type=Path, default=root / "pdfbook" / "TriangleAgency.pdf")
    parser.add_argument("--config", type=Path, default=root / "pdfbook" / "reader-config.json")
    parser.add_argument("--start-page", type=int, default=202)
    parser.add_argument("--end-page", type=int, default=297)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    raw_pages: dict[int, list[dict]] = {}
    with pdfplumber.open(args.pdf) as pdf:
        if args.end_page > len(pdf.pages):
            raise RuntimeError(f"PDF has only {len(pdf.pages)} pages")
        for physical_page in range(args.start_page, args.end_page + 1):
            raw_pages[physical_page] = detect_page_tags(pdf.pages[physical_page - 1])

    pages = monotonic_filter(raw_pages)
    sections = build_sections(pages, args.start_page, args.end_page)
    validate_catalog(sections)
    tag_counts = Counter(section["tag"] for section in sections)
    tags = sorted(tag_counts, key=tag_rank)

    config = json.loads(args.config.read_text(encoding="utf-8"))
    access = config.setdefault("manualAccess", {})
    access["highWallSections"] = sections
    access["highWallTagCatalog"] = [
        {"tag": tag, "sectionCount": tag_counts[tag]}
        for tag in tags
    ]

    if not args.dry_run:
        args.config.write_text(json.dumps(config, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(f"Detected {len(tags)} tags and generated {len(sections)} page regions.")
    print(f"Range: {tags[0]} .. {tags[-1]}")


if __name__ == "__main__":
    main()
