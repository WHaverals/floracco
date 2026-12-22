"""Page pointers from the printed sources to the words of the activity phrases.

For each word form of the phrases in use: the places where that word is a headword in a
dictionary printed before 1900. A pointer is the work, the printed page, the headword as
printed and a link to the scan. It holds no text of any source. The platform shows the
pointers on a word's page (``review_server.printed_pointers``), where a reader follows one
to the scan and reads the entry there.

What counts as "is a headword": the headword is that one word and nothing else, in the same
spelling once the word layer's habits are set aside (``reference_words.spelling_key``), or
in its other number (*seta* / *sete*, *cambio* / *cambi*, *banco* / *banchi*). One habit is
kept apart: a doubled consonant must be doubled in both, since in a dictionary it tells
words apart (SETTE is not *sete*, PANE is not *panni*). A headword of several words (ARTI E
MESTIERI for *arte*) is no pointer, and neither is a page that only mentions the word. A
work is pointed to once per headword, at the first page that has it, once per page, and
only where the printed page is known (a work printed without page numbers is pointed to by
its headword). In a dictionary of several volumes a heading counts
only within the letters of its volume (``VOLUME_LETTERS``). A link names the place the
scan's own reader gives the image, which in two scans is not the image number
(``LEFT_OUT_OF_READER``); a HathiTrust volume is addressed by its id and the image number
counted from 1. Where a copy has gatherings out of place, the page is the one printed on
the image (``OUT_OF_PLACE``).

Which works: the dictionaries printed before 1900, each with a link to its scan, and two
later works that are cited by page without a link, Edler 1934 and Setti 2010 (WH, 18 December
2026: a page reference is a citation; their text stays off the platform). Edler's entries
carry the image number of her scan, so her printed page is worked out from it; Setti's
headwords are taken from her glossary only.

Two dictionaries give the word in English: Florio 1611 and Baretti 1771 (WH, 20 December
2026). Florio's headwords are those of the proofread transcription, each with his page.
Baretti's are found in a machine reading of the scan (``source_index.tagged_entries``) and
his book has no page numbers (``UNPAGED``), so his pointer names the headword and links to
the image.

The sources and their index live in the private work folder (``workflows.source_index``).
This module writes one file, where it is told to::

    python -m workflows.source_pointers --db DATA/sqlite/main.db \\
        --out DATA/derived/reference/printed_pointers.json
"""

from __future__ import annotations

import argparse
import json
import re
import unicodedata
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path
from typing import Any
from urllib.parse import quote

from workflows import reference_words as rw
from workflows import source_index as si

BEFORE = 1900            # works printed before this year get a link to their scan
PER_WORK = 3             # at most this many headwords of one work for one word
# Later works cited by page, without a link (WH, 18 December 2026). Their text is in copyright
# or unchecked and is shown nowhere; a pointer holds the page and the headword only.
CITED_BY_PAGE = frozenset({"edler1934", "setti2010"})
# Works kept as a list of entries, each with the image number of its scan, so the printed
# page is worked out from it. Edler's images are counted from 1 and her printed page is 26
# less: checked on the scan at images 204 (p. 178), 296 (p. 270), 297 (p. 271) and 323 (p. 297).
# Florio's headwords come from the proofread transcription (Project Gutenberg no. 56200), which
# keeps his page numbers; the Wellcome Library's scan has page n at image n + 24, counted from
# 0 (the scan's own page list gives p. 76 at image 100, p. 376 at 400 and p. 564 at 588).
IMAGE_MINUS_PAGE = {"edler1934": 26, "florio1611": 24}
# A work printed without page numbers. Its pointers name the headword in place of a page.
# Baretti's dictionary of 1771 numbers only the first page of the alphabet (the scan's page
# list, read on 20 December 2026).
UNPAGED = frozenset({"baretti1771"})
# Setti's book is more than its glossary. Her headwords are taken between the first and the
# last page that carry this running head, which is no headword itself.
GLOSSARY_HEAD = {"setti2010": "GLOSSARIO"}
# Images that the Internet Archive's reader does not show: a page photographed twice, where
# one take was set aside, and the colour cards at either end. The reader counts the
# images it shows, so the place a link names is the image number less the left-out images
# before it. Read on 18 December 2026 from each scan's own page list at the archive (the
# leaves marked addToAccessFormats false in its scandata file); the eight other archive scans
# that are pointed to leave nothing out. A new archive scan needs the same look.
LEFT_OUT_OF_READER: dict[str, frozenset[int]] = {
    "baldass12": frozenset({
        0, 114, 115, 232, 233, 320, 321, 358, 359, 402, 403, 406, 407, 410, 411, 504, 505,
        518, 519, 532, 533, 550, 551, 552, 553, 558, 559, 582, 583, 590, 591, 610, 611, 656,
        657, 698, 699, 722, 723, 730, 731, 832, 833, 840, 841, 873, 874, 875,
    }),
    "baldass34": frozenset({
        0, 40, 41, 214, 215, 228, 229, 280, 281, 374, 375, 430, 431, 432, 433, 440, 441,
        448, 449, 452, 453, 462, 463, 466, 467, 476, 477, 484, 485, 508, 509, 606, 607, 612,
        613, 620, 621, 622, 623, 624, 625, 634, 635, 648, 649, 662, 663, 666, 667, 694, 695,
        706, 707, 758, 759, 878, 879, 884, 885, 890, 891, 896, 897, 898, 899, 906, 907, 910,
        911, 913, 914, 915,
    }),
    # the colour cards and the set-aside takes at either end (page lists read on 20 December 2026)
    "florio1611": frozenset({0, 727}),
    "baretti1771": frozenset({0, 749, 750, 751, 752, 753, 754, 755}),
}
# Gatherings that sit out of place in the copy that was scanned, each as (first image, last
# image, image number less printed page), the images numbered as the index numbers them, from
# 0. In the California copy of D'Alberti's first volume pp. 193-200 and 201-208 have changed
# places and pp. 505-512 are bound after p. 608, so pp. 513-608 come eight images early. Read
# on 19 December 2026 off the running heads at each seam (HathiTrust images 292-293, 300-301,
# 308-309, 604-605, 700-701 and 708-709). Found by listing, per scan, the runs of images that
# share one difference between image number and page number; a new scan needs the same look.
OUT_OF_PLACE: dict[str, tuple[tuple[int, int, int], ...]] = {
    "dalberti1": ((292, 299, 91), (300, 307, 107), (604, 699, 91), (700, 707, 195)),
}
# The letters a volume of an alphabetical dictionary holds, first and last. A heading outside
# them is no entry of that volume: the tail of a word broken at the foot of a column (CARBO- /
# NETTI under CARBONETTO) or the FINE that closes a volume. D'Alberti's third volume, F-I on
# its title page, runs on through J.
VOLUME_LETTERS: dict[str, tuple[str, str]] = {
    "dalberti1": ("a", "ca"), "dalberti2": ("ce", "e"), "dalberti3": ("f", "j"),
    "dalberti4": ("k", "o"), "dalberti5": ("p", "r"), "dalberti6": ("s", "z"),
}
# singular and plural endings, the longer ones first: cambio / cambi, banco / banchi, seta / sete
_NUMBER_ENDINGS = (("io", "i"), ("co", "chi"), ("go", "ghi"), ("ca", "che"), ("ga", "ghe"),
                   ("o", "i"), ("a", "e"), ("e", "i"))
_DOUBLED = re.compile(r"([b-df-hj-np-tv-z])\1")


def other_number(key: str) -> set[str]:
    """The same key with the ending of its other number."""
    out: set[str] = set()
    if len(key) < 4:
        return out
    for singular, plural in _NUMBER_ENDINGS:
        if key.endswith(singular):
            out.add(key[: -len(singular)] + plural)
        if key.endswith(plural):
            out.add(key[: -len(plural)] + singular)
    out.discard(key)
    return out


def doubled(word: str) -> list[str]:
    """The doubled consonants of a word, in order (accents and capitals aside)."""
    folded = unicodedata.normalize("NFKD", word.lower())
    return _DOUBLED.findall("".join(ch for ch in folded if not unicodedata.combining(ch)))


def book_gaps(printed: dict[tuple[str, int], int | None]) -> dict[str, int]:
    """Per work, the difference between image number and printed page number that at
    least four in five of its numbered images share: a work with one run of page numbers."""
    gaps: dict[str, Counter] = defaultdict(Counter)
    for (book, leaf), page in printed.items():
        if page:
            gaps[book][leaf - page] += 1
    out = {}
    for book, counted in gaps.items():
        gap, votes = counted.most_common(1)[0]
        if votes >= 0.8 * sum(counted.values()):
            out[book] = gap
    return out


def settled_page(
    printed: dict[tuple[str, int], int | None], book: str, leaf: int, usual: int | None = None,
    reach: int = 8, drift: int = 5,
) -> int | None:
    """The printed page of an image. The numbers read off the images are sometimes misread,
    singly (Carena's 517 as 547) or over a stretch (his 170s as 470s), so the number on the
    image itself is asked last.

    The images around it come first: when at least three, and three in five, of the
    ``reach`` numbered images before and after agree on the difference between image number
    and page number, that difference gives the page. In a work with one run of page numbers
    (``usual``, from ``book_gaps``) they are believed only within ``drift`` of the usual
    difference, which is what an unnumbered plate or a missing leaf adds or takes; otherwise
    the usual difference gives the page. A scan of several volumes has no usual difference,
    and there the images nearby decide alone; where they do not agree, the number read off
    the image stands. A gathering known to sit out of place (``OUT_OF_PLACE``) has its own
    difference, which is asked before all of this."""
    for first, last, gap in OUT_OF_PLACE.get(book, ()):
        if first <= leaf <= last:
            return leaf - gap
    gaps = Counter(
        other - printed[(book, other)]
        for other in range(leaf - reach, leaf + reach + 1)
        if other != leaf and printed.get((book, other))
    )
    nearby = None
    if gaps:
        gap, votes = gaps.most_common(1)[0]
        if votes >= 3 and votes >= 0.6 * sum(gaps.values()):
            nearby = gap
    if usual is not None:
        gap = nearby if nearby is not None and abs(nearby - usual) <= drift else usual
        return leaf - gap if leaf - gap > 0 else None
    if nearby is not None and leaf - nearby > 0:
        return leaf - nearby
    return printed.get((book, leaf))


def reader_place(book: str, leaf: int) -> int | None:
    """Where the archive's reader has an image: its number among the images the reader
    shows, counted from 0. None for an image the reader leaves out."""
    left_out = LEFT_OUT_OF_READER.get(book, frozenset())
    if leaf in left_out:
        return None
    return leaf - sum(1 for other in left_out if other < leaf)


def in_volume(book: str, headword: str) -> bool:
    """Whether a heading falls within the letters its volume holds (``VOLUME_LETTERS``); a
    work with no letters given holds any."""
    if book not in VOLUME_LETTERS:
        return True
    first, last = VOLUME_LETTERS[book]
    folded = unicodedata.normalize("NFKD", headword.lower())
    letters = "".join(ch for ch in folded if ch.isalpha() and not unicodedata.combining(ch))
    return first <= letters[: len(first)] and letters[: len(last)] <= last


def scan_url(book: dict[str, Any], leaf: int, printed: int | None) -> str | None:
    """The address of one page of a work's scan, or of the work when the page cannot be
    addressed; none for a work without a public scan, and none for a work cited by page."""
    if book.get("id") in CITED_BY_PAGE:
        return None
    url = (book.get("url") or "").rstrip("/")
    if book.get("hathitrust"):  # HathiTrust counts a volume's images from 1 (its seq); the index counts from 0
        return f"https://babel.hathitrust.org/cgi/pt?id={quote(book['hathitrust'], safe='.')}&seq={leaf + 1}"
    if url.startswith("https://archive.org/details/"):
        place = reader_place(book.get("id", ""), leaf)
        return f"{url}/page/n{place}/mode/1up" if place is not None else url
    if url.startswith("https://books.google.com/books?id="):
        return f"{url}&pg=PA{printed}" if printed else url
    return url or None


def allowed(book: dict[str, Any]) -> bool:
    """A dictionary printed before 1900, or one of the later works cited by page."""
    if book.get("id") in CITED_BY_PAGE:
        return True
    year = book.get("year")
    return bool(book.get("dictionary")) and isinstance(year, int) and year < BEFORE


def edler_entries(pages: list[dict[str, Any]], book: str = "edler1934") -> list[dict[str, Any]]:
    """The headwords of a work kept as a list of entries (``IMAGE_MINUS_PAGE``: Edler's
    private edition, Florio's transcription), one entry a line, the headword before the
    first full stop, each with its printed page."""
    less = IMAGE_MINUS_PAGE[book]
    return [
        {"book": book, "leaf": p["leaf"], "printed_page": p["leaf"] - less, "layer": p["layer"],
         "headword": line.split(". ", 1)[0], "start": ""}
        for p in pages if p["book"] == book and p["leaf"] - less > 0
        for line in p["text"].split("\n") if line.strip()
    ]


def glossary_entries(found: list[dict[str, Any]], book: str) -> list[dict[str, Any]]:
    """The headwords of a work that stand in its glossary: on the pages from the first to
    the last that carry the glossary's running head."""
    head = GLOSSARY_HEAD[book]
    marked = [e["leaf"] for e in found if e["book"] == book and e["headword"].strip().upper() == head]
    if not marked:
        return []
    first, last = min(marked), max(marked) + 1
    return [
        e for e in found
        if e["book"] == book and first <= e["leaf"] <= last and e["headword"].strip().upper() != head
    ]


def select(
    entries: list[dict[str, Any]], words: list[str], books: dict[str, dict[str, Any]],
    printed: dict[tuple[str, int], int | None],
) -> dict[str, list[dict[str, Any]]]:
    """Per word, its pointers: oldest work first, then by page; a work once per headword
    (the first page that has it) and once per page (the headword in the word's own spelling
    before one in its other number), at most ``PER_WORK`` headwords of one work. ``entries``
    are headwords as ``source_index.entries`` finds them; ``printed`` gives the printed
    page of an image where one is known."""
    by_key: dict[str, list[tuple[dict[str, Any], str]]] = defaultdict(list)
    for e in entries:
        book = books.get(e["book"])
        if not book or not allowed(book):
            continue
        tokens = rw.words_of(si.clean(e["headword"]))
        if len(tokens) == 1 and in_volume(e["book"], tokens[0]):
            by_key[si.key(tokens[0])].append((e, tokens[0]))
    usual = book_gaps(printed)
    out: dict[str, list[dict[str, Any]]] = {}
    for word in words:
        key, twice = si.key(word), doubled(word)
        found = [
            (e, k != key)
            for k in (key, *sorted(other_number(key))) for e, head in by_key.get(k, ()) if doubled(head) == twice
        ]
        found.sort(key=lambda pair: (books[pair[0]["book"]]["year"], pair[0]["book"], pair[0]["leaf"], pair[1]))
        kept, seen, on_page, per_work = [], set(), set(), defaultdict(int)
        for e, _other in found:
            mark = (e["book"], si.key(rw.words_of(si.clean(e["headword"]))[0]))
            if mark in seen or per_work[e["book"]] >= PER_WORK:
                continue
            if reader_place(e["book"], e["leaf"]) is None:  # a take the archive set aside; the kept take is another image
                continue
            if e["book"] in UNPAGED:  # the work has no page numbers: the headword stands for the page
                page = None
            else:
                page = settled_page(printed, e["book"], e["leaf"], usual.get(e["book"])) or e.get("printed_page")
                if not page:  # a pointer is a work and a page; an image without a page number is none
                    continue
            seen.add(mark)
            url = scan_url(books[e["book"]], e["leaf"], page)
            # a second headword on a page already pointed to is the same line and the same link
            # (the link is part of the mark: one scan can hold two volumes, each with its p. 94)
            if (e["book"], page, url) in on_page:
                continue
            on_page.add((e["book"], page, url))
            per_work[e["book"]] += 1
            kept.append({"work": e["book"], "page": page, "headword": e["headword"], "url": url})
        if kept:
            out[word] = kept
    return out


def build(pages: list[dict[str, Any]], words: list[str], catalog: list[dict[str, Any]]) -> dict[str, Any]:
    """The pointers file: the works that have at least one pointer, and the pointers per
    word. Page numbers are worked out the way ``source_index.report`` does."""
    books = {b["id"]: b for b in catalog}
    pages = si.usable_pages(pages)
    for p in pages:  # a known difference between PDF page and printed page
        off = books.get(p["book"], {}).get("printed_offset")
        if off is not None and p.get("pdf_page"):
            p["printed_page"] = p["pdf_page"] - off if p["pdf_page"] > off else None
    printed: dict[tuple[str, int], int | None] = {}
    for p in pages:
        if p.get("printed_page") and not printed.get((p["book"], p["leaf"])):
            printed[(p["book"], p["leaf"])] = p["printed_page"]
    known = [{"book": b, "leaf": leaf, "text": str(n)} for (b, leaf), n in printed.items() if n]
    for b, off in si.page_offsets(known).items():  # images without a number, from the book's offset
        for p in pages:
            if p["book"] == b and not printed.get((b, p["leaf"])) and p["leaf"] - off > 0:
                printed[(b, p["leaf"])] = p["leaf"] - off
    for book, less in IMAGE_MINUS_PAGE.items():  # a work whose pages are kept by image number
        for (b, leaf) in list(printed):
            if b == book:
                printed[(b, leaf)] = leaf - less if leaf - less > 0 else None
    dictionaries = {b["id"] for b in catalog if allowed(b)}
    read = dictionaries - set(IMAGE_MINUS_PAGE)
    found = si.entries([p for p in pages if p["book"] in read], read)
    for book in GLOSSARY_HEAD:  # a work with a glossary inside it: the glossary's headwords only
        inside = glossary_entries(found, book)
        found = [e for e in found if e["book"] != book] + inside
    for book in IMAGE_MINUS_PAGE:
        if book in dictionaries:
            found += edler_entries(pages, book)
    per_word = select(found, words, books, printed)
    used = sorted({ptr["work"] for ptrs in per_word.values() for ptr in ptrs})
    return {
        "made": date.today().isoformat(),
        "works": {
            b: {k: books[b].get(k) for k in ("cite", "author", "title", "year", "place")} for b in used
        },
        "words": dict(sorted(per_word.items())),
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m workflows.source_pointers")
    ap.add_argument("--sources", type=Path, default=si.SOURCES)
    ap.add_argument("--db", type=Path, required=True, help="the main.db whose activity words are looked up")
    ap.add_argument("--out", type=Path, required=True, help="where to write printed_pointers.json")
    args = ap.parse_args(argv)
    idx = args.sources / "_index"
    pages = [p for f in sorted(idx.glob("pages_*.jsonl")) for p in si.read_pages(f)]
    made = build(pages, sorted(si.activity_words(args.db)), si.load_catalog(args.sources))
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(made, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    pointers = sum(len(v) for v in made["words"].values())
    print(f"{len(made['words'])} words, {pointers} pointers, {len(made['works'])} works -> {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
