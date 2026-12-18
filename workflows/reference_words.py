"""The words of a vocabulary's phrases, counted.

Reference lists each phrase as it was entered. This module reads the phrases
word by word and counts: in how many phrases a word form occurs, on how many
contracts, and in which years. It is counting over the text and nothing more.
A word form is listed exactly as written: *negozio*, *negotio* and *negozi*
are three lines. Saying that forms are one word is a person's statement and
belongs to a later step (docs/reference/activity_tags_design.md, decision 9).

What counts as a word: an unbroken run of letters. Capitals are ignored when
counting (*Garbo* and *garbo* are one form), accents are kept (*sicurtà*), and
an apostrophe, a digit or any punctuation ends a word, so *d'arte* is *d* and
*arte*.
"""

from __future__ import annotations

import re
import unicodedata
from collections import Counter, defaultdict
from typing import Any, Iterable

_WORD = re.compile(r"[^\W\d_]+")

# Articles, prepositions (plain, joined to an article, and cut short before an
# apostrophe) and the conjunctions e / o. A fixed list, shown on the page. It
# only decides which lines the word list leaves out until asked; these words
# are counted like any other. Words that carry a meaning of their own in these
# phrases stay in the list: *altro*, *ogni*, *ovvero*.
CONNECTING_WORDS: frozenset[str] = frozenset(
    """
    il lo la i gli le l un uno una
    di a da in con su per tra fra de d ad
    del dello della dei degli delle dell
    al allo alla ai agli alle all
    dal dallo dalla dai dagli dalle dall
    nel nello nella nei negli nelle nell
    sul sullo sulla sui sugli sulle sull
    col coi
    e ed et o od
    """.split()
)


def written_words(text: Any) -> list[str]:
    """The words of a phrase in order, as written (capitals and accents kept)."""
    return _WORD.findall(str(text or ""))


def word_key(written: str) -> str:
    """The form a word is counted under: as written, in lower case."""
    return written.lower()


def words_of(text: Any) -> list[str]:
    """The word forms of a phrase, in order, in lower case."""
    return [word_key(w) for w in written_words(text)]


def is_connecting(word: str) -> bool:
    return word_key(word) in CONNECTING_WORDS


# The two words that open most phrases as the register's formula, in every
# spelling and number that occurs: *negozio* and *esercizio*. A fixed list, named
# on the page. It only decides which phrases a worklist can show on one line when
# a person asks for the opening word to be set aside; nothing is changed, joined
# or stated by it (docs/reference/activity_tags_design.md, "What the printed
# sources add": the opening word follows the date of the register).
OPENING_FORMS: dict[str, frozenset[str]] = {
    "negozio": frozenset("negozio negotio negozzio negozi negozzi negotii negotij".split()),
    "esercizio": frozenset("esercizio esercitio exercitio esercizi".split()),
}
OPENING_WORDS: frozenset[str] = frozenset().union(*OPENING_FORMS.values())


def after_opening(text: Any) -> tuple[str, int]:
    """What a phrase reads once its opening word is set aside, and where that
    begins in the text.

    The opening is the leading run of ``OPENING_WORDS`` with the connecting words
    between and right after them (*negozio di*, *esercizio del*, *negozio e*).
    What follows is returned as its words in lower case, joined by one space, so
    *negozio di merciaio* and *esercizio del merciaio* both give ``merciaio``. A
    phrase that opens with any other word is returned whole, from 0: *arte di
    seta* gives ``arte di seta``, the same as *negozio d'arte di seta*. A phrase
    that is nothing but its opening gives an empty string."""
    text = str(text or "")
    found = list(_WORD.finditer(text))
    at, opened = 0, False
    while at < len(found):
        word = found[at].group().lower()
        if word in OPENING_WORDS:
            opened = True
        elif not (opened and word in CONNECTING_WORDS):
            break
        at += 1
    rest = found[at:] if opened else found
    return " ".join(m.group().lower() for m in rest), (rest[0].start() if rest else len(text))


def word_index(phrases: dict[int, str], contract_years: dict[int, Iterable[int | None]]) -> dict[str, dict[str, Any]]:
    """Every word form of the phrases in use, with its counts.

    ``phrases`` maps a phrase's number to its text. ``contract_years`` maps a
    phrase's number to one entry per contract that records it: the year of
    registration, or None for an undated contract. A phrase without contracts
    is not in use and adds nothing.

    Returns ``{form: {word, value, connecting, phrase_ids, contracts,
    first_year, last_year, undated, decades}}``. ``value`` is the form as it is
    most often written (*Levante*, not *levante*); ``decades`` maps a decade
    to its number of contracts. A contract counts once per form, however often
    the form occurs in its phrase.
    """
    index: dict[str, dict[str, Any]] = {}
    spellings: dict[str, Counter[str]] = {}
    for phrase_id, text in phrases.items():
        years = list(contract_years.get(phrase_id, ()))
        if not years:
            continue
        seen: dict[str, str] = {}
        for written in written_words(text):
            seen.setdefault(word_key(written), written)
        for form, written in seen.items():
            entry = index.get(form)
            if entry is None:
                entry = index[form] = {
                    "word": form,
                    "value": form,
                    "connecting": form in CONNECTING_WORDS,
                    "phrase_ids": [],
                    "contracts": 0,
                    "first_year": None,
                    "last_year": None,
                    "undated": 0,
                    "decades": {},
                }
            entry["phrase_ids"].append(phrase_id)
            entry["contracts"] += len(years)
            spellings.setdefault(form, Counter())[written] += len(years)
            for year in years:
                if year is None:
                    entry["undated"] += 1
                    continue
                if entry["first_year"] is None or year < entry["first_year"]:
                    entry["first_year"] = year
                if entry["last_year"] is None or year > entry["last_year"]:
                    entry["last_year"] = year
                decade = year - year % 10
                entry["decades"][decade] = entry["decades"].get(decade, 0) + 1
    for form, counter in spellings.items():
        # the most used way of writing it; the lower-case one when two tie
        index[form]["value"] = min(counter, key=lambda w: (-counter[w], w != form, w))
    return index


def opening_by_period(
    phrases: dict[int, str], contract_years: dict[int, Iterable[int | None]], span: int = 25,
) -> dict[str, Any]:
    """The word that opens a phrase, by the year its contract was registered:
    per ``span`` of years, the contracts with a phrase and how many of those
    phrases open with *negozio* and with *esercizio* (any form in
    ``OPENING_FORMS``). A contract counts once, under the first word of its
    phrase. Contracts without a year are counted apart."""
    family = {form: name for name, forms in OPENING_FORMS.items() for form in forms}
    periods: dict[int, dict[str, int]] = {}
    undated = {"contracts": 0, **{name: 0 for name in OPENING_FORMS}}
    for pid, years in contract_years.items():
        words = words_of(phrases.get(pid, ""))
        opens = family.get(words[0]) if words else None
        for year in years:
            row = undated if year is None else periods.setdefault(
                year // span * span, {"contracts": 0, **{name: 0 for name in OPENING_FORMS}}
            )
            row["contracts"] += 1
            if opens:
                row[opens] += 1
    return {
        "span": span,
        "periods": [{"from": start, "to": start + span - 1, **periods[start]} for start in sorted(periods)],
        "undated": undated,
    }


def beside(
    index: dict[str, dict[str, Any]], phrases: dict[int, str], contract_years: dict[int, Iterable[int | None]],
    forms: Iterable[str],
) -> list[dict[str, Any]]:
    """The words that share a phrase with a word (given as its forms): for each,
    in how many phrases and on how many contracts the two stand together, most
    contracts first. The word's own forms, the connecting words and the opening
    words (``OPENING_WORDS``) are left out. It is counting: a reader holds a
    dictionary's sense of a word against the company the word keeps here."""
    own = set(forms)
    held = sorted({pid for form in own for pid in index.get(form, {}).get("phrase_ids", ())})
    shared: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    for pid in held:
        contracts = len(list(contract_years.get(pid, ())))
        for word in set(words_of(phrases.get(pid, ""))) - own:
            if word in CONNECTING_WORDS or word in OPENING_WORDS:
                continue
            shared[word][0] += 1
            shared[word][1] += contracts
    rows = [
        {"word": word, "value": index[word]["value"] if word in index else word, "phrases": n, "contracts": c}
        for word, (n, c) in shared.items()
    ]
    rows.sort(key=lambda r: (-r["contracts"], -r["phrases"], r["word"]))
    return rows


def combined(index: dict[str, dict[str, Any]], forms: Iterable[str], contract_years: dict[int, Iterable[int | None]]) -> dict[str, Any]:
    """The counts of several forms taken together: the phrases that contain any
    of them, each phrase and each of its contracts counted once."""
    phrase_ids = sorted({pid for form in forms if form in index for pid in index[form]["phrase_ids"]})
    out: dict[str, Any] = {"phrase_ids": phrase_ids, "contracts": 0, "first_year": None, "last_year": None, "undated": 0, "decades": {}}
    for pid in phrase_ids:
        for year in contract_years.get(pid, ()):
            out["contracts"] += 1
            if year is None:
                out["undated"] += 1
                continue
            if out["first_year"] is None or year < out["first_year"]:
                out["first_year"] = year
            if out["last_year"] is None or year > out["last_year"]:
                out["last_year"] = year
            decade = year - year % 10
            out["decades"][decade] = out["decades"].get(decade, 0) + 1
    return out


# ---- Possible forms of one word: two lists of candidates ---------------------
# The lists only propose. A person states that forms are one word, or that they
# are different words; nothing is joined by a rule.


def spelling_key(word: str) -> str:
    """What is left of a form when eight spelling habits of the registers are set
    aside: accents; initial h before a vowel (*hoste*); j for i (*negotij*); x for
    s (*exercitio*); qu for cu (*quoio*); uo for o (*linaiuolo*); ti before a vowel
    for zi (*negotio*); ch / gh before a, o, u (*bottegha*); a doubled consonant
    (*negozzio*). Two forms with the same key are a possible spelling pair."""
    k = unicodedata.normalize("NFKD", word_key(word))
    k = "".join(ch for ch in k if not unicodedata.combining(ch))
    k = re.sub(r"^h(?=[aeiou])", "", k)
    k = k.replace("j", "i").replace("x", "s").replace("qu", "cu").replace("uo", "o")
    k = re.sub(r"ti(?=[aeiou])", "zi", k)
    k = re.sub(r"ch(?=[aou])", "c", k)
    k = re.sub(r"gh(?=[aou])", "g", k)
    return re.sub(r"([b-df-hj-np-tv-z])\1", r"\1", k)


def _by_use(index: dict[str, dict[str, Any]]):
    return lambda form: (-index[form]["contracts"], -len(index[form]["phrase_ids"]), form)


def _spelling_classes(index: dict[str, dict[str, Any]]) -> dict[str, list[str]]:
    """Listed forms (connecting words aside) by spelling key, most used first."""
    classes: dict[str, list[str]] = defaultdict(list)
    for form, entry in index.items():
        if not entry["connecting"]:
            classes[spelling_key(form)].append(form)
    return {key: sorted(forms, key=_by_use(index)) for key, forms in classes.items()}


def spelling_candidates(index: dict[str, dict[str, Any]]) -> list[list[str]]:
    """Groups of forms that differ only in spelling, the most used form first."""
    return sorted(
        (forms for forms in _spelling_classes(index).values() if len(forms) > 1),
        key=lambda forms: (-sum(index[f]["contracts"] for f in forms), forms[0]),
    )


_NUMBER_ENDINGS = {frozenset("oi"), frozenset("ae"), frozenset("ei")}


def number_candidates(index: dict[str, dict[str, Any]]) -> list[list[str]]:
    """Pairs of forms that differ only in the ending, as a singular and its
    plural do: o / i, a / e, e / i, with -io / -i, -co / -chi and the like. Each
    spelling is represented by its most used form; the other spellings are for
    the spelling list. Many pairs are false (*pane*, *panni*): a person decides."""
    classes = _spelling_classes(index)
    stems: dict[str, set[tuple[str, str]]] = defaultdict(set)
    for key in classes:
        if len(key) < 3:
            continue
        if key.endswith(("chi", "che", "ghi", "ghe")):
            stems[key[:-2]].add((key[-1], key))
        if key.endswith("ii"):
            stems[key[:-1]].add(("i", key))
        if key[-1] in "aeio":
            stems[key[:-1]].add((key[-1], key))
        if key.endswith("io"):
            stems[key[:-1]].add(("o", key))
        if key.endswith("i"):
            stems[key].add(("i", key))
    pairs: set[tuple[str, str]] = set()
    for endings in stems.values():
        for end_a, key_a in endings:
            for end_b, key_b in endings:
                if key_a < key_b and frozenset((end_a, end_b)) in _NUMBER_ENDINGS:
                    pairs.add((key_a, key_b))
    out = [sorted((classes[a][0], classes[b][0]), key=_by_use(index)) for a, b in pairs]
    return sorted(out, key=lambda forms: (-sum(index[f]["contracts"] for f in forms), forms[0]))


# ---- Statements: which forms a person has said are one word ------------------
# A statement "form_of" says that ``form`` is a form of the word listed under
# ``head``. A form points to at most one other form, so a word is a small tree
# and is listed under the one form that points nowhere. "not_a_form_of" says two
# forms are different words.


def heads(links: Iterable[dict[str, Any]]) -> dict[str, str]:
    """For every form that a form_of statement mentions: the form its word is listed under."""
    points_to = {ln["form"]: ln["head"] for ln in links if ln["rel"] == "form_of"}
    out: dict[str, str] = {}
    for start in set(points_to) | set(points_to.values()):
        seen, at = {start}, start
        while at in points_to and points_to[at] not in seen:
            at = points_to[at]
            seen.add(at)
        out[start] = at
    return out


def words(links: Iterable[dict[str, Any]]) -> dict[str, list[str]]:
    """Each stated word: the form it is listed under, with all its forms."""
    grouped: dict[str, list[str]] = defaultdict(list)
    for form, head in heads(links).items():
        grouped[head].append(form)
    return {head: sorted(forms) for head, forms in grouped.items()}


def different(links: Iterable[dict[str, Any]]) -> set[frozenset[str]]:
    return {frozenset((ln["form"], ln["head"])) for ln in links if ln["rel"] == "not_a_form_of"}


def undecided(forms: list[str], links: list[dict[str, Any]]) -> bool:
    """A candidate stays on its list while some pair of its forms is neither
    stated to be one word nor stated to be different words."""
    head = heads(links)
    apart = different(links)
    return any(
        head.get(a, a) != head.get(b, b) and frozenset((a, b)) not in apart
        for i, a in enumerate(forms)
        for b in forms[i + 1 :]
    )


def plan_one_word(forms: list[str], head: str, links: list[dict[str, Any]]) -> tuple[list[str], str | None]:
    """Which forms still need a statement to be listed under ``head``, or why
    the statement cannot be made as it stands. Nothing is undone on the way: a
    statement that stands in the way is named, for the person to withdraw."""
    points_to = {ln["form"]: ln["head"] for ln in links if ln["rel"] == "form_of"}
    head_now = heads(links)
    todo: list[str] = []
    for form in dict.fromkeys(forms):
        if form == head or head_now.get(form, form) == head_now.get(head, head):
            continue  # the heading itself, or already one word with it
        if form in points_to:
            return [], f"“{form}” is already listed under “{points_to[form]}”. Undo that statement first."
        todo.append(form)
    after = heads([*links, *({"rel": "form_of", "form": form, "head": head} for form in todo)])
    for pair in different(links):
        a, b = sorted(pair)
        if after.get(a, a) == after.get(b, b):
            return [], f"“{a}” and “{b}” are stated to be different words. Undo that statement first."
    return todo, None


def plan_different_words(forms: list[str], links: list[dict[str, Any]]) -> tuple[list[tuple[str, str]], str | None]:
    """The pairs of ``forms`` that still need a "different words" statement, or
    why it cannot be made: two of them are stated to be one word."""
    head_now = heads(links)
    apart = different(links)
    todo: list[tuple[str, str]] = []
    unique = sorted(dict.fromkeys(forms))
    for i, a in enumerate(unique):
        for b in unique[i + 1 :]:
            if head_now.get(a, a) == head_now.get(b, b):
                return [], f"“{a}” and “{b}” are stated to be one word. Undo that statement first."
            if frozenset((a, b)) not in apart:
                todo.append((a, b))
    return todo, None
