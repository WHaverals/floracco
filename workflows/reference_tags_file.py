"""Tags of the economic activities, to a file and from a file.

It has one use: tags drafted on a scratch copy are entered on the live site, once
(docs/reference/activity_tags_design.md, decision of 20 December 2026).

``save`` writes the tags in use of one data folder to a file: for each its name, its
definition and who signed it. ``load`` reads such a file and enters each tag in another data
folder through the function behind the Tags page's "Create tag"
(``review_server.db_reference_tag_create``): the same checks, the same signed first line of
history, the same write lock, one tag at a time. A tag is entered under the initials it
carries in the file, on the day of the load; its definition says when it was drafted.

It carries tags only. No statement about a phrase travels, and nothing that is already in the
other folder is changed: a tag whose name is in use there is left as it is and named in the
list. Without ``--write`` nothing is written and the list says what would be entered, so a
load can be looked at first and run again later; a second run enters only what is missing.

    # on the copy the tags were drafted on
    python -m workflows.reference_tags_file save --data-dir SCRATCH --out tags.json
    # where they are to be entered: look first, then write
    python -m workflows.reference_tags_file load tags.json --data-dir DATA
    python -m workflows.reference_tags_file load tags.json --data-dir DATA --write
"""

from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys
from pathlib import Path
from typing import Any

from workflows import corrections_db

FORMAT = "floracco-reference-tags/1"
KIND = "activity"


class Refused(Exception):
    """The file or the folder is not what the command needs; said in plain words."""


def _log_path(data_dir: Path) -> Path:
    return data_dir / "sqlite" / "corrections.db"


def _read_only(path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    return conn


def _tags_of(data_dir: Path, kind: str) -> list[dict[str, Any]]:
    """Every tag of a folder's log, retired ones included, oldest first; none
    when the log has no tag tables yet. The log is opened read-only."""
    conn = _read_only(_log_path(data_dir))
    try:
        return corrections_db.reference_tags(conn, kind)
    except sqlite3.OperationalError:
        return []
    finally:
        conn.close()


def _folder(data_dir: Path) -> Path:
    """A data folder as the platform keeps one: the database and the log side by
    side. A load never starts a log in a folder that has none."""
    data_dir = data_dir.expanduser().resolve()
    for name in ("main.db", "corrections.db"):
        if not (data_dir / "sqlite" / name).is_file():
            raise Refused(f"{data_dir} is not a data folder of the platform: sqlite/{name} is not there.")
    return data_dir


def save(data_dir: Path, out: Path, kind: str = KIND) -> dict[str, Any]:
    """Write the tags in use of ``data_dir`` to ``out``. Returns what was written."""
    data_dir = _folder(data_dir)
    tags = _tags_of(data_dir, kind)
    kept = [
        {"label": t["label"], "definition": t["definition"], "signed": t["created_by"]}
        for t in tags if t["status"] == "active"
    ]
    made = {"format": FORMAT, "kind": kind, "saved_at": corrections_db.now_iso(), "tags": kept}
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(made, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return {**made, "retired_left_out": len(tags) - len(kept)}


def read(path: Path) -> dict[str, Any]:
    """A saved file, checked for its shape. Its wording is checked at the load,
    by the platform's own rules."""
    try:
        made = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise Refused(f"{path} cannot be read as a file of tags: {exc}") from None
    if not isinstance(made, dict) or made.get("format") != FORMAT:
        raise Refused(f"{path} is not a file of tags written by this command ({FORMAT}).")
    tags = made.get("tags")
    if not isinstance(tags, list) or not all(
        isinstance(t, dict) and all(isinstance(t.get(k), str) for k in ("label", "definition", "signed")) for t in tags
    ):
        raise Refused(f"{path}: every tag needs a name, a definition and the initials it was signed with.")
    return made


def plan(made: dict[str, Any], data_dir: Path) -> list[dict[str, Any]]:
    """What a load would do with each tag of the file, in the file's order:
    ``enter`` it, leave it because a tag of that name is ``there`` (with whether
    its definition reads the same), or ``refuse`` it, with the platform's own
    words for why. Nothing is written."""
    from workflows import review_server  # the platform's own checks; imported late, it is large
    from fastapi import HTTPException

    kind = made["kind"]
    try:
        review_server._tag_kind(kind)
    except HTTPException as exc:
        raise Refused(str(exc.detail)) from None
    existing = _tags_of(data_dir, kind)
    in_use = {review_server._lookup_norm(t["label"]): t for t in existing if t["status"] == "active"}
    retired = {review_server._lookup_norm(t["label"]) for t in existing if t["status"] != "active"}
    out, seen = [], set()
    for tag in made["tags"]:
        row: dict[str, Any] = {"label": tag["label"], "signed": tag["signed"]}
        try:
            signed = review_server._signed(tag["signed"])
            label, definition = review_server._tag_wording(tag["label"], tag["definition"])
        except HTTPException as exc:
            out.append({**row, "does": "refuse", "why": str(exc.detail)})
            continue
        key = review_server._lookup_norm(label)
        row.update(label=label, definition=definition, signed=signed)
        if key in seen:
            out.append({**row, "does": "refuse", "why": "The file holds this name twice."})
        elif key in in_use:
            out.append({**row, "does": "there", "same_wording": in_use[key]["definition"] == definition})
        else:
            out.append({**row, "does": "enter", "retired_namesake": key in retired})
        seen.add(key)
    return out


def load(path: Path, data_dir: Path, write: bool = False) -> dict[str, Any]:
    """List what the file would enter in ``data_dir`` and, with ``write``, enter
    it: each tag through the Tags page's own "Create tag". A tag the platform
    refuses at that moment (a name taken in the meantime, the write lock held
    by maintenance) is named and the others are still entered; running the load
    again enters what is missing."""
    data_dir = _folder(data_dir)
    made = read(path)
    # The platform finds its log and its write lock from this, at each call.
    os.environ["FLORACCO_DATA_DIR"] = str(data_dir)
    rows = plan(made, data_dir)
    before = sum(1 for t in _tags_of(data_dir, made["kind"]) if t["status"] == "active")
    if write:
        from workflows import review_server
        from fastapi import HTTPException

        for row in rows:
            if row["does"] != "enter":
                continue
            wording = review_server.TagWording(reviewer=row["signed"], label=row["label"], definition=row["definition"])
            try:
                row["tag_id"] = review_server.db_reference_tag_create(made["kind"], wording)["tag_id"]
                row["does"] = "entered"
            except HTTPException as exc:
                row.update(does="refuse", why=str(exc.detail))
    after = sum(1 for t in _tags_of(data_dir, made["kind"]) if t["status"] == "active")
    return {"data_dir": str(data_dir), "kind": made["kind"], "written": write, "rows": rows, "before": before, "after": after}


def _say(result: dict[str, Any]) -> str:
    rows = result["rows"]
    count = lambda does: sum(1 for r in rows if r["does"] == does)  # noqa: E731
    lines = [f"Folder: {result['data_dir']}", f"Tags in use there before: {result['before']}", ""]
    for row in rows:
        if row["does"] in ("enter", "entered"):
            word = "entered" if row["does"] == "entered" else "to enter"
            note = "; a retired tag of this name is there too" if row.get("retired_namesake") else ""
            lines.append(f"  {word:<9} {row['label']}  (signed {row['signed']}{note})")
        elif row["does"] == "there":
            wording = "same definition" if row["same_wording"] else "its definition there reads differently; left as it is"
            lines.append(f"  there     {row['label']}  ({wording})")
        else:
            lines.append(f"  refused   {row['label']}  ({row['why']})")
    lines.append("")
    if result["written"]:
        lines.append(f"Entered {count('entered')}; already there {count('there')}; refused {count('refuse')}. "
                     f"Tags in use there now: {result['after']}.")
    else:
        again = ("Run it again with --write to enter them." if count("enter")
                 else "There is nothing to enter; a definition that reads differently is changed on the Tags page.")
        lines.append(f"Nothing was written. To enter {count('enter')}; already there {count('there')}; "
                     f"refused {count('refuse')}. {again}")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m workflows.reference_tags_file", description=__doc__.split("\n\n")[0])
    sub = ap.add_subparsers(dest="command", required=True)
    s = sub.add_parser("save", help="write the tags in use of a data folder to a file")
    s.add_argument("--data-dir", type=Path, required=True, help="the data folder the tags were drafted in")
    s.add_argument("--out", type=Path, required=True, help="the file to write")
    ld = sub.add_parser("load", help="enter the tags of a file in a data folder; lists only, unless --write")
    ld.add_argument("file", type=Path, help="a file written by save")
    ld.add_argument("--data-dir", type=Path, required=True, help="the data folder to enter them in; always named, never assumed")
    ld.add_argument("--write", action="store_true", help="enter them; without it the command only lists")
    args = ap.parse_args(argv)
    try:
        if args.command == "save":
            made = save(args.data_dir, args.out)
            left = f" ({made['retired_left_out']} retired left out)" if made["retired_left_out"] else ""
            print(f"{len(made['tags'])} tags in use{left} -> {args.out}")
            return 0
        result = load(args.file, args.data_dir, write=args.write)
    except Refused as exc:
        print(str(exc), file=sys.stderr)
        return 2
    print(_say(result))
    return 1 if any(r["does"] == "refuse" for r in result["rows"]) else 0


if __name__ == "__main__":
    raise SystemExit(main())
