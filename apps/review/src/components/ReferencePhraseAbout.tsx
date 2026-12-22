import { useEffect, useState } from "react";
import { loadReferenceTermAbout, revokeReferenceTagLink, stateReferenceTagPhrases } from "../api";
import { useLatest } from "../utils/latest";
import { fmtContracts, fmtDay } from "../utils/referenceFormat";
import { VIA_LINKED, viaWords } from "./ReferenceTags";
import type { ReferenceTermAbout } from "../types";

/* A phrase's own page in Reference, Economic activities: what people have
 * stated about it (docs/reference/activity_tags_design.md, decisions 5, 7, 9).
 * Its linked spellings, with who linked them; its tags, each with who gave it,
 * when and how it was listed; a tag under which a linked spelling carries a
 * statement and this phrase none, to settle; a tag given by hand; and its
 * words, each opening its own page, with the notes written on them.
 * Everything here is a person's statement or a count. */
export default function ReferencePhraseAbout({
  termId,
  showTags,
  showWords,
  onOpenTag,
  onOpenWord,
  onOpenPhrase,
}: {
  termId: number;
  /** The Tags view is offered: show the linked spellings and the tags. */
  showTags: boolean;
  /** The Words view is offered: show the words. */
  showWords: boolean;
  onOpenTag: (tagId: string) => void;
  onOpenWord: (word: string) => void;
  onOpenPhrase: (id: number) => void;
}) {
  const [data, setData] = useState<ReferenceTermAbout | null>(null);
  const [reviewer, setReviewer] = useState(() => localStorage.getItem("floracco_reviewer") ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState("");
  const [saved, setSaved] = useState(0);
  const begin = useLatest();

  useEffect(() => {
    setData((prev) => (prev && prev.term_id === termId ? prev : null)); // never phrase A's tags under phrase B
    const fresh = begin();
    loadReferenceTermAbout("activity", termId)
      .then((res) => fresh() && setData(res))
      .catch(() => fresh() && setData(null));
  }, [termId, saved, begin]);
  useEffect(() => {
    setPicked("");
    setError("");
  }, [termId]);

  if (!data) return null;
  const signed = reviewer.trim() !== "";
  const act = async (statement: (initials: string) => Promise<unknown>) => {
    const initials = reviewer.trim();
    if (!initials) {
      setError("Enter your initials first.");
      return;
    }
    localStorage.setItem("floracco_reviewer", initials);
    setBusy(true);
    try {
      await statement(initials);
      setError("");
      setPicked("");
      setSaved((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const state = (tagId: string, rel: "belongs" | "does_not_belong", via: string | null) =>
    act((initials) => stateReferenceTagPhrases(tagId, { reviewer: initials, rel, term_ids: [termId], via }));
  const standing = new Set(data.statements.filter((s) => !s.needs_look).map((s) => s.tag_id));
  const free = data.tags.filter((tag) => !standing.has(tag.tag_id));
  // the heading counts the tags this phrase stands under; "stated not to belong" is a line, not a tag
  const under = data.statements.filter((s) => s.rel === "belongs" && !s.needs_look).length;
  const noted = data.words.filter((w) => w.notes.length > 0);

  return (
    <>
      {showTags && data.spellings.length > 0 && (
        <div className="ref-term-block">
          <p className="ref-block-label">Linked spellings ({data.spellings.length})</p>
          <ul className="ref-records">
            {data.spellings.map((p) => (
              <li key={p.id}>
                <button type="button" className="db-result" onClick={() => onOpenPhrase(p.id)}>
                  <span className="db-result-title">{p.value}</span>
                  <span className="db-result-meta muted">
                    {fmtContracts(p.count)}
                    {p.linked_by && p.linked_at ? ` · linked by ${p.linked_by}, ${fmtDay(p.linked_at)}` : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {showTags && (
        <div className="ref-term-block">
          <p className="ref-block-label">Tags{under ? ` (${under})` : ""}</p>
          {data.statements.map((s) => (
            <p key={s.link_id} className="ref-word-different">
              {s.rel === "does_not_belong" && <span className="muted">stated not to belong under</span>}
              <button type="button" className="ref-tag-search" onClick={() => onOpenTag(s.tag_id)}>
                {s.label}
              </button>
              <span className="muted ref-link-by">
                {s.created_by}, {fmtDay(s.created_at)} · {viaWords(s.via)}
                {s.reason ? ` · ${s.reason}` : ""}
                {s.needs_look ? " · stated when this entry read differently" : ""}
              </span>
              <button
                type="button"
                className="link-like"
                disabled={busy || !signed}
                title={signed ? undefined : "Type your initials first"}
                onClick={() => act((initials) => revokeReferenceTagLink(s.link_id, { reviewer: initials }))}
              >
                Withdraw
              </button>
            </p>
          ))}
          {data.to_settle.map((group) => (
            <p key={group.tag_id} className="ref-word-different">
              <span>
                Its linked spelling <em>{group.others[0].value}</em>{" "}
                {group.others[0].rel === "belongs" ? "is under" : "is stated not to belong under"}
              </span>
              <button type="button" className="ref-tag-search" onClick={() => onOpenTag(group.tag_id)}>
                {group.label}
              </button>
              <button
                type="button"
                className="link-like"
                disabled={busy || !signed}
                title={signed ? undefined : "Type your initials first"}
                onClick={() => state(group.tag_id, "belongs", VIA_LINKED)}
              >
                This one belongs
              </button>
              <button
                type="button"
                className="link-like"
                disabled={busy || !signed}
                title={signed ? undefined : "Type your initials first"}
                onClick={() => state(group.tag_id, "does_not_belong", VIA_LINKED)}
              >
                This one does not
              </button>
            </p>
          ))}
          {data.tags.length === 0 ? (
            <p className="muted">No tags have been made.</p>
          ) : (
            free.length > 0 && (
              <div className="ref-word-hand">
                <label>
                  <span className="db-sort-label">Give this phrase a tag</span>
                  <select className="ref-phrase-tag" value={picked} onChange={(e) => setPicked(e.target.value)}>
                    <option value="">Choose a tag…</option>
                    {free.map((tag) => (
                      <option key={tag.tag_id} value={tag.tag_id}>
                        {tag.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className="db-sort-label">Your initials</span>
                  <input
                    className="ref-phrase-initials"
                    type="text"
                    placeholder="initials"
                    value={reviewer}
                    onChange={(e) => setReviewer(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="pill-button is-primary"
                  disabled={busy || !signed || !picked}
                  onClick={() => state(picked, "belongs", null)}
                >
                  Belongs
                </button>
                <button
                  type="button"
                  className="pill-button"
                  disabled={busy || !signed || !picked}
                  onClick={() => state(picked, "does_not_belong", null)}
                >
                  Does not belong
                </button>
              </div>
            )
          )}
          {error && <p className="error-text">{error}</p>}
        </div>
      )}

      {showWords && data.words.length > 0 && (
        <div className="ref-term-block">
          <p className="ref-block-label">Words</p>
          <p className="ref-tag-searches">
            {data.words.map((w) => (
              <button
                key={w.word}
                type="button"
                className="ref-tag-search"
                title={w.head && w.head !== w.word ? `Stated to be a form of ${w.head}` : "Open this word"}
                onClick={() => onOpenWord(w.word)}
              >
                {w.value}
                {(w.forms > 1 || w.notes.length > 0) && (
                  <span className="muted">
                    {" "}
                    {[w.forms > 1 ? `${w.forms} forms` : "", w.notes.length > 0 ? "note" : ""].filter(Boolean).join(" · ")}
                  </span>
                )}
              </button>
            ))}
          </p>
          {noted.map((w) =>
            w.notes.map((note) => (
              <div key={note.note_id} className="ref-word-note ref-phrase-note">
                <p className="ref-word-note-text">
                  <em>{w.value}</em>: {note.meaning}
                </p>
                <p className="muted ref-word-note-by">
                  {note.reference ? `${note.reference} · ` : ""}
                  {note.created_by}, {fmtDay(note.created_at)}
                  {note.form !== w.word ? ` · written at ${note.form}` : ""}
                </p>
              </div>
            )),
          )}
        </div>
      )}
    </>
  );
}
