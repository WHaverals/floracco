"""Florence Edler, *Glossary of Mediaeval Terms of Business, Italian Series
1200-1600* (1934): from the marked working text of the OCR run to records.

A desk reference for the project, kept off the review platform (WH,
2026-12-08) and out of the repository: the book's copyright status is not
checked, so this module holds no text of it, takes every path as an argument
and writes only where it is told to. Nothing under ``data/`` is written by
default, because the deploy runbook copies that folder to the live server.

Input (made by the transcription session's three-reader run):

- ``working/edler_pNNN.html``: one file per PDF page, the OCR model's layout
  blocks (``<div data-bbox data-label>``) with ``<b>``, ``<i>``, ``<sup>`` and,
  around every word the readers disagree on, ``<span class="vote" ...>`` with
  the three readings;
- ``lists/all_marked.csv``: the same marked places in page order, with their
  word number;
- optionally a decisions file (``page, word_index, reading, basis, read_by``):
  readings settled after the run, applied on top of the working text and
  named as such in every record that uses one.

Output: ``entries.jsonl`` (headword, senses, cross-references, quotations with
place, date, source and locator), ``sources.jsonl`` (the list of abbreviations
of sources), ``lists.jsonl`` (the classified lists), ``blocks.jsonl`` (the rest
of the book as running text) and ``report.json`` / ``report.md`` (counts and
the book's own checks: alphabetical order, cross-references that resolve,
sources that are in the list, quotation labels that match sense numbers).

The parser only arranges what the page says. It corrects nothing: a marked
place keeps its three readings, and a check that fails is reported, never
repaired.

    python -m workflows.edler_glossary --working DIR --marked CSV \
        [--decisions CSV] --out DIR
"""

from __future__ import annotations

import argparse
import csv
import html
import json
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass, field
from html.parser import HTMLParser
from pathlib import Path
from typing import Any, Iterable

# ---- the book's parts, by PDF page (printed page N = PDF page N + 26) --------

PRINTED_OFFSET = 26
PARTS: list[tuple[str, int, int]] = [
    ("front matter", 1, 12),
    ("preface", 13, 14),
    ("introduction", 15, 26),
    ("sources", 27, 40),
    ("bibliography", 41, 43),
    ("glossary", 44, 342),
    ("classified lists", 343, 358),
    ("appendices", 359, 452),
    ("index", 453, 464),
]


def part_of(page: int) -> str:
    for name, first, last in PARTS:
        if first <= page <= last:
            return name
    return "unknown"


def part_pages(name: str) -> range:
    for part, first, last in PARTS:
        if part == name:
            return range(first, last + 1)
    raise KeyError(name)


def printed_page(page: int) -> str:
    """The page number printed on the page: Roman in the front matter."""
    if page >= 27:
        return str(page - PRINTED_OFFSET)
    if page >= 7:
        return _roman(page - 6)
    return ""


def _roman(n: int) -> str:
    out = ""
    for value, letters in ((10, "x"), (9, "ix"), (5, "v"), (4, "iv"), (1, "i")):
        while n >= value:
            out += letters
            n -= value
    return out


# ---- text with its typography ----------------------------------------------


@dataclass
class Run:
    """A stretch of text in one style. ``mark`` points into the block's marks."""

    text: str
    bold: bool = False
    italic: bool = False
    sup: bool = False
    mark: int | None = None


@dataclass
class Block:
    page: int
    label: str
    bbox: tuple[int, int, int, int]
    runs: list[Run] = field(default_factory=list)
    marks: list[dict[str, Any]] = field(default_factory=list)
    table: list[list[str]] | None = None

    @property
    def text(self) -> str:
        return plain(self.runs)


def is_note_mark(run: Run) -> bool:
    """A superscript number points to a footnote; a superscript letter belongs
    to the text (the r and v of a folio, "Cia")."""
    return run.sup and run.text.strip().isdigit()


def plain(runs: Iterable[Run], *, keep_sup: bool = True) -> str:
    return "".join(r.text for r in runs if keep_sup or not is_note_mark(r))


def squeeze(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def render(runs: Iterable[Run]) -> str:
    """Runs as simple HTML: b, i, sup, and ``<span class="m" data-i>`` for a
    marked place (its readings are in the record's ``marks``)."""
    out = []
    for r in runs:
        piece = html.escape(r.text, quote=False)
        if r.mark is not None:
            piece = f'<span class="m" data-i="{r.mark}">{piece}</span>'
        if r.sup:
            piece = f"<sup>{piece}</sup>"
        if r.italic:
            piece = f"<i>{piece}</i>"
        if r.bold:
            piece = f"<b>{piece}</b>"
        out.append(piece)
    text = "".join(out)
    for tag in ("b", "i", "sup"):
        text = text.replace(f"</{tag}><{tag}>", "")
    return squeeze(text)


def cut(runs: list[Run], start: int, end: int | None = None) -> list[Run]:
    """The runs between two offsets of ``plain(runs)``."""
    out: list[Run] = []
    at = 0
    for r in runs:
        nxt = at + len(r.text)
        lo, hi = max(start, at), nxt if end is None else min(end, nxt)
        if lo < hi:
            out.append(Run(r.text[lo - at: hi - at], r.bold, r.italic, r.sup, r.mark))
        at = nxt
    return out


def strip_runs(runs: list[Run]) -> list[Run]:
    runs = [Run(r.text, r.bold, r.italic, r.sup, r.mark) for r in runs]
    while runs and not runs[0].text.strip():
        runs.pop(0)
    while runs and not runs[-1].text.strip():
        runs.pop()
    if runs:
        runs[0].text = runs[0].text.lstrip()
        runs[-1].text = runs[-1].text.rstrip()
    return runs


_FRAC = re.compile(r"\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}")


def fraction_text(latex: str) -> str:
    """The OCR model writes most fractions as LaTeX: ``\\frac{1}{20}`` reads
    ``1/20`` and ``1\\frac{1}{2}`` reads ``1 1/2``."""
    text = latex
    while True:
        new = _FRAC.sub(lambda m: f" {m.group(1).strip()}/{m.group(2).strip()}", text)
        if new == text:
            break
        text = new
    return squeeze(text.replace("\\", ""))


class _PageParser(HTMLParser):
    """The working text of one page as blocks of styled runs."""

    def __init__(self, page: int, word_indexes: list[int], decisions: dict[tuple[int, int], dict[str, str]]):
        super().__init__(convert_charrefs=True)
        self.page = page
        self.word_indexes = word_indexes
        self.decisions = decisions
        self.blocks: list[Block] = []
        self.block: Block | None = None
        self.depth = 0
        self.bold = self.italic = self.sup = 0
        self.mark: int | None = None
        self.math: list[str] | None = None
        self.cell: list[str] | None = None
        self.row: list[str] | None = None
        self.spans = 0  # marked places met on this page, in order
        self.span_depth: list[bool] = []

    # -- blocks
    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        a = dict(attrs)
        if tag == "div":
            self.depth += 1
            if self.depth == 1:
                box = tuple(int(float(v)) for v in (a.get("data-bbox") or "0 0 0 0").split()[:4])
                self.block = Block(self.page, a.get("data-label") or "Text", box)  # type: ignore[arg-type]
                self.blocks.append(self.block)
            return
        if self.block is None:
            return
        if tag in ("b", "strong"):
            self.bold += 1
        elif tag in ("i", "em"):
            self.italic += 1
        elif tag == "sup":
            self.sup += 1
        elif tag == "span":
            is_vote = "vote" in (a.get("class") or "")
            self.span_depth.append(is_vote)
            if is_vote:
                self._open_mark(a)
        elif tag == "math":
            self.math = []
        elif tag in ("p", "li", "h1", "h2", "h3", "h4", "h5", "tr"):
            self._break()
            if tag == "tr":
                self.row = []
        elif tag == "br":
            self._break()
        elif tag in ("td", "th"):
            self.cell = []
        elif tag == "table" and self.block.table is None:
            self.block.table = []
        elif tag == "img" and a.get("alt"):
            # a description the model wrote of a picture: its words, not the book's
            self._text(f"[image: {a['alt']}]")

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.handle_starttag(tag, attrs)
        if tag not in ("br", "img"):
            self.handle_endtag(tag)

    def handle_endtag(self, tag: str) -> None:
        if tag == "div":
            self.depth = max(0, self.depth - 1)
            if self.depth == 0:
                self.block = None
                self.bold = self.italic = self.sup = 0
                self.mark = None
            return
        if self.block is None:
            return
        if tag in ("b", "strong"):
            self.bold = max(0, self.bold - 1)
        elif tag in ("i", "em"):
            self.italic = max(0, self.italic - 1)
        elif tag == "sup":
            self.sup = max(0, self.sup - 1)
        elif tag == "span":
            if self.span_depth and self.span_depth.pop():
                self.mark = None
        elif tag == "math" and self.math is not None:
            text, self.math = fraction_text("".join(self.math)), None
            self._text(text)
        elif tag in ("td", "th") and self.cell is not None:
            if self.row is not None:
                self.row.append(squeeze("".join(self.cell)))
            self.cell = None
        elif tag == "tr" and self.row is not None:
            if self.block.table is not None:
                self.block.table.append(self.row)
            self.row = None
        elif tag in ("p", "li", "h1", "h2", "h3", "h4", "h5"):
            self._break()

    def handle_data(self, data: str) -> None:
        if self.block is None:
            return
        if self.math is not None:
            self.math.append(data)
            return
        self._text(data)

    # -- pieces
    def _open_mark(self, a: dict[str, str | None]) -> None:
        assert self.block is not None
        word_index = self.word_indexes[self.spans] if self.spans < len(self.word_indexes) else None
        self.spans += 1
        mark: dict[str, Any] = {
            "page": self.page,
            "word_index": word_index,
            "category": a.get("data-category") or "",
            "overruled": a.get("data-overruled") or "",
            "chandra": a.get("data-chandra") or "",
            "lighton": a.get("data-lighton") or "",
            "layer": a.get("data-layer") or "",
        }
        decided = self.decisions.get((self.page, word_index)) if word_index is not None else None
        if decided:
            mark["decided"] = {k: decided.get(k, "") for k in ("reading", "stands", "basis", "read_by")}
        self.block.marks.append(mark)
        self.mark = len(self.block.marks) - 1

    def _text(self, data: str) -> None:
        assert self.block is not None
        mark = self.mark
        if mark is not None:
            m = self.block.marks[mark]
            m.setdefault("working", "")
            m["working"] += data
            if m.get("decided") and m["decided"]["reading"]:
                # the settled reading replaces the working one, once
                data = "" if m.get("_written") else m["decided"]["reading"]
                m["_written"] = True
        if self.cell is not None:
            self.cell.append(data)
        if not data:
            return
        data = re.sub(r"[ \t\r\n]+", " ", data)
        runs = self.block.runs
        style = (bool(self.bold), bool(self.italic), bool(self.sup), mark)
        if runs and runs[-1].text != "\n" and (runs[-1].bold, runs[-1].italic, runs[-1].sup, runs[-1].mark) == style:
            if runs[-1].text.endswith(" ") and data.startswith(" "):
                data = data[1:]
            runs[-1].text += data
        else:
            if runs and runs[-1].text.endswith((" ", "\n")) and data.startswith(" "):
                data = data[1:]
            if data:
                runs.append(Run(data, *style))

    def _break(self) -> None:
        assert self.block is not None
        runs = self.block.runs
        if runs and runs[-1].text != "\n":
            runs[-1].text = runs[-1].text.rstrip(" ")
            runs.append(Run("\n"))


def read_page(
    text: str, page: int, word_indexes: list[int] | None = None,
    decisions: dict[tuple[int, int], dict[str, str]] | None = None,
) -> list[Block]:
    parser = _PageParser(page, word_indexes or [], decisions or {})
    parser.feed(text)
    parser.close()
    for block in parser.blocks:
        while block.runs and not block.runs[-1].text.strip():
            block.runs.pop()
        while block.runs and not block.runs[0].text.strip():
            block.runs.pop(0)
        for mark in block.marks:
            mark.pop("_written", None)
    return parser.blocks


def read_marked(path: Path) -> dict[int, list[int]]:
    """Per page, the word numbers of its marked places in page order: the n-th
    ``vote`` span of a page is the n-th row of that page in the list."""
    out: dict[int, list[int]] = {}
    with open(path, encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            out.setdefault(int(row["page"]), []).append(int(row["word_index"]))
    return out


def read_decisions(path: Path | None) -> dict[tuple[int, int], dict[str, str]]:
    if path is None:
        return {}
    with open(path, encoding="utf-8", newline="") as handle:
        return {(int(r["page"]), int(r["word_index"])): r for r in csv.DictReader(handle)}


def read_working(
    folder: Path, marked: dict[int, list[int]], decisions: dict[tuple[int, int], dict[str, str]]
) -> dict[int, list[Block]]:
    pages: dict[int, list[Block]] = {}
    for path in sorted(folder.glob("edler_p*.html")):
        page = int(re.search(r"p(\d+)\.html$", path.name).group(1))  # type: ignore[union-attr]
        pages[page] = read_page(path.read_text(encoding="utf-8"), page, marked.get(page, []), decisions)
    return pages


# ---- marks, as a record carries them ----------------------------------------


def _marks_of(runs: list[Run], block_marks: list[dict[str, Any]], into: list[dict[str, Any]]) -> list[Run]:
    """Copy the runs, moving the marks they point at into the record's list."""
    out = []
    seen: dict[int, int] = {}
    for r in runs:
        mark = r.mark
        if mark is not None:
            if mark not in seen:
                into.append(block_marks[mark])
                seen[mark] = len(into) - 1
            mark = seen[mark]
        out.append(Run(r.text, r.bold, r.italic, r.sup, mark))
    return out


def mark_counts(marks: list[dict[str, Any]]) -> dict[str, int]:
    """How much of a record rests on a disputed reading."""
    decided = sum(1 for m in marks if m.get("decided"))
    unresolved = sum(1 for m in marks if not m.get("decided") and m["category"].startswith("unresolved"))
    return {"marked": len(marks), "settled": decided, "unresolved": unresolved,
            "outvoted": len(marks) - decided - unresolved}


# ---- the glossary -----------------------------------------------------------

SORT_DROP = re.compile(r"[^a-z]")


def sort_key(headword: str) -> str:
    """Edler's order (p. xiv): exact alphabetical order, the separation of
    words and apostrophes ignored. Brackets around optional letters go too."""
    folded = unicodedata.normalize("NFKD", headword).encode("ascii", "ignore").decode().lower()
    return SORT_DROP.sub("", folded)


_ETYM = r"(?:\((?:[^()]|\([^()]*\))*\))"
_AFTER_HEAD = re.compile(rf"^\s*(?P<star>\*)?\s*(?P<etym>{_ETYM})?\s*(?P<stop>;|,\s*see\b)", re.S)
# the rest of a headword the model left out of the bold: "Minuto, a;", "Pelo a (or di) rovescio, dare il;"
_HEAD_REST = re.compile(r"^(?P<rest>[^;:.\d]{0,64}?)(?P<stop>;|,\s*see\b)", re.S)
_NOT_IN_A_HEADWORD = {"shortened", "form", "for", "the", "of", "and", "to", "same", "as", "is", "was", "used", "which", "see", "cf"}


def match_head(runs: list[Run]) -> dict[str, Any] | None:
    """An entry opens with the headword in bold, ended by a semicolon, or by
    ", see" in an entry that only refers on. A quotation may also open with a
    bold word (the attested form); it has neither."""
    runs = strip_runs(runs)
    if not runs or not runs[0].bold:
        return None
    n = 0
    while n < len(runs) and (runs[n].bold or not runs[n].text.strip()):
        n += 1
    lead = plain(runs[:n])
    rest = runs[n:]
    after = plain(rest)
    etym = ""
    if ";" in lead:
        # the bold may run on past the semicolon into the definition
        at = lead.index(";")
        head, kind = lead[:at], "entry"
        body = cut(runs, at + 1)
        for r in body:
            r.bold = False
    elif re.search(r",\s+see\s", lead):
        at = re.search(r",\s+see\s", lead).start()  # type: ignore[union-attr]
        head, kind = lead[:at], "cross-reference"
        body = cut(runs, at + 1)
        for r in body:
            r.bold = False
    elif lead.rstrip().endswith(",") and re.match(r"\s*see\b", after):
        head, kind = lead.rstrip()[:-1], "cross-reference"
        body = cut(rest, re.match(r"\s*see\b", after).start())  # type: ignore[union-attr]
    else:
        m = _AFTER_HEAD.match(after)
        if m:
            head = lead
            etym = (m.group("etym") or "").strip()
            if m.group("star"):
                head += "*"
        else:
            m = _HEAD_REST.match(after)
            if not m:
                return None
            outside = re.sub(r"\([^)]*\)", " ", m.group("rest")).lower()
            if _NOT_IN_A_HEADWORD & set(re.findall(r"[a-z]+", outside)):
                return None  # English after the bold word: a note on it, not the rest of the headword
            head = lead + m.group("rest")
        if m.group("stop") == ";":
            kind, body = "entry", cut(rest, m.end())
        else:
            kind, body = "cross-reference", cut(rest, m.end() - len("see"))
    head = squeeze(head)
    starred = "*" in head
    head = squeeze(head.replace("*", ""))
    body = strip_runs(body)
    if kind == "entry" and re.match(r"see\s", plain(body)):
        kind = "cross-reference"  # "Headword; see Other."
    if not head or len(head) > 90 or not re.match(r"[A-Za-zÀ-ÿ(\"'“]", head):
        return None
    return {"headword": head, "starred": starred, "kind": kind, "etymology": etym, "body": strip_runs(body),
            "head_marked": any(r.mark is not None for r in runs[:n])}


_LABEL = r"\((\d{1,2}[a-z]?|[a-z])\)"
_LABEL_AT_START = re.compile(rf"^\s*{_LABEL}\s+")
# a label opens a new quotation after the end of the one before
_LABEL_INSIDE = re.compile(rf"(?<=[.\]”\"»\d])\s+{_LABEL}\s+(?=[\"“‘'«\[(]?[A-ZÀ-ÝÈ\d.]|[a-zà-ÿ]\S*\s)")

_DATE = (
    r"(?:ca\.\s*)?(?:(?:late|early|end of|beginning of|middle of|first half of|second half of)\s+)?"
    r"(?:1[2-6]\d\d(?:\s*[-–/]\s*\d{1,4})?(?:\s*\(o\.\s?s\.\))?|1[2-6]th(?:\s*[-–]\s*1[2-6]th)?\s+cent\.)"
)
_WORD = r"(?:[SN]\.\s)?[A-Z][A-Za-zÀ-ÿ'’\-]+(?:\s[A-Z][A-Za-zÀ-ÿ'’\-]+)?"
_PLACE = rf"{_WORD}(?:\s\([^)]{{1,24}}\))?(?:,?\s+in\s+{_WORD})?"
_TAIL_HEAD = re.compile(
    rf"(?:^|(?<=\s))(?P<place>{_PLACE})[,.]?\s+(?P<date>{_DATE})(?:\s*\([^)]{{1,24}}\))?\s*(?:[:;,]\s*|(?=[\"“]))"
)
_IBID = re.compile(r"(?:^|(?<=\s))Ibid\.?,?\s*(?P<loc>[^.]{0,40}\.?[^.]{0,12})\.?\s*$")
_LOCATOR = re.compile(r",?\s+(?=(?:pp?\.|foll?\.?\s*\d|fols?\.?\s*\d|book\b|bk\.|chap\.|nos?\.|col\.|sec\.|par\.|carta\b|c\.\s*\d)\s*)")
_LOOKS_CITED = re.compile(r"(?:1[2-6]\d\d|cent\.)[^.]{0,8}[:,].{0,200}$")


def parse_tail(text: str) -> dict[str, Any] | None:
    """The end of a quotation: "Place, date: Source, locator." The last such
    opening counts; an earlier one in the same piece is a second citation the
    piece was not split at, and is flagged."""
    text = squeeze(text)
    offset = max(0, len(text) - 420)
    heads = list(_TAIL_HEAD.finditer(text[offset:]))
    if not heads:
        same = _IBID.search(text[offset:])
        if same:
            # "Ibid., fol. 15.": place, date and source of the quotation before
            return {"place": "", "date": "", "citation": squeeze(same.group(0)).strip(" ."), "source": "ibid.",
                    "locator": squeeze(same.group("loc")).strip(" ."), "embedded": False, "_start": offset + same.start()}
        return None
    m = heads[-1]
    cit = text[offset + m.end():].strip(" .,")
    if not cit or len(cit) > 220:
        return None
    source, locator = cit, ""
    loc = _LOCATOR.search(cit)
    if loc:
        source, locator = cit[: loc.start()].strip(" ,"), cit[loc.end():].strip()
    return {
        "place": squeeze(m.group("place")),
        "date": squeeze(m.group("date")),
        "citation": cit,
        "source": source,
        "locator": locator,
        "embedded": len(heads) > 1,
        "_start": offset + m.start("place"),
    }


def split_quotations(runs: list[Run]) -> list[tuple[str, list[Run]]]:
    """A block of quotations as (label, runs) pieces: "(1) ... (2) ..."."""
    runs = strip_runs(runs)
    text = plain(runs)
    cuts: list[tuple[int, int, str]] = []  # (label start, body start, label)
    m = _LABEL_AT_START.match(text)
    if m:
        cuts.append((0, m.end(), m.group(1)))
    for m in _LABEL_INSIDE.finditer(text):
        cuts.append((m.start(), m.end(), m.group(1)))
    if not cuts:
        return [("", runs)]
    pieces: list[tuple[str, list[Run]]] = []
    if cuts[0][0] > 0:
        pieces.append(("", strip_runs(cut(runs, 0, cuts[0][0]))))
    for k, (_start, body, label) in enumerate(cuts):
        end = cuts[k + 1][0] if k + 1 < len(cuts) else None
        pieces.append((label, strip_runs(cut(runs, body, end))))
    return pieces


def make_quotation(label: str, runs: list[Run], block: Block) -> dict[str, Any]:
    marks: list[dict[str, Any]] = []
    runs = _marks_of(runs, block.marks, marks)
    text = squeeze(plain(runs, keep_sup=False))
    tail = parse_tail(text)
    body_end = tail.pop("_start") if tail else len(text)
    # the attested forms: bold words of the quotation itself, not of its citation
    attested, at = [], 0
    for r in runs:
        if is_note_mark(r):
            continue
        if r.bold and r.text.strip() and at < body_end:
            attested.append(squeeze(r.text).strip(" ,.;:"))
        at += len(r.text)
    notes = [squeeze(r.text) for r in runs if is_note_mark(r)]
    out: dict[str, Any] = {
        "label": label,
        "text": text[:body_end].strip() if tail else text,
        "attested": [a for a in attested if a],
        "place": tail["place"] if tail else "",
        "date": tail["date"] if tail else "",
        "citation": tail["citation"] if tail else "",
        "source": tail["source"] if tail else "",
        "locator": tail["locator"] if tail else "",
        "footnote_refs": notes,
        "second_citation_inside": bool(tail and tail["embedded"]),
        "html": render(runs),
        "page": block.page,
        "marks": marks,
    }
    return out


_SENSE_CUE = re.compile(r"(?:^|(?<=[\s(]))(\d)(\.)?\s")
_XREF_CUE = re.compile(
    r"(?:for\s+(?:other\s+|another\s+)?examples?,?\s+see|see\s+also|see|cf\.|the\s+same\s+as|same\s+as)\s*$", re.I
)
_LABELS = r"(?:\d{1,2}[a-z]?|[a-z])(?:\s*,\s*(?:\d{1,2}[a-z]?|[a-z]))*"
_XREF_LABEL = re.compile(rf"^\s*\(\s*({_LABELS})\s*\)")
_XREF_LABEL_INSIDE = re.compile(rf"\s*\(\s*({_LABELS})\s*\)\s*$")
_APPENDIX = re.compile(r"\bAppendix\s+([IVX]+)(?:,\s*(pp?\.\s*[\d,\s\-–f.]+?))?(?=[;.)]|\s+cf\.|$)")


def find_senses(text: str) -> list[tuple[int, int, str]]:
    """Where the numbered senses begin: 1., 2., 3. in order. The numbers may
    stand inside a sentence ("to insure 1. ships and 2. merchandise"); a lone
    "1." that does not open the definition is not a sense number."""
    starts: list[tuple[int, int, str]] = []
    want = 1
    for m in _SENSE_CUE.finditer(text):
        if int(m.group(1)) != want:
            continue
        if not m.group(2):
            # the full stop lost in reading: only after the end of a sense, before a word
            if want == 1 or not re.search(r"[.;)]\s$", text[: m.start()]) or not re.match(r"[a-z(]", text[m.end():]):
                continue
        starts.append((m.start(), m.end(), m.group(1)))
        want += 1
    if starts and text[: starts[0][0]].strip() and len(starts) < 2:
        return []
    return starts


def parse_definition(runs: list[Run]) -> tuple[list[dict[str, Any]], list[dict[str, Any]], str]:
    """Senses ("1. ... 2. ..."), cross-references ("cf. X (1)", "see Y") and
    the words that stand before the first sense number, if any."""
    runs = strip_runs(runs)
    text = plain(runs, keep_sup=False)
    starts = find_senses(text)
    senses = []
    lead = ""
    if starts:
        lead = squeeze(text[: starts[0][0]])
        for k, (_s, body, n) in enumerate(starts):
            end = starts[k + 1][0] if k + 1 < len(starts) else len(text)
            senses.append({"n": n, "text": squeeze(text[body:end])})
    else:
        senses.append({"n": "", "text": squeeze(text)})

    def sense_at(offset: int) -> str:
        n = ""
        for start, _b, number in starts:
            if start <= offset:
                n = number
        return n

    # stretches of italics (a marked word inside one does not break it)
    stretches: list[tuple[int, int]] = []
    at = 0
    for r in runs:
        if is_note_mark(r):
            continue
        start, end = at, at + len(r.text)
        at = end
        if r.italic:
            if stretches and stretches[-1][1] == start:
                stretches[-1] = (stretches[-1][0], end)
            else:
                stretches.append((start, end))
    # cross-references: italics that follow a cue, and those listed after them
    refs: list[dict[str, Any]] = []
    kind = ""
    last_end = -1
    for start, end in stretches:
        target = text[start:end]
        if not target.strip():
            continue
        if refs and re.fullmatch(_LABELS, target.strip()) and text[:start].rstrip().endswith("(") and start - last_end <= 3:
            # the sense label of the term before, itself set in italics: "scontare (1)"
            refs[-1]["label"] = squeeze(target)
            last_end = end + (1 if text[end: end + 1] == ")" else 0)
            continue
        cue = _XREF_CUE.search(text[:start][-40:])
        between = text[last_end:start] if last_end >= 0 else None
        if cue:
            kind = _xref_kind(cue.group(0))
        elif between is not None and kind and re.fullmatch(rf"[\s,;]*(?:and\s+)?(?:\(\s*{_LABELS}\s*\)\s*[,;]?\s*)?(?:and\s+)?", between):
            pass  # another term of the same list
        else:
            kind = ""
            last_end = -1
            continue
        inside = _XREF_LABEL_INSIDE.search(target)
        after = None if inside else _XREF_LABEL.match(text[end: end + 24])
        label = inside.group(1) if inside else after.group(1) if after else ""
        if inside:
            target = target[: inside.start()]
        refs.append({"kind": kind, "target": squeeze(target).strip(" ,.;"), "label": squeeze(label), "sense": sense_at(start)})
        last_end = end + (after.end() if after else 0)
    for m in _APPENDIX.finditer(text):
        refs.append({"kind": "appendix", "target": f"Appendix {m.group(1)}", "label": squeeze(m.group(2) or ""),
                     "sense": sense_at(m.start())})
    return senses, refs, lead


def _xref_kind(cue: str) -> str:
    cue = cue.lower()
    if "example" in cue:
        return "example"
    if "same" in cue:
        return "same as"
    return "cf" if "cf" in cue else "see"


def _unfinished(text: str) -> bool:
    """A definition the page cut off: an open bracket, or no full stop yet."""
    text = text.rstrip()
    if not text:
        return True
    if text.count("(") > text.count(")"):
        return True
    return not re.search(r"[.!?][)\"”'’]*$", text)


def parse_glossary(pages: dict[int, list[Block]]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    notes: dict[str, Any] = {"pages_missing": [], "blocks_before_first_entry": 0, "letters": [], "bold_openings_not_headwords": []}
    cur: dict[str, Any] | None = None
    state = ""
    for page in part_pages("glossary"):
        blocks = pages.get(page)
        if blocks is None:
            notes["pages_missing"].append(page)
            continue
        footnotes: list[Block] = []
        on_page: list[dict[str, Any]] = []
        first = True
        for block in blocks:
            if block.label in ("Page-Header", "Page-Footer", "Blank-Page"):
                continue
            if block.label == "Section-Header" and re.fullmatch(r"[A-Z]", squeeze(block.text)):
                notes["letters"].append(squeeze(block.text))
                continue
            if block.label == "Footnote":
                footnotes.append(block)
                continue
            if not block.text.strip():
                continue
            head = match_head(block.runs)
            if head:
                cur = _new_entry(head, block)
                entries.append(cur)
                state = "definition"
            elif block.label == "Section-Header":
                continue  # a running title the model read as a heading
            elif cur is None:
                notes["blocks_before_first_entry"] += 1
                continue
            else:
                if strip_runs(block.runs)[0].bold:
                    # usually a quotation that opens with the attested form; listed, for a person to look at
                    notes["bold_openings_not_headwords"].append({"page": page, "opens": squeeze(block.text)[:60]})
                state = _continue_entry(cur, block, state, first)
            if cur is not None and cur not in on_page:
                on_page.append(cur)
            first = False
        _attach_footnotes(footnotes, on_page)
    for entry in entries:
        _finish_entry(entry)
    return entries, notes


def _new_entry(head: dict[str, Any], block: Block) -> dict[str, Any]:
    return {
        "headword": head["headword"],
        "starred": head["starred"],
        "kind": head["kind"],
        "etymology": head["etymology"],
        "page": block.page,
        "pages": [block.page],
        "head_marked": head["head_marked"],
        "_definition": [(head["body"], block)],
        "_quotations": [],
        "footnotes": [],
    }


def _continue_entry(entry: dict[str, Any], block: Block, state: str, first_on_page: bool) -> str:  # noqa: ARG001
    if block.page not in entry["pages"]:
        entry["pages"].append(block.page)
    text = block.text.lstrip()
    labelled = bool(_LABEL_AT_START.match(text))
    definition_so_far = " ".join(plain(runs) for runs, _b in entry["_definition"])
    if not labelled and re.match(r"\d\.\s+[\"“(a-z]", text):
        entry["_definition"].append((strip_runs(block.runs), block))  # a later sense, set as its own paragraph
        return "definition"
    if state == "definition" and not labelled and _unfinished(definition_so_far):
        entry["_definition"].append((strip_runs(block.runs), block))
        return "definition"
    if not labelled and len(text) < 260 and _DEFINITION_PARAGRAPH.match(text) and not parse_tail(text):
        entry["_definition"].append((strip_runs(block.runs), block))  # "Cf. x." set apart from its definition
        return state
    pieces = split_quotations(block.runs)
    quotes = entry["_quotations"]
    if quotes and not pieces[0][0] and not quotes[-1][2] and not _LOOKS_CITED.search(plain(quotes[-1][1], keep_sup=False)):
        # every quotation ends with its citation: one without is not over (a page break, a new paragraph)
        label, runs, _done, blocks = quotes[-1]
        joined = runs + [Run(" ")] + _shift_marks(pieces[0][1], blocks, block)
        quotes[-1] = (label, joined, bool(parse_tail(plain(joined, keep_sup=False))), blocks)
        pieces = pieces[1:]
    for label, runs in pieces:
        carrier = [block]
        quotes.append((label, _shift_marks(runs, carrier, block), bool(parse_tail(plain(runs, keep_sup=False))), carrier))
    return "quotation"


_DEFINITION_PARAGRAPH = re.compile(r"(?:Cf\.|For\s+(?:an)?other\s+examples?|For\s+examples?|See\s)")


def _shift_marks(runs: list[Run], carriers: list[Block], block: Block) -> list[Run]:
    """A quotation joined across two blocks keeps one list of marks: runs of a
    later block point past the marks of the earlier ones."""
    if block not in carriers:
        carriers.append(block)
    offset = sum(len(b.marks) for b in carriers[: carriers.index(block)])
    return [Run(r.text, r.bold, r.italic, r.sup, None if r.mark is None else r.mark + offset) for r in runs]


def _attach_footnotes(footnotes: list[Block], entries: list[dict[str, Any]]) -> None:
    for note in footnotes:
        text = squeeze(note.text)
        number = re.match(r"(\d+)", text)
        target = entries[-1] if entries else None
        if number:
            for entry in entries:
                refs = [squeeze(r.text) for runs, _b in entry["_definition"] for r in runs if is_note_mark(r)]
                refs += [squeeze(r.text) for _l, runs, _d, _c in entry["_quotations"] for r in runs if is_note_mark(r)]
                if number.group(1) in refs:
                    target = entry
                    break
        if target is not None:
            marks: list[dict[str, Any]] = []
            runs = _marks_of(note.runs, note.marks, marks)
            target["footnotes"].append({"page": note.page, "text": squeeze(plain(runs)), "html": render(runs), "marks": marks})


def _finish_entry(entry: dict[str, Any]) -> None:
    marks: list[dict[str, Any]] = []
    runs: list[Run] = []
    for part, block in entry.pop("_definition"):
        if runs:
            runs.append(Run(" "))
        runs += _marks_of(part, block.marks, marks)
    senses, refs, lead = parse_definition(runs)
    entry["definition"] = squeeze(plain(runs, keep_sup=False))
    entry["definition_lead"] = lead
    entry["definition_html"] = render(runs)
    entry["senses"] = senses
    entry["cross_references"] = refs
    entry["definition_marks"] = marks
    quotations = []
    previous_source = ""
    for label, q_runs, _done, carriers in entry.pop("_quotations"):
        carrier = Block(carriers[0].page, "Text", carriers[0].bbox, [], [m for b in carriers for m in b.marks])
        q = make_quotation(label, q_runs, carrier)
        if q["source"].lower().startswith("ibid"):
            q["source_as_printed"], q["source"] = q["source"], previous_source
            if not q["place"] and quotations:
                q["place"], q["date"], q["place_and_date_from"] = quotations[-1]["place"], quotations[-1]["date"], "the quotation before"
        if q["source"]:
            previous_source = q["source"]
        quotations.append(q)
    if entry["kind"] == "cross-reference":
        # an entry that only refers on may still cite where the form was found
        entry["citations"] = _bare_citations(entry["definition"])
    entry["quotations"] = quotations
    every = marks + [m for q in quotations for m in q["marks"]]
    entry["reliability"] = mark_counts(every)
    entry["sort_key"] = sort_key(entry["headword"])


_BARE = re.compile(rf"(?P<place>{_PLACE}),\s+(?P<date>{_DATE})\s*:\s*(?P<cit>[^;]+?)(?=;|\.?\s*$)")


def _bare_citations(text: str) -> list[dict[str, str]]:
    out = []
    after = re.split(r"(?<=\.)\s+", text, maxsplit=1)
    for m in _BARE.finditer(after[1] if len(after) > 1 else ""):
        cit = m.group("cit").strip(" .,")
        source, locator = cit, ""
        loc = _LOCATOR.search(cit)
        if loc:
            source, locator = cit[: loc.start()].strip(" ,"), cit[loc.end():].strip()
        out.append({"place": squeeze(m.group("place")), "date": squeeze(m.group("date")), "citation": cit,
                    "source": source, "locator": locator})
    return out


# ---- the list of sources ----------------------------------------------------


def norm_source(text: str) -> str:
    folded = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]", "", folded)


def parse_sources(pages: dict[int, list[Block]]) -> list[dict[str, Any]]:
    """"Abbreviation—full description", one paragraph each; a paragraph with no
    dash near its start continues the one before (over a page break)."""
    out: list[dict[str, Any]] = []
    for page in part_pages("sources"):
        for block in pages.get(page, []):
            if block.label in ("Page-Header", "Page-Footer", "Section-Header", "Blank-Page", "Footnote"):
                continue
            for runs in _paragraphs(block.runs):
                text = squeeze(plain(runs))
                if not text:
                    continue
                dash = re.search(r"\s*[—–]\s*|\s+-\s+", text[:140])
                if dash and (not out or not text[:1].islower()):
                    marks: list[dict[str, Any]] = []
                    _marks_of(runs, block.marks, marks)
                    out.append({"abbreviation": text[: dash.start()].strip(), "description": text[dash.end():].strip(),
                                "page": page, "key": norm_source(text[: dash.start()]), "marks": marks})
                elif out:
                    out[-1]["description"] = squeeze(out[-1]["description"] + " " + text)
                    _marks_of(runs, block.marks, out[-1]["marks"])
    return out


def _paragraphs(runs: list[Run]) -> list[list[Run]]:
    out: list[list[Run]] = [[]]
    for r in runs:
        if r.text == "\n":
            out.append([])
        else:
            out[-1].append(r)
    return [strip_runs(p) for p in out if plain(p).strip()]


def match_source(source: str, known: list[dict[str, Any]]) -> str:
    """The abbreviation in the list of sources that a quotation's source
    begins with, the longest one; "" when none does."""
    key = norm_source(source)
    best = ""
    for item in known:
        if item["key"] and key.startswith(item["key"]) and len(item["key"]) > len(norm_source(best)):
            best = item["abbreviation"]
    return best


# ---- the classified lists ---------------------------------------------------

_LIST_HEAD = re.compile(r"^(\d{1,2})\.\s+(.+)$")
_STEP = re.compile(r"^\((\d{1,2}[a-z]?)\)\s+(.*)$")
_CLASS = re.compile(r"^([IVX]{1,4})\.\s+(.*)$")


def parse_lists(pages: dict[int, list[Block]]) -> list[dict[str, Any]]:
    lists: list[dict[str, Any]] = []
    cur: dict[str, Any] | None = None
    step = ""
    for page in part_pages("classified lists"):
        for block in pages.get(page, []):
            if block.label in ("Page-Header", "Page-Footer", "Blank-Page"):
                continue
            text = squeeze(block.text)
            head = _LIST_HEAD.match(text) if block.label == "Section-Header" else None
            if head:
                cur = {"number": int(head.group(1)), "title": head.group(2).strip(), "page": page, "items": []}
                lists.append(cur)
                step = ""
                continue
            if cur is None or not text:
                continue
            if block.table:
                # set in columns, read down each column
                width = max(len(row) for row in block.table)
                for col in range(width):
                    for row in block.table:
                        if col < len(row) and row[col]:
                            cur["items"].append({"term": row[col], "gloss": "", "step": step, "page": page})
                continue
            for runs in _paragraphs(block.runs):
                line = squeeze(plain(runs))
                m = _STEP.match(line) or _CLASS.match(line)
                if m:
                    step = m.group(1)
                    cur["items"].append({"step_heading": m.group(2).strip(), "step": step, "page": page})
                    continue
                pair = re.match(r"^(.{1,90}?):\s+(.+)$", line)
                if pair and not line.startswith("("):
                    cur["items"].append({"term": pair.group(1).strip(), "gloss": pair.group(2).strip(), "step": step, "page": page})
                elif len(line) <= 60 and not line.endswith("."):
                    cur["items"].append({"term": line, "gloss": "", "step": step, "page": page})
                else:
                    cur["items"].append({"note": line, "step": step, "page": page})
    return lists


# ---- the rest of the book, as running text ----------------------------------


def other_blocks(pages: dict[int, list[Block]]) -> list[dict[str, Any]]:
    out = []
    for page in sorted(pages):
        part = part_of(page)
        if part in ("glossary", "sources", "classified lists"):
            continue
        for block in pages[page]:
            text = squeeze(block.text)
            if not text or block.label in ("Blank-Page",):
                continue
            marks: list[dict[str, Any]] = []
            runs = _marks_of(block.runs, block.marks, marks)
            out.append({"part": part, "page": page, "printed_page": printed_page(page), "label": block.label,
                        "text": text, "html": render(runs), "marks": marks})
    return out


# ---- the book's own checks --------------------------------------------------


def _loose_keys(headword: str) -> set[str]:
    """A headword as a cross-reference may write it: as printed, and without
    its bracketed alternatives ("Conto di (or della) cassa" as "Conto di cassa")."""
    return {k for k in (sort_key(headword), sort_key(re.sub(r"\([^)]*\)", " ", headword))) if k}


def check(entries: list[dict[str, Any]], sources: list[dict[str, Any]], lists: list[dict[str, Any]]) -> dict[str, Any]:
    keys: dict[str, list[int]] = {}
    loose: set[str] = set()
    for i, entry in enumerate(entries):
        keys.setdefault(entry["sort_key"], []).append(i)
        loose |= _loose_keys(entry["headword"])

    # 1. alphabetical order
    order_breaks = []
    for prev, entry in zip(entries, entries[1:]):
        if entry["sort_key"] < prev["sort_key"]:
            order_breaks.append({"page": entry["page"], "headword": entry["headword"], "after": prev["headword"]})

    # 2. cross-references resolve to a headword
    def resolves(target: str) -> bool:
        return bool(_loose_keys(target) & loose)

    refs = unresolved = 0
    unresolved_list = []
    for entry in entries:
        kept = []
        for ref in entry["cross_references"]:
            if ref["kind"] == "appendix":
                kept.append(ref)
                continue
            targets = [ref["target"]]
            if not resolves(ref["target"]):
                # two terms in one stretch of italics: "da, fa creditore", "lettera, prima; seconda"
                for pattern in (r"\s*;\s*", r"\s*,\s*", r"\s+"):
                    parts = [p for p in re.split(pattern, ref["target"]) if p.strip()]
                    if len(parts) > 1 and all(len(p) > 3 or pattern != r"\s+" for p in parts) and all(resolves(p) for p in parts):
                        targets = parts
                        break
            for target in targets:
                refs += 1
                ok = resolves(target)
                kept.append({**ref, "target": target, "resolved": ok})
                if not ok:
                    unresolved += 1
                    if len(unresolved_list) < 400:
                        unresolved_list.append({"page": entry["page"], "headword": entry["headword"], "target": target})
        entry["cross_references"] = kept

    # 3. sources are in the list
    quotes = with_tail = matched = 0
    second_inside = sum(1 for e in entries for q in e["quotations"] if q.get("second_citation_inside"))
    unmatched: Counter[str] = Counter()
    for entry in entries:
        for q in entry["quotations"] + entry.get("citations", []):
            quotes += 1
            if not q.get("source"):
                continue
            with_tail += 1
            q["source_in_list"] = match_source(q["source"], sources)
            if q["source_in_list"]:
                matched += 1
            else:
                unmatched[q["source"]] += 1

    # 4. quotation labels match sense numbers
    label_breaks = []
    for entry in entries:
        numbers = {s["n"] for s in entry["senses"] if s["n"]}
        for q in entry["quotations"]:
            digits = re.match(r"\d+", q["label"])
            if digits and numbers and digits.group(0) not in numbers:
                label_breaks.append({"page": q["page"], "headword": entry["headword"], "label": q["label"]})
            elif digits and not numbers:
                label_breaks.append({"page": q["page"], "headword": entry["headword"], "label": q["label"]})

    # 5. the classified lists' terms are headwords
    list_terms = list_found = 0
    for item in (i for l in lists for i in l["items"]):
        for term in re.split(r",\s+|\s+and\s+", item.get("term") or ""):
            if term.strip():
                list_terms += 1
                list_found += resolves(term.strip())

    duplicates = [{"headword": entries[v[0]]["headword"], "pages": [entries[i]["page"] for i in v]}
                  for v in keys.values() if len(v) > 1]
    return {
        "alphabetical_order_breaks": order_breaks,
        "cross_references": {"total": refs, "unresolved": unresolved, "examples": unresolved_list},
        "quotations": {"total": quotes, "with_place_date_source": with_tail, "source_in_list": matched,
                       "second_citation_inside": second_inside,
                       "sources_not_in_list": unmatched.most_common(60)},
        "labels_without_sense": label_breaks,
        "list_terms": {"total": list_terms, "are_headwords": list_found},
        "headwords_repeated": duplicates,
    }


# ---- run --------------------------------------------------------------------


def build(working: Path, marked: Path, decisions: Path | None) -> dict[str, Any]:
    marked_index = read_marked(marked)
    settled = read_decisions(decisions)
    pages = read_working(working, marked_index, settled)
    entries, notes = parse_glossary(pages)
    sources = parse_sources(pages)
    lists = parse_lists(pages)
    rest = other_blocks(pages)
    checks = check(entries, sources, lists)
    all_marks = [m for blocks in pages.values() for b in blocks for m in b.marks]
    report = {
        "pages_read": len(pages),
        "pages_missing": sorted(set(range(1, 465)) - set(pages)),
        "glossary_pages_missing": notes["pages_missing"],
        "entries": len(entries),
        "entries_full": sum(1 for e in entries if e["kind"] == "entry"),
        "entries_cross_reference_only": sum(1 for e in entries if e["kind"] == "cross-reference"),
        "entries_starred": sum(1 for e in entries if e["starred"]),
        "entries_without_quotation": sum(1 for e in entries if e["kind"] == "entry" and not e["quotations"]),
        "quotations_without_attested_form": sum(1 for e in entries for q in e["quotations"] if not q["attested"]),
        "quotations": sum(len(e["quotations"]) for e in entries),
        "sources": len(sources),
        "lists": [{"number": l["number"], "title": l["title"], "items": len(l["items"])} for l in lists],
        "other_blocks": len(rest),
        "marked_places": len(all_marks),
        "marked_places_settled": sum(1 for m in all_marks if m.get("decided")),
        "decisions_given": len(settled),
        "entries_with_unresolved_reading": sum(1 for e in entries if e["reliability"]["unresolved"]),
        "entries_clean": sum(1 for e in entries if not e["reliability"]["marked"]),
        "blocks_before_first_entry": notes["blocks_before_first_entry"],
        "bold_openings_not_headwords": notes["bold_openings_not_headwords"],
        "letters": notes["letters"],
        "checks": checks,
    }
    return {"entries": entries, "sources": sources, "lists": lists, "blocks": rest, "report": report}


def report_text(report: dict[str, Any]) -> str:
    c = report["checks"]
    q = c["quotations"]
    lines = [
        "# Edler glossary: what the parser made of the working text",
        "",
        "Nothing here is checked by a person. A failed check is reported, never repaired.",
        "",
        f"- Pages read: {report['pages_read']} of 464 (missing: {report['pages_missing'] or 'none'}).",
        f"- Entries: {report['entries']:,} ({report['entries_full']:,} with a definition, "
        f"{report['entries_cross_reference_only']:,} that only refer on; {report['entries_starred']:,} starred).",
        f"- Quotations: {report['quotations']:,}; entries with a definition and no quotation: {report['entries_without_quotation']:,}; "
        f"quotations in which no word is in bold: {report['quotations_without_attested_form']:,}.",
        f"- Place, date and source read from the end of {q['with_place_date_source']:,} of {q['total']:,} quotations and citations; "
        f"source found in the list of sources for {q['source_in_list']:,}. "
        f"A second citation left inside a quotation: {q['second_citation_inside']:,}.",
        f"- Blocks that open in bold and were not taken as headwords: {len(report['bold_openings_not_headwords']):,} "
        "(mostly quotations that open with the attested form).",
        f"- Sources in the list: {report['sources']:,}.",
        f"- Cross-references: {c['cross_references']['total']:,}, of which {c['cross_references']['unresolved']:,} do not resolve to a headword.",
        f"- Headwords out of alphabetical order: {len(c['alphabetical_order_breaks']):,}.",
        f"- Quotation labels with no matching sense number: {len(c['labels_without_sense']):,}.",
        f"- Terms of the classified lists that are headwords: {c['list_terms']['are_headwords']:,} of {c['list_terms']['total']:,}.",
        f"- Marked places: {report['marked_places']:,}, settled by a decision: {report['marked_places_settled']:,} "
        f"(decisions given: {report['decisions_given']:,}).",
        f"- Entries with no marked place: {report['entries_clean']:,}; with an unresolved reading: {report['entries_with_unresolved_reading']:,}.",
        "",
        "## Classified lists",
        "",
    ]
    lines += [f"- {l['number']}. {l['title']}: {l['items']} items" for l in report["lists"]]
    return "\n".join(lines) + "\n"


def write(out: Path, built: dict[str, Any]) -> None:
    out.mkdir(parents=True, exist_ok=True)
    for name in ("entries", "sources", "lists", "blocks"):
        with open(out / f"{name}.jsonl", "w", encoding="utf-8") as handle:
            for row in built[name]:
                handle.write(json.dumps(row, ensure_ascii=False) + "\n")
    (out / "report.json").write_text(json.dumps(built["report"], ensure_ascii=False, indent=1), encoding="utf-8")
    (out / "report.md").write_text(report_text(built["report"]), encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--working", type=Path, required=True, help="folder of edler_pNNN.html")
    parser.add_argument("--marked", type=Path, required=True, help="lists/all_marked.csv of the same run")
    parser.add_argument("--decisions", type=Path, help="readings settled after the run")
    parser.add_argument("--out", type=Path, required=True, help="where the records go (never inside the repository)")
    args = parser.parse_args(argv)
    built = build(args.working, args.marked, args.decisions)
    write(args.out, built)
    print(report_text(built["report"]))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
