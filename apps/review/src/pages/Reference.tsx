import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  addReferenceWordNote,
  createReferenceLink,
  decideReferenceWordForms,
  loadReference,
  loadReferenceDuplicates,
  loadReferenceRecords,
  loadReferenceOverview,
  loadReferenceWord,
  loadReferenceWordForms,
  loadReferenceWords,
  revokeReferenceLink,
  revokeReferenceWordLink,
  revokeReferenceWordNote,
} from "../api";
import { isToolHidden } from "../features";
import { useLatest } from "../utils/latest";
import { fmtContracts, fmtDay, fmtPhrases, fmtYears } from "../utils/referenceFormat";
import {
  TagsPane,
  TagsRail,
  tagsPath,
  TO_LOOK_AT_MEANS,
  UNDECIDED_MEANS,
  useReferenceTags,
} from "../components/ReferenceTags";
import ReferencePhraseAbout from "../components/ReferencePhraseAbout";
import PlaceMap from "../components/PlaceMap";
import CopyLinkButton from "../components/CopyLinkButton";
import type {
  ReferenceDuplicatesResponse,
  ReferenceKind,
  ReferenceListResponse,
  ReferenceRecordsResponse,
  ReferenceTerm,
  ReferenceWord,
  ReferenceWordCandidate,
  ReferenceWordFormsResponse,
  ReferenceActivityOverview,
  ReferenceWordResponse,
  ReferenceWordsResponse,
} from "../types";

/* The four controlled vocabularies, as a reading surface. The system shows only
 * facts — the verbatim term and how many records reference it — plus text search.
 * It never categorises, normalises, or merges. Interpretation is a human act,
 * reserved for later phases. (See docs/reference/scope.md.)
 */

/* Every number counts contracts (WH, 2026-10-26). `hint` (places and titles
 * only) says what puts a contract under a term: a place or a title can be
 * recorded several times on one contract (once per partner), and the contract
 * still counts once. A contract has one currency and one economic activity. */
const VOCABS: {
  kind: ReferenceKind;
  label: string;
  singular: string;
  noun: string;
  hint?: string;
  quick: string[];
}[] = [
  {
    kind: "place",
    label: "Places",
    singular: "Place",
    noun: "place",
    hint: "A contract counts once, whether the place is its place of activity or a partner’s residence or place of origin.",
    quick: ["popolo", "fiere", "parti di"],
  },
  {
    kind: "title",
    label: "Titles",
    singular: "Title",
    noun: "title",
    hint: "A contract counts once, whether the title is a partner’s own or one recorded for a partner’s husband, father or mother, or grandfather.",
    quick: ["senatore", "cavaliere", "quondam", "signora"],
  },
  {
    kind: "currency",
    label: "Currencies",
    singular: "Currency",
    noun: "currency",
    quick: ["scudi", "ducati", "fiorini", "lire", "pezze"],
  },
  {
    kind: "activity",
    label: "Economic activities",
    singular: "Economic activity",
    noun: "economic activity",
    quick: ["seta", "lana", "cambi", "panni", "spezieria"],
  },
];

/** A term's number in the rail: the contracts that record it. */
function usageLabel(n: number): string {
  return n === 0 ? "unused" : fmtContracts(n);
}

/* The kinds of use behind a place's or a title's number, in the order the
 * record page lists those fields; each part counts contracts too. */
const PART_PHRASE: [string, (n: number) => string][] = [
  ["activity", (n) => `on ${n.toLocaleString()} as the place of activity`],
  ["residence", (n) => `on ${n.toLocaleString()} as a partner’s residence`],
  ["origin", (n) => `on ${n.toLocaleString()} as a partner’s place of origin`],
  ["title", (n) => `on ${n.toLocaleString()} as a partner’s own title`],
  ["title_husband", (n) => `on ${n.toLocaleString()} as a husband’s title`],
  ["title_father_mother", (n) => `on ${n.toLocaleString()} as a father’s or mother’s title`],
  ["title_grandfather", (n) => `on ${n.toLocaleString()} as a grandfather’s title`],
];

const joinAnd = (xs: string[]) =>
  xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")}${xs.length > 2 ? "," : ""} and ${xs[xs.length - 1]}`;

/** One sentence that puts the rail's number (contracts) and its parts together. */
function usageSentence(kind: ReferenceKind, d: ReferenceRecordsResponse): string {
  if (d.usage_total === 0) return "Not recorded on any contract.";
  if (kind === "currency") return `The currency of ${fmtContracts(d.record_total)}.`;
  if (kind === "activity") return `The economic activity of ${fmtContracts(d.record_total)}.`;
  const shown = PART_PHRASE.filter(([k]) => (d.usage_parts[k] ?? 0) > 0);
  const parts = shown.map(([k, say]) => say(d.usage_parts[k]));
  const overlap = shown.reduce((sum, [k]) => sum + d.usage_parts[k], 0) > d.record_total;
  return (
    `Recorded on ${fmtContracts(d.record_total)}: ${joinAnd(parts)}.` +
    (overlap ? " A contract that records it in more than one way counts once." : "")
  );
}

/** Horizontal usage bars — the overview "shape" of a vocabulary (pure counts). */
function UsageBars({
  top,
  onPick,
}: {
  top: { value: string; count: number }[];
  onPick: (value: string) => void;
}) {
  const max = Math.max(1, ...top.map((t) => t.count));
  return (
    <div className="ref-bars">
      {top.map((t) => (
        <button type="button" className="ref-bar-row" key={t.value} onClick={() => onPick(t.value)}>
          <span className="ref-bar-label" title={t.value}>
            {t.value}
          </span>
          <span className="ref-bar-track">
            <span className="ref-bar-fill" style={{ width: `${Math.round((t.count / max) * 100)}%` }} />
          </span>
          <span className="ref-bar-count">{t.count.toLocaleString()}</span>
        </button>
      ))}
    </div>
  );
}

/** "Attested by decade" for a selected term — pure counts, with a year axis and a
 *  hover tooltip so the timeline is readable (1445–1808; registration ended 1808). */
function DecadeBars({ data }: { data: { decade: number; count: number }[] }) {
  const FROM = 1440;
  const TO = 1800;
  const decades: number[] = [];
  for (let d = FROM; d <= TO; d += 10) decades.push(d);
  const map = new Map(data.map((d) => [d.decade, d.count]));
  const max = Math.max(1, ...data.map((d) => d.count));
  const W = 720;
  const H = 84;
  const padX = 4;
  const padTop = 6;
  const plotH = 50;
  const axisY = padTop + plotH;
  const slot = (W - padX * 2) / decades.length;
  const barW = Math.max(2, slot - 1.6);
  const [hover, setHover] = useState<number | null>(null);
  const tipDecade = hover !== null ? decades[hover] : null;
  const tipLeft =
    hover !== null ? Math.max(12, Math.min(88, ((padX + hover * slot + slot / 2) / W) * 100)) : 0;

  if (data.length === 0) return null;
  return (
    <div className="ref-decade-chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        aria-label="Contracts referencing this term, per decade, 1445 to 1808"
        preserveAspectRatio="xMidYMid meet"
      >
        <line x1={padX} y1={axisY} x2={W - padX} y2={axisY} stroke="#e0d4c0" strokeWidth="1" />
        {decades.map((d, i) => {
          const c = map.get(d) ?? 0;
          const h = (c / max) * plotH;
          const x = padX + i * slot;
          return (
            <g key={d}>
              {hover === i && <rect x={x} y={padTop} width={slot} height={plotH} fill="#9d7355" opacity="0.09" />}
              <rect x={x + (slot - barW) / 2} y={axisY - h} width={barW} height={h} rx="1" fill="#c79a6b" />
              <rect
                x={x}
                y={padTop}
                width={slot}
                height={plotH}
                fill="transparent"
                onMouseOver={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
              >
                <title>{`${d}s · ${c}`}</title>
              </rect>
            </g>
          );
        })}
        {[1450, 1500, 1550, 1600, 1650, 1700, 1750, 1800].map((y) => {
          const x = padX + ((y - FROM) / 10) * slot + slot / 2;
          return (
            <text key={y} x={x} y={H - 3} fontSize="10" fill="#6f6052" textAnchor="middle" fontFamily="Georgia, serif">
              {y}
            </text>
          );
        })}
      </svg>
      {tipDecade !== null && (
        <div className="ribbon-tip" style={{ left: `${tipLeft}%` }}>
          <span className="ribbon-tip-decade">{tipDecade}s</span>
          <span className="ribbon-tip-row">
            {(map.get(tipDecade) ?? 0).toLocaleString()} contract{(map.get(tipDecade) ?? 0) === 1 ? "" : "s"}
          </span>
        </div>
      )}
    </div>
  );
}

/** Review-duplicates worklist for one vocabulary. The matcher proposes; the human
 *  decides. Linking is additive + reversible and never alters the verbatim term. */
function DuplicatesView({ kind, label }: { kind: ReferenceKind; label: string }) {
  const navigate = useNavigate();
  const [data, setData] = useState<ReferenceDuplicatesResponse | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [canonical, setCanonical] = useState<Record<string, number>>({});
  const [reviewer, setReviewer] = useState(() => localStorage.getItem("floracco_reviewer") ?? "");
  const [showCautions, setShowCautions] = useState(false);
  const [find, setFind] = useState("");

  const reload = useCallback(() => {
    loadReferenceDuplicates(kind)
      .then((res) => {
        setData(res);
        setError("");
      })
      .catch((e: Error) => setError(e.message));
  }, [kind]);

  useEffect(() => {
    setData(null);
    setCanonical({});
    setFind("");
    setError(""); // an error from the previous vocabulary does not belong here
    reload();
  }, [reload]);

  const act = async (fn: () => Promise<unknown>) => {
    if (!reviewer.trim()) {
      setError("Enter your initials first.");
      return;
    }
    localStorage.setItem("floracco_reviewer", reviewer.trim());
    setBusy(true);
    try {
      await fn();
      reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const linkFamily = (family: ReferenceTerm[], canonId: number, rel: "same_as" | "distinct") =>
    act(async () => {
      // same_as is transitive, so the canonical star suffices; "distinct" is
      // NOT — the backend requires EVERY pair decided, so a 3+ family linked
      // only canonical↔member resurfaced forever (finding D5). Write all pairs.
      const pairs: Array<[number, number]> =
        rel === "distinct"
          ? family.flatMap((a, i) => family.slice(i + 1).map((b): [number, number] => [a.id, b.id]))
          : family.filter((t) => t.id !== canonId).map((t): [number, number] => [t.id, canonId]);
      for (const [fromId, toId] of pairs) {
        try {
          await createReferenceLink(kind, {
            reviewer: reviewer.trim(),
            rel,
            from_id: fromId,
            to_id: toId,
          });
        } catch (e) {
          // a pair already decided (e.g. completing a partly-linked family) — skip
          // it. Match the 409 status first; the message text is only a fallback.
          const status = (e as Error & { status?: number }).status;
          if (status !== 409 && !String((e as Error).message).includes("already linked")) throw e;
        }
      }
    });

  const renderFamily = (fam: import("../types").ReferenceDuplicateFamily) => {
    const canonId = canonical[fam.signature] ?? fam.terms[0].id;
    return (
      <li key={fam.signature} className="ref-fam">
        {fam.source === "llm" && (
          <p className="ref-fam-llm">
            <span className="ref-fam-llm-tag">suggested by the computer</span>
            {typeof fam.confidence === "number" && (
              <span className="ref-fam-conf">{Math.round(fam.confidence * 100)}% sure</span>
            )}
            {fam.rationale}
          </p>
        )}
        <div className="ref-fam-terms">
          {fam.terms.map((t) => (
            <button
              key={t.id}
              type="button"
              className={t.id === canonId ? "ref-fam-term is-canon" : "ref-fam-term"}
              title={
                t.id === canonId
                  ? "The spelling the others will point to"
                  : "Make this the kept spelling"
              }
              onClick={() => setCanonical((c) => ({ ...c, [fam.signature]: t.id }))}
            >
              <span className="ref-fam-value">{t.value}</span>
              <span className="ref-fam-count muted">
                {usageLabel(t.count)}
              </span>
              {t.id === canonId && <span className="ref-fam-badge">kept spelling</span>}
            </button>
          ))}
        </div>
        <div className="ref-fam-actions">
          <button
            type="button"
            className="pill-button is-primary"
            disabled={busy || !reviewer.trim()}
            title={reviewer.trim() ? undefined : "Type your initials above first"}
            onClick={() => linkFamily(fam.terms, canonId, "same_as")}
          >
            Link as same
          </button>
          <button
            type="button"
            className="pill-button"
            disabled={busy || !reviewer.trim()}
            onClick={() => linkFamily(fam.terms, canonId, "distinct")}
            title={
              reviewer.trim()
                ? "They will not be suggested again."
                : "Type your initials above first"
            }
          >
            Not the same
          </button>
        </div>
      </li>
    );
  };

  if (data && !data.available) {
    return (
      <div className="ref-overview">
        <p className="eyebrow">Review duplicates</p>
        <h2>{label}</h2>
      </div>
    );
  }

  return (
    <div className="ref-dupes">
      <p className="eyebrow">Review duplicates</p>
      <h2>{label}</h2>
      <p className="muted ref-note">
        {kind !== "place" && "Terms that differ only in spelling (apostrophes, di/a/e, word order). "}
        Linking records <em>“same as”</em> beside both terms; neither term is changed.
      </p>

      <label className="ref-reviewer">
        <span className="db-sort-label">Your initials, needed before linking</span>
        <input
          type="text"
          placeholder="initials"
          value={reviewer}
          onChange={(e) => setReviewer(e.target.value)}
        />
      </label>
      {error && <p className="error-text">{error}</p>}

      {!data ? (
        error ? (
          <p>
            <button type="button" className="link-like" onClick={reload}>
              Try again
            </button>
          </p>
        ) : (
          <p className="muted">Loading…</p>
        )
      ) : (
        <>
          {data.note && <p className="muted ref-note ref-dupe-note">{data.note}</p>}
          <p className="ref-block-label">
            Likely the same{data.families.length ? ` (${data.families.length})` : ""}
          </p>
          {data.families.length === 0 ? (
            <p className="muted ref-note">
              {data.note
                ? "No exact matches. Suggestions from the computer have not been prepared for this list yet."
                : "No unresolved candidates."}
            </p>
          ) : (
            <ul className="ref-fam-list">{data.families.map(renderFamily)}</ul>
          )}

          {data.uncertain && data.uncertain.length > 0 && (
            <>
              <p className="ref-block-label">Needs your eye ({data.uncertain.length})</p>
              <p className="muted ref-note ref-uncertain-note">
                Suggestions the computer is less sure about.
              </p>
              <ul className="ref-fam-list">{data.uncertain.map(renderFamily)}</ul>
            </>
          )}

          {data.links.length > 0 && (
            <LinkedList
              linked={data.linked}
              label={label}
              find={find}
              setFind={setFind}
              busy={busy}
              undo={(linkId) => act(() => revokeReferenceLink(linkId, { reviewer: reviewer.trim() }))}
            />
          )}

          {data.cautions.length > 0 && (
            <div className="ref-cautions">
              <button type="button" className="link-like" onClick={() => setShowCautions((s) => !s)}>
                {showCautions ? "Hide" : "Show"} look-alikes the matcher kept separate ({data.cautions.length})
              </button>
              {showCautions && (
                <>
                  <p className="muted ref-note">
                    These look similar but differ by a <strong>number</strong> (a different exchange rate).
                  </p>
                  <ul className="ref-caution-list">
                    {data.cautions.map((c, i) => (
                      <li key={i} className="ref-caution">
                        {c.terms.map((t, j) => (
                          <span key={t.id}>
                            <button
                              type="button"
                              className="link-like"
                              onClick={() => navigate(`/explore?q=${encodeURIComponent(t.value)}`)}
                            >
                              {t.value}
                            </button>
                            {j < c.terms.length - 1 && <span className="ref-link-rel"> vs </span>}
                          </span>
                        ))}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Capitals and accents aside, for finding a spelling in the list of links. */
const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** The links already decided: each kept spelling with the spellings linked to
 *  it beneath, in fixed columns (contracts, who, when, Undo), and apart from
 *  them the pairs stated not to be the same. */
function LinkedList({
  linked,
  label,
  find,
  setFind,
  busy,
  undo,
}: {
  linked: ReferenceDuplicatesResponse["linked"];
  label: string;
  find: string;
  setFind: (value: string) => void;
  busy: boolean;
  undo: (linkId: string) => void;
}) {
  const needle = plain(find.trim());
  const groups = needle
    ? linked.groups.filter(
        (g) => plain(g.kept.value).includes(needle) || g.spellings.some((sp) => plain(sp.value).includes(needle)),
      )
    : linked.groups;
  const distinct = needle
    ? linked.distinct.filter((d) => plain(d.a.value).includes(needle) || plain(d.b.value).includes(needle))
    : linked.distinct;
  const signature = (row: { link_id: string; created_by: string; created_at: string }) => (
    <>
      <span className="ref-linked-by" title="Initials of who decided it">
        {row.created_by}
      </span>
      <span className="ref-linked-date">{fmtDay(row.created_at)}</span>
      <button type="button" className="link-like ref-linked-undo" disabled={busy} onClick={() => undo(row.link_id)}>
        Undo
      </button>
    </>
  );
  return (
    <div className="ref-linked">
      <div className="ref-linked-head">
        <p className="ref-block-label">Already linked</p>
        {linked.links > 0 && (
          <span className="muted ref-linked-sum">
            {linked.links.toLocaleString()} spelling{linked.links === 1 ? "" : "s"} under{" "}
            {linked.groups.length.toLocaleString()} kept spelling{linked.groups.length === 1 ? "" : "s"}
          </span>
        )}
        <input
          className="ref-linked-find"
          type="search"
          placeholder="Find a spelling"
          value={find}
          onChange={(e) => setFind(e.target.value)}
        />
      </div>

      {groups.length > 0 && (
        <>
          <div className="ref-linked-cols">
            <span>{label}</span>
            <span className="ref-linked-num">Contracts</span>
            <span>By</span>
            <span>On</span>
            <span />
          </div>
          {groups.map((g) => (
            <div key={g.key} className="ref-linked-group">
              <div className="ref-linked-row">
                <span className="ref-linked-kept">{g.kept.value}</span>
                <span className="ref-linked-num">{g.kept.count.toLocaleString()}</span>
                <span />
                <span />
                <span />
              </div>
              {g.spellings.map((sp) => (
                <div key={sp.link_id} className="ref-linked-row">
                  <span className="ref-linked-spelling">
                    {sp.value}
                    {sp.under && <span className="muted ref-linked-under"> linked to {sp.under}</span>}
                  </span>
                  <span className="ref-linked-num">{sp.count.toLocaleString()}</span>
                  {signature(sp)}
                </div>
              ))}
            </div>
          ))}
        </>
      )}

      {distinct.length > 0 && (
        <>
          <p className="ref-block-label ref-linked-apart">Stated not the same ({linked.distinct.length})</p>
          <div className="ref-linked-group">
            {distinct.map((d) => (
              <div key={d.link_id} className="ref-linked-row">
                <span className="ref-linked-pair">
                  {d.a.value}
                  <span className="ref-link-rel">≠</span>
                  {d.b.value}
                </span>
                <span className="ref-linked-num">
                  {d.a.count.toLocaleString()} · {d.b.count.toLocaleString()}
                </span>
                {signature(d)}
              </div>
            ))}
          </div>
        </>
      )}

      {needle && groups.length === 0 && distinct.length === 0 && (
        <p className="muted ref-note">No linked spelling contains “{find.trim()}”.</p>
      )}
    </div>
  );
}

const KINDS: ReferenceKind[] = ["place", "title", "currency", "activity"];

/* What the page shows lives in the address, so a term can be linked to and Back
 * returns to it (UI review 2026-10-14, #44): /reference/<vocabulary>/<term id>,
 * plus ?q= (search), ?sort=name, ?unused=1 and ?view=duplicates|map, each left out
 * at its default. Opening a term, a vocabulary or a view adds a history step;
 * typing, sort and "Unused only" replace the current one. */
function referencePath(
  kind: ReferenceKind,
  termId: number | null,
  opts: { q?: string; sort?: string; unused?: boolean; view?: "duplicates" | "map" } = {},
): string {
  const query = new URLSearchParams();
  if (opts.q) query.set("q", opts.q);
  if (opts.sort === "name") query.set("sort", "name");
  if (opts.unused) query.set("unused", "1");
  if (opts.view) query.set("view", opts.view);
  const tail = query.toString();
  return `/reference/${kind}${termId != null ? `/${termId}` : ""}${tail ? `?${tail}` : ""}`;
}

/* ---- Words: the phrases of the economic activities, read word by word ----
 * A list of counts (docs/reference/activity_tags_design.md, "A word index" and
 * decision 9): each word form as written, with its phrases, contracts and
 * years. The system joins nothing. A person states that forms are one word
 * (listed under one of them) or different words, and what a word means; each
 * statement is signed with initials and can be undone. The address holds the
 * state: /reference/activity?view=words, plus ?word= (the open word),
 * ?forms=all (its forms together), ?review=forms (the worklist), ?wq= (the
 * search), ?sort=name and ?connecting=1. */
const WORDS_FLAG = "reference-words";
const TAGS_FLAG = "reference-tags";
const OVERVIEW_FLAG = "reference-overview";
const PHRASES_SHOWN = 100;

function wordsPath(
  opts: {
    word?: string | null;
    together?: boolean;
    review?: boolean;
    q?: string;
    sort?: string;
    connecting?: boolean;
  } = {},
): string {
  const query = new URLSearchParams({ view: "words" });
  if (opts.review) query.set("review", "forms");
  if (opts.word && !opts.review) query.set("word", opts.word);
  if (opts.word && opts.together && !opts.review) query.set("forms", "all");
  if (opts.q) query.set("wq", opts.q);
  if (opts.sort === "name") query.set("sort", "name");
  if (opts.connecting) query.set("connecting", "1");
  return `/reference/activity?${query.toString()}`;
}

const VIA_LABEL = { spelling: "from the spelling list", number: "from the singular and plural list" } as const;

/** "In 66 phrases, on 195 contracts registered from 1633 to 1659." */
function wordSentence(d: ReferenceWordResponse["shown"]): string {
  const years =
    d.first_year === null
      ? ""
      : d.first_year === d.last_year
        ? ` registered in ${d.first_year}`
        : ` registered from ${d.first_year} to ${d.last_year}`;
  const undated = d.undated > 0 && d.first_year !== null ? `; ${d.undated.toLocaleString()} undated` : "";
  return `In ${fmtPhrases(d.phrases)}, on ${fmtContracts(d.contracts)}${years}${undated}.`;
}

/** A phrase with every occurrence of the given forms marked. A word is an
 *  unbroken run of letters, compared without regard to capitals, as the
 *  server counts it. */
function MarkedPhrase({ text, words }: { text: string; words: string[] }) {
  const parts = text.split(/(\p{L}+)/u);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 && words.includes(part.toLowerCase()) ? (
          <mark key={i} className="ref-word-hit">
            {part}
          </mark>
        ) : (
          part
        ),
      )}
    </>
  );
}

function useReferenceWords(active: boolean) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const review = active && searchParams.get("review") === "forms";
  const word = active && !review ? (searchParams.get("word") ?? "").toLowerCase() || null : null;
  const together = word !== null && searchParams.get("forms") === "all";
  const sort = searchParams.get("sort") === "name" ? "name" : "usage";
  const connecting = searchParams.get("connecting") === "1";
  const urlQ = active ? (searchParams.get("wq") ?? "") : "";
  const [search, setSearch] = useState(urlQ);
  const writtenQ = useRef(urlQ);
  useEffect(() => {
    if (urlQ !== writtenQ.current) {
      writtenQ.current = urlQ;
      setSearch(urlQ);
    }
  }, [urlQ]);
  const [list, setList] = useState<ReferenceWordsResponse | null>(null);
  const [words, setWords] = useState<ReferenceWord[]>([]);
  const [error, setError] = useState("");
  const [detail, setDetail] = useState<ReferenceWordResponse | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [detailFailed, setDetailFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  // Statements are signed with initials, the same ones Review duplicates keeps.
  const [reviewer, setReviewer] = useState(() => localStorage.getItem("floracco_reviewer") ?? "");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [stated, setStated] = useState(0); // counts saved statements; the worklist reloads on it
  const beginList = useLatest();
  const beginDetail = useLatest();
  const place = useRef({ word, together, review });
  place.current = { word, together, review };

  const runList = useCallback(
    (q: string, s: string, conn: boolean, offset: number, upTo = 0) => {
      const fresh = beginList();
      // After a statement the rail is read again as far as it had been loaded.
      loadReferenceWords("activity", { q, sort: s, connecting: conn, offset, limit: upTo || undefined })
        .then((res) => {
          if (!fresh()) return;
          setList(res);
          setWords((prev) => (offset > 0 ? [...prev, ...res.words] : res.words));
          setError("");
        })
        .catch((err: Error) => fresh() && setError(err.message));
    },
    [beginList],
  );

  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => {
      runList(search, sort, connecting, 0);
      if (search !== writtenQ.current) {
        writtenQ.current = search;
        navigate(wordsPath({ ...place.current, q: search, sort, connecting }), { replace: true });
      }
    }, 200);
    return () => window.clearTimeout(timer);
    // the address is written from place.current; opening a word must not re-run the list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, search, sort, connecting, runList]);

  const shownWord = useRef<string | null>(null);
  useEffect(() => {
    setNotFound(false);
    setDetailFailed(false);
    // never show word A's numbers under word B; a reload of the same word keeps the page still
    if (shownWord.current !== `${word}|${together}`) setDetail(null);
    shownWord.current = `${word}|${together}`;
    if (!active || !word) {
      beginDetail();
      setDetail(null);
      return;
    }
    const fresh = beginDetail();
    loadReferenceWord("activity", word, together)
      .then((d) => fresh() && setDetail(d))
      .catch((err: Error & { status?: number }) => {
        if (!fresh()) return;
        setDetail(null);
        if (err.status === 404) setNotFound(true);
        else setDetailFailed(true);
      });
  }, [active, word, together, beginDetail, retry]);

  const filters = { q: search, sort, connecting };
  /** Run one signed statement, then read the list, the open word and the worklist again. */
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
      setStated((n) => n + 1);
      setRetry((n) => n + 1);
      runList(search, sort, connecting, 0, Math.min(300, Math.max(60, words.length)));
      return true;
    } catch (e) {
      setActionError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  return {
    word,
    together,
    review,
    sort,
    connecting,
    search,
    setSearch,
    list,
    words,
    error,
    detail,
    notFound,
    detailFailed,
    reviewer,
    setReviewer,
    busy,
    actionError,
    stated,
    act,
    retryDetail: () => setRetry((n) => n + 1),
    loadMore: () => runList(search, sort, connecting, words.length),
    openWord: (w: string, allForms = false) => {
      if (w !== word || allForms !== together || review) navigate(wordsPath({ ...filters, word: w, together: allForms }));
    },
    openReview: () => {
      if (!review) navigate(wordsPath({ ...filters, review: true }));
    },
    showAll: () => navigate(wordsPath({ sort, connecting })),
    setSort: (value: string) =>
      navigate(wordsPath({ ...filters, word, together, review, sort: value }), { replace: true }),
    setConnecting: (value: boolean) =>
      navigate(wordsPath({ ...filters, word, together, review, connecting: value }), { replace: true }),
  };
}

type WordsState = ReturnType<typeof useReferenceWords>;

/** The rail's controls in Words: search, sort, the connecting-words switch. */
function WordsControls({ w }: { w: WordsState }) {
  const open = w.list ? w.list.to_confirm.spelling + w.list.to_confirm.number : 0;
  return (
    <>
      <input
        className="db-search"
        type="search"
        placeholder="Search words…"
        value={w.search}
        onChange={(event) => w.setSearch(event.target.value)}
      />
      <div className="db-controls">
        <label className="db-sort">
          <span className="db-sort-label">Sort</span>
          <select value={w.sort} onChange={(event) => w.setSort(event.target.value)}>
            <option value="usage">Most used</option>
            <option value="name">A–Z</option>
          </select>
        </label>
        <label className="db-show-hidden" title="Also list di, e, del and the other connecting words">
          <input type="checkbox" checked={w.connecting} onChange={(e) => w.setConnecting(e.target.checked)} />
          Connecting words
        </label>
      </div>
      <p className={w.error ? "db-count error-text" : "db-count muted"}>
        {w.error
          ? w.error
          : w.list
            ? w.list.total === 0
              ? "No words"
              : `Showing 1–${w.words.length.toLocaleString()} of ${w.list.total.toLocaleString()}`
            : "Loading…"}
      </p>
      {w.list && (
        <button
          type="button"
          className={w.review ? "ref-word-review is-active" : "ref-word-review"}
          onClick={w.openReview}
        >
          Forms of one word
          <span className="ref-word-review-count">{open > 0 ? `${open.toLocaleString()} to confirm` : "all decided"}</span>
        </button>
      )}
    </>
  );
}

function WordsList({ w }: { w: WordsState }) {
  return (
    <ul className="db-results">
      {w.words.map((item) => {
        const forms = item.forms ?? [];
        const stated = forms.length > 0;
        const active = w.word === item.word && (!stated || w.together);
        return (
          <li key={item.word}>
            <button
              type="button"
              className={active ? "db-result is-active" : "db-result"}
              onClick={() => w.openWord(item.word, stated)}
            >
              <span className="db-result-title">
                {item.value}
                {stated && <span className="ref-word-count">{forms.length} forms</span>}
              </span>
              <span className="db-result-meta muted">
                {fmtContracts(item.contracts)} · {fmtPhrases(item.phrases)}
                {item.notes ? ` · ${item.notes} note${item.notes === 1 ? "" : "s"}` : ""}
              </span>
            </button>
            {stated && (
              <ul className="ref-word-forms">
                {forms.map((form) => (
                  <li key={form.word}>
                    <button
                      type="button"
                      className={w.word === form.word && !w.together ? "ref-word-form is-active" : "ref-word-form"}
                      onClick={() => w.openWord(form.word)}
                    >
                      <span className="ref-word-form-value">{form.value}</span>
                      <span className="ref-word-form-count">{form.contracts.toLocaleString()}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
      {w.list && w.words.length > 0 && w.words.length < w.list.total && (
        <li className="db-load-more">
          <button type="button" className="db-load-more-btn" onClick={w.loadMore}>
            Load more{" "}
            <span className="db-load-more-count">({(w.list.total - w.words.length).toLocaleString()} more)</span>
          </button>
        </li>
      )}
    </ul>
  );
}

/** The initials a statement is signed with; kept on this computer. */
function WordSigner({ w }: { w: WordsState }) {
  return (
    <>
      <label className="ref-reviewer">
        <span className="db-sort-label">Your initials, needed before stating</span>
        <input type="text" placeholder="initials" value={w.reviewer} onChange={(e) => w.setReviewer(e.target.value)} />
      </label>
      {w.actionError && <p className="error-text">{w.actionError}</p>}
    </>
  );
}

/** The worklist: forms that may be one word, on two lists. The lists propose;
 *  a person states "one word" (listed under the form picked) or "different
 *  words". Every statement is listed below with who made it, and can be undone. */
function WordFormsWorklist({ w }: { w: WordsState }) {
  const [data, setData] = useState<ReferenceWordFormsResponse | null>(null);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<Record<string, string>>({});
  const begin = useLatest();
  const reload = useCallback(() => {
    const fresh = begin();
    loadReferenceWordForms("activity")
      .then((res) => {
        if (!fresh()) return;
        setData(res);
        setError("");
      })
      .catch((e: Error) => fresh() && setError(e.message));
  }, [begin]);
  useEffect(() => reload(), [reload, w.stated]);
  const signed = w.reviewer.trim() !== "";

  const renderCandidate = (candidate: ReferenceWordCandidate, via: "spelling" | "number") => {
    const head = picked[candidate.key] ?? candidate.forms[0].word;
    const forms = candidate.forms.map((f) => f.word);
    return (
      <li key={candidate.key} className="ref-fam">
        <div className="ref-fam-terms">
          {candidate.forms.map((form) => (
            <button
              key={form.word}
              type="button"
              className={form.word === head ? "ref-fam-term is-canon" : "ref-fam-term"}
              title={form.word === head ? "The form the word will be listed under" : "List the word under this form"}
              onClick={() => setPicked((p) => ({ ...p, [candidate.key]: form.word }))}
            >
              <span className="ref-fam-value">{form.value}</span>
              <span className="ref-fam-count muted">
                {fmtContracts(form.contracts)}
                {form.first_year !== null ? ` · ${fmtYears(form.first_year, form.last_year)}` : ""}
              </span>
              {form.word === head && <span className="ref-fam-badge">listed under</span>}
            </button>
          ))}
          <p className="ref-word-see muted">
            Phrases of{" "}
            {candidate.forms.map((form, i) => (
              <span key={form.word}>
                <button type="button" className="link-like" onClick={() => w.openWord(form.word)}>
                  {form.value}
                </button>
                {i < candidate.forms.length - 1 ? ", " : ""}
              </span>
            ))}
          </p>
        </div>
        <div className="ref-fam-actions">
          <button
            type="button"
            className="pill-button is-primary"
            disabled={w.busy || !signed}
            title={signed ? undefined : "Type your initials above first"}
            onClick={() =>
              w.act((reviewer) => decideReferenceWordForms("activity", { reviewer, rel: "form_of", forms, head, via }))
            }
          >
            One word
          </button>
          <button
            type="button"
            className="pill-button"
            disabled={w.busy || !signed}
            title={signed ? "They will not be suggested again." : "Type your initials above first"}
            onClick={() =>
              w.act((reviewer) => decideReferenceWordForms("activity", { reviewer, rel: "not_a_form_of", forms, via }))
            }
          >
            Different words
          </button>
        </div>
      </li>
    );
  };

  return (
    <div className="ref-dupes">
      <p className="eyebrow">Words</p>
      <h2>Forms of one word</h2>
      <p className="muted ref-note">
        Forms that may be one word: its spellings, its singular and plural. Pick the form the word is listed under,
        then state it. Each form keeps its own counts and years.
      </p>
      <WordSigner w={w} />
      {error && <p className="error-text">{error}</p>}
      {!data ? (
        error ? (
          <p>
            <button type="button" className="link-like" onClick={reload}>
              Try again
            </button>
          </p>
        ) : (
          <p className="muted">Loading…</p>
        )
      ) : (
        <>
          <p className="ref-block-label">Possible spellings ({data.spelling.length})</p>
          {data.spelling.length === 0 ? (
            <p className="muted ref-note">All decided.</p>
          ) : (
            <ul className="ref-fam-list">{data.spelling.map((c) => renderCandidate(c, "spelling"))}</ul>
          )}
          <p className="ref-block-label">Possible singular and plural ({data.number.length})</p>
          {data.number.length === 0 ? (
            <p className="muted ref-note">All decided.</p>
          ) : (
            <ul className="ref-fam-list">{data.number.map((c) => renderCandidate(c, "number"))}</ul>
          )}
          {data.statements.length > 0 && (
            <>
              <p className="ref-block-label">Stated ({data.statements.length})</p>
              <ul className="ref-link-list">
                {data.statements.map((st) => (
                  <li key={st.link_id} className="ref-link">
                    <span className="ref-link-text">
                      <span className="ref-fam-value">{st.form.value}</span>
                      <span className="ref-link-rel">{st.rel === "form_of" ? "→" : "≠"}</span>
                      <span className="ref-fam-value">{st.head.value}</span>
                      <span className="muted ref-link-by">
                        {st.created_by}, {fmtDay(st.created_at)}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="link-like"
                      disabled={w.busy}
                      onClick={() => w.act((reviewer) => revokeReferenceWordLink(st.link_id, { reviewer }))}
                    >
                      Undo
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** A word's notes: what it means, in a person's words, with a reference. A
 *  note is withdrawn, never rewritten. */
function WordNotes({ w, detail }: { w: WordsState; detail: ReferenceWordResponse }) {
  const [meaning, setMeaning] = useState("");
  const [reference, setReference] = useState("");
  useEffect(() => {
    setMeaning("");
    setReference("");
  }, [detail.word]);
  const signed = w.reviewer.trim() !== "";
  const save = async () => {
    const saved = await w.act((reviewer) =>
      addReferenceWordNote("activity", { reviewer, form: detail.word, meaning, reference }),
    );
    if (saved) {
      setMeaning("");
      setReference("");
    }
  };
  return (
    <div className="ref-term-block">
      <p className="ref-block-label">
        What this word means{detail.notes.length ? ` (${detail.notes.length})` : ""}
      </p>
      {detail.notes.map((note) => (
        <div key={note.note_id} className="ref-word-note">
          <p className="ref-word-note-text">{note.meaning}</p>
          <p className="muted ref-word-note-by">
            {note.reference ? `${note.reference} · ` : ""}
            {note.created_by}, {fmtDay(note.created_at)}
            {note.form !== detail.word ? ` · written at ${note.form}` : ""}{" "}
            <button
              type="button"
              className="link-like"
              disabled={w.busy || !signed}
              title={signed ? undefined : "Type your initials first"}
              onClick={() => w.act((reviewer) => revokeReferenceWordNote(note.note_id, { reviewer }))}
            >
              Withdraw
            </button>
          </p>
        </div>
      ))}
      <div className="ref-word-note-form">
        <textarea
          rows={2}
          placeholder="This word means…"
          value={meaning}
          maxLength={2000}
          onChange={(e) => setMeaning(e.target.value)}
        />
        <div className="ref-word-note-row">
          <label>
            <span className="db-sort-label">Reference</span>
            <input
              type="text"
              placeholder="Edler 1934, p. 271"
              value={reference}
              maxLength={200}
              onChange={(e) => setReference(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="pill-button is-primary"
            disabled={w.busy || !signed || !meaning.trim()}
            title={signed ? undefined : "Type your initials first"}
            onClick={save}
          >
            Save note
          </button>
        </div>
      </div>
    </div>
  );
}

/** The forms a person has stated to be one word, each with its own numbers,
 *  who stated it and Undo; and a way to state one by hand. */
function WordForms({ w, detail }: { w: WordsState; detail: ReferenceWordResponse }) {
  const [other, setOther] = useState("");
  useEffect(() => setOther(""), [detail.word]);
  const signed = w.reviewer.trim() !== "";
  const own = detail.forms.find((f) => f.word === detail.word);
  const pointsElsewhere = Boolean(own?.statement);
  const state = async () => {
    const head = other.trim().toLowerCase();
    const saved = await w.act((reviewer) =>
      decideReferenceWordForms("activity", { reviewer, rel: "form_of", forms: [detail.word, head], head, via: null }),
    );
    if (saved) setOther("");
  };
  return (
    <div className="ref-term-block">
      <p className="ref-block-label">
        Forms of one word{detail.forms.length ? ` (${detail.forms.length})` : ""}
      </p>
      {detail.forms.length > 0 && detail.forms_together && (
        <table className="ref-word-table">
          <thead>
            <tr>
              <th>Form</th>
              <th className="is-num">Contracts</th>
              <th className="is-num">Phrases</th>
              <th>Years</th>
              <th>Stated</th>
            </tr>
          </thead>
          <tbody>
            {detail.forms.map((form) => (
              <tr key={form.word} className={form.word === detail.word && !detail.together ? "is-open" : undefined}>
                <td>
                  <button type="button" className="link-like" onClick={() => w.openWord(form.word)}>
                    {form.value}
                  </button>
                </td>
                <td className="is-num">{form.contracts.toLocaleString()}</td>
                <td className="is-num">{form.phrases.toLocaleString()}</td>
                <td>{fmtYears(form.first_year, form.last_year)}</td>
                <td>
                  {form.statement ? (
                    <>
                      <span className="muted">
                        a form of {form.statement.head} · {form.statement.created_by}, {fmtDay(form.statement.created_at)}
                        {form.statement.via ? ` · ${VIA_LABEL[form.statement.via]}` : ""}
                      </span>{" "}
                      <button
                        type="button"
                        className="link-like"
                        disabled={w.busy || !signed}
                        title={signed ? undefined : "Type your initials first"}
                        onClick={() =>
                          w.act((reviewer) => revokeReferenceWordLink(form.statement!.link_id, { reviewer }))
                        }
                      >
                        Undo
                      </button>
                    </>
                  ) : (
                    <span className="muted">the word is listed under this form</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className={detail.together ? "is-open" : undefined}>
              <td>
                <button type="button" className="link-like" onClick={() => w.openWord(detail.word, true)}>
                  Together
                </button>
              </td>
              <td className="is-num">{detail.forms_together.contracts.toLocaleString()}</td>
              <td className="is-num">{detail.forms_together.phrases.toLocaleString()}</td>
              <td>{fmtYears(detail.forms_together.first_year, detail.forms_together.last_year)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      )}
      {detail.different.map((d) => (
        <p key={d.link_id} className="ref-word-different">
          <span className="ref-fam-value">{detail.value}</span>
          <span className="ref-link-rel">≠</span>
          <button type="button" className="link-like" onClick={() => w.openWord(d.other)}>
            {d.other}
          </button>
          <span className="muted ref-link-by">
            different words · {d.created_by}, {fmtDay(d.created_at)}
          </span>{" "}
          <button
            type="button"
            className="link-like"
            disabled={w.busy || !signed}
            title={signed ? undefined : "Type your initials first"}
            onClick={() => w.act((reviewer) => revokeReferenceWordLink(d.link_id, { reviewer }))}
          >
            Undo
          </button>
        </p>
      ))}
      {!pointsElsewhere && (
        <div className="ref-word-hand">
          <label>
            <span className="db-sort-label">“{detail.value}” is a form of</span>
            <input
              type="text"
              placeholder="another form in the list"
              value={other}
              onChange={(e) => setOther(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && signed && other.trim()) void state();
              }}
            />
          </label>
          <button
            type="button"
            className="pill-button"
            disabled={w.busy || !signed || !other.trim()}
            title={signed ? undefined : "Type your initials first"}
            onClick={state}
          >
            State
          </button>
        </div>
      )}
    </div>
  );
}

/** The right-hand side in Words: the overview, the worklist, or one word. */
/** The landing of the economic activities: what is there, in counts, and the
 *  ways in. Shown while no phrase is open. */
function ActivityOverview({
  showWords,
  showTags,
  openWord,
  searchWords,
  openTags,
  openAnalysis,
}: {
  showWords: boolean;
  showTags: boolean;
  openWord: (word: string) => void;
  searchWords: (q: string) => void;
  openTags: () => void;
  openAnalysis: () => void;
}) {
  const [data, setData] = useState<ReferenceActivityOverview | null>(null);
  const [failed, setFailed] = useState(false);
  const [lookup, setLookup] = useState("");
  useEffect(() => {
    let live = true;
    loadReferenceOverview("activity")
      .then((d) => live && setData(d))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  if (!data) {
    return (
      <div className="ref-overview">
        <p className="eyebrow">Reference</p>
        <h2>Economic activities</h2>
        <p className="muted">{failed ? "The overview did not load." : "Loading…"}</p>
      </div>
    );
  }
  const { contracts, phrases, words, opening, tags } = data;
  const share = (part: number, whole: number) => (whole > 0 ? `${(part / whole) * 100}%` : "0%");
  return (
    <div className="ref-overview ref-activity">
      <p className="eyebrow">Reference</p>
      <h2>Economic activities</h2>
      <p className="ref-activity-lead">
        The business of each partnership, in the words of its act. {fmtContracts(contracts.with_phrase)} state one, in{" "}
        {phrases.in_use.toLocaleString()} different phrases: {phrases.single_contract.toLocaleString()} phrases stand on
        a single contract, and the {phrases.half.toLocaleString()} most used cover half of the contracts.{" "}
        {fmtContracts(contracts.no_activity)} record no business
        {contracts.missing_entry > 0
          ? `, and ${contracts.missing_entry.toLocaleString()} point to an entry missing from the list`
          : ""}
        .
      </p>

      <div className="ref-ways">
        {showWords && (
          <form
            className="ref-way"
            onSubmit={(e) => {
              e.preventDefault();
              const typed = lookup.trim();
              if (!typed) return;
              // a word of the phrases opens its own page; anything else is searched for in the list of words
              loadReferenceWord("activity", typed)
                .then((found) => openWord(found.word))
                .catch(() => searchWords(typed));
            }}
          >
            <p className="ref-way-title">Look up a word</p>
            <p className="muted ref-way-text">
              {words.listed.toLocaleString()} words, each with its contracts, its years and the words it stands beside.
            </p>
            <span className="ref-way-row">
              <input
                type="search"
                placeholder="such as seta"
                value={lookup}
                onChange={(e) => setLookup(e.target.value)}
              />
              <button type="submit" className="pill-button" disabled={!lookup.trim()}>
                Look up
              </button>
            </span>
          </form>
        )}
        {showTags && tags && (
          <div className="ref-way">
            <p className="ref-way-title">Browse the groups</p>
            <p className="muted ref-way-text">
              {tags.tags === 0
                ? "A group is a named line of business that people give to whole phrases. None has been made yet."
                : `${tags.tags.toLocaleString()} group${tags.tags === 1 ? "" : "s"}, on ${tags.contracts_tagged.toLocaleString()} of the ${contracts.with_phrase.toLocaleString()} contracts with a phrase.`}
            </p>
            <span className="ref-way-row">
              <button type="button" className="pill-button" onClick={openTags}>
                {tags.tags === 0 ? "Open Tags" : "See the groups"}
              </button>
              {tags.undecided > 0 && (
                <span className="muted" title={UNDECIDED_MEANS}>
                  {tags.undecided.toLocaleString()} undecided
                </span>
              )}
              {tags.to_look_at > 0 && (
                <span className="muted" title={TO_LOOK_AT_MEANS}>
                  {tags.to_look_at.toLocaleString()} to look at
                </span>
              )}
            </span>
          </div>
        )}
        <div className="ref-way">
          <p className="ref-way-title">Compare across places and periods</p>
          <p className="muted ref-way-text">
            Count the contracts by place, by period and by activity, and open the contracts behind each figure.
          </p>
          <span className="ref-way-row">
            <button type="button" className="pill-button" onClick={openAnalysis}>
              Open Analysis
            </button>
          </span>
        </div>
      </div>

      {words.top.length > 0 && (
        <div className="ref-term-block">
          <p className="ref-block-label">Words used most</p>
          <p className="muted ref-note ref-words-note">
            By contracts. Connecting words and the opening <em>negozio</em> and <em>esercizio</em> are left out.
          </p>
          <UsageBars
            top={words.top.map((t) => ({ value: t.value, count: t.count }))}
            onPick={(value) => {
              const line = words.top.find((t) => t.value === value);
              if (line && showWords) openWord(line.word);
            }}
          />
        </div>
      )}

      {opening.periods.length > 0 && (
        <div className="ref-term-block">
          <p className="ref-block-label">The opening word, by period</p>
          <p className="muted ref-note ref-words-note">
            The first word of each contract’s phrase, by the year of registration, in spans of {opening.span} years.
          </p>
          <p className="ref-opening-legend">
            <span className="ref-opening-key is-negozio" /> negozio
            <span className="ref-opening-key is-esercizio" /> esercizio
            <span className="ref-opening-key is-other" /> another word
          </p>
          <div className="ref-opening">
            {opening.periods.map((p) => (
              <div
                key={p.from}
                className="ref-opening-row"
                title={`${p.from}–${p.to}: ${fmtContracts(p.contracts)}; ${p.negozio.toLocaleString()} open with negozio, ${p.esercizio.toLocaleString()} with esercizio`}
              >
                <span className="ref-opening-label">{p.from}</span>
                <span className="ref-opening-track">
                  <span className="ref-opening-part is-negozio" style={{ width: share(p.negozio, p.contracts) }} />
                  <span className="ref-opening-part is-esercizio" style={{ width: share(p.esercizio, p.contracts) }} />
                </span>
                <span className="ref-bar-count">{p.contracts.toLocaleString()}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Where a word stands as a headword in a printed work: one quiet line of
 *  references, each opening the page of the scan. */
function InPrint({ pointers }: { pointers: ReferenceWordResponse["in_print"] }) {
  if (pointers.length === 0) return null;
  return (
    <div className="ref-term-block">
      <p className="ref-block-label">In print</p>
      <p className="ref-print">
        {pointers.map((p, i) => {
          // a work printed without page numbers is cited by its headword
          const label = p.page ? `${p.cite}, p. ${p.page}` : `${p.cite}, ${p.headword ?? ""}`;
          const full = [p.author, p.title, p.year].filter(Boolean).join(", ") + (p.headword ? ` · ${p.headword}` : "");
          return (
            <span key={`${p.work}-${p.page}-${i}`} className="ref-print-item">
              {p.url ? (
                <a href={p.url} target="_blank" rel="noopener noreferrer" title={full}>
                  {label}
                </a>
              ) : (
                <span title={full}>{label}</span>
              )}
            </span>
          );
        })}
      </p>
    </div>
  );
}

function WordsPane({ w, openPhrase }: { w: WordsState; openPhrase: (id: number) => void }) {
  const [allPhrases, setAllPhrases] = useState(false);
  useEffect(() => setAllPhrases(false), [w.word, w.together]);
  const { list, detail } = w;

  if (w.review) return <WordFormsWorklist w={w} />;

  if (!w.word) {
    const open = list ? list.to_confirm.spelling + list.to_confirm.number : 0;
    return (
      <div className="ref-overview">
        <p className="eyebrow">Economic activities</p>
        <h2>Words in the phrases</h2>
        {list && (
          <>
            <p className="muted ref-note ref-words-note">
              The {list.phrases_total.toLocaleString()} phrases in use on {fmtContracts(list.contracts_total)}, read
              word by word: {list.forms_total.toLocaleString()} word forms,{" "}
              {list.single_phrase_total.toLocaleString()} of them in a single phrase. A form is listed as written, so
              each spelling and each plural has a line of its own until someone states that they are one word. A
              contract counts once under every word of its phrase.
            </p>
            <p className="muted ref-note ref-words-note">
              {list.connecting_words.length} connecting words are listed when Connecting words is ticked:{" "}
              <span className="ref-words-connecting">{list.connecting_words.join(", ")}</span>.
            </p>
            <p className="muted ref-note">
              {list.stated_words.toLocaleString()} word{list.stated_words === 1 ? " has" : "s have"} several forms
              stated, and {list.notes_total.toLocaleString()} note{list.notes_total === 1 ? " is" : "s are"} written.{" "}
              <button type="button" className="link-like" onClick={w.openReview}>
                {open > 0
                  ? `Forms to confirm: ${list.to_confirm.spelling} possible spellings, ${list.to_confirm.number} possible singular and plural →`
                  : "Forms of one word →"}
              </button>
            </p>
            <p className="ref-block-label">Most used words, by contracts</p>
            {list.top.length > 0 ? (
              <UsageBars
                top={list.top.map((t) => ({ value: t.value, count: t.count }))}
                onPick={(value) => {
                  const line = list.top.find((t) => t.value === value);
                  if (line) w.openWord(line.word, w.words.some((x) => x.word === line.word && (x.forms ?? []).length > 0));
                }}
              />
            ) : (
              <p className="muted">No words to chart.</p>
            )}
          </>
        )}
      </div>
    );
  }

  if (w.notFound) {
    return (
      <div className="ref-term">
        <p className="eyebrow">Word</p>
        <h2>In no phrase in use</h2>
        <p className="muted ref-note">No phrase in use contains “{w.word}” as a word.</p>
        <button type="button" className="link-like" onClick={w.showAll}>
          Show all words
        </button>
      </div>
    );
  }

  const phrases = detail ? (allPhrases ? detail.phrase_list : detail.phrase_list.slice(0, PHRASES_SHOWN)) : [];
  const headValue = detail?.forms.find((f) => f.word === detail.head)?.value ?? detail?.head ?? "";
  return (
    <div className="ref-term">
      <div className="page-head">
        <div>
          <p className="eyebrow">{detail?.together ? "Word · its forms together" : "Word · as written"}</p>
          <h2 className="ref-term-value">{detail ? (detail.together ? headValue : detail.value) : w.word}</h2>
        </div>
        <CopyLinkButton path={wordsPath({ word: w.word, together: w.together })} title="Copy a link to this word" />
      </div>
      {detail && <p className="muted ref-term-meta">{wordSentence(detail.shown)}</p>}
      {detail && detail.forms.length > 0 && (
        <div className="db-tabs ref-word-switch">
          <button
            type="button"
            className={detail.together ? "db-tab" : "db-tab is-active"}
            onClick={() => w.openWord(detail.word)}
          >
            {detail.value} alone
          </button>
          <button
            type="button"
            className={detail.together ? "db-tab is-active" : "db-tab"}
            onClick={() => w.openWord(detail.word, true)}
          >
            All {detail.forms.length} forms together
          </button>
        </div>
      )}

      {detail && detail.by_decade.length > 0 && (
        <div className="ref-term-block">
          <p className="ref-block-label">Contracts by decade</p>
          <DecadeBars data={detail.by_decade} />
        </div>
      )}

      {detail && detail.beside.length > 0 && (
        <div className="ref-term-block">
          <p className="ref-block-label">Stands beside</p>
          <p className="muted ref-note ref-words-note">
            The words that share a phrase with {detail.together ? "these forms" : "it"}, by contracts
            {detail.beside_total > detail.beside.length
              ? `: the first ${detail.beside.length} of ${detail.beside_total.toLocaleString()}`
              : ""}
            . Connecting words and an opening <em>negozio</em> or <em>esercizio</em> are left out.
          </p>
          <UsageBars
            top={detail.beside.map((b) => ({ value: b.value, count: b.contracts }))}
            onPick={(value) => {
              const other = detail.beside.find((b) => b.value === value);
              if (other) w.openWord(other.word);
            }}
          />
        </div>
      )}

      {detail && (
        <>
          <WordSigner w={w} />
          <WordForms w={w} detail={detail} />
          <WordNotes w={w} detail={detail} />
          <InPrint pointers={detail.in_print} />
        </>
      )}

      <div className="ref-term-block">
        <p className="ref-block-label">
          {detail?.together ? "Phrases with any of these forms" : "Phrases with this word"}
          {detail ? ` (${detail.shown.phrases.toLocaleString()})` : ""}
        </p>
        {detail ? (
          <ul className="ref-records">
            {phrases.map((p) => (
              <li key={p.id}>
                <button type="button" className="db-result" onClick={() => openPhrase(p.id)}>
                  <span className="db-result-title">
                    <MarkedPhrase text={p.value} words={detail.matched} />
                  </span>
                  <span className="db-result-meta muted">{fmtContracts(p.count)}</span>
                </button>
              </li>
            ))}
            {detail.phrase_list.length > phrases.length && (
              <li className="db-load-more">
                <button type="button" className="db-load-more-btn" onClick={() => setAllPhrases(true)}>
                  Show all{" "}
                  <span className="db-load-more-count">
                    ({(detail.phrase_list.length - phrases.length).toLocaleString()} more)
                  </span>
                </button>
              </li>
            )}
          </ul>
        ) : (
          <p className="muted">
            {w.detailFailed ? (
              <>
                The phrases for this word did not load.{" "}
                <button type="button" className="link-like" onClick={w.retryDetail}>
                  Try again
                </button>
              </>
            ) : (
              "Loading…"
            )}
          </p>
        )}
      </div>
    </div>
  );
}

export default function Reference() {
  const navigate = useNavigate();
  const location = useLocation();
  const params = useParams<{ kind?: string; termId?: string }>();
  const [searchParams] = useSearchParams();
  const kindParam = params.kind;
  const unknownKind = kindParam !== undefined && !KINDS.includes(kindParam as ReferenceKind);
  const kind: ReferenceKind = unknownKind || kindParam === undefined ? "place" : (kindParam as ReferenceKind);
  const termParam = unknownKind ? null : (params.termId ?? null);
  const termId = termParam !== null && /^\d+$/.test(termParam) ? Number(termParam) : null;
  const view = searchParams.get("view");
  const wordsOffered = !isToolHidden(WORDS_FLAG);
  const tagsOffered = !isToolHidden(TAGS_FLAG);
  const overviewOffered = !isToolHidden(OVERVIEW_FLAG);
  const mode: "browse" | "dupes" | "map" | "words" | "tags" =
    view === "duplicates"
      ? "dupes"
      : view === "map" && kind === "place"
        ? "map"
        : view === "words" && kind === "activity" && wordsOffered && !unknownKind
          ? "words"
          : view === "tags" && kind === "activity" && tagsOffered && !unknownKind
            ? "tags"
            : "browse";
  const words = useReferenceWords(mode === "words");
  const tags = useReferenceTags(mode === "tags");
  const sort = searchParams.get("sort") === "name" ? "name" : "usage";
  const orphansOnly = searchParams.get("unused") === "1";
  const urlQ = searchParams.get("q") ?? "";
  // The search box keeps its own value (no cursor jumps) and is copied to ?q=.
  const [search, setSearch] = useState(urlQ);
  const writtenQ = useRef(urlQ);
  useEffect(() => {
    if (urlQ !== writtenQ.current) {
      writtenQ.current = urlQ; // Back/Forward or a link changed it
      setSearch(urlQ);
    }
  }, [urlQ]);
  const [rawList, setList] = useState<ReferenceListResponse | null>(null);
  const [rawTerms, setTerms] = useState<ReferenceTerm[]>([]);
  // The rail shows only the open vocabulary's list: after Back across vocabularies
  // the previous one's list never stands in for it while the new one loads.
  const list = rawList?.kind === kind ? rawList : null;
  const terms = list ? rawTerms : [];
  // The page's current place, for the search timer and the Browse tab.
  const live = useRef({
    mode: "browse" as "browse" | "dupes" | "map" | "words" | "tags",
    termId: null as number | null,
  });
  const lastBrowse = useRef<{ kind: ReferenceKind; path: string } | null>(null);
  const [detail, setDetail] = useState<ReferenceRecordsResponse | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [detailFailed, setDetailFailed] = useState(false);
  const [detailRetry, setDetailRetry] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const beginList = useLatest();
  const beginDetail = useLatest();
  const [error, setError] = useState("");
  const debounce = useRef<number | undefined>(undefined);

  const vocab = useMemo(() => VOCABS.find((v) => v.kind === kind)!, [kind]);

  const runList = useCallback(
    (k: ReferenceKind, q: string, s: string, orphans: boolean, offset: number) => {
      const fresh = beginList();
      loadReference(k, { q, sort: s, orphansOnly: orphans, offset })
        .then((res) => {
          if (!fresh()) return; // a stale places page must not append under Titles
          setList(res);
          setTerms((prev) => (offset > 0 ? [...prev, ...res.terms] : res.terms));
          setError("");
        })
        .catch((err: Error) => fresh() && setError(err.message));
    },
    [beginList],
  );

  useEffect(() => {
    window.clearTimeout(debounce.current);
    debounce.current = window.setTimeout(() => {
      runList(kind, search, sort, orphansOnly, 0);
      // Words and Tags keep their own searches; this one is written once Browse is back.
      if (search !== writtenQ.current && live.current.mode !== "words" && live.current.mode !== "tags") {
        // Where the page is now (a click may have moved it since the typing began).
        const { mode: nowMode, termId: nowTerm } = live.current;
        writtenQ.current = search;
        navigate(
          referencePath(kind, nowMode === "browse" ? nowTerm : null, {
            q: search, sort, unused: orphansOnly, view: nowMode === "dupes" ? "duplicates" : nowMode === "map" ? "map" : undefined,
          }),
          { replace: true },
        );
      }
    }, 200);
    return () => window.clearTimeout(debounce.current);
    // the address is written from live.current; mode and termId must not re-run the list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, search, sort, orphansOnly, runList]);

  useEffect(() => {
    setLoadingMore(false); // a term switch abandons any in-flight "Load more"
    setMoreFailed(false);
    setDetailFailed(false);
    setNotFound(false);
    if (termId === null) {
      beginDetail();
      setDetail(null);
      if (termParam !== null) setNotFound(true); // "/reference/place/abc"
      return;
    }
    setDetail(null); // never render term A's numbers under term B's heading
    const fresh = beginDetail();
    loadReferenceRecords(kind, termId)
      .then((d) => fresh() && setDetail(d))
      .catch((err: Error & { status?: number }) => {
        if (!fresh()) return;
        setDetail(null);
        if (err.status === 404) setNotFound(true);
        else setDetailFailed(true);
      });
  }, [kind, termId, termParam, beginDetail, detailRetry]);

  const loadMoreRecords = () => {
    if (termId === null || !detail) return;
    const fresh = beginDetail(); // a term switch (the effect above) invalidates this append
    setLoadingMore(true);
    setMoreFailed(false);
    loadReferenceRecords(kind, termId, detail.records.length)
      .then((more) => {
        if (!fresh()) return;
        setDetail((prev) => {
          if (!prev) return prev;
          const seen = new Set(prev.records.map((r) => r.row_id));
          return {
            ...prev,
            record_total: more.record_total,
            records: [...prev.records, ...more.records.filter((r) => !seen.has(r.row_id))],
          };
        });
      })
      .catch(() => fresh() && setMoreFailed(true))
      .finally(() => fresh() && setLoadingMore(false));
  };

  // The open term's text: the server's (a link has no rail row), the rail's meanwhile.
  const termValue = detail?.value ?? terms.find((t) => t.id === termId)?.value ?? "";
  const filters = { q: search, sort, unused: orphansOnly };
  live.current = { mode, termId };
  if (mode === "browse" && !unknownKind) lastBrowse.current = { kind, path: location.pathname + location.search };
  const openTerm = (id: number) => {
    if (id !== termId) navigate(referencePath(kind, id, filters));
  };
  const switchKind = (k: ReferenceKind) => {
    if (k === kind && !unknownKind) return;
    // a new vocabulary starts with an empty search; the sort is kept; map is place-only
    window.clearTimeout(debounce.current);
    writtenQ.current = "";
    setSearch("");
    navigate(
      referencePath(k, null, {
        sort, view: mode === "dupes" ? "duplicates" : mode === "map" && k === "place" ? "map" : undefined,
      }),
    );
  };
  const setMode = (m: "browse" | "dupes" | "map" | "words" | "tags") => {
    if (m === mode) return;
    if (m === "words") {
      navigate(wordsPath({ sort }));
      return;
    }
    if (m === "tags") {
      navigate(tagsPath());
      return;
    }
    if (m === "browse") {
      // back to the list as it was: its search, sort, filter and open term
      const back = lastBrowse.current;
      navigate(back && back.kind === kind ? back.path : referencePath(kind, null, filters));
      return;
    }
    navigate(referencePath(m === "map" ? "place" : kind, null, { view: m === "map" ? "map" : "duplicates" }));
  };
  const setSort = (value: string) =>
    navigate(referencePath(kind, termId, { ...filters, sort: value }), { replace: true });
  const setOrphansOnly = (value: boolean) =>
    navigate(referencePath(kind, termId, { ...filters, unused: value }), { replace: true });

  return (
    <div className="db-browser">
      <aside className="db-rail">
        <div className="db-rail-head">
          <p className="eyebrow">Reference</p>
          <div className="db-tabs ref-tabs">
            {VOCABS.map((v) => (
              <button
                key={v.kind}
                type="button"
                className={v.kind === kind ? "db-tab is-active" : "db-tab"}
                onClick={() => switchKind(v.kind)}
              >
                {v.label}
              </button>
            ))}
          </div>

          <div className="db-tabs ref-mode">
            <button
              type="button"
              className={mode === "browse" ? "db-tab is-active" : "db-tab"}
              onClick={() => setMode("browse")}
            >
              Browse
            </button>
            <button
              type="button"
              className={mode === "dupes" ? "db-tab is-active" : "db-tab"}
              onClick={() => setMode("dupes")}
            >
              Review duplicates
            </button>
            {kind === "place" && (
              <button
                type="button"
                className={mode === "map" ? "db-tab is-active" : "db-tab"}
                onClick={() => setMode("map")}
              >
                Map
              </button>
            )}
            {kind === "activity" && wordsOffered && (
              <button
                type="button"
                className={mode === "words" ? "db-tab is-active" : "db-tab"}
                onClick={() => setMode("words")}
              >
                Words
              </button>
            )}
            {kind === "activity" && tagsOffered && (
              <button
                type="button"
                className={mode === "tags" ? "db-tab is-active" : "db-tab"}
                onClick={() => setMode("tags")}
              >
                Tags
              </button>
            )}
          </div>

          {mode === "words" && <WordsControls w={words} />}

          {mode === "browse" && (
          <input
            className="db-search"
            type="search"
            placeholder={`Search ${vocab.label.toLowerCase()}…`}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          )}

          {mode === "browse" && (
          <>
          <div className="ref-quick">
            {vocab.quick.map((term) => (
              <button
                key={term}
                type="button"
                className={search === term ? "ref-chip is-active" : "ref-chip"}
                onClick={() => setSearch(search === term ? "" : term)}
                title={`Show terms whose text contains “${term}”`}
              >
                {term}
              </button>
            ))}
          </div>

          <div className="db-controls">
            <label className="db-sort">
              <span className="db-sort-label">Sort</span>
              <select value={sort} onChange={(event) => setSort(event.target.value)}>
                <option value="usage">Most used</option>
                <option value="name">A–Z</option>
              </select>
            </label>
            <label
              className="db-show-hidden"
              title="Show only terms not linked to any contract"
            >
              <input type="checkbox" checked={orphansOnly} onChange={(e) => setOrphansOnly(e.target.checked)} />
              Unused only
            </label>
          </div>

          <p className={error ? "db-count error-text" : "db-count muted"}>
            {error
              ? error
              : list
                ? list.total === 0
                  ? "No terms"
                  : `Showing 1–${terms.length.toLocaleString()} of ${list.total.toLocaleString()}`
                : "Loading…"}
          </p>
          {orphansOnly && (
            <p className="ref-unused-note muted">
              Unused terms are not linked to any contract, but may still appear in a narrative; open one to see.
            </p>
          )}
          </>
          )}
        </div>

        {mode === "browse" && (
        <ul className="db-results">
          {terms.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                className={termId === t.id ? "db-result is-active" : "db-result"}
                onClick={() => openTerm(t.id)}
              >
                <span className="db-result-title">{t.value}</span>
                <span className="db-result-meta muted" title={vocab.hint || undefined}>
                  {usageLabel(t.count)}
                </span>
              </button>
            </li>
          ))}
          {list && terms.length > 0 && terms.length < list.total && (
            <li className="db-load-more">
              <button
                type="button"
                className="db-load-more-btn"
                onClick={() => runList(kind, search, sort, orphansOnly, terms.length)}
              >
                Load more <span className="db-load-more-count">({(list.total - terms.length).toLocaleString()} more)</span>
              </button>
            </li>
          )}
        </ul>
        )}
        {mode === "words" && <WordsList w={words} />}
        {mode === "tags" && <TagsRail t={tags} />}
      </aside>

      <section className="db-detail">
        {mode === "map" ? (
          <PlaceMap onPick={(p) => navigate(referencePath("place", p.id))} />
        ) : mode === "words" ? (
          <WordsPane w={words} openPhrase={(id) => navigate(referencePath("activity", id))} />
        ) : mode === "tags" ? (
          <TagsPane t={tags} openPhrase={(id) => navigate(referencePath("activity", id))} />
        ) : mode === "dupes" ? (
          <DuplicatesView kind={kind} label={vocab.label} />
        ) : unknownKind ? (
          <div className="ref-term">
            <p className="eyebrow">Reference</p>
            <h2>Not a list on this site</h2>
            <p className="muted ref-note">“{kindParam}” is not one of the lists.</p>
          </div>
        ) : notFound ? (
          <div className="ref-term">
            <p className="eyebrow">{vocab.singular}</p>
            <h2>Not in the list</h2>
            <p className="muted ref-note">The list may have changed since this link was made.</p>
            <button type="button" className="link-like" onClick={() => navigate(referencePath(kind, null))}>
              Show all {vocab.label.toLowerCase()}
            </button>
          </div>
        ) : termId === null && kind === "activity" && overviewOffered ? (
          <ActivityOverview
            showWords={wordsOffered}
            showTags={tagsOffered}
            openWord={(word) => navigate(wordsPath({ word }))}
            searchWords={(q) => navigate(wordsPath({ q }))}
            openTags={() => navigate(tagsPath())}
            openAnalysis={() => navigate("/analysis")}
          />
        ) : termId === null ? (
          <div className="ref-overview">
            <p className="eyebrow">Most-referenced</p>
            <h2>{vocab.label} by usage</h2>
            <p className="muted ref-note">
              How many contracts record each term.{vocab.hint ? ` ${vocab.hint}` : ""}
            </p>
            {list && list.top.length > 0 ? (
              <UsageBars top={list.top} onPick={(value) => setSearch(value)} />
            ) : list ? (
              <p className="muted">No usage to chart.</p>
            ) : null}
          </div>
        ) : (
          <div className="ref-term">
            <div className="page-head">
              <div>
                <p className="eyebrow">{vocab.singular} · as recorded</p>
                <h2 className="ref-term-value">{termValue || "\u00a0"}</h2>
              </div>
              <CopyLinkButton path={referencePath(kind, termId)} title={`Copy a link to this ${vocab.noun}`} />
            </div>
            {detail && <p className="muted ref-term-meta">{usageSentence(kind, detail)}</p>}
            {detail && (
              <p className="muted ref-narrative-line">
                {detail.narrative_mentions > 0 ? (
                  <>
                    “{termValue}” occurs in the narratives of{" "}
                    {[
                      detail.narrative_contracts > 0 ? fmtContracts(detail.narrative_contracts) : "",
                      detail.narrative_sub_contracts > 0
                        ? `${detail.narrative_sub_contracts.toLocaleString()} later act${
                            detail.narrative_sub_contracts === 1 ? "" : "s"
                          }`
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" and ")}
                    . The count is a plain text match and can include longer words that contain it.{" "}
                    <button
                      type="button"
                      className="link-like"
                      onClick={() => navigate(`/explore?q=${encodeURIComponent(termValue)}`)}
                    >
                      view in corpus search →
                    </button>
                  </>
                ) : (
                  `“${termValue}” does not occur in any narrative.`
                )}
              </p>
            )}

            {kind === "activity" && termId !== null && detail && (tagsOffered || wordsOffered) && (
              <ReferencePhraseAbout
                termId={termId}
                showTags={tagsOffered}
                showWords={wordsOffered}
                onOpenTag={(id) => navigate(tagsPath({ tag: id }))}
                onOpenWord={(word) => navigate(wordsPath({ word }))}
                onOpenPhrase={(id) => navigate(referencePath("activity", id, filters))}
              />
            )}

            {detail?.resolution && (
              <div className="ref-resolution">
                <p className="ref-block-label">
                  Resolved <span className="ref-fam-llm-tag">by the computer</span>
                </p>
                <p className="ref-resolution-main">
                  {detail.resolution.modern_name}
                  <span className="ref-resolution-type">
                    {detail.resolution.feature_type}
                    {detail.resolution.country ? ` · ${detail.resolution.country}` : ""}
                  </span>
                  <span className="ref-fam-conf">
                    {Math.round(detail.resolution.confidence * 100)}% sure
                  </span>
                </p>
                {detail.resolution.note && (
                  <p className="muted ref-resolution-note">{detail.resolution.note}</p>
                )}
                {typeof detail.resolution.lat === "number" && typeof detail.resolution.lon === "number" && (
                  <p className="muted ref-resolution-coords">
                    Coordinates {detail.resolution.lat.toFixed(3)}, {detail.resolution.lon.toFixed(3)}
                    {detail.resolution.geo_source === "country-centroid" ? " (approx.)" : ""}{" "}
                    <a
                      className="link-like"
                      href={`https://www.openstreetmap.org/?mlat=${detail.resolution.lat}&mlon=${detail.resolution.lon}#map=8/${detail.resolution.lat}/${detail.resolution.lon}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      map →
                    </a>
                  </p>
                )}
                <p className="muted ref-resolution-foot">
                  Based on the spelling as written.
                </p>
              </div>
            )}

            {detail && detail.by_decade.length > 0 && (
              <div className="ref-term-block">
                <p className="ref-block-label">Attested by decade</p>
                <DecadeBars data={detail.by_decade} />
              </div>
            )}

            <div className="ref-term-block">
              <p className="ref-block-label">
                Contracts recording this {vocab.noun}{detail ? ` (${detail.record_total.toLocaleString()})` : ""}
              </p>
              {detail && detail.records.length > 0 ? (
                <ul className="ref-records">
                  {detail.records.map((r) => (
                    <li key={r.row_id}>
                      <button
                        type="button"
                        className="db-result"
                        onClick={() => navigate(`/database/contract/${r.id}`)}
                      >
                        <span className="db-result-title">{r.title}</span>
                        <span className="db-result-meta muted">{r.meta || `#${r.id}`}</span>
                      </button>
                    </li>
                  ))}
                  {detail.record_total > detail.records.length && (
                    <li className="db-load-more">
                      <p className="muted ref-records-count">
                        Showing {detail.records.length.toLocaleString()} of {detail.record_total.toLocaleString()}.
                        {moreFailed ? " The next contracts did not load." : ""}
                      </p>
                      <button
                        type="button"
                        className="db-load-more-btn"
                        disabled={loadingMore}
                        onClick={loadMoreRecords}
                      >
                        Load more{" "}
                        <span className="db-load-more-count">
                          ({(detail.record_total - detail.records.length).toLocaleString()} more)
                        </span>
                      </button>
                    </li>
                  )}
                </ul>
              ) : (
                <p className="muted">
                  {detail ? (
                    "None."
                  ) : detailFailed ? (
                    <>
                      The contracts for this term did not load.{" "}
                      <button type="button" className="link-like" onClick={() => setDetailRetry((n) => n + 1)}>
                        Try again
                      </button>
                    </>
                  ) : (
                    "Loading…"
                  )}
                </p>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
