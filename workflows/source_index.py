"""An index of printed reference sources against the economic-activity vocabulary.

Desk references for the activity tags and word notes (Savary, Fierli, Azuni, Baldasseroni,
the 1808 Codice di commercio, Setti and others): which of our activity words occur in which
source, and on which pages. The sources themselves stay in the private work folder
(``~/gitrepos/floracco-work/sources/``, or ``FLORACCO_SOURCES``); this module holds no text
of them and writes only where it is told to. Nothing goes under ``data/``, which the deploy
runbook copies to the live server.

Pages come from a PDF text layer (``pdftotext``, one page per form feed) or from an OCR run
on Della (one JSON per page image, from the pipeline in ``floracco-ocr-sources``). Matching
sets aside the spelling habits ``reference_words.spelling_key`` sets aside, joins words broken
at a line end, reads the long s (ſ) as s, and, for old text layers that read the long s as f,
can also fold f into s (reported as its own kind of match, since it can join different words:
*fale* / *sale*). Singular and plural are matched as a kind of their own too. Every hit says
how it matched; nothing is decided here.

Usage::

    python -m workflows.source_index pages      # text layers -> _index/pages.jsonl
    python -m workflows.source_index ocr BOOK RESULTS_DIR   # add an OCR run's pages
    python -m workflows.source_index match      # our words -> _index/hits.csv, report.md
"""

from __future__ import annotations

import argparse
import csv
import html
import json
import os
import re
import sqlite3
import subprocess
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Iterable

from workflows import reference_words as rw

SOURCES = Path(os.environ.get("FLORACCO_SOURCES", Path.home() / "gitrepos/floracco-work/sources"))
DB = Path(__file__).resolve().parent.parent / "data/sqlite/main.db"

# How a word was found, from the surest to the loosest.
MATCH_KINDS = ("same", "number", "f_for_s", "f_for_s+number")

_HYPHEN = re.compile(r"(\w)[-¬]\s*\n\s*(\w)")
_PAGE_NO = re.compile(r"^\D{0,6}?(\d{1,4})\D{0,6}$")


# ---- text ---------------------------------------------------------------------------------

def clean(text: str) -> str:
    """Join words broken at a line end and read the long s as s."""
    return _HYPHEN.sub(r"\1\2", (text or "").replace("ſ", "s"))


def tokens(text: str) -> list[str]:
    return rw.words_of(clean(text))


def key(word: str) -> str:
    return rw.spelling_key(word.replace("ſ", "s"))


def fs_key(word: str) -> str:
    """The key with f folded into s, for layers that read the long s as f."""
    return rw.spelling_key(word.replace("ſ", "s").replace("f", "s"))


def number_variants(k: str) -> set[str]:
    """Other endings of the same key: singular and plural of -o/-a/-e/-i words. A hard c or g
    keeps its h before e and i (*droga* / *droghe*, *banco* / *banchi*); *amico* / *amici* is
    covered too, and so is the plural of -zio (*negozio* / *negozi*)."""
    if len(k) < 4 or k[-1] not in "aeio":
        return set()
    stem = k[:-1]
    out = {stem + v for v in "aeio"}
    if stem.endswith(("ch", "gh")):
        out |= {stem[:-1] + v for v in "ao"}
    elif stem.endswith(("c", "g")):
        out |= {stem + "h" + v for v in "ei"}
    if k.endswith("zio"):  # negozio / negozi, esercizio / esercizi
        out.add(k[:-1])
    elif k.endswith("zi"):
        out.add(k + "o")
    return out - {k}


def printed_page(text: str) -> int | None:
    """A page number standing alone in the first three or last two lines, if any."""
    lines = [ln.strip() for ln in (text or "").splitlines() if ln.strip()]
    for ln in lines[:3] + lines[-2:]:
        m = _PAGE_NO.match(ln)
        if m and 0 < int(m.group(1)) < 2000:
            return int(m.group(1))
    return None


def page_offsets(pages: list[dict[str, Any]]) -> dict[str, int]:
    """Per book, the commonest difference between image number and printed page number,
    when at least a fifth of the pages agree on it."""
    diffs: dict[str, Counter] = defaultdict(Counter)
    totals: Counter = Counter()
    for p in pages:
        totals[p["book"]] += 1
        n = printed_page(p["text"])
        if n is not None:
            diffs[p["book"]][p["leaf"] - n] += 1
    out = {}
    for book, c in diffs.items():
        off, hits = c.most_common(1)[0]
        if hits >= max(5, totals[book] // 5):
            out[book] = off
    return out


# ---- catalog and pages -----------------------------------------------------------------------

def load_catalog(sources: Path = SOURCES) -> list[dict[str, Any]]:
    return json.loads((sources / "catalog.json").read_text(encoding="utf-8"))["books"]


def pdf_pages(pdf: Path) -> list[str]:
    out = subprocess.run(["pdftotext", "-enc", "UTF-8", str(pdf), "-"], capture_output=True, check=True).stdout
    pages = out.decode("utf-8", "replace").split("\f")
    return pages[:-1] if pages and not pages[-1].strip() else pages


def ocr_text(raw: str) -> str:
    """Plain text of an OCR answer: Chandra's HTML blocks or LightOnOCR's Markdown."""
    raw = re.sub(r"^```(?:html|markdown)?\s*|\s*```$", "", (raw or "").strip())
    if "<div" in raw or "<p" in raw:
        raw = re.sub(r"<br\s*/?>", "\n", raw)
        raw = re.sub(r"</(p|div|h\d|li|tr|td|th)>", "\n", raw)
        raw = html.unescape(re.sub(r"<[^>]+>", "", raw))
    raw = re.sub(r"(?m)^\s{0,3}#{1,6}\s+", "", raw)
    raw = re.sub(r"\*\*(.+?)\*\*|__(.+?)__", lambda m: m.group(1) or m.group(2), raw, flags=re.S)
    return re.sub(r"\n{3,}", "\n\n", raw).strip()


def build_pages(catalog: list[dict[str, Any]], sources: Path = SOURCES) -> list[dict[str, Any]]:
    """One record per page of every book with a usable text layer named in the catalog."""
    pages = []
    for book in catalog:
        layer = book.get("text_layer")
        if not layer or layer.get("use") is False:
            continue
        if layer["kind"] in ("edler_entries", "entries"):  # a list of entries: headword and definition, by image
            by_page: dict[int, list[str]] = defaultdict(list)
            file = Path(layer["file"]).expanduser()
            for line in (file if file.is_absolute() else sources / book["dir"] / file).open(encoding="utf-8"):
                e = json.loads(line)
                by_page[int(e["page"])].append(f"{e['headword']}. {e.get('definition', '')}")
            for page, texts in sorted(by_page.items()):
                pages.append({"book": book["id"], "leaf": page, "pdf_page": None, "printed_page": page,
                              "layer": layer["kind"], "f_for_s": False, "text": "\n".join(texts)})
            continue
        pdf = sources / book["dir"] / layer["file"]
        for i, text in enumerate(pdf_pages(pdf)):
            pages.append({"book": book["id"], "leaf": i, "pdf_page": i + 1, "layer": layer["kind"],
                          "f_for_s": bool(layer.get("f_for_s")), "text": text})
    return pages


# A headword set in bold at the start of a paragraph, as the readers mark it (Rigutini 1864:
# "**Andata.** Dare una buona andata"; Chandra: "<p><b>Andata.</b> Dare ..."). The bold is lost in
# ocr_text, so it is read from the raw answer.
_BOLD = re.compile(r"(?:^|<p[^>]*>)\s*(?:\*\*|<b>|<strong>)\s*([A-ZÀ-Ý][^*<>\n]{1,40}?)\s*[.,:]?\s*"
                   r"(?:\*\*|</b>|</strong>)\s*[.,:]?\s*((?:(?!</p>)[^\n]){0,160})", re.M)


def bold_heads(raw: str) -> list[list[str]]:
    """[headword, start of the entry] for every paragraph that opens with a bold word."""
    out = []
    for m in _BOLD.finditer(raw or ""):
        head = re.split(r"[.,:;(]", m.group(1))[0].strip()  # "DROGHERÌA. s. f." -> "DROGHERÌA"
        if len(re.sub(r"[^A-Za-zÀ-ÿ]", "", head)) >= 3:
            out.append([head, ocr_text(m.group(2))[:160]])
    return out


_HEADER = re.compile(r'<div[^>]*data-label="Page-Header"[^>]*>(.*?)</div>', re.S)


def header_page(raw: str) -> int | None:
    """The page number in Chandra's Page-Header blocks, if one is a plain number (Fanfani
    prints it between dashes: "— 282 —")."""
    for block in _HEADER.findall(raw or ""):
        m = re.fullmatch(r"[\s—–-]*(\d{1,4})[\s—–.-]*", re.sub(r"<[^>]+>", "", block))  # "282", "— 282 —"
        if m:
            return int(m.group(1))
    return None


def ocr_pages(book: str, results: Path, layer: str, f_for_s: bool = False) -> list[dict[str, Any]]:
    """Pages of one book from an OCR run: results/<variant>/<book>_<leaf4>.json. f_for_s marks
    books printed with the long s, which the readers still sometimes give as f."""
    pages = []
    for f in sorted(results.glob(f"{book}_*.json")):
        rec = json.loads(f.read_text(encoding="utf-8"))
        raw = rec.get("raw") or ""
        leaf = int(f.stem.rsplit("_", 1)[1])
        page = {"book": book, "leaf": leaf, "pdf_page": None, "layer": layer, "f_for_s": f_for_s,
                "printed_page": header_page(raw), "text": ocr_text(raw)}
        heads = bold_heads(raw)
        if heads:
            page["heads"] = heads
        pages.append(page)
    return pages


# ---- dictionary entries --------------------------------------------------------------------

# Capitals of a headword, with the stress some dictionaries mark (Fanfani: RÁNCICO, LOCUZIÓNE) and
# Fanfani's dotted z for the voiced sound (LAŻŻERO).
CAPS = "A-ZÀÁÈÉÌÍÒÓÙÚŻ"
_ENTRY = re.compile(rf"^\s*(?:\*\*)?([{CAPS}][{CAPS}'’ ]{{2,40}}?)(?:\*\*)?\s*(?:[.,:]\s+|\()(.{{0,160}})", re.M)


def unspace(head: str) -> str:
    """Join a letter-spaced heading (Azuni: "A N C O R A G G I O"); two or more spaces stay a
    word break."""
    parts = re.split(r"\s{2,}", head)
    joined = [re.sub(r"(?<=\S) (?=\S)", "", w) if re.fullmatch(r"(\S['’]? )+\S['’]?", w) else w for w in parts]
    return " ".join(joined)


# Setti's glossary: headwords in capitals, reconstructed forms in brackets, variants after a
# slash, then the forms as written in lower case or a quotation ("[CONCIA] “ferri ...").
_SETTI = re.compile(rf"^\s*((?:\[?[{CAPS}][{CAPS}'’ ]{{1,40}}\]?\s*/\s*)*\[?[{CAPS}][{CAPS}'’ ]{{2,40}}\]?)"
                    r"(?=\s+[a-zà-ù“\"«(]|\s*$)(.{0,160})", re.M)


# Baretti 1771 as tesseract reads it. His headwords stand in capitals and small capitals with
# the stress marked (FONDACHIE'RE, s. m. [che ha fondaco] a warehouse-keeper); the reader gives
# the small capitals in either case and the stress mark as an apostrophe, a slash, a quotation
# mark or a digit (GaLIGa‘Jo, GROSSIE/RE). So a heading is known by what follows it, a comma and
# the part of speech or the bracket that opens the Italian explanation, and its letters are
# given in capitals without the stress mark.
# The value is the image where the alphabet begins (the scan's page list has its page 1 there);
# the grammar before it has no headwords.
TAGGED_BOOKS = {"baretti1771": 49}
_TAGGED = re.compile(
    r"^[ \t]*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’‘`´\"/|!0-9]{2,30}?)[ \t]*"
    r"(?:,[ \t]*(?:[oO0][ \t]|[sS5$][ \t]*[.,]|adj|adv|v[.,]|pron|prep)|[ \t]?\[)(.{0,160})", re.M)


def _alphabet(head: str) -> str:
    """A heading as an old dictionary files it: i and j as one letter, u and v as one."""
    return key(head).replace("j", "i").replace("v", "u")


def tagged_entries(pages: list[dict[str, Any]], book: str) -> list[dict[str, Any]]:
    """The headwords of a dictionary read by a reader that garbles them (``TAGGED_BOOKS``):
    a word at the start of a line followed by its part of speech or by a bracket. A line of
    the running text can begin the same way (*salami, cacio, e altri* under PIZZICAGNOLO), so
    a heading is kept only in its alphabetical place: not before the middle heading of the
    page before, not after the middle heading of the page after."""
    found: dict[int, list[tuple[str, str]]] = {}
    for p in pages:
        if p["book"] != book or p["leaf"] < TAGGED_BOOKS.get(book, 0):
            continue
        heads = []
        for m in _TAGGED.finditer(clean(p["text"])):
            letters = unicodedata.normalize("NFKD", re.sub(r"[^A-Za-zÀ-ÿ]", "", m.group(1)).upper())
            letters = "".join(ch for ch in letters if not unicodedata.combining(ch))  # an accent here is the stress mark misread
            if len(letters) >= 3:
                heads.append((letters, m.group(2)))
        found[p["leaf"]] = heads
    middle = {}
    for leaf, heads in found.items():
        filed = sorted(_alphabet(h) for h, _ in heads)
        if len(filed) >= 5:
            middle[leaf] = filed[len(filed) // 2]
    by_leaf = {p["leaf"]: p for p in pages if p["book"] == book}
    out = []
    for leaf, heads in sorted(found.items()):
        before = next((middle[n] for n in range(leaf - 1, leaf - 4, -1) if n in middle), None)
        after = next((middle[n] for n in range(leaf + 1, leaf + 4) if n in middle), None)
        if before is None or after is None or before > after:  # the first and last pages, and the front matter
            continue
        for head, start in heads:
            if before <= _alphabet(head) <= after:
                out.append({"book": book, "leaf": leaf, "printed_page": by_leaf[leaf].get("printed_page"),
                            "layer": by_leaf[leaf]["layer"], "headword": head, "start": start})
    return out


def entries(pages: list[dict[str, Any]], books: set[str]) -> list[dict[str, Any]]:
    """Headwords of the dictionaries: a paragraph opening with a word in capitals followed by
    a full stop or comma (SAVARY: "BALSAMO, Liquido ..."; PIVATI: "ACQUA REGIA. Questa ..."), or
    with a word the reader set in bold (``bold_heads``); Setti's glossary has its own layout
    (``_SETTI``), and Baretti's headwords are taken by what follows them (``tagged_entries``)."""
    out = []
    seen_on: dict[tuple[str, int], set[str]] = defaultdict(set)
    for book in sorted(books & set(TAGGED_BOOKS)):
        out += tagged_entries(pages, book)
    for p in pages:
        if p["book"] not in books or p["book"] in TAGGED_BOOKS:
            continue
        pattern = _SETTI if p["book"] == "setti2010" else _ENTRY
        seen = seen_on[(p["book"], p["leaf"])]  # the headwords of this image so far, in capitals
        for m in pattern.finditer(clean(p["text"])):
            head = unspace(re.sub(r"[\[\]]", "", m.group(1)).strip())
            letters = re.sub(rf"[^{CAPS}]", "", head)
            if len(letters) < 3:
                continue
            seen.add(head.upper())
            out.append({"book": p["book"], "leaf": p["leaf"], "printed_page": p.get("printed_page"),
                        "layer": p["layer"], "headword": head, "start": m.group(2)})
        for head, start in p.get("heads", []):  # bold headwords (bold_heads), when not already found
            if head.upper() not in seen:
                seen.add(head.upper())
                out.append({"book": p["book"], "leaf": p["leaf"], "printed_page": p.get("printed_page"),
                            "layer": p["layer"], "headword": head, "start": start})
    return out


def entry_index(found: list[dict[str, Any]], f_for_s_books: set[str]) -> tuple[dict[str, set], dict[str, set]]:
    """Inverted indexes of headword keys (every word of a headword) -> {(book, leaf, headword)}."""
    by_key: dict[str, set] = defaultdict(set)
    by_fs: dict[str, set] = defaultdict(set)
    for e in found:
        where = (e["book"], e["leaf"], e["headword"])
        for t in rw.words_of(e["headword"].lower()):
            by_key[key(t)].add(where)
            if e["book"] in f_for_s_books:
                by_fs[fs_key(t)].add(where)
    return by_key, by_fs


def write_pages(pages: Iterable[dict[str, Any]], path: Path) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    n = 0
    with path.open("w", encoding="utf-8") as f:
        for p in pages:
            f.write(json.dumps(p, ensure_ascii=False) + "\n")
            n += 1
    return n


def read_pages(path: Path) -> list[dict[str, Any]]:
    return [json.loads(line) for line in path.open(encoding="utf-8")]


# ---- our words ---------------------------------------------------------------------------------

def activity_words(db: Path = DB) -> dict[str, dict[str, Any]]:
    """Every word form of the activity phrases on live contracts (connecting words left out),
    with the number of contracts using it and how many of those are dated 1600 or later."""
    con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    try:
        phrase = {str(i): a for i, a in con.execute("SELECT ec_activity_id, activity FROM economic_activity")}
        words: dict[str, dict[str, Any]] = {}
        for cid, reg, sec in con.execute(
                "SELECT contract_id, registration_date, economic_sector FROM contract WHERE is_deleted = 0"):
            if sec is None or not str(sec).strip():
                continue
            m = re.search(r"(1[4-8]\d\d)", str(reg or ""))
            year = int(m.group(1)) if m else None
            for w in set(rw.words_of(phrase.get(str(sec).strip(), ""))):
                if rw.is_connecting(w):
                    continue
                rec = words.setdefault(w, {"contracts": set(), "after_1600": set()})
                rec["contracts"].add(cid)
                if year and year >= 1600:
                    rec["after_1600"].add(cid)
        return {w: {"contracts": len(r["contracts"]), "after_1600": len(r["after_1600"])} for w, r in words.items()}
    finally:
        con.close()


# ---- matching ------------------------------------------------------------------------------------

def page_keys(pages: list[dict[str, Any]]) -> tuple[dict[str, set], dict[str, set]]:
    """Inverted indexes: key -> {(book, leaf)}, and the same with f folded into s
    (only for pages whose layer reads the long s as f)."""
    by_key: dict[str, set] = defaultdict(set)
    by_fs: dict[str, set] = defaultdict(set)
    for p in pages:
        where = (p["book"], p["leaf"])
        for t in set(tokens(p["text"])):
            by_key[key(t)].add(where)
            if p.get("f_for_s"):
                by_fs[fs_key(t)].add(where)
    return by_key, by_fs


def find(word: str, by_key: dict[str, set], by_fs: dict[str, set]) -> dict[tuple, str]:
    """Pages where a word occurs, each with the surest way it matched."""
    found: dict[tuple, str] = {}
    k, kf = key(word), fs_key(word)
    for kind, keys, index in (("same", {k}, by_key), ("number", number_variants(k), by_key),
                              ("f_for_s", {kf}, by_fs), ("f_for_s+number", number_variants(kf), by_fs)):
        for kk in keys:
            for where in index.get(kk, ()):
                found.setdefault(where, kind)
    return found


def match(pages: list[dict[str, Any]], words: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    by_key, by_fs = page_keys(pages)
    rows = []
    for w, info in words.items():
        for (book, leaf), kind in find(w, by_key, by_fs).items():
            rows.append({"word": w, "contracts": info["contracts"], "after_1600": info["after_1600"],
                         "book": book, "leaf": leaf, "match": kind})
    rows.sort(key=lambda r: (-r["contracts"], r["word"], r["book"], r["leaf"]))
    return rows


# ---- the report ------------------------------------------------------------------------------------

def usable_pages(pages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Where a book has OCR pages, use those and drop its old text layer (better text, and the
    image numbers of some scans do not follow the PDF's page numbers)."""
    ocr_books = {p["book"] for p in pages if p["layer"] not in ("ia", "google", "born_digital", "edler_entries", "entries")}
    keep = [p for p in pages if p["book"] not in ocr_books or p["layer"] not in ("ia", "google")]
    offsets = page_offsets([p for p in keep if p.get("printed_page") is None and p["layer"] in ("ia", "google")])
    for p in keep:
        if p.get("printed_page") is None and p["book"] in offsets:
            n = p["leaf"] - offsets[p["book"]]
            p["printed_page"] = n if n > 0 else None
    return keep


def page_label(book: dict[str, Any] | None, leaf: int, printed: int | None) -> str:
    if printed:
        return f"p. {printed}"
    return f"image {leaf + 1}" if book is None or book.get("text_layer", {}) is None else f"PDF p. {leaf + 1}"


def report(pages: list[dict[str, Any]], words: dict[str, dict[str, Any]], catalog: list[dict[str, Any]],
           crusca: dict[str, list[str]], min_contracts: int = 3, dictionaries: set[str] | None = None) -> tuple[list[dict], str]:
    """Per word: the dictionary entries that may define it, the pages that mention it in each
    book, and the Crusca editions it occurs in. Returns CSV rows and a Markdown report."""
    books = {b["id"]: b for b in catalog}
    dictionaries = dictionaries or {b["id"] for b in catalog if b.get("dictionary")}
    pages = usable_pages(pages)
    for p in pages:  # a known difference between PDF page and printed page (Setti: book page = PDF page - 2)
        off = books.get(p["book"], {}).get("printed_offset")
        if off is not None and p.get("pdf_page"):
            p["printed_page"] = p["pdf_page"] - off if p["pdf_page"] > off else None
    fs_books = {p["book"] for p in pages if p.get("f_for_s")}
    printed: dict[tuple, int | None] = {}
    for p in pages:  # any reader's page number for the image (Chandra gives the running head's)
        if p.get("printed_page") and not printed.get((p["book"], p["leaf"])):
            printed[(p["book"], p["leaf"])] = p["printed_page"]
    known = [{"book": b, "leaf": leaf, "text": str(n)} for (b, leaf), n in printed.items() if n]
    for b, off in page_offsets(known).items():  # fill images without a number from the book's offset
        for p in pages:
            if p["book"] == b and not printed.get((b, p["leaf"])) and p["leaf"] - off > 0:
                printed[(b, p["leaf"])] = p["leaf"] - off
    by_key, by_fs = page_keys(pages)
    found_entries = entries([p for p in pages if p["book"] != "edler1934"], dictionaries)
    found_entries += [{"book": "edler1934", "leaf": p["leaf"], "printed_page": p["leaf"], "layer": p["layer"],
                       "headword": h.split(". ", 1)[0], "start": ""}
                      for p in pages if p["book"] == "edler1934" for h in p["text"].split("\n")]
    e_key, e_fs = entry_index(found_entries, fs_books)
    rows, md = [], []
    md.append("# Our activity words in the printed sources\n")
    md.append(f"Words in at least {min_contracts} contracts, most used first. *Entries* are dictionary headwords "
              "containing the word (same spelling after the word layer's habits; † = singular/plural; "
              "‡ = only when f is read as s). *Pages* are pages mentioning it. Crusca: occurrences in the "
              "editions of 1612, 1623, 1691, 1729-38 (from lessicografia.it). Page numbers are printed pages "
              "where the page shows one, else image numbers. Nothing here has been read by a person yet.\n")
    for w, info in sorted(words.items(), key=lambda kv: (-kv[1]["contracts"], kv[0])):
        if info["contracts"] < min_contracts:
            continue
        hits = find(w, by_key, by_fs)
        ents = find(w, e_key, e_fs)
        per_book: dict[str, list[tuple]] = defaultdict(list)
        for (book, leaf), kind in hits.items():
            per_book[book].append((printed.get((book, leaf)) or 0, leaf, kind))
        ent_list, seen = [], set()  # one entry per page and spelling: the readers differ in accents
        per_dict: dict[str, int] = defaultdict(int)  # oldest source first, at most three entries each
        for b, leaf, h, kind in sorted(((b, leaf, h, kind) for (b, leaf, h), kind in ents.items()),
                                       key=lambda x: (books.get(x[0], {}).get("year") or 9999, x[0], x[1], x[2])):
            if (b, leaf, key(h.lower())) not in seen:
                seen.add((b, leaf, key(h.lower())))
                per_dict[b] += 1
                if per_dict[b] <= 3:
                    ent_list.append((b, leaf, h, kind))
        mark = {"same": "", "number": "†", "f_for_s": "‡", "f_for_s+number": "†‡"}
        ent_txt = "; ".join(f"{books.get(b, {}).get('cite', b)} {page_label(books.get(b), leaf, printed.get((b, leaf)))} "
                            f"{h}{mark[k]}" for b, leaf, h, k in ent_list)
        cr = crusca.get(w)
        rows.append({"word": w, "contracts": info["contracts"], "after_1600": info["after_1600"],
                     "entries": ent_txt, "crusca_1612_1623_1691_1729": "/".join(cr) if cr else "",
                     **{b: len(v) for b, v in per_book.items()}})
        line = [f"## {w} — {info['contracts']} contracts ({info['after_1600']} from 1600)"]
        if ent_txt:
            more = sum(n - 3 for n in per_dict.values() if n > 3)
            line.append(f"- Entries: {ent_txt}" + (f" (and {more} more)" if more else ""))
        if cr:
            line.append(f"- Crusca: 1612 {cr[0]}, 1623 {cr[1]}, 1691 {cr[2]}, 1729-38 {cr[3]}")
        for b in sorted(per_book, key=lambda b: -len(per_book[b])):
            ps = sorted(per_book[b])
            labels = list(dict.fromkeys(str(n) if n else f"[{leaf + 1}]" for n, leaf, _ in ps))
            shown = ", ".join(labels[:15])
            line.append(f"- {books.get(b, {}).get('cite', b)}: {len(ps)} pages ({shown}{' …' if len(labels) > 15 else ''})")
        if not per_book and not ents:
            line.append("- Not found in any of the sources.")
        md.append("\n".join(line) + "\n")
    return rows, "\n".join(md)


def read_crusca(*paths: Path) -> dict[str, list[str]]:
    """Occurrences per edition, summed over the forms found for a word (a second file may hold
    the same word re-asked in the Crusca's own spelling, e.g. *lanaiolo* as *lanaiuolo*)."""
    out: dict[str, list[int]] = {}
    rows = [r for path in paths if path.exists() for r in csv.DictReader(path.open(encoding="utf-8"))]
    for r in rows:
        if r["form"] == "ERROR":
            continue
        tot = out.setdefault(r["word"], [0, 0, 0, 0])
        for i, col in enumerate(("ed1_1612", "ed2_1623", "ed3_1691", "ed4_1729_38")):
            tot[i] += int(r[col] or 0)
    return {w: [str(n) for n in v] for w, v in out.items()}


# ---- command line ----------------------------------------------------------------------------------

def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m workflows.source_index")
    ap.add_argument("--sources", type=Path, default=SOURCES)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("pages", help="text layers of the catalog's books -> _index/pages_textlayer.jsonl")
    o = sub.add_parser("ocr", help="an OCR run's pages of one book -> _index/pages_ocr_<book>.jsonl")
    o.add_argument("book")
    o.add_argument("results", type=Path)
    o.add_argument("--layer", default="lightonocr2")
    o.add_argument("--f-for-s", action="store_true", help="the book is printed with the long s")
    m = sub.add_parser("match", help="our activity words against every pages_*.jsonl -> _index/hits.csv")
    m.add_argument("--db", type=Path, default=DB)
    r = sub.add_parser("report", help="per word: entries, pages, Crusca -> _index/word_sources.{csv,md}")
    r.add_argument("--db", type=Path, default=DB)
    r.add_argument("--min-contracts", type=int, default=3)
    args = ap.parse_args(argv)
    idx = args.sources / "_index"
    if args.cmd == "pages":
        n = write_pages(build_pages(load_catalog(args.sources), args.sources), idx / "pages_textlayer.jsonl")
        print(f"{n} pages -> {idx / 'pages_textlayer.jsonl'}")
    elif args.cmd == "ocr":
        out = idx / f"pages_ocr_{args.layer}_{args.book}.jsonl"
        n = write_pages(ocr_pages(args.book, args.results, args.layer, args.f_for_s), out)
        print(f"{n} pages -> {out}")
    elif args.cmd == "report":
        pages = [p for f in sorted(idx.glob("pages_*.jsonl")) for p in read_pages(f)]
        rows, md = report(pages, activity_words(args.db), load_catalog(args.sources),
                          read_crusca(idx / "crusca_occurrences.csv", idx / "crusca_occurrences_requery.csv"), args.min_contracts)
        cols = ["word", "contracts", "after_1600", "entries", "crusca_1612_1623_1691_1729"]
        cols += sorted({k for r in rows for k in r} - set(cols))
        with (idx / "word_sources.csv").open("w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=cols)
            w.writeheader()
            w.writerows(rows)
        (idx / "word_sources.md").write_text(md, encoding="utf-8")
        print(f"{len(rows)} words -> {idx / 'word_sources.md'}")
    elif args.cmd == "match":
        pages = usable_pages([p for f in sorted(idx.glob("pages_*.jsonl")) for p in read_pages(f)])
        rows = match(pages, activity_words(args.db))
        with (idx / "hits.csv").open("w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=list(rows[0]) if rows else ["word"])
            w.writeheader()
            w.writerows(rows)
        print(f"{len(rows)} hits from {len(pages)} pages -> {idx / 'hits.csv'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
