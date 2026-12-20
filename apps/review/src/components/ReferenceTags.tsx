import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  createReferenceTag,
  loadReferenceTag,
  loadReferenceTagWorklist,
  loadReferenceTags,
  loadReferenceUntagged,
  revokeReferenceTagLink,
  rewordReferenceTag,
  setReferenceTagRetired,
  stateReferenceTagPhrases,
} from "../api";
import { useLatest } from "../utils/latest";
import { fmtContracts, fmtDay, fmtPhrases } from "../utils/referenceFormat";
import CopyLinkButton from "./CopyLinkButton";
import type {
  ReferenceTagResponse,
  ReferenceTagStatement,
  ReferenceTagWorklistLine,
  ReferenceTagWorklistResponse,
  ReferenceTagsResponse,
  ReferenceUntaggedResponse,
} from "../types";

/* Reference, Economic activities, Tags (docs/reference/activity_tags_design.md).
 * People give named tags to whole phrases. A search fills a worklist; the person
 * ticks what belongs and saves; each tick is one signed statement about one
 * phrase. The system assigns nothing. A contract counts once under each tag its
 * phrase carries, so the numbers of two tags are never added together.
 *
 * The address holds the state: /reference/activity?view=tags, plus ?tag= (the
 * open tag), ?work=1 (its worklist), ?tq= (the search in it), ?unused=1,
 * ?opening=1 (the opening word set aside) and ?retired=1 (retired tags in the
 * rail). */

export function tagsPath(
  opts: {
    tag?: string | null;
    work?: boolean;
    q?: string;
    unused?: boolean;
    opening?: boolean;
    retired?: boolean;
    left?: boolean;
  } = {},
): string {
  const query = new URLSearchParams({ view: "tags" });
  if (opts.tag) query.set("tag", opts.tag);
  if (opts.tag && opts.work) query.set("work", "1");
  if (opts.tag && opts.work && opts.q) query.set("tq", opts.q);
  if (opts.tag && opts.work && opts.unused) query.set("unused", "1");
  if (opts.tag && opts.work && opts.opening) query.set("opening", "1");
  if (opts.retired) query.set("retired", "1");
  if (!opts.tag && opts.left) query.set("left", "1");
  return `/reference/activity?${query.toString()}`;
}

/** What a statement made from the "linked spellings to settle" list keeps in place of search words. */
export const VIA_LINKED = "linked spelling";

/** How a statement came about, as the pages write it. */
export const viaWords = (via: string | null) =>
  via === null ? "picked by hand" : via === VIA_LINKED ? "listed as a linked spelling" : `search: ${via}`;

const REL_WORD = { belongs: "belongs", does_not_belong: "does not belong" } as const;

export function useReferenceTags(active: boolean) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const tagId = active ? searchParams.get("tag") : null;
  const work = tagId !== null && searchParams.get("work") === "1";
  const unused = work && searchParams.get("unused") === "1";
  const opening = work && searchParams.get("opening") === "1";
  const retired = active && searchParams.get("retired") === "1";
  // the list of the phrases in no tag, on the overview
  const left = active && tagId === null && searchParams.get("left") === "1";
  const urlQ = work ? (searchParams.get("tq") ?? "") : "";
  const [search, setSearch] = useState(urlQ);
  const writtenQ = useRef(urlQ);
  useEffect(() => {
    if (urlQ !== writtenQ.current) {
      writtenQ.current = urlQ;
      setSearch(urlQ);
    }
  }, [urlQ]);

  const [list, setList] = useState<ReferenceTagsResponse | null>(null);
  const [listError, setListError] = useState("");
  const [detail, setDetail] = useState<ReferenceTagResponse | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [detailFailed, setDetailFailed] = useState(false);
  const [worklist, setWorklist] = useState<ReferenceTagWorklistResponse | null>(null);
  const [worklistError, setWorklistError] = useState("");
  const [untagged, setUntagged] = useState<ReferenceUntaggedResponse | null>(null);
  const [untaggedError, setUntaggedError] = useState("");
  const [reviewer, setReviewer] = useState(() => localStorage.getItem("floracco_reviewer") ?? "");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [saved, setSaved] = useState(0); // counts saved statements; everything is read again on it
  const beginList = useLatest();
  const beginDetail = useLatest();
  const beginWork = useLatest();
  const beginLeft = useLatest();

  useEffect(() => {
    if (!active) return;
    const fresh = beginList();
    loadReferenceTags("activity", retired)
      .then((res) => {
        if (!fresh()) return;
        setList(res);
        setListError("");
      })
      .catch((e: Error) => fresh() && setListError(e.message));
  }, [active, retired, saved, beginList]);

  const shownTag = useRef<string | null>(null);
  useEffect(() => {
    setNotFound(false);
    setDetailFailed(false);
    if (shownTag.current !== tagId) setDetail(null); // never tag A's phrases under tag B's name
    shownTag.current = tagId;
    if (!tagId) {
      beginDetail();
      return;
    }
    const fresh = beginDetail();
    loadReferenceTag(tagId)
      .then((d) => fresh() && setDetail(d))
      .catch((err: Error & { status?: number }) => {
        if (!fresh()) return;
        setDetail(null);
        if (err.status === 404) setNotFound(true);
        else setDetailFailed(true);
      });
  }, [tagId, saved, beginDetail]);

  // The search box is copied to ?tq= after a pause; the worklist follows the address.
  useEffect(() => {
    if (!work) return;
    const timer = window.setTimeout(() => {
      if (search !== writtenQ.current) {
        writtenQ.current = search;
        navigate(tagsPath({ tag: tagId, work: true, q: search, unused, opening, retired }), { replace: true });
      }
    }, 250);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [work, search]);

  useEffect(() => {
    if (!work || !tagId) {
      beginWork();
      setWorklist(null);
      return;
    }
    const fresh = beginWork();
    loadReferenceTagWorklist(tagId, urlQ, unused, opening)
      .then((res) => {
        if (!fresh()) return;
        setWorklist(res);
        setWorklistError("");
      })
      .catch((e: Error) => fresh() && setWorklistError(e.message));
  }, [work, tagId, urlQ, unused, opening, saved, beginWork]);

  useEffect(() => {
    if (!left) {
      beginLeft();
      return;
    }
    const fresh = beginLeft();
    loadReferenceUntagged("activity")
      .then((res) => {
        if (!fresh()) return;
        setUntagged(res);
        setUntaggedError("");
      })
      .catch((e: Error) => fresh() && setUntaggedError(e.message));
  }, [left, saved, beginLeft]);

  /** Run one signed statement, then read the tags, the open tag and its worklist again. */
  const act = async (statement: (initials: string) => Promise<unknown>): Promise<boolean> => {
    const initials = reviewer.trim();
    if (!initials) {
      setActionError("Enter your initials first.");
      return false;
    }
    localStorage.setItem("floracco_reviewer", initials);
    setBusy(true);
    try {
      await statement(initials);
      setActionError("");
      setSaved((n) => n + 1);
      return true;
    } catch (e) {
      setActionError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  return {
    tagId,
    work,
    unused,
    opening,
    retired,
    search,
    setSearch,
    urlQ,
    list,
    listError,
    detail,
    notFound,
    detailFailed,
    worklist,
    worklistError,
    left,
    untagged,
    untaggedError,
    setLeft: (value: boolean) => navigate(tagsPath({ retired, left: value }), { replace: true }),
    reviewer,
    setReviewer,
    busy,
    actionError,
    clearActionError: () => setActionError(""),
    act,
    openTag: (id: string) => navigate(tagsPath({ tag: id, retired })),
    openOverview: () => navigate(tagsPath({ retired })),
    openWorklist: (q = "", withOpening = false) => {
      if (tagId) navigate(tagsPath({ tag: tagId, work: true, q, opening: withOpening, retired }));
    },
    setUnused: (value: boolean) =>
      navigate(tagsPath({ tag: tagId, work: true, q: search, unused: value, opening, retired }), { replace: true }),
    setOpening: (value: boolean) =>
      navigate(tagsPath({ tag: tagId, work: true, q: search, unused, opening: value, retired }), { replace: true }),
    setRetired: (value: boolean) =>
      navigate(tagsPath({ tag: tagId, work, q: search, unused, opening, retired: value, left }), { replace: true }),
  };
}

type TagsState = ReturnType<typeof useReferenceTags>;

/** The rail in Tags: the tags with their numbers. */
export function TagsRail({ t }: { t: TagsState }) {
  const tags = t.list?.tags ?? [];
  return (
    <>
      <div className="ref-tags-rail-head">
        <button type="button" className={t.tagId ? "ref-word-review" : "ref-word-review is-active"} onClick={t.openOverview}>
          All tags
          <span className="ref-word-review-count">new tag</span>
        </button>
        {t.list && t.list.retired_total > 0 && (
          <label className="db-show-hidden" title="Also list the tags that were retired">
            <input type="checkbox" checked={t.retired} onChange={(e) => t.setRetired(e.target.checked)} />
            Retired tags ({t.list.retired_total})
          </label>
        )}
        <p className={t.listError ? "db-count error-text" : "db-count muted"}>
          {t.listError ? t.listError : t.list ? (tags.length === 0 ? "No tags" : `${tags.length} tag${tags.length === 1 ? "" : "s"}`) : "Loading…"}
        </p>
      </div>
      <ul className="db-results">
        {tags.map((tag) => (
          <li key={tag.tag_id}>
            <button
              type="button"
              className={t.tagId === tag.tag_id ? "db-result is-active" : "db-result"}
              onClick={() => t.openTag(tag.tag_id)}
            >
              <span className="db-result-title">
                {tag.label}
                {tag.status === "retired" && <span className="ref-word-count">retired</span>}
              </span>
              <span className="db-result-meta muted">
                {fmtPhrases(tag.phrases)} · {fmtContracts(tag.contracts)}
                {tag.to_look_at > 0 ? ` · ${tag.to_look_at.toLocaleString()} to look at` : ""}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The initials a statement is signed with; kept on this computer. */
function TagSigner({ t }: { t: TagsState }) {
  return (
    <>
      <label className="ref-reviewer">
        <span className="db-sort-label">Your initials, needed before saving</span>
        <input type="text" placeholder="initials" value={t.reviewer} onChange={(e) => t.setReviewer(e.target.value)} />
      </label>
      {t.actionError && <p className="error-text">{t.actionError}</p>}
    </>
  );
}

/** The name and the definition of a tag, for a new tag or a rewording. */
function TagWordingForm({
  t,
  start,
  submit,
  onSave,
  onCancel,
}: {
  t: TagsState;
  start: { label: string; definition: string };
  submit: string;
  onSave: (label: string, definition: string) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [label, setLabel] = useState(start.label);
  const [definition, setDefinition] = useState(start.definition);
  const signed = t.reviewer.trim() !== "";
  const ready = signed && label.trim() !== "" && definition.trim() !== "";
  return (
    <div className="ref-tag-form">
      <label>
        <span className="db-sort-label">Name</span>
        <input type="text" value={label} maxLength={80} placeholder="Silk" onChange={(e) => setLabel(e.target.value)} />
      </label>
      <label>
        <span className="db-sort-label">What belongs under it</span>
        <textarea
          rows={3}
          value={definition}
          maxLength={2000}
          placeholder="Phrases that name…"
          onChange={(e) => setDefinition(e.target.value)}
        />
      </label>
      <div className="ref-tag-actions">
        <button
          type="button"
          className="pill-button is-primary"
          disabled={t.busy || !ready}
          title={signed ? undefined : "Type your initials first"}
          onClick={async () => {
            if (await onSave(label, definition)) {
              setLabel(start.label);
              setDefinition(start.definition);
            }
          }}
        >
          {submit}
        </button>
        {onCancel && (
          <button type="button" className="pill-button" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}

/** The phrases in use that stand under no tag, most contracts first: what is left to place. */
function TagsLeft({ t, openPhrase }: { t: TagsState; openPhrase: (id: number) => void }) {
  const [all, setAll] = useState(false);
  const left = t.untagged;
  if (t.untaggedError) return <p className="error-text">{t.untaggedError}</p>;
  if (!left) return <p className="muted">Loading…</p>;
  const shown = all ? left.phrases : left.phrases.slice(0, LINES_SHOWN);
  return (
    <div className="ref-term-block">
      <p className="ref-block-label">In no tag ({left.phrases.length.toLocaleString()})</p>
      {left.phrases.length === 0 ? (
        <p className="muted">Every phrase in use stands under a tag.</p>
      ) : (
        <>
          <ul className="ref-records ref-tag-statements">
            {shown.map((row) => (
              <li key={row.id} className="ref-tag-statement">
                <button type="button" className="db-result" onClick={() => openPhrase(row.id)}>
                  <span className="db-result-title">{row.value}</span>
                  <span className="db-result-meta muted">
                    {fmtContracts(row.count)}
                    {row.does_not_belong > 0 &&
                      ` · stated not to belong under ${row.does_not_belong.toLocaleString()} tag${row.does_not_belong === 1 ? "" : "s"}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {left.phrases.length > shown.length && (
            <p>
              <button type="button" className="link-like" onClick={() => setAll(true)}>
                Show all ({(left.phrases.length - shown.length).toLocaleString()} more)
              </button>
            </p>
          )}
        </>
      )}
    </div>
  );
}

function TagsOverview({ t, openPhrase }: { t: TagsState; openPhrase: (id: number) => void }) {
  const cover = t.list?.coverage;
  const leftPhrases = cover ? cover.phrases_in_use - cover.phrases_tagged : 0;
  return (
    <div className="ref-overview">
      <p className="eyebrow">Economic activities</p>
      <h2>Tags</h2>
      <p className="muted ref-note ref-words-note">
        A tag is a named line of business with a written definition. People give tags to whole phrases, as recorded;
        a phrase can carry several.
      </p>
      {cover && (
        <p className="muted ref-note">
          {cover.contracts_tagged.toLocaleString()} of the {cover.contracts_with_phrase.toLocaleString()} contracts
          with a phrase carry at least one tag ({cover.phrases_tagged.toLocaleString()} of{" "}
          {cover.phrases_in_use.toLocaleString()} phrases in use).
          {cover.contracts_under_several_tags > 0 &&
            ` ${cover.contracts_under_several_tags.toLocaleString()} of them carry more than one tag and ${
              cover.contracts_under_several_tags === 1 ? "is" : "are"
            } counted under each.`}
        </p>
      )}
      {cover && leftPhrases > 0 && (
        <p className="muted ref-note">
          {fmtPhrases(leftPhrases)} on {fmtContracts(cover.contracts_untagged)} stand under no tag.{" "}
          <button type="button" className="link-like" onClick={() => t.setLeft(!t.left)}>
            {t.left ? "Back to the new tag" : "List them, most contracts first"}
          </button>
        </p>
      )}
      {t.left ? <TagsLeft t={t} openPhrase={openPhrase} /> : <TagsNew t={t} />}
    </div>
  );
}

function TagsNew({ t }: { t: TagsState }) {
  return (
    <>
      <p className="ref-block-label">New tag</p>
      <TagSigner t={t} />
      <TagWordingForm
        t={t}
        start={{ label: "", definition: "" }}
        submit="Create tag"
        onSave={async (label, definition) => {
          let made = "";
          const ok = await t.act(async (reviewer) => {
            made = (await createReferenceTag("activity", { reviewer, label, definition })).tag_id;
          });
          if (ok && made) t.openTag(made);
          return ok;
        }}
      />
    </>
  );
}

/** One statement on the tag's page: the phrase, who stated it, when, through which search. */
function StatementRow({
  t,
  row,
  openPhrase,
}: {
  t: TagsState;
  row: ReferenceTagStatement;
  openPhrase: (id: number) => void;
}) {
  const signed = t.reviewer.trim() !== "";
  return (
    <li className="ref-tag-statement">
      <button type="button" className="db-result" onClick={() => openPhrase(row.term_id)}>
        <span className="db-result-title">{row.text}</span>
        <span className="db-result-meta muted">{fmtContracts(row.contracts)}</span>
      </button>
      <p className="muted ref-tag-by">
        {row.created_by}, {fmtDay(row.created_at)} · {viaWords(row.via)}
        {row.reason ? ` · ${row.reason}` : ""}{" "}
        <button
          type="button"
          className="link-like"
          disabled={t.busy || !signed}
          title={signed ? undefined : "Type your initials first"}
          onClick={() => t.act((reviewer) => revokeReferenceTagLink(row.link_id, { reviewer }))}
        >
          Withdraw
        </button>
      </p>
    </li>
  );
}

const EVENT_WORD = { created: "Created", reworded: "Reworded", retired: "Retired", restored: "Restored" } as const;

function TagPage({ t, detail, openPhrase }: { t: TagsState; detail: ReferenceTagResponse; openPhrase: (id: number) => void }) {
  const [rewording, setRewording] = useState(false);
  useEffect(() => setRewording(false), [detail.tag_id]);
  const signed = t.reviewer.trim() !== "";
  const retired = detail.status === "retired";
  return (
    <div className="ref-term">
      <div className="page-head">
        <div>
          <p className="eyebrow">{retired ? "Tag · retired" : "Tag"}</p>
          <h2 className="ref-term-value">{detail.label}</h2>
        </div>
        <CopyLinkButton path={tagsPath({ tag: detail.tag_id })} title="Copy a link to this tag" />
      </div>
      <p className="ref-tag-definition">{detail.definition}</p>
      <p className="muted ref-term-meta">
        {fmtPhrases(detail.phrases)}, on {fmtContracts(detail.contracts)}. Created by {detail.created_by},{" "}
        {fmtDay(detail.created_at)}.
        {retired && detail.retired_by && detail.retired_at
          ? ` Retired by ${detail.retired_by}, ${fmtDay(detail.retired_at)}.`
          : ""}
      </p>

      <TagSigner t={t} />
      <div className="ref-tag-actions">
        {!retired && (
          <button type="button" className="pill-button is-primary" onClick={() => t.openWorklist()}>
            Add phrases
          </button>
        )}
        <button type="button" className="pill-button" onClick={() => setRewording((on) => !on)}>
          Reword
        </button>
        <button
          type="button"
          className="pill-button"
          disabled={t.busy || !signed}
          title={signed ? (retired ? undefined : "It leaves the lists and the counts; its phrases are kept.") : "Type your initials first"}
          onClick={() => t.act((reviewer) => setReferenceTagRetired(detail.tag_id, !retired, { reviewer }))}
        >
          {retired ? "Restore" : "Retire"}
        </button>
      </div>
      {rewording && (
        <TagWordingForm
          t={t}
          start={{ label: detail.label, definition: detail.definition }}
          submit="Save wording"
          onCancel={() => setRewording(false)}
          onSave={async (label, definition) => {
            const ok = await t.act((reviewer) => rewordReferenceTag(detail.tag_id, { reviewer, label, definition }));
            if (ok) setRewording(false);
            return ok;
          }}
        />
      )}

      {detail.needs_look.length > 0 && (
        <div className="ref-term-block">
          <p className="ref-block-label">To look at ({detail.needs_look.length})</p>
          <p className="muted ref-note ref-words-note">
            The phrase under this number reads differently now than when it was stated. These are left out of the counts.
          </p>
          <ul className="ref-tag-statements">
            {detail.needs_look.map((row) => (
              <li key={row.link_id} className="ref-tag-statement">
                <p className="ref-tag-look">
                  <span className="ref-fam-value">{row.text}</span>
                  <span className="ref-link-rel">now</span>
                  <span className="ref-fam-value">{row.text_now ?? "no longer in the list"}</span>
                </p>
                <p className="muted ref-tag-by">
                  stated {row.rel === "belongs" ? "to belong" : "not to belong"} · {row.created_by},{" "}
                  {fmtDay(row.created_at)}{" "}
                  {row.text_now !== null && !retired && (
                    <button
                      type="button"
                      className="link-like"
                      disabled={t.busy || !signed}
                      onClick={() =>
                        t.act((reviewer) =>
                          stateReferenceTagPhrases(detail.tag_id, { reviewer, rel: row.rel, term_ids: [row.term_id] }),
                        )
                      }
                    >
                      State it for the phrase as it reads now
                    </button>
                  )}{" "}
                  <button
                    type="button"
                    className="link-like"
                    disabled={t.busy || !signed}
                    onClick={() => t.act((reviewer) => revokeReferenceTagLink(row.link_id, { reviewer }))}
                  >
                    Withdraw
                  </button>
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {detail.to_settle.length > 0 && (
        <div className="ref-term-block">
          <p className="ref-block-label">Linked spellings to settle ({detail.to_settle.length})</p>
          <p className="muted ref-note ref-words-note">
            One spelling carries a statement for this tag and its linked spelling carries none.
          </p>
          <ul className="ref-tag-statements">
            {detail.to_settle.map((group) => (
              <li key={group.key} className="ref-tag-statement">
                {group.phrases.map((p) => (
                  <p key={p.id} className="ref-tag-look">
                    <button type="button" className="link-like" onClick={() => openPhrase(p.id)}>
                      {p.value}
                    </button>
                    <span className="muted ref-link-by">
                      {fmtContracts(p.count)} ·{" "}
                      {p.statement
                        ? `${REL_WORD[p.statement.rel]} · ${p.statement.created_by}, ${fmtDay(p.statement.created_at)}`
                        : "no statement"}
                    </span>
                    {!p.statement &&
                      (["belongs", "does_not_belong"] as const).map((rel) => (
                        <button
                          key={rel}
                          type="button"
                          className="link-like"
                          disabled={t.busy || !signed}
                          title={signed ? undefined : "Type your initials first"}
                          onClick={() =>
                            t.act((reviewer) =>
                              stateReferenceTagPhrases(detail.tag_id, { reviewer, rel, term_ids: [p.id], via: VIA_LINKED }),
                            )
                          }
                        >
                          {rel === "belongs" ? "Belongs" : "Does not belong"}
                        </button>
                      ))}
                  </p>
                ))}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="ref-term-block">
        <p className="ref-block-label">Phrases under this tag ({detail.belongs.length})</p>
        {detail.belongs.length > 0 ? (
          <ul className="ref-records ref-tag-statements">
            {detail.belongs.map((row) => (
              <StatementRow key={row.link_id} t={t} row={row} openPhrase={openPhrase} />
            ))}
          </ul>
        ) : (
          <p className="muted">None yet.</p>
        )}
      </div>

      {detail.does_not_belong.length > 0 && (
        <div className="ref-term-block">
          <p className="ref-block-label">Stated not to belong ({detail.does_not_belong.length})</p>
          <ul className="ref-records ref-tag-statements">
            {detail.does_not_belong.map((row) => (
              <StatementRow key={row.link_id} t={t} row={row} openPhrase={openPhrase} />
            ))}
          </ul>
        </div>
      )}

      {detail.searches.length > 0 && (
        <div className="ref-term-block">
          <p className="ref-block-label">Searches used</p>
          <p className="ref-tag-searches">
            {detail.searches.map((s) => (
              <button
                key={s.via}
                type="button"
                className="ref-tag-search"
                disabled={retired}
                title="Open this search in the worklist"
                onClick={() => t.openWorklist(s.typed, s.opening)}
              >
                {s.via}{" "}
                <span className="muted">
                  {s.statements} stated{s.undecided > 0 ? ` · ${s.undecided.toLocaleString()} undecided` : ""}
                </span>
              </button>
            ))}
          </p>
        </div>
      )}

      {detail.history.length > 1 && (
        <div className="ref-term-block">
          <p className="ref-block-label">History</p>
          <ul className="ref-tag-history">
            {detail.history.map((step, i) => (
              <li key={i}>
                <span className="muted">
                  {EVENT_WORD[step.event]} by {step.by}, {fmtDay(step.at)}
                </span>
                {(step.event === "created" || step.event === "reworded") && (
                  <>
                    : <strong>{step.label}</strong>. {step.definition}
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** A phrase on a line of the worklist. With the opening word set aside, that
 *  word is written lighter, so what the phrases of a line share stands out. */
function LinePhrase({ text, matched, restFrom }: { text: string; matched: string[]; restFrom: number }) {
  if (restFrom <= 0) return <MarkedMatch text={text} matched={matched} />;
  return (
    <>
      <span className="ref-tag-line-opening">{text.slice(0, restFrom)}</span>
      <MarkedMatch text={text.slice(restFrom)} matched={matched} />
    </>
  );
}

const ALONG_WORD = { linked: " · linked spelling", opening: " · same after the opening word" } as const;

/** A phrase with what the search matched marked: the words typed wherever they
 *  stand, and the forms brought along as whole words. Capitals aside. */
function MarkedMatch({ text, matched }: { text: string; matched: string[] }) {
  const ranges: [number, number][] = [];
  const lower = text.toLowerCase();
  matched.forEach((piece, i) => {
    const needle = piece.toLowerCase();
    if (!needle) return;
    let at = lower.indexOf(needle);
    while (at !== -1) {
      const whole =
        i === 0 || (!/\p{L}/u.test(lower[at - 1] ?? "") && !/\p{L}/u.test(lower[at + needle.length] ?? ""));
      if (whole) ranges.push([at, at + needle.length]);
      at = lower.indexOf(needle, at + needle.length);
    }
  });
  if (ranges.length === 0) return <>{text}</>;
  ranges.sort((a, b) => a[0] - b[0]);
  const parts: ReactNode[] = [];
  let done = 0;
  ranges.forEach(([from, to], i) => {
    if (from < done) return;
    if (from > done) parts.push(<span key={`t${i}`}>{text.slice(done, from)}</span>);
    parts.push(
      <mark key={`m${i}`} className="ref-word-hit">
        {text.slice(from, to)}
      </mark>,
    );
    done = to;
  });
  if (done < text.length) parts.push(<span key="end">{text.slice(done)}</span>);
  return <>{parts}</>;
}

const LINES_SHOWN = 150;

/* Ticks not yet stated are kept for this tab, so that opening a phrase's page, going
 * back or reloading does not lose them. One search of one tag at a time: ticking under
 * another search replaces what was kept. */
const TICKS_KEY = "floracco_tag_ticks";
type TickDraft = { tag: string; q: string; unused: boolean; opening: boolean; keys: string[] };

function readTicks(): TickDraft | null {
  try {
    const draft = JSON.parse(sessionStorage.getItem(TICKS_KEY) ?? "null");
    return draft && typeof draft.tag === "string" && Array.isArray(draft.keys) ? (draft as TickDraft) : null;
  } catch {
    return null;
  }
}

function writeTicks(draft: TickDraft | null) {
  try {
    if (draft && draft.keys.length > 0) sessionStorage.setItem(TICKS_KEY, JSON.stringify(draft));
    else sessionStorage.removeItem(TICKS_KEY);
  } catch {
    // a browser that refuses storage keeps the ticks on the page only
  }
}

function TagWorklist({ t, detail, openPhrase }: { t: TagsState; detail: ReferenceTagResponse; openPhrase: (id: number) => void }) {
  const work = t.worklist;
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState("");
  const [all, setAll] = useState(false);
  const signed = t.reviewer.trim() !== "";
  const open = useMemo(() => (work ? work.lines.filter((ln) => ln.state === "undecided" || ln.state === "partly") : []), [work]);
  // A new search starts with nothing ticked, unless ticks of this very search were kept
  // (the page was left for a phrase's page, or reloaded). A kept tick further down than
  // the lines first shown opens the whole list: nothing is ticked out of sight.
  useEffect(() => {
    const draft = work ? readTicks() : null;
    const mine =
      draft && draft.tag === detail.tag_id && draft.q === work!.q && draft.unused === work!.unused && draft.opening === work!.opening;
    const keys = open.map((ln) => ln.key);
    const kept = mine ? draft.keys.filter((key) => keys.includes(key)) : [];
    setTicked(new Set(kept));
    setAll(kept.some((key) => keys.indexOf(key) >= LINES_SHOWN));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [work?.q, work?.unused, work?.opening, detail.tag_id]);
  /** Set the ticks and keep them for this tab. */
  const tick = (next: Set<string>) => {
    setTicked(next);
    if (work) writeTicks({ tag: detail.tag_id, q: work.q, unused: work.unused, opening: work.opening, keys: [...next] });
  };
  const stated = useMemo(
    () => (work ? work.lines.flatMap((ln) => ln.phrases.filter((p) => p.statement).map((p) => ({ ...p, statement: p.statement! }))) : []),
    [work],
  );
  const shown = all ? open : open.slice(0, LINES_SHOWN);
  // only lines on the page can be stated
  const chosen = shown.filter((ln) => ticked.has(ln.key));
  // only the phrases of a line that carry no statement yet; a standing one is changed where it is listed
  const chosenIds = chosen.flatMap((ln) => ln.phrases.filter((p) => !p.statement).map((p) => p.id));
  const chosenContracts = chosen.reduce((sum, ln) => sum + ln.phrases.filter((p) => !p.statement).reduce((n, p) => n + p.count, 0), 0);
  const toggle = (line: ReferenceTagWorklistLine) => {
    const next = new Set(ticked);
    if (next.has(line.key)) next.delete(line.key);
    else next.add(line.key);
    tick(next);
  };
  const save = async (rel: "belongs" | "does_not_belong") => {
    if (!work || chosenIds.length === 0) return;
    const ok = await t.act((reviewer) =>
      stateReferenceTagPhrases(detail.tag_id, { reviewer, rel, term_ids: chosenIds, via: work.via, reason }),
    );
    if (ok) {
      tick(new Set());
      setReason("");
    }
  };

  return (
    <div className="ref-term ref-tag-work">
      <div className="page-head">
        <div>
          <p className="eyebrow">Tag · add phrases</p>
          <h2 className="ref-term-value">{detail.label}</h2>
        </div>
        <button type="button" className="pill-button" onClick={() => t.openTag(detail.tag_id)}>
          Back to the tag
        </button>
      </div>
      <p className="ref-tag-definition">{detail.definition}</p>

      <div className="ref-tag-searchbar">
        <input
          className="ref-tag-searchbox"
          type="search"
          placeholder="Type a word, such as seta"
          value={t.search}
          autoFocus
          onChange={(e) => t.setSearch(e.target.value)}
        />
        <label
          className="ref-tag-unused"
          title="Phrases that read the same once an opening negozio or esercizio is set aside share a line"
        >
          <input type="checkbox" checked={t.opening} onChange={(e) => t.setOpening(e.target.checked)} />
          Set the opening word aside
        </label>
        <label className="ref-tag-unused" title="Also list phrases that no contract uses">
          <input type="checkbox" checked={t.unused} onChange={(e) => t.setUnused(e.target.checked)} />
          Unused phrases
        </label>
      </div>
      {t.worklistError && <p className="error-text">{t.worklistError}</p>}
      {work && work.q && (
        <p className="muted ref-note ref-words-note">
          Phrases whose text contains “{work.q}”
          {work.brought.length > 0 && (
            <>
              , and phrases with <em>{work.brought.join(", ")}</em>, stated to be the same word
            </>
          )}
          : {fmtPhrases(work.undecided.phrases)} to decide, on {fmtContracts(work.undecided.contracts)};{" "}
          {work.stated.toLocaleString()} already stated. Linked spellings share a line
          {work.opening ? (
            <>
              , and so do phrases that read the same after an opening <em>negozio</em> or <em>esercizio</em>, in any
              spelling, singular or plural
            </>
          ) : null}
          .
        </p>
      )}
      <TagSigner t={t} />

      {work && work.q && (
        <div className="ref-term-block">
          <p className="ref-block-label">To decide ({work.undecided.phrases.toLocaleString()})</p>
          {open.length === 0 ? (
            <p className="muted">{work.lines.length === 0 ? "No phrase contains these words." : "All decided."}</p>
          ) : (
            <>
              <div className="ref-tag-actions ref-tag-ticks">
                <button type="button" className="link-like" onClick={() => tick(new Set(shown.map((ln) => ln.key)))}>
                  {open.length > shown.length ? `Tick the ${shown.length.toLocaleString()} shown` : "Tick all"}
                </button>
                <button type="button" className="link-like" onClick={() => tick(new Set())}>
                  Untick all
                </button>
              </div>
              <ul className="ref-tag-lines">
                {shown.map((line) => (
                  <li key={line.key} className={ticked.has(line.key) ? "ref-tag-line is-ticked" : "ref-tag-line"}>
                    <label>
                      <input type="checkbox" checked={ticked.has(line.key)} onChange={() => toggle(line)} />
                      <span className="ref-tag-line-phrases">
                        {line.phrases.map((p) => (
                          <span key={p.id} className="ref-tag-line-phrase">
                            <span className="ref-tag-line-text">
                              <LinePhrase text={p.value} matched={p.matched} restFrom={work.opening ? p.rest_from : 0} />
                            </span>
                            <span className="muted ref-tag-line-meta">
                              {fmtContracts(p.count)}
                              {p.along ? ALONG_WORD[p.along] : ""}
                              {p.statement ? ` · already stated: ${REL_WORD[p.statement.rel]}` : ""}
                            </span>
                          </span>
                        ))}
                      </span>
                    </label>
                    <a
                      className="link-like ref-tag-line-open"
                      href={`/reference/activity/${line.phrases[0].id}`}
                      title="Open this phrase's page"
                      onClick={(e) => {
                        // a plain click stays in the app; with a modifier key the browser opens a new tab
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                        e.preventDefault();
                        openPhrase(line.phrases[0].id);
                      }}
                    >
                      open
                    </a>
                  </li>
                ))}
              </ul>
              {open.length > shown.length && (
                <p>
                  <button type="button" className="link-like" onClick={() => setAll(true)}>
                    Show all ({(open.length - shown.length).toLocaleString()} more)
                  </button>
                </p>
              )}
              <div className="ref-tag-save">
                <label>
                  <span className="db-sort-label">Reason, if you want to give one</span>
                  <input type="text" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
                </label>
                <div className="ref-tag-actions">
                  <button
                    type="button"
                    className="pill-button is-primary"
                    disabled={t.busy || !signed || chosenIds.length === 0}
                    title={signed ? undefined : "Type your initials first"}
                    onClick={() => save("belongs")}
                  >
                    Belongs under {detail.label}
                  </button>
                  <button
                    type="button"
                    className="pill-button"
                    disabled={t.busy || !signed || chosenIds.length === 0}
                    title={signed ? "They will not be listed for this tag again." : "Type your initials first"}
                    onClick={() => save("does_not_belong")}
                  >
                    Does not belong
                  </button>
                  <span className="muted ref-tag-chosen">
                    {chosenIds.length === 0
                      ? "Nothing ticked"
                      : `${fmtPhrases(chosenIds.length)} ticked, on ${fmtContracts(chosenContracts)}`}
                  </span>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {stated.length > 0 && (
        <div className="ref-term-block">
          <p className="ref-block-label">Already stated ({stated.length})</p>
          <ul className="ref-link-list">
            {stated.map((p) => (
              <li key={p.id} className="ref-link">
                <span className="ref-link-text">
                  <span className="ref-fam-value">{p.value}</span>
                  <span className="muted ref-link-by">
                    {REL_WORD[p.statement.rel]} · {p.statement.created_by}, {fmtDay(p.statement.created_at)}
                  </span>
                </span>
                <button
                  type="button"
                  className="link-like"
                  disabled={t.busy || !signed}
                  title={signed ? undefined : "Type your initials first"}
                  onClick={() => t.act((reviewer) => revokeReferenceTagLink(p.statement.link_id, { reviewer }))}
                >
                  Undo
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** The right-hand side in Tags: the overview with the new-tag form, a tag's page, or its worklist. */
export function TagsPane({ t, openPhrase }: { t: TagsState; openPhrase: (id: number) => void }) {
  // an error belongs to the screen it happened on
  useEffect(() => {
    t.clearActionError();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t.tagId, t.work]);

  if (!t.tagId) return <TagsOverview t={t} openPhrase={openPhrase} />;
  if (t.notFound) {
    return (
      <div className="ref-term">
        <p className="eyebrow">Tag</p>
        <h2>Not a tag on this site</h2>
        <p className="muted ref-note">The tag this link was made for does not exist.</p>
        <button type="button" className="link-like" onClick={t.openOverview}>
          Show all tags
        </button>
      </div>
    );
  }
  if (!t.detail) {
    return (
      <div className="ref-term">
        <p className="eyebrow">Tag</p>
        <p className="muted">{t.detailFailed ? "This tag did not load." : "Loading…"}</p>
      </div>
    );
  }
  return t.work && t.detail.status === "active" ? (
    <TagWorklist t={t} detail={t.detail} openPhrase={openPhrase} />
  ) : (
    <TagPage t={t} detail={t.detail} openPhrase={openPhrase} />
  );
}
