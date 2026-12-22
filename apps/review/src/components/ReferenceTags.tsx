import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  createReferenceSector,
  createReferenceTag,
  loadReferenceSector,
  loadReferenceSectors,
  loadReferenceSectorsTable,
  loadReferenceTag,
  loadReferenceTagWorklist,
  loadReferenceTags,
  loadReferenceUntagged,
  placeReferenceSectors,
  revokeReferenceTagLink,
  rewordReferenceTag,
  setReferenceSectorApart,
  setReferenceTagRetired,
  stateReferenceTagPhrases,
} from "../api";
import { useLatest } from "../utils/latest";
import { fmtContracts, fmtDay, fmtPhrases } from "../utils/referenceFormat";
import CopyLinkButton from "./CopyLinkButton";
import DefinitionText from "./DefinitionText";
import type {
  ReferenceSectorResponse,
  ReferenceSectorsResponse,
  ReferenceSectorsTable,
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
    /** The sectors over the tags: the board, one sector's page, or the table by period. */
    sectors?: boolean;
    sector?: string | null;
    table?: boolean;
  } = {},
): string {
  const query = new URLSearchParams({ view: "tags" });
  if (opts.sectors) {
    query.set("sectors", "1");
    if (opts.sector) query.set("sector", opts.sector);
    else if (opts.table) query.set("table", "1");
    if (opts.retired) query.set("retired", "1");
    return `/reference/activity?${query.toString()}`;
  }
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
/* The two counts of what waits for a person, said once and shown on hover wherever a count stands. */
export const UNDECIDED_MEANS = "Phrases that the searches used for this tag list, with no statement yet";
export const TO_LOOK_AT_MEANS = "A ticked phrase that reads differently now, or a linked spelling with no statement";

export function useReferenceTags(active: boolean) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // the sectors over the tags: ?sectors=1 is the board, ?sector= one sector's page
  const sectorsMode = active && searchParams.get("sectors") === "1";
  const sectorId = sectorsMode ? searchParams.get("sector") : null;
  const tableMode = sectorsMode && !sectorId && searchParams.get("table") === "1";
  const tagId = active && !sectorsMode ? searchParams.get("tag") : null;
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
  const [sectors, setSectors] = useState<ReferenceSectorsResponse | null>(null);
  const [sectorsError, setSectorsError] = useState("");
  const [sector, setSector] = useState<ReferenceSectorResponse | null>(null);
  const [table, setTable] = useState<ReferenceSectorsTable | null>(null);
  const [tableError, setTableError] = useState("");
  const [sectorMissing, setSectorMissing] = useState(false);
  const [reviewer, setReviewer] = useState(() => localStorage.getItem("floracco_reviewer") ?? "");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [saved, setSaved] = useState(0); // counts saved statements; everything is read again on it
  const beginList = useLatest();
  const beginDetail = useLatest();
  const beginWork = useLatest();
  const beginLeft = useLatest();
  const beginSectors = useLatest();
  const beginSector = useLatest();
  const beginTable = useLatest();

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

  // The sectors and the tags placed under them: for the board, and for the line on a tag's page.
  useEffect(() => {
    if (!active) return;
    const fresh = beginSectors();
    loadReferenceSectors("activity", retired)
      .then((res) => {
        if (!fresh()) return;
        setSectors(res);
        setSectorsError("");
      })
      .catch((e: Error) => fresh() && setSectorsError(e.message));
  }, [active, retired, saved, beginSectors]);

  // The table by period, read when it is on screen and again after a statement.
  useEffect(() => {
    if (!tableMode) return;
    const fresh = beginTable();
    loadReferenceSectorsTable("activity")
      .then((res) => {
        if (!fresh()) return;
        setTable(res);
        setTableError("");
      })
      .catch((e: Error) => fresh() && setTableError(e.message));
  }, [tableMode, saved, beginTable]);

  const shownSector = useRef<string | null>(null);
  useEffect(() => {
    setSectorMissing(false);
    if (shownSector.current !== sectorId) setSector(null);
    shownSector.current = sectorId;
    if (!sectorId) {
      beginSector();
      return;
    }
    const fresh = beginSector();
    loadReferenceSector(sectorId)
      .then((d) => fresh() && setSector(d))
      .catch(() => {
        if (!fresh()) return;
        setSector(null);
        setSectorMissing(true);
      });
  }, [sectorId, saved, beginSector]);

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
    sectorsMode,
    sectorId,
    sectors,
    sectorsError,
    sector,
    sectorMissing,
    tableMode,
    table,
    tableError,
    openTable: () => navigate(tagsPath({ sectors: true, table: true, retired })),
    openSectors: () => navigate(tagsPath({ sectors: true, retired })),
    openSector: (id: string) => navigate(tagsPath({ sectors: true, sector: id, retired })),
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
      navigate(
        sectorsMode
          ? tagsPath({ sectors: true, sector: sectorId, table: tableMode, retired: value })
          : tagsPath({ tag: tagId, work, q: search, unused, opening, retired: value, left }),
        { replace: true },
      ),
  };
}

type TagsState = ReturnType<typeof useReferenceTags>;

/** The rail in Tags: the tags with their numbers. */
function LevelSwitch({ t }: { t: TagsState }) {
  return (
    <div className="db-tabs ref-level">
      <button type="button" className={t.sectorsMode ? "db-tab" : "db-tab is-active"} onClick={t.openOverview}>
        Tags
      </button>
      <button type="button" className={t.sectorsMode ? "db-tab is-active" : "db-tab"} onClick={t.openSectors}>
        Sectors
      </button>
    </div>
  );
}

/** The rail in Sectors: the sectors with the tags and contracts under each. */
function SectorsRail({ t }: { t: TagsState }) {
  const sectors = t.sectors?.sectors ?? [];
  return (
    <>
      <div className="ref-tags-rail-head">
        <LevelSwitch t={t} />
        <button
          type="button"
          className={t.sectorId || t.tableMode ? "ref-word-review" : "ref-word-review is-active"}
          onClick={t.openSectors}
        >
          All sectors
          <span className="ref-word-review-count">board</span>
        </button>
        <button type="button" className={t.tableMode ? "ref-word-review is-active" : "ref-word-review"} onClick={t.openTable}>
          By period
          <span className="ref-word-review-count">table</span>
        </button>
        {t.sectors && t.sectors.retired_total > 0 && (
          <label className="db-show-hidden" title="Also list the sectors that were retired">
            <input type="checkbox" checked={t.retired} onChange={(e) => t.setRetired(e.target.checked)} />
            Retired sectors ({t.sectors.retired_total})
          </label>
        )}
        <p className={t.sectorsError ? "db-count error-text" : "db-count muted"}>
          {t.sectorsError
            ? t.sectorsError
            : t.sectors
              ? sectors.length === 0
                ? "No sectors"
                : `${sectors.length} sector${sectors.length === 1 ? "" : "s"}`
              : "Loading…"}
        </p>
      </div>
      <ul className="db-results">
        {sectors.map((sector) => (
          <li key={sector.tag_id}>
            <button
              type="button"
              className={t.sectorId === sector.tag_id ? "db-result is-active" : "db-result"}
              onClick={() => t.openSector(sector.tag_id)}
            >
              <span className="db-result-title">
                {sector.label}
                {sector.status === "retired" && <span className="ref-word-count">retired</span>}
              </span>
              <span className="db-result-meta muted">
                {sector.groups.length.toLocaleString()} tag{sector.groups.length === 1 ? "" : "s"} · {fmtContracts(sector.contracts)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

export function TagsRail({ t }: { t: TagsState }) {
  const tags = t.list?.tags ?? [];
  if (t.sectorsMode) return <SectorsRail t={t} />;
  return (
    <>
      <div className="ref-tags-rail-head">
        <LevelSwitch t={t} />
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
                {tag.undecided > 0 && <span title={UNDECIDED_MEANS}> · {tag.undecided.toLocaleString()} undecided</span>}
                {tag.to_look_at > 0 && <span title={TO_LOOK_AT_MEANS}> · {tag.to_look_at.toLocaleString()} to look at</span>}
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
  hint = { label: "Silk", definition: "Phrases that name…" },
}: {
  t: TagsState;
  start: { label: string; definition: string };
  submit: string;
  onSave: (label: string, definition: string) => Promise<boolean>;
  onCancel?: () => void;
  /** The greyed examples in the empty fields; a tag's by default. */
  hint?: { label: string; definition: string };
}) {
  const [label, setLabel] = useState(start.label);
  const [definition, setDefinition] = useState(start.definition);
  const signed = t.reviewer.trim() !== "";
  const ready = signed && label.trim() !== "" && definition.trim() !== "";
  return (
    <div className="ref-tag-form">
      <label>
        <span className="db-sort-label">Name</span>
        <input type="text" value={label} maxLength={80} placeholder={hint.label} onChange={(e) => setLabel(e.target.value)} />
      </label>
      <label>
        <span className="db-sort-label">What belongs under it</span>
        <textarea
          rows={3}
          value={definition}
          maxLength={4000}
          placeholder={hint.definition}
          onChange={(e) => setDefinition(e.target.value)}
        />
        <span className="muted ref-tag-form-hint">
          Put *asterisks* around an Italian word to set it in italics. Write a link as [words](https://address).
        </span>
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
        <p className="muted">Every phrase in use has a tag.</p>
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
          {fmtPhrases(leftPhrases)} on {fmtContracts(cover.contracts_untagged)} have no tag.{" "}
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

function TagPage({ t, detail, openPhrase }: { t: TagsState; detail: ReferenceTagResponse; openPhrase: (id: number) => void }) {
  const [rewording, setRewording] = useState(false);
  useEffect(() => setRewording(false), [detail.tag_id]);
  const signed = t.reviewer.trim() !== "";
  const retired = detail.status === "retired";
  // the earlier wordings stay in the change log; the page names only the last hand
  const reworded = [...detail.history].reverse().find((step) => step.event === "reworded");
  return (
    <div className="ref-term">
      <div className="page-head">
        <div>
          <p className="eyebrow">{retired ? "Tag · retired" : "Tag"}</p>
          <h2 className="ref-term-value">{detail.label}</h2>
        </div>
        <CopyLinkButton path={tagsPath({ tag: detail.tag_id })} title="Copy a link to this tag" />
      </div>
      <DefinitionText text={detail.definition} />
      <p className="muted ref-term-meta">
        {fmtPhrases(detail.phrases)}, on {fmtContracts(detail.contracts)}. Created by {detail.created_by},{" "}
        {fmtDay(detail.created_at)}.
        {reworded ? ` Last reworded by ${reworded.by}, ${fmtDay(reworded.at)}.` : ""}
        {retired && detail.retired_by && detail.retired_at
          ? ` Retired by ${detail.retired_by}, ${fmtDay(detail.retired_at)}.`
          : ""}
      </p>

      {!retired && <TagSectorLine t={t} detail={detail} />}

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

/** Letter by letter as the server compares text: capitals, accents and the kind of
 *  apostrophe set aside. The result is as long as the text, so a place in it is a
 *  place in the text. */
function plain(text: string): string {
  let out = "";
  for (const ch of text) {
    const base = ch.normalize("NFD")[0].toLowerCase();
    out += base.length === ch.length ? base : ch;
  }
  return out.replace(/[’‘`´]/g, "'");
}

/** A phrase with what the search matched marked: the words typed wherever they
 *  stand, and the forms brought along as whole words. Capitals and accents aside
 *  (a search for sicurta marks sicurtà). A mark inside a word takes no room of its
 *  own, so the word reads as it is written (cambiamonete, not "cambi amonete"). */
function MarkedMatch({ text, matched }: { text: string; matched: string[] }) {
  const ranges: [number, number][] = [];
  const lower = plain(text);
  const letter = (at: number) => /\p{L}/u.test(lower[at] ?? "");
  matched.forEach((piece, i) => {
    const needle = plain(piece);
    if (!needle) return;
    let at = lower.indexOf(needle);
    while (at !== -1) {
      const whole = i === 0 || (!letter(at - 1) && !letter(at + needle.length));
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
      <mark key={`m${i}`} className={letter(from - 1) || letter(to) ? "ref-word-hit is-inside" : "ref-word-hit"}>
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
      <DefinitionText text={detail.definition} />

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
          : {fmtPhrases(work.undecided.phrases)} undecided, on {fmtContracts(work.undecided.contracts)};{" "}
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
          <p className="ref-block-label">Undecided ({work.undecided.phrases.toLocaleString()})</p>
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
/* Sectors (decisions of 21 December 2026). A sector stands over the tags. A person places
 * each tag under one sector; nobody ticks a phrase into a sector, it gets there through
 * the tags it stands under. The board lists every tag with a picker, and all the picks
 * made are stated together, signed. */

const SECTOR_HINT = { label: "Silk", definition: "The firms that…" };

/** On a tag's page: the sector it stands under, and a way to place it under another. */
function TagSectorLine({ t, detail }: { t: TagsState; detail: ReferenceTagResponse }) {
  const [changing, setChanging] = useState(false);
  const [pick, setPick] = useState("");
  useEffect(() => {
    setChanging(false);
    setPick(detail.sector?.sector_id ?? "");
  }, [detail.tag_id, detail.sector?.sector_id]);
  const sectors = (t.sectors?.sectors ?? []).filter((sc) => sc.status === "active");
  if (sectors.length === 0 && !detail.sector) return null;
  const signed = t.reviewer.trim() !== "";
  const standing = detail.sector?.sector_id ?? "";
  return (
    <p className="ref-word-different ref-tag-sector">
      <span className="muted">Sector</span>
      {detail.sector ? (
        <>
          <button type="button" className="ref-tag-search" onClick={() => t.openSector(detail.sector!.sector_id)}>
            {detail.sector.label}
          </button>
          <span className="muted ref-link-by">
            {detail.sector.by}, {fmtDay(detail.sector.at)}
          </span>
        </>
      ) : (
        <span className="muted">none yet</span>
      )}
      {changing ? (
        <>
          <select value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">no sector</option>
            {sectors.map((sc) => (
              <option key={sc.tag_id} value={sc.tag_id}>
                {sc.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="link-like"
            disabled={t.busy || !signed || pick === standing}
            title={signed ? undefined : "Type your initials first"}
            onClick={() =>
              t.act((reviewer) =>
                placeReferenceSectors("activity", { reviewer, placements: [{ tag_id: detail.tag_id, sector_id: pick || null }] }),
              )
            }
          >
            State
          </button>
          <button type="button" className="link-like" onClick={() => setChanging(false)}>
            Cancel
          </button>
        </>
      ) : (
        <button type="button" className="link-like" onClick={() => setChanging(true)}>
          {detail.sector ? "Change" : "Place"}
        </button>
      )}
    </p>
  );
}

/** Every tag in use with a sector picker: the picks are stated together. */
function SectorsBoard({ t }: { t: TagsState }) {
  const data = t.sectors;
  // tag -> the sector picked here ("" for none); only what differs from what stands is sent
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  if (!data) {
    return (
      <div className="ref-overview">
        <p className="eyebrow">Economic activities</p>
        <h2>Sectors</h2>
        <p className={t.sectorsError ? "error-text" : "muted"}>{t.sectorsError || "Loading…"}</p>
      </div>
    );
  }
  const sectors = data.sectors.filter((sc) => sc.status === "active");
  const standing = (id: string) => data.groups.find((g) => g.tag_id === id)?.sector?.sector_id ?? "";
  const changed = data.groups.filter((g) => g.tag_id in picks && picks[g.tag_id] !== standing(g.tag_id));
  const rows = onlyOpen ? data.groups.filter((g) => !g.sector || g.tag_id in picks) : data.groups;
  const cover = data.coverage;
  const open = cover.groups - cover.groups_placed;
  const signed = t.reviewer.trim() !== "";
  return (
    <div className="ref-overview">
      <p className="eyebrow">Economic activities</p>
      <h2>Sectors</h2>
      <p className="muted ref-note ref-words-note">
        A sector is a group of tags. Each tag belongs to one sector. A phrase is counted in a sector when one of its
        tags belongs to that sector.
      </p>
      <p className="muted ref-note">
        {cover.groups_placed.toLocaleString()} of the {cover.groups.toLocaleString()} tags have a sector.
        {cover.contracts_in_a_sector > 0 &&
          ` ${cover.contracts_in_a_sector.toLocaleString()} of the ${cover.contracts_with_phrase.toLocaleString()} contracts with a phrase are counted in a sector.`}
        {cover.contracts_in_several_sectors > 0 &&
          ` ${cover.contracts_in_several_sectors.toLocaleString()} of them ${
            cover.contracts_in_several_sectors === 1 ? "is" : "are"
          } counted in more than one sector.`}
      </p>

      <TagSigner t={t} />
      <div className="ref-tag-actions">
        <button type="button" className="pill-button" onClick={() => setAdding((on) => !on)}>
          New sector
        </button>
      </div>
      {(adding || sectors.length === 0) && (
        <TagWordingForm
          t={t}
          start={{ label: "", definition: "" }}
          submit="Create sector"
          hint={SECTOR_HINT}
          onCancel={sectors.length === 0 ? undefined : () => setAdding(false)}
          onSave={async (label, definition) => {
            const ok = await t.act((reviewer) => createReferenceSector("activity", { reviewer, label, definition }));
            if (ok) setAdding(false);
            return ok;
          }}
        />
      )}

      {sectors.length > 0 && data.groups.length > 0 && (
        <div className="ref-term-block">
          <div className="ref-sector-save">
            <p className="ref-block-label">Tags ({data.groups.length.toLocaleString()})</p>
            <label className="db-show-hidden ref-sector-open">
              <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} />
              Without a sector ({open.toLocaleString()})
            </label>
            <button
              type="button"
              className="pill-button is-primary"
              disabled={t.busy || !signed || changed.length === 0}
              title={signed ? undefined : "Type your initials first"}
              onClick={async () => {
                const ok = await t.act((reviewer) =>
                  placeReferenceSectors("activity", {
                    reviewer,
                    placements: changed.map((g) => ({ tag_id: g.tag_id, sector_id: picks[g.tag_id] || null })),
                  }),
                );
                if (ok) setPicks({});
              }}
            >
              State{changed.length > 0 ? ` (${changed.length.toLocaleString()})` : ""}
            </button>
            {changed.length > 0 && (
              <button type="button" className="link-like" onClick={() => setPicks({})}>
                Clear
              </button>
            )}
          </div>
          <ul className="ref-sector-board">
            {rows.map((g) => {
              const value = g.tag_id in picks ? picks[g.tag_id] : (g.sector?.sector_id ?? "");
              const unsaved = value !== (g.sector?.sector_id ?? "");
              return (
                <li key={g.tag_id} className={unsaved ? "is-unsaved" : undefined}>
                  <button type="button" className="link-like ref-sector-tag" onClick={() => t.openTag(g.tag_id)}>
                    {g.label}
                  </button>
                  <span className="muted">
                    {fmtPhrases(g.phrases)} · {fmtContracts(g.contracts)}
                  </span>
                  <div className="ref-sector-pick">
                    <select
                      value={value}
                      onChange={(e) => setPicks((now) => ({ ...now, [g.tag_id]: e.target.value }))}
                    >
                      <option value="">no sector</option>
                      {sectors.map((sc) => (
                        <option key={sc.tag_id} value={sc.tag_id}>
                          {sc.label}
                        </option>
                      ))}
                    </select>
                    {(unsaved || g.sector) && (
                      <span className="muted ref-link-by">
                        {unsaved ? "not stated yet" : `${g.sector!.by}, ${fmtDay(g.sector!.at)}`}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {rows.length === 0 && <p className="muted">Every tag has a sector.</p>}
        </div>
      )}
      {sectors.length > 0 && data.groups.length === 0 && <p className="muted">No tag to place yet.</p>}
    </div>
  );
}

const periodLabel = (p: { from: number; to: number }) => (p.from === p.to ? String(p.from) : `${p.from}–${p.to}`);

/** Contracts by sector and period of registration: what is ticked and placed, counted. */
function SectorsTable({ t }: { t: TagsState }) {
  const data = t.table;
  // counts, or each cell as a share of the contracts of its period
  const [show, setShow] = useState<"count" | "share" | "share_without">("count");
  if (!data) {
    return (
      <div className="ref-overview">
        <p className="eyebrow">Economic activities</p>
        <h2>Contracts by sector and period</h2>
        <p className={t.tableError ? "error-text" : "muted"}>{t.tableError || "Loading…"}</p>
      </div>
    );
  }
  const apartRows = data.rows.filter((r) => r.apart);
  const mainRows = data.rows.filter((r) => !r.apart);
  const mode = show === "share_without" && apartRows.length === 0 ? "share" : show;
  const base = mode === "share_without" ? data.without_apart : data.with_phrase;
  const cell = (n: number, of: number, counted = false) => {
    if (mode === "count" || counted) return n === 0 ? <span className="ref-sector-zero">·</span> : n.toLocaleString();
    if (n === 0 || of === 0) return <span className="ref-sector-zero">·</span>;
    const pct = (100 * n) / of;
    return <span title={`${n.toLocaleString()} of ${of.toLocaleString()}`}>{pct < 0.5 ? "<1%" : `${Math.round(pct)}%`}</span>;
  };
  const row = (
    key: string,
    name: ReactNode,
    line: { contracts: number; by_period: number[] },
    counted = false, // a row given in contracts whatever the switch says
  ) => (
    <tr key={key}>
      <th scope="row">{name}</th>
      {line.by_period.map((n, i) => (
        <td key={i}>{cell(n, base.by_period[i], counted)}</td>
      ))}
      <td className="ref-sector-total">{cell(line.contracts, base.contracts, counted)}</td>
    </tr>
  );
  const apartNames = apartRows.map((r) => r.label).join(", ");
  const empty = data.in_a_sector.contracts === 0;
  return (
    <div className="ref-overview ref-sector-table-pane">
      <p className="eyebrow">Economic activities</p>
      <h2>Contracts by sector and period</h2>
      <p className="muted ref-note ref-words-note">
        A contract is counted in a sector when its phrase is ticked under a tag of that sector. The periods are the years
        in which the contracts were registered.
      </p>
      <p className="muted ref-note">
        {data.in_a_sector.contracts.toLocaleString()} of the {data.with_phrase.contracts.toLocaleString()} contracts with
        a phrase are counted in a sector.
        {data.in_several.contracts > 0 &&
          ` ${data.in_several.contracts.toLocaleString()} of them ${
            data.in_several.contracts === 1 ? "is" : "are"
          } counted in more than one sector, so the rows add up to more than the total.`}
        {data.undated > 0 &&
          ` ${data.undated.toLocaleString()} ${data.undated === 1 ? "contract has" : "contracts have"} no year and ${
            data.undated === 1 ? "is" : "are"
          } in the last column only.`}
      </p>
      {empty ? (
        <p className="muted">
          No phrase is ticked under a tag that has a sector yet. The table fills as phrases are ticked.
        </p>
      ) : (
        <>
          <div className="ref-sector-show">
            <button type="button" className={mode === "count" ? "is-active" : undefined} onClick={() => setShow("count")}>
              Contracts
            </button>
            <button type="button" className={mode === "share" ? "is-active" : undefined} onClick={() => setShow("share")}>
              Share of the period
            </button>
            {apartRows.length > 0 && (
              <button
                type="button"
                className={mode === "share_without" ? "is-active" : undefined}
                onClick={() => setShow("share_without")}
              >
                Share, without {apartNames}
              </button>
            )}
          </div>
          {mode !== "count" && (
            <p className="muted ref-note">
              {mode === "share"
                ? "Each figure is a share of all the contracts of the period that have a phrase."
                : `Each figure is a share of the contracts of the period that have a phrase, leaving out those counted only under ${apartNames}. The row of ${apartNames} gives contracts.`}
            </p>
          )}
          <div className="ref-sector-table-wrap">
            <table className="ref-sector-table">
              <thead>
                <tr>
                  <th scope="col">Sector</th>
                  {data.periods.map((p) => (
                    <th key={p.from} scope="col">
                      {periodLabel(p)}
                    </th>
                  ))}
                  <th scope="col" className="ref-sector-total">
                    All years
                  </th>
                </tr>
              </thead>
              <tbody>
                {mainRows.map((r) =>
                  row(
                    r.sector_id,
                    <button type="button" className="link-like" onClick={() => t.openSector(r.sector_id)}>
                      {r.label}
                    </button>,
                    r,
                  ),
                )}
              </tbody>
              {apartRows.length > 0 && (
                <tbody className="ref-sector-apart">
                  {apartRows.map((r) =>
                    row(
                      r.sector_id,
                      <button type="button" className="link-like" onClick={() => t.openSector(r.sector_id)}>
                        {r.label}
                      </button>,
                      r,
                      // left out of the base, so its own row is given in contracts
                      mode === "share_without",
                    ),
                  )}
                </tbody>
              )}
              <tfoot>
                {row("none", "In no sector yet", data.in_no_sector)}
                {data.in_several.contracts > 0 && row("several", "In more than one sector", data.in_several)}
                <tr className="ref-sector-base">
                  <th scope="row">{mode === "share_without" ? "Contracts the shares are taken of" : "Contracts with a phrase"}</th>
                  {base.by_period.map((n, i) => (
                    <td key={i}>{n.toLocaleString()}</td>
                  ))}
                  <td className="ref-sector-total">{base.contracts.toLocaleString()}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

/** One sector: its definition and the tags in it. */
function SectorPage({ t, detail }: { t: TagsState; detail: ReferenceSectorResponse }) {
  const [rewording, setRewording] = useState(false);
  useEffect(() => setRewording(false), [detail.tag_id]);
  const signed = t.reviewer.trim() !== "";
  const retired = detail.status === "retired";
  // the earlier wordings stay in the change log; the page names only the last hand
  const reworded = [...detail.history].reverse().find((step) => step.event === "reworded");
  return (
    <div className="ref-term">
      <div className="page-head">
        <div>
          <p className="eyebrow">{retired ? "Sector · retired" : "Sector"}</p>
          <h2 className="ref-term-value">{detail.label}</h2>
        </div>
        <CopyLinkButton path={tagsPath({ sectors: true, sector: detail.tag_id })} title="Copy a link to this sector" />
      </div>
      <DefinitionText text={detail.definition} />
      <p className="muted ref-term-meta">
        {detail.groups.length.toLocaleString()} tag{detail.groups.length === 1 ? "" : "s"}, {fmtPhrases(detail.phrases)} on{" "}
        {fmtContracts(detail.contracts)}. Created by {detail.created_by}, {fmtDay(detail.created_at)}.
        {reworded ? ` Last reworded by ${reworded.by}, ${fmtDay(reworded.at)}.` : ""}
        {retired && detail.retired_by && detail.retired_at
          ? ` Retired by ${detail.retired_by}, ${fmtDay(detail.retired_at)}.`
          : ""}
      </p>

      <TagSigner t={t} />
      <div className="ref-tag-actions">
        <button type="button" className="pill-button" onClick={() => setRewording((on) => !on)}>
          Reword
        </button>
        <button
          type="button"
          className="pill-button"
          disabled={t.busy || !signed}
          title={signed ? (retired ? undefined : "Its tags have no sector until it is restored.") : "Type your initials first"}
          onClick={() => t.act((reviewer) => setReferenceTagRetired(detail.tag_id, !retired, { reviewer }))}
        >
          {retired ? "Restore" : "Retire"}
        </button>
        {!retired && (
          <button
            type="button"
            className="pill-button"
            disabled={t.busy || !signed}
            title={
              signed
                ? "In the table by period a sector shown apart is listed under the others, and shares can be read with it or without it."
                : "Type your initials first"
            }
            onClick={() => t.act((reviewer) => setReferenceSectorApart(detail.tag_id, { reviewer, apart: !detail.apart }))}
          >
            {detail.apart ? "Show with the others" : "Show apart in the table"}
          </button>
        )}
      </div>
      {detail.apart && <p className="muted ref-note">Shown apart in the table by period.</p>}
      {rewording && (
        <TagWordingForm
          t={t}
          start={{ label: detail.label, definition: detail.definition }}
          submit="Save wording"
          hint={SECTOR_HINT}
          onCancel={() => setRewording(false)}
          onSave={async (label, definition) => {
            const ok = await t.act((reviewer) => rewordReferenceTag(detail.tag_id, { reviewer, label, definition }));
            if (ok) setRewording(false);
            return ok;
          }}
        />
      )}

      <div className="ref-term-block">
        <p className="ref-block-label">Tags in this sector ({detail.groups.length.toLocaleString()})</p>
        {detail.groups.length === 0 ? (
          <p className="muted">
            None yet.{" "}
            <button type="button" className="link-like" onClick={t.openSectors}>
              Open the board
            </button>
          </p>
        ) : (
          <ul className="ref-records">
            {detail.groups.map((g) => (
              <li key={g.tag_id}>
                <button type="button" className="db-result" onClick={() => t.openTag(g.tag_id)}>
                  <span className="db-result-title">{g.label}</span>
                  <span className="db-result-meta muted">
                    {fmtPhrases(g.phrases)} · {fmtContracts(g.contracts)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

    </div>
  );
}

export function TagsPane({ t, openPhrase }: { t: TagsState; openPhrase: (id: number) => void }) {
  // an error belongs to the screen it happened on
  useEffect(() => {
    t.clearActionError();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t.tagId, t.work, t.sectorsMode, t.sectorId, t.tableMode]);

  if (t.sectorsMode) {
    if (t.tableMode) return <SectorsTable t={t} />;
    if (!t.sectorId) return <SectorsBoard t={t} />;
    if (t.sector) return <SectorPage t={t} detail={t.sector} />;
    return (
      <div className="ref-term">
        <p className="eyebrow">Sector</p>
        {t.sectorMissing ? (
          <>
            <h2>Not a sector on this site</h2>
            <button type="button" className="link-like" onClick={t.openSectors}>
              Show all sectors
            </button>
          </>
        ) : (
          <p className="muted">Loading…</p>
        )}
      </div>
    );
  }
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
