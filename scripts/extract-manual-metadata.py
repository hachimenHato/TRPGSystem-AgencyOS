import json
import sys
from pathlib import Path

from pypdf import PdfReader
from pypdf.generic import ArrayObject, Destination


def normalize_uri(value):
    uri = str(value or "").strip()
    if uri.lower().startswith("file:www."):
        return f"https://{uri[5:]}"
    if uri.lower().startswith("www."):
        return f"https://{uri}"
    return uri


def page_reference_key(value):
    if hasattr(value, "idnum"):
        return (int(value.idnum), int(getattr(value, "generation", 0)))
    reference = getattr(value, "indirect_reference", None)
    if reference is not None:
        return (int(reference.idnum), int(getattr(reference, "generation", 0)))
    return None


def destination_page(reader, destination, page_by_reference):
    if destination is None:
        return None
    if isinstance(destination, str):
        destination = reader.named_destinations.get(destination)
    if isinstance(destination, Destination):
        try:
            index = reader.get_destination_page_number(destination)
            return index + 1 if index >= 0 else None
        except Exception:
            return None
    if isinstance(destination, (ArrayObject, list, tuple)) and destination:
        return page_by_reference.get(page_reference_key(destination[0]))
    return None


def extract_outline(reader):
    def walk(entries):
        result = []
        for entry in entries:
            if isinstance(entry, list):
                if result:
                    result[-1]["children"] = walk(entry)
                continue
            title = str(getattr(entry, "title", "")).strip()
            try:
                page_index = reader.get_destination_page_number(entry)
            except Exception:
                page_index = -1
            if title and page_index >= 0:
                result.append({"title": title, "physicalPage": page_index + 1, "children": []})
        return result

    return walk(reader.outline)


def extract_links(reader):
    page_by_reference = {
        page_reference_key(page.indirect_reference): index + 1
        for index, page in enumerate(reader.pages)
    }
    links = []
    unresolved = 0
    for page_index, page in enumerate(reader.pages):
        media = page.mediabox
        page_width = float(media.width)
        page_height = float(media.height)
        page_left = float(media.left)
        page_bottom = float(media.bottom)
        if not page_width or not page_height:
            continue
        for annotation_ref in page.get("/Annots", []):
            try:
                annotation = annotation_ref.get_object()
                if str(annotation.get("/Subtype")) != "/Link":
                    continue
                raw_rect = [float(value) for value in annotation.get("/Rect", [])]
                if len(raw_rect) != 4:
                    continue
                left, right = sorted((raw_rect[0], raw_rect[2]))
                bottom, top = sorted((raw_rect[1], raw_rect[3]))
                record = {
                    "physicalPage": page_index + 1,
                    "rect": {
                        "x": (left - page_left) / page_width,
                        "y": (bottom - page_bottom) / page_height,
                        "width": (right - left) / page_width,
                        "height": (top - bottom) / page_height,
                    },
                }
                action = annotation.get("/A")
                action = action.get_object() if hasattr(action, "get_object") else action
                action_type = str(action.get("/S")) if action else ""
                if action_type == "/URI":
                    uri = normalize_uri(action.get("/URI"))
                    if not uri:
                        continue
                    record["uri"] = uri
                else:
                    destination = annotation.get("/Dest")
                    if destination is None and action_type == "/GoTo":
                        destination = action.get("/D")
                    target_page = destination_page(reader, destination, page_by_reference)
                    if target_page is None:
                        unresolved += 1
                        continue
                    record["targetPhysicalPage"] = target_page
                links.append(record)
            except Exception:
                unresolved += 1
    return links, unresolved


def main():
    root = Path(__file__).resolve().parents[1]
    source = Path(sys.argv[1]) if len(sys.argv) > 1 else root / "pdfbook" / "TriangleAgency.pdf"
    output = Path(sys.argv[2]) if len(sys.argv) > 2 else root / "pdfbook" / "manual-metadata.json"
    reader = PdfReader(source)
    links, unresolved = extract_links(reader)
    payload = {
        "version": 1,
        "source": source.name,
        "physicalPageCount": len(reader.pages),
        "links": links,
        "outline": extract_outline(reader),
    }
    output.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Wrote {len(links)} links and {len(payload['outline'])} top-level outline entries to {output}")
    if unresolved:
        print(f"Skipped {unresolved} unresolved annotations")


if __name__ == "__main__":
    main()
