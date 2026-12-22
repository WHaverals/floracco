export type ReviewSummary = {
  qa_packet_path: string;
  decisions_path: string;
  total_cases: number;
  reviewed_cases: number;
  buckets: string[];
  registers: string[];
};

export type CasePreview = {
  review_id: string;
  source_entry_id: string;
  source_entry_key: string;
  register_id: string;
  recommended_review_bucket: string;
  word_registration_date: string;
  word_folio_range: string;
  suggested_db_row_ids: string;
  is_reviewed: boolean;
};

export type CaseListResponse = {
  total: number;
  cases: CasePreview[];
};

export type LinkMetric = {
  narrative_similarity_ratio: number | null;
  text_containment_ratio: number | null;
  match_strength: number | null;
  longest_shared_phrase_words: number | null;
  score: number | null;
  relationship_type: string | null;
  link_role: "primary" | "alternative" | null;
  link_ordinal: number | null;
  /** Pipeline-owned Word-label ↔ DB-type verdict (qa_packet_schema.md v4). */
  event_type_relation: "exact" | "interpretive" | "mismatch" | "unknown" | null;
};

export type ReviewCase = {
  row: Record<string, string | number | boolean | null>;
  suggested_db_row_ids: string[];
  db_rows: Record<string, string | number | null>[];
  image_paths: string[];
  image_candidates: WordEntryImage[];
  evidence_items: EvidenceItem[];
  highlight_values: HighlightValue[];
  act_components: ActComponent[];
  link_metrics?: Record<string, LinkMetric>;
  word_entry_rich?: WordEntryRich | null;
  decision?: Record<string, string> | null;
};

export type ActComponentMappingConfidence = "exact" | "heuristic" | "unmapped";

export type ActComponent = {
  raw_label: string | null;
  label_guess: string | null;
  label_display: string;
  event_number: number | null;
  referenced_event_number: number | null;
  suggested_db_row_id: string | null;
  link_component_label: string | null;
  mapping_confidence: ActComponentMappingConfidence;
  link_score: number | null;
};

export type RevisionChangeKind = "insertion" | "deletion" | "move_from" | "move_to";

export type RevisionChange = {
  tag: string;
  kind: RevisionChangeKind;
  id: string | null;
  author: string | null;
  date: string | null;
};

export type RevisionToken =
  | { type: "text"; text: string; changes: RevisionChange[]; comment_ids: string[] }
  | { type: "break" }
  | { type: "tab" }
  | { type: "comment_ref"; id: string | null }
  | { type: "note_ref"; id: string | null; kind: "footnote" | "endnote" };

export type RevisionSummary = {
  insertions: number;
  deletions: number;
  moves: number;
  comments: number;
  notes: number;
};

export type EntryComment = {
  id: string;
  author?: string | null;
  date?: string | null;
  initials?: string | null;
  text?: string | null;
};

export type EntryNote = {
  id: string;
  kind: "footnote" | "endnote";
  text?: string | null;
};

export type WordEntryRich = {
  has_revisions: boolean;
  summary: RevisionSummary;
  tokens: RevisionToken[];
  comments: EntryComment[];
  notes: EntryNote[];
  clean_text: string;
};

export type EvidenceStatus = "match" | "strong" | "partial" | "weak" | "neutral" | "conflict" | "review";

export type EvidenceItem = {
  kind: string;
  label: string;
  status: EvidenceStatus;
  detail: string;
  metric: number | null;
  highlight_values: string[];
};

export type HighlightValue = {
  value: string;
  status: EvidenceStatus;
  label: string;
};

export type DbBrowseTable = "contract" | "sub_contract" | "person";

/** A "Needs review" data-quality flag (computed live by the backend). */
export type DbFlagFix = { kind: string; field: string | null; investor_id?: string };
export type DbFlag = {
  key: string;
  group: string;
  table: DbBrowseTable;
  pk: string;
  title: string;
  severity: "high" | "medium";
  explanation: string;
  fix: DbFlagFix;
  /** The browse row's locator line (date · folio · register, or '#id · n contracts'). */
  meta?: string;
};
export type DbFlagGroup = {
  group: string;
  label: string;
  severity: "high" | "medium";
  explanation: string;
  items: DbFlag[];
};
export type DbFlagsResponse = { total: number; groups: DbFlagGroup[] };

export type DbSearchResult = {
  id: string;
  row_id: string;
  title: string;
  meta: string;
  identity_hint?: PersonIdentityHint;
};

export type PersonIdentityHint = {
  open_count: number;
  linked_count: number;
  case_id: string | null;
  split_flagged?: boolean;
};

/** A side in "which acts are whose": the entry, someone else, or not sure. */
export type PersonSeamSide = "this" | "other" | "unsure";

/** What the page posts with a flag: one mark per live appearance. */
export type PersonSeamInput = {
  version?: number;
  assignments: Array<{ investor_id: number; side: PersonSeamSide }>;
  other_entry_id?: number | null;
  revises_event_id?: string | null;
};

/** The standing marks of a split case, read against its live appearances. */
export type PersonSeamView = {
  version: number;
  event_id: string;
  root_event_id: string;
  assignments: Array<{
    investor_id: number;
    contract_id: number | null;
    registration_date: string | null;
    side: PersonSeamSide | "unmarked";
  }>;
  counts: { this: number; other: number; unsure: number; unmarked: number; hidden: number };
  unmarked: number[];
  hidden: number[];
  band: [number, number] | null;
  other_entry_id: number | null;
};

export type PersonSplitFlag = {
  person_id: number;
  case_id: string;
  /** The latest flag event; lifting the flag is a reopen posted against it. */
  event_id: string;
  /** The first flag's author, date and note (kept across changes of marks). */
  created_by: string;
  created_at: string;
  rationale: string | null;
  root_event_id?: string;
  /** Set when the marks were changed after the first flag. */
  changed_by?: string | null;
  changed_at?: string | null;
  change_note?: string | null;
  /** Side counts of the standing marks, or null when the flag carries none. */
  marks?: {
    this: number;
    other: number;
    unsure: number;
    total: number;
    other_entry_id: number | null;
  } | null;
};

export type DbSearchResponse = {
  table: DbBrowseTable;
  total: number;
  shown: number;
  offset: number;
  results: DbSearchResult[];
};

export type ReferenceKind = "place" | "title" | "currency" | "activity";

export type ReferenceTerm = { id: number; value: string; count: number };

export type ReferenceListResponse = {
  kind: ReferenceKind;
  total: number;
  shown: number;
  offset: number;
  terms: ReferenceTerm[];
  top: { value: string; count: number }[];
};

/* A word form of the phrases in use, as written (Reference, Words). `word` is
 * the form in lower case, the key it is counted and linked under; `value` is
 * the form as it is most often written (Levante). In the list, forms that a
 * person has stated to be one word share a line: its numbers count the forms
 * together and `forms` holds each form with its own. */
export type ReferenceWord = {
  word: string;
  value: string;
  phrases: number;
  contracts: number;
  first_year: number | null;
  last_year: number | null;
  forms?: ReferenceWord[];
  notes?: number;
};

export type ReferenceWordsResponse = {
  kind: ReferenceKind;
  total: number;
  shown: number;
  offset: number;
  words: ReferenceWord[];
  top: { word: string; value: string; count: number }[];
  forms_total: number;
  single_phrase_total: number;
  connecting_words: string[];
  phrases_total: number;
  contracts_total: number;
  stated_words: number;
  notes_total: number;
  to_confirm: { spelling: number; number: number };
};

/* A person's statement about word forms, kept in corrections.db. */
export type ReferenceWordStatement = {
  link_id: string;
  head: string;
  via: "spelling" | "number" | null;
  created_by: string;
  created_at: string;
};

export type ReferenceWordNote = {
  note_id: string;
  form: string;
  meaning: string;
  reference: string | null;
  created_by: string;
  created_at: string;
};

export type ReferenceWordResponse = Omit<ReferenceWord, "forms" | "notes"> & {
  kind: ReferenceKind;
  connecting: boolean;
  /** Whether the phrases and decades below are those of all the word's forms. */
  together: boolean;
  shown: { phrases: number; contracts: number; first_year: number | null; last_year: number | null; undated: number };
  matched: string[];
  by_decade: { decade: number; count: number }[];
  phrase_list: ReferenceTerm[];
  /** The form this form's word is listed under; null when no statement mentions it. */
  head: string | null;
  forms: (ReferenceWord & { statement?: ReferenceWordStatement })[];
  forms_together: ReferenceWord | null;
  notes: ReferenceWordNote[];
  different: { link_id: string; other: string; created_by: string; created_at: string }[];
  /** The words that share a phrase with it, most contracts first: the first twelve of beside_total. */
  beside: { word: string; value: string; phrases: number; contracts: number }[];
  beside_total: number;
  /** Where the word stands as a headword in a work printed before 1900: the work, the page, a link to the scan. */
  in_print: ReferencePrintPointer[];
};

/** The economic activities at a glance: every figure is a count. */
export type ReferenceActivityOverview = {
  kind: ReferenceKind;
  contracts: { with_phrase: number; no_activity: number; missing_entry: number };
  /** half: how many of the most used phrases cover half of the contracts with a phrase. */
  phrases: { in_use: number; single_contract: number; half: number; unused: number };
  words: {
    forms: number;
    listed: number;
    top: { word: string; value: string; count: number }[];
    stated: number;
    notes: number;
  };
  /** The first word of each contract's phrase, per span of years. */
  opening: {
    span: number;
    periods: { from: number; to: number; contracts: number; negozio: number; esercizio: number }[];
    undated: { contracts: number; negozio: number; esercizio: number };
    forms: { negozio: string[]; esercizio: string[] };
  };
  tags: { tags: number; contracts_tagged: number; phrases_tagged: number; to_look_at: number; undecided: number } | null;
};

export type ReferencePrintPointer = {
  work: string;
  /** The short reference, such as "Fanfani 1863". */
  cite: string;
  author: string | null;
  title: string | null;
  year: number | null;
  page: number | null;
  headword: string | null;
  url: string | null;
};

export type ReferenceWordCandidate = { key: string; forms: ReferenceWord[] };

export type ReferenceWordFormsResponse = {
  kind: ReferenceKind;
  spelling: ReferenceWordCandidate[];
  number: ReferenceWordCandidate[];
  statements: {
    link_id: string;
    rel: "form_of" | "not_a_form_of";
    via: "spelling" | "number" | null;
    form: ReferenceWord;
    head: ReferenceWord;
    created_by: string;
    created_at: string;
  }[];
};

/* Tags on the phrases of a vocabulary (Reference, Tags). People give them; the
 * system only stores and counts. A contract counts once under each tag its
 * phrase carries, so the numbers of two tags are never added together. */
export type ReferenceTag = {
  tag_id: string;
  kind: ReferenceKind;
  label: string;
  definition: string;
  status: "active" | "retired";
  created_by: string;
  created_at: string;
  retired_by: string | null;
  retired_at: string | null;
};

export type ReferenceTagListItem = ReferenceTag & {
  phrases: number;
  contracts: number;
  does_not_belong: number;
  needs_look: number;
  /** Something changed after a decision: a ticked phrase reads differently now, or a linked spelling has no statement. */
  to_look_at: number;
  /** Phrases that the searches this tag has used list, without a statement. */
  undecided: number;
};

export type ReferenceTagsResponse = {
  kind: ReferenceKind;
  tags: ReferenceTagListItem[];
  retired_total: number;
  coverage: {
    phrases_in_use: number;
    phrases_tagged: number;
    contracts_with_phrase: number;
    contracts_tagged: number;
    contracts_untagged: number;
    contracts_under_several_tags: number;
  };
};

/* The phrases in use that stand under no tag in use, most contracts first: what
 * is left to place. `does_not_belong`: the tags it has been stated not to belong under. */
export type ReferenceUntaggedResponse = {
  kind: ReferenceKind;
  phrases: { id: number; value: string; count: number; does_not_belong: number }[];
  contracts: number;
};

/* One signed statement about a phrase and a tag. `needs_look`: the phrase no
 * longer reads as it did when the statement was made, so it is counted nowhere. */
export type ReferenceTagStatement = {
  link_id: string;
  tag_id: string;
  term_id: number;
  text: string;
  text_now: string | null;
  needs_look: boolean;
  contracts: number;
  rel: "belongs" | "does_not_belong";
  via: string | null;
  reason: string | null;
  created_by: string;
  created_at: string;
};

export type ReferenceTagResponse = ReferenceTag & {
  history: {
    event: "created" | "reworded" | "retired" | "restored";
    label: string;
    definition: string;
    by: string;
    at: string;
  }[];
  belongs: ReferenceTagStatement[];
  does_not_belong: ReferenceTagStatement[];
  needs_look: ReferenceTagStatement[];
  /** Linked spellings of which one carries a statement for this tag and another none. */
  to_settle: { key: string; phrases: ReferenceTagWorklistPhrase[] }[];
  phrases: number;
  contracts: number;
  /** The searches kept with the standing statements; `undecided`: phrases each lists today without a statement. */
  searches: { via: string; typed: string; opening: boolean; statements: number; undecided: number }[];
  linked_statements: number;
  /** The sector this group stands under, with who placed it and when; null under none. */
  sector: ReferenceSectorOfGroup | null;
};

/** A sector stands over the groups (tags). A group stands under one sector, by a person's
 *  signed statement; phrases reach a sector only through the groups they stand under. */
export type ReferenceSectorOfGroup = { sector_id: string; label: string; by: string; at: string; reason: string | null };

export type ReferenceSectorGroup = { tag_id: string; label: string; phrases: number; contracts: number };

export type ReferenceSectorListItem = ReferenceTag & {
  /** Shown under the other sectors in tables, on a person's word. */
  apart: boolean;
  groups: ReferenceSectorGroup[];
  /** Phrases ticked into its groups, and their live contracts, each once. */
  phrases: number;
  contracts: number;
};

export type ReferenceSectorsResponse = {
  kind: ReferenceKind;
  sectors: ReferenceSectorListItem[];
  /** Every group in use, largest first, with the sector it stands under. */
  groups: (ReferenceSectorGroup & { sector: ReferenceSectorOfGroup | null })[];
  retired_total: number;
  coverage: {
    groups: number;
    groups_placed: number;
    contracts_with_phrase: number;
    contracts_in_a_sector: number;
    contracts_in_several_sectors: number;
  };
};

export type ReferenceSectorResponse = ReferenceSectorListItem & { history: ReferenceTagResponse["history"] };

/** A count of contracts, in all and per period of registration. */
export type ReferenceSectorLine = { contracts: number; by_period: number[] };

/** The contracts of each sector by period: what is ticked and placed, counted. */
export type ReferenceSectorsTable = {
  kind: ReferenceKind;
  periods: { from: number; to: number }[];
  /** The sectors by size, those shown apart after the others. */
  rows: (ReferenceSectorLine & { sector_id: string; label: string; apart: boolean; groups: number })[];
  with_phrase: ReferenceSectorLine;
  /** Contracts with a phrase that are not only in a sector shown apart. */
  without_apart: ReferenceSectorLine;
  in_a_sector: ReferenceSectorLine;
  in_no_sector: ReferenceSectorLine;
  in_several: ReferenceSectorLine;
  /** Contracts with a phrase and no year of registration: in the totals only. */
  undated: number;
};

/* What people have stated about one phrase, for its own page. */
export type ReferenceTermAbout = {
  kind: ReferenceKind;
  term_id: number;
  value: string;
  statements: (ReferenceTagStatement & { label: string })[];
  to_settle: {
    tag_id: string;
    label: string;
    others: { id: number; value: string; rel: "belongs" | "does_not_belong" }[];
  }[];
  tags: { tag_id: string; label: string }[];
  spellings: { id: number; value: string; count: number; linked_by: string | null; linked_at: string | null }[];
  words: { word: string; value: string; head: string | null; forms: number; notes: ReferenceWordNote[] }[];
};

export type ReferenceTagWorklistPhrase = {
  id: number;
  value: string;
  count: number;
  /** What made the search list it: the words typed, or a form brought along; empty when the search did not find it. */
  matched: string[];
  /** What put a phrase the search did not find on the line: a person linked it as the same wording, or it reads the same after the opening word. */
  along: "linked" | "opening" | null;
  /** Where the phrase begins once an opening negozio or esercizio is set aside; 0 when it opens with another word. */
  rest_from: number;
  statement: { link_id: string; rel: "belongs" | "does_not_belong"; created_by: string; created_at: string } | null;
};

export type ReferenceTagWorklistLine = {
  key: string;
  contracts: number;
  state: "undecided" | "belongs" | "does_not_belong" | "partly";
  phrases: ReferenceTagWorklistPhrase[];
};

export type ReferenceTagWorklistResponse = {
  tag_id: string;
  label: string;
  status: "active" | "retired";
  q: string;
  unused: boolean;
  /** Phrases that read the same after an opening negozio or esercizio share a line. */
  opening: boolean;
  via: string | null;
  brought: string[];
  lines: ReferenceTagWorklistLine[];
  undecided: { lines: number; phrases: number; contracts: number };
  stated: number;
};

export type PlaceResolution = {
  modern_name: string;
  country: string;
  admin_region: string;
  feature_type: string;
  is_area: number;
  confidence: number;
  note: string;
  model: string;
  lat?: number;
  lon?: number;
  geo_source?: string;
};

export type ReferenceRecordsResponse = {
  kind: ReferenceKind;
  value: string;
  record_total: number;
  /** Contracts per kind of use (place: activity, residence, origin; title: one key
   *  per title field; currency/activity: contract). A contract can be in several. */
  usage_parts: Record<string, number>;
  /** The rail's number: the live contracts that record the term (= record_total). */
  usage_total: number;
  /** Contracts plus later acts whose narrative contains the term's text. */
  narrative_mentions: number;
  narrative_contracts: number;
  narrative_sub_contracts: number;
  /** Index of records[0] within the full date-ordered list. */
  offset: number;
  records: DbSearchResult[];
  by_decade: { decade: number; count: number }[];
  resolution?: PlaceResolution | null;
};

export type ReferenceDuplicateFamily = {
  signature: string;
  terms: ReferenceTerm[];
  source?: "rule" | "llm";
  rationale?: string;
  confidence?: number;
};

export type ReferenceCaution = { terms: ReferenceTerm[] };

export type ReferenceLink = {
  link_id: string;
  kind: ReferenceKind;
  rel: "same_as" | "variant_of" | "distinct";
  from_id: number;
  to_id: number;
  from_value: string;
  to_value: string;
  reason: string | null;
  created_by: string;
  created_at: string;
};

export type ReferenceDuplicatesResponse = {
  kind: ReferenceKind;
  available: boolean;
  families: ReferenceDuplicateFamily[];
  uncertain?: ReferenceDuplicateFamily[];
  cautions: ReferenceCaution[];
  links: ReferenceLink[];
  /** The decided links arranged for the page. */
  linked: ReferenceLinked;
  note?: string;
};

/** One decided link's signature. */
type ReferenceLinkSigned = { link_id: string; created_by: string; created_at: string };

export type ReferenceLinked = {
  /** Spellings linked as the same, under the one on most contracts; one row for each link. */
  groups: {
    key: string;
    kept: ReferenceTerm;
    contracts: number;
    /** under: the spelling this one was linked to, when that is not the heading itself. */
    spellings: (ReferenceTerm & ReferenceLinkSigned & { under: string | null })[];
  }[];
  /** Pairs stated not to be the same. */
  distinct: (ReferenceLinkSigned & { a: ReferenceTerm; b: ReferenceTerm; reason: string | null })[];
  /** How many links say "the same". */
  links: number;
};

export type PersonLinkageLane =
  | "labeling_round"
  | "likely_duplicates"
  | "high_concordance"
  | "read_source"
  | "other_matches"
  | "possible_splits"
  | "decided"
  | "rule_exclusions";

export type PersonLinkageStale = {
  stale: boolean;
  model_changed?: boolean;
  comparison_rules_changed?: boolean;
  deterministic_rules_changed?: boolean;
  source_pointers_changed?: boolean;
  database_newer_than_cache?: boolean;
};

export type PersonLinkageSummary = {
  available: boolean;
  run?: Record<string, string | number>;
  stale: PersonLinkageStale;
  lanes: Record<string, number>;
  /** Standing split flags of any span (the Flagged chip's count). */
  flagged_entries?: number;
  // Blind labeling round: whether the frozen packet file is deployed, and
  // whether it was built against an older suggestion cache (stale → unusable).
  labeling_packet_available?: boolean;
  labeling_packet_stale?: boolean;
  decisions?: {
    active_links: number;
    same_as: number;
    distinct: number;
    events: number;
    deferred: number;
    split_flags: number;
  };
};

export type PersonLinkagePreview = {
  case_id: string;
  kind: "pair" | "group" | "split";
  person_ids: number[];
  names: string[];
  lane: PersonLinkageLane;
  tier: string | null;
  source: "rule" | "splink";
  score_band: string | null;
  priority_band?: string | null;
  review_rank?: number | null;
  review_percentile?: number | null;
  review_score?: number | null;
  match_probability: number | null;
  career: {
    first_year?: number | null;
    last_year?: number | null;
    combined_span_years?: number | null;
    left?: { first_year: number | null; last_year: number | null };
    right?: { first_year: number | null; last_year: number | null };
  };
  reasons: string[];
  status: "open" | "same_as" | "distinct" | "defer" | "flag_split";
  guard_status?: string;
  /** Decided rows and flagged entries: who decided, when, and the note. */
  decided_by?: string | null;
  decided_at?: string | null;
  note?: string | null;
  flag?: PersonSplitFlag;
};

export type PersonLinkageCasesResponse = {
  available: boolean;
  run: Record<string, string | number>;
  stale: PersonLinkageStale;
  total: number;
  offset: number;
  cases: PersonLinkagePreview[];
  /** Open-round cases whose natural lane is this one — frozen in the blind
   * labeling round, hidden from the listing but still counted by the badge. */
  reserved_for_labeling?: number;
  /** All-lanes search only: how many results each lane holds, for the headings. */
  lane_counts?: Record<string, number>;
};

/** Query options for GET /api/person-linkage/cases. Mirrors the server's query
 * params (camelCase here; api.ts translates). The stranded facet is honoured
 * only with lane=other_matches — the server ignores it elsewhere. */
export type PersonLinkageCasesRequest = {
  /** A lane to browse, or "all" to search every lane by name or number (needs `q`). */
  lane: PersonLinkageLane | "all";
  status?: string;
  priorityBand?: string;
  q?: string;
  offset?: number;
  limit?: number;
  /** Stranded-entry facet: scored pairs where exactly one side never appears
   * in a contract (review tier only by default). */
  stranded?: boolean;
  /** "all" widens the facet past the review tier to every zero-appearance
   * pair, both-zero pairs included. Only meaningful alongside `stranded`. */
  strandedScope?: "all";
  /** "One entry, two people?" only: list the entries reviewers have flagged
   * instead of the rule's over-sixty-year candidates. */
  facet?: "flagged";
};

export type PersonAppearance = {
  investor_id: number;
  contract_id: number;
  profession: string | null;
  heirs_of: number;
  registration_date: string | null;
  firm_name: string | null;
  folder: string | null;
  roles: string | null;
  residence?: string | null;
  origin?: string | null;
  title?: string | null;
  father_mother_title?: string | null;
  grandfather_title?: string | null;
  husband_title?: string | null;
  economic_activity?: string | null;
  /** 1 when the act was made through a proxy. */
  via_proxy?: number | null;
  /** The firm's name a stake is entered under, when it is not the person's own. */
  stake_names?: string | null;
};

export type PersonLinkagePerson = {
  person_id: number;
  display_name: string;
  fields: {
    first_name: string | null;
    father_mother: string | null;
    grandfather: string | null;
    last_name: string | null;
    nickname: string | null;
    is_woman: number | null;
  };
  first_year: number | null;
  last_year: number | null;
  n_appearances: number;
  appearances: PersonAppearance[];
  role_profile: { gp: number; lp: number };
  context_profile: {
    professions: string[];
    residences: string[];
    origins: string[];
    titles: string[];
    father_mother_titles: string[];
    grandfather_titles: string[];
    husband_titles: string[];
    economic_activities: string[];
  };
};

export type WaterfallContribution = {
  kind: "prior" | "comparison" | "residual";
  comparison: string;
  comparison_label?: string;
  label: string;
  weight_bits: number;
  cumulative_weight_bits: number;
  direction: "supports" | "against" | "none";
};

export type PersonPairSuggestion = {
  pair_key: string;
  person_id_l: number;
  person_id_r: number;
  // The fields below are optional because the blind labeling-round payload
  // omits every model output and priority signal — their absence is the
  // contract, not a data problem, so readers must tolerate undefined.
  deterministic_tier?: string | null;
  precedence_verdict?: string;
  source?: "rule" | "splink";
  match_probability?: number | null;
  match_weight?: number | null;
  review_score?: number | null;
  review_rank?: number | null;
  review_percentile?: number | null;
  priority_band?: string | null;
  high_concordance?: number;
  concordance_reasons_json?: string[];
  network_diagnostics_json?: Record<string, unknown>;
  firm_token_diagnostics_json?: Record<string, unknown>;
  score_band?: string;
  reasons_json?: string[];
  evidence_json: Record<string, unknown>;
  shared_contract_ids_json: number[];
  shared_firms_json: string[];
  shared_firm_words_json: string[];
  shared_partner_ids_json: number[];
  roles_json: { left?: string | null; right?: string | null };
  career_span_json: Record<string, unknown>;
  source_pointers_json: Array<Record<string, string | number>>;
  waterfall_contributions_json?: WaterfallContribution[];
};

export type PersonReviewEvent = {
  event_id: string;
  action: string;
  case_id: string | null;
  person_ids: number[];
  link_ids: string[];
  reason_code: string | null;
  rationale: string | null;
  created_by: string;
  created_at: string;
  evidence_snapshot?: {
    citations?: Array<Record<string, unknown>>;
  };
};

export type PersonReferenceLink = {
  link_id: string;
  kind: "person";
  rel: "same_as" | "distinct";
  from_id: number;
  to_id: number;
  reason: string | null;
  created_by: string;
  created_at: string;
};

/** One act on a People case page, with the Word summaries linked to it. */
export type PersonCaseContract = {
  contract_id: number;
  registration_date: string | null;
  firm_name: string | null;
  folio: string | null;
  document: string | null;
  word_sources: DbWordSource[];
};

export type PersonLinkageCase = {
  case_id: string;
  kind: "pair" | "group" | "split";
  person_ids: number[];
  persons: PersonLinkagePerson[];
  pairs: PersonPairSuggestion[];
  group?: Record<string, unknown> | null;
  shared_contracts: PersonCaseContract[];
  /** Split cases only: the entry's own acts in date order, each with its summaries. */
  entry_sources?: PersonCaseContract[];
  /** Split cases only: the standing marks, or null. */
  seam?: PersonSeamView | null;
  /** Split cases only: true while the open blind round holds the entry (no marking). */
  marks_held_by_round?: boolean;
  business_context: {
    exact_firms: Array<{
      normalized_name: string;
      display_name: string;
      appearances_by_person: Record<string, Array<{
        contract_id: number;
        registration_date: string | null;
        firm_name: string | null;
      }>>;
    }>;
    shared_partners: Array<{
      person_id: number;
      display_name: string;
      connections_by_person: Record<string, Array<{
        contract_id: number;
        registration_date: string | null;
        firm_name: string | null;
      }>>;
    }>;
    shared_firm_words: string[];
    firm_word_evidence: Array<{
      person_id: number;
      firms: Array<{
        contract_id: number;
        registration_date: string | null;
        firm_name: string;
        matched_words: string[];
      }>;
    }>;
  };
  split_flagged_person_ids?: number[];
  split_flags?: PersonSplitFlag[];
  active_links?: PersonReferenceLink[];
  history: PersonReviewEvent[];
  tier?: string | null;
  lane: PersonLinkageLane;
  match_probability?: number | null;
  run?: Record<string, string | number>;
  stale?: PersonLinkageStale;
  needs_recheck?: boolean;
  status: PersonLinkagePreview["status"];
  latest_event_id: string | null;
};

export type PlaceMapPoint = {
  id: number;
  value: string;
  count: number;
  lat: number;
  lon: number;
  type: string;
  approx: boolean;
  modern_name: string;
};

export type PlaceMapResponse = {
  available: boolean;
  points: PlaceMapPoint[];
};

export type AnalysisChart = "none" | "bar" | "line" | "multiline";

export type AnalysisQuery = {
  id: string;
  group: string;
  title: string;
  description: string;
  /** Longer reading notes, shown on the result page only (never in the menu). */
  notes?: string;
  /** Set when rows can share a contract (places): the sentence saying so. A
   * chart then never adds up the rows past its top 20. */
  overlapping?: string;
  chart: AnalysisChart;
  sql: string;
};

export type AnalysisResult = {
  columns: string[];
  rows: (string | number | null)[][];
  row_count: number;
  truncated: boolean;
  /** Every row the question returns; more than row_count when truncated. Null
   * when there are more than `total_more_than` (the download ceiling), or when
   * counting the rest ran out of time (then `total_more_than` is null too). */
  total_rows?: number | null;
  total_more_than?: number | null;
};

/** One condition kind of the Find pane, with its words (find_registry): a kind
 * with `choices` is read as the choice; one with `values` as its label and the
 * names of the values chosen in its picker; `_not` readings are "is not". */
export type FindKind = {
  kind: string;
  menu: string;
  label?: string;
  label_not?: string;
  values?: string;
  pick?: string;
  none?: string | null;
  note?: string | null;
  choices?: { key: string; reading: string; reading_not: string }[];
};

/** The Find pane's condition kinds and their readings (find_registry). */
export type FindRegistry = {
  unit: string;
  rule: string;
  contract_conditions: FindKind[];
  quantifiers: { key: "any" | "no" | "every"; reading: string; later: string }[];
  same_or_another: string;
  placements: { same: string; another: string };
  /** two sets combined: "that are both … and …" */
  combine: { key: "and" | "or" | "not"; opening: string; between: string }[];
  partner_conditions: FindKind[];
};

/** A saved question, asked again today (GET /api/analysis/find/questions). */
export type FindQuestion = {
  id: string;
  name: string;
  /** its address: the question and its view */
  search: string;
  sentence: string;
  count: number;
  at: string;
  changed: boolean;
  today: number | null;
  /** "Saved …: 107 contracts.", "Today: 107, no change.", the edits logged since */
  lines: string[];
};

/** See their partners (POST /api/analysis/find/partners). */
export type FindPartnersResult = AnalysisResult & {
  labels: string[];
  /** appearances; person entries; the entries for institutions, estates,
   * shareholder groups and placeholders, counted apart, and their appearances;
   * and those counts in words */
  counts: Partial<
    Record<
      "every" | "matched",
      { reading: string; appearances: number; people: number; non_people: number; non_people_appearances: number; summary: string }
    >
  >;
  which: "every" | "matched";
  line: string;
  sentence: string;
  sql: string;
};

/** A Find question's answer and List (POST /api/analysis/find). */
export type FindResult = AnalysisResult & {
  /** The column headers in words, in the order of `columns`. */
  labels: string[];
  sentence: string;
  /** The answer line, sentence by sentence. */
  answer: string[];
  total: number;
  /** The stored name of each value the question uses, by kind of value and value. */
  names: Record<string, Record<string, string>>;
  /** The groupings this question can be counted or split by. */
  groupings: FindGroup[];
  sql: string;
  params: (string | number)[];
};

export type FindGroup = { key: string; label: string };

/** Count (POST /api/analysis/find/count): each row, column and cell with its contracts. */
export type FindCountResult = {
  total: number;
  by: FindGroup;
  by2?: FindGroup;
  rows: { value: number | string | null; name: string; ids: number[]; cells?: { ids: number[] }[] }[];
  columns?: { value: number | string | null; name: string; ids: number[] }[];
  notes: string[];
};

/** One series over time; `bases` are its question's earlier steps, period by period. */
export type FindSeries = {
  label: string;
  sentence?: string;
  counts: number[];
  undated: number;
  total: number;
  bases: { label: string; counts: number[] }[];
  parts?: { label: string; counts: number[] }[];
};

/** Over time and Compare (POST /api/analysis/find/time). */
export type FindTimeResult = {
  period: "decade" | "half";
  width: number;
  periods: number[];
  partial: { first?: string; last?: string };
  series: FindSeries[];
  notes: string[];
  /** The stored names of the values the questions use (beside ones included). */
  names: Record<string, Record<string, string>>;
};

/** A value a Find picker offers (GET /api/analysis/find/values); `value` null
 * is "not recorded". `contracts` is the count in the corpus. */
export type FindValue = {
  value: number | string | null;
  name: string;
  contracts: number;
  inferred: number;
  titles?: string[];
  professions?: string[];
};

/** How many contracts a question finds, with its sentence in parts; null when
 * the question does not fit (POST /api/analysis/find/counts). */
export type FindCount = { total: number; parts: string[]; sentence: string } | null;

/** How this was found (POST /api/analysis/find/how, review 12.4). */
export type FindHow = {
  counted: string[];
  steps: { reading: string; count: number; alone?: number }[];
  left_out: { chosen: string; name: string; contracts: number; adds: number }[];
  near_misses: { sentence: string; count: number; spec: import("./utils/findSpec").FindSpec }[];
  inference: string[];
  searched: { word: string; titles: string[]; professions: string[] }[];
  /** the two sets a combined question is made of */
  sets: { sentence: string; count: number }[];
  /** the last edit logged to what the question selects by */
  as_of: string;
  sql: string;
  params: (string | number)[];
};

/** Words of a standing figure: plain text, or a number that opens a Find
 * question (its question and its view, written as the address by the page). */
export type FindSegment = {
  text: string;
  spec?: import("./utils/findSpec").FindSpec;
  view?: Partial<import("./utils/findView").FindView>;
};

/** A standing figure on the landing (GET /api/analysis/find/landing). */
export type FindFigure = {
  key: string;
  label: string;
  value: FindSegment[];
  detail: FindSegment[];
  definition: string;
  /** the last edit logged to what it counts */
  as_of: string;
};

/** The corpus before the first condition: its answer line, the decade chart's
 * figure and the standing figures (review 7 and 12.1). */
export type FindLanding = { answer: string[]; chart: FindFigure; figures: FindFigure[] };

/** A starting question in the rail (GET /api/analysis/find/starting): a Find
 * question with today's count, a library query Find cannot ask yet, or a
 * question that waits for a decision. */
export type FindStartingItem =
  | {
      kind: "find";
      title: string;
      says: string;
      spec: import("./utils/findSpec").FindSpec;
      view: Partial<import("./utils/findView").FindView>;
      count: number;
      library: string | null;
      /** why its count differs from the library query it stands for */
      differs?: string;
    }
  | { kind: "library"; title: string; says: string; library: string }
  | { kind: "open"; title: string; waits: string };

export type FindStarting = {
  labels: { library: string };
  groups: { group: string; items: FindStartingItem[] }[];
};

export type DbFacets = {
  registers: { folder: string; label: string; count: number }[];
  year_histogram: { decade: number; count: number }[];
  year_min: number | null;
  year_max: number | null;
  sub_types: { value: string; count: number }[];
  genders: { value: string; label: string; count: number }[];
};

export type DbFieldCorrection = {
  proposal_id: string;
  status: CorrectionStatus;
  change_type: CorrectionChangeType;
  proposed_value: string | null;
  applied_at: string | null;
  applied_by: string | null;
  reviewed_by: string | null;
};

export type DbFieldInputType = "text" | "date" | "number" | "enum" | "textarea" | "bool";

/** An FK field that re-points to a lookup row (title/place/currency/activity)
 * via the relink endpoint — reuse an existing phrase, create one verbatim, or
 * clear. The phrase itself is never edited in place. */
export type DbRelink = {
  table: string;
  pk: string;
  field: string;
  kind: "economic_activity" | "place" | "currency" | "title";
  current: string;
};

/** A curated Word↔DB registration-date disagreement, surfaced on the date field as
 * *evidence* for the reviewer to verify against the manuscript — never an assertion or an
 * auto-fix. `tier` ranks confidence; only tracked_change / clear are surfaced (one_day is
 * held). Dates are calendar-normalized (stile fiorentino resolved); `word_raw` is the
 * verbatim transcription. Image paths feed the existing /api/images endpoint. */
export type WordDateCheck = {
  db_row_id: string;
  table: "contract" | "sub_contract";
  field: "registration_date";
  tier: "tracked_change" | "clear" | "one_day";
  surfaced: boolean;
  db_value: string;
  db_display: string | null;
  word_iso: string;
  word_display: string | null;
  word_raw: string;
  gap_days: number;
  revision: { removed: string[]; added: string[]; author: string | null } | null;
  source_entry_id: string | null;
  field_overlap_count: number;
  folio: string | null;
  page_side: "recto" | "verso" | null;
  images: { primary: string | null; prev: string | null; next: string | null };
};

export type DbField = {
  label: string;
  value: string;
  column: string | null;
  editable: boolean;
  input_type?: DbFieldInputType;
  options?: string[] | null;
  current?: string;
  correction?: DbFieldCorrection;
  relink?: DbRelink;
  /** Present only on registration_date when a curated Word↔DB conflict exists (step 3 renders it). */
  word_check?: WordDateCheck | null;
};

export type DbSectionRow = {
  /** The linked record's id (a contract on "Appears in contracts"). */
  id: string;
  /** Tells rows apart when two point at one record (one entry twice on an act). */
  key?: string;
  investor_id?: number;
  cells: string[];
};

/** One editable cell of a child row (investor/investment) in the Partners block.
 * Carries its own db_row_id because each partner addresses a different SQLite row. */
export type DbEditableCell = {
  db_row_id: string;
  column: string;
  value: string;
  editable: boolean;
  current: string;
  input_type: DbFieldInputType;
  options?: string[] | null;
  correction?: DbFieldCorrection;
};

export type DbPartnerCash = {
  display: string;
  non_cash: string;
  /** Joint = this stake is co-held, recorded either as one shared investment
   * (then `joint_count` > 1, shown as "joint · N") or as parallel investments
   * marked by the per-investor flag (then `joint_count` is 1, shown as "joint").
   * Where shown, the cash is the *shared* figure, not per-person. */
  joint: boolean;
  /** Live count of investors on the shared tranche; 1 when joint comes from the
   * stored flag rather than a shared investment (so the UI omits "· N"). */
  joint_count: number;
  field: DbEditableCell | null;
};

/** One field inside the per-partner detail panel: either an editable cell, or a
 * read-only FK display value (`locked` — title/place, until relink ships). */
export type DbPartnerAttrField = {
  label: string;
  cell?: DbEditableCell;
  value?: string;
  locked?: boolean;
  relink?: DbRelink;
  /** Provenance note shown on hover (e.g. the editorial-attribution explainer). */
  note?: string | null;
};

/** One place a contract's firm operated in. The place itself is re-pointed by
 * remove + add (its id is part of the composite key); `address` is editable text. */
export type DbPlace = {
  key: string;
  place_id: string;
  place: string;
  address: string;
  /** The data-entry team's mark "inferred" (place_db). */
  inferred?: boolean;
  removed: boolean;
};

export type DbPlaces = { count: number; rows: DbPlace[]; removed_count?: number };

export type DbPartnerAttrGroup = { label: string; fields: DbPartnerAttrField[] };

/** The investor's full per-appearance record, grouped for the expand panel.
 * `notable` counts the sparse meaningful attrs (drives the row's expand cue). */
export type DbPartnerAttributes = { notable: number; groups: DbPartnerAttrGroup[] };

export type DbPartnerRow = {
  key: string;
  /** Set on stake rows (an investment nobody is linked to): the investment id. */
  investment_id?: string | null;
  /** A stake with no partner attached — shown in words, with Attach / Remove. */
  unattached?: boolean;
  person: { id: string; name: string } | null;
  role: DbEditableCell | null;
  cash: DbPartnerCash;
  profession: DbEditableCell | null;
  residence: string;
  status: string;
  /** Soft-deleted ("removed") partner — only present when the record was loaded
   * with include_hidden; rendered greyed with a Restore action. */
  removed: boolean;
  /** Full attribute set for the expand panel (live rows only; null when removed). */
  attributes: DbPartnerAttributes | null;
  /** The two Jewish layers, kept apart: stated in the act (is_jewish) and the
   * data-entry team's editorial attribution (jewish_db). Null when removed. */
  jewish?: { stated: boolean; attributed: boolean } | null;
};

export type DbPartners = {
  count: number;
  rows: DbPartnerRow[];
  /** Number of soft-deleted partner rows included (0 unless include_hidden). */
  removed_count?: number;
};

export type DbSection = {
  title: string;
  columns: string[];
  rows: DbSectionRow[];
  link_table?: DbBrowseTable | null;
};

export type DbLinkStatus = "confirmed" | "proposed" | "rejected";

export type DbWordSource = {
  source_entry_id: string;
  source_entry_key: string | null;
  register_id: string | null;
  label: string | null;
  date: string | null;
  folio: string | null;
  relationship: string | null;
  strength: number | null;
  status: DbLinkStatus;
  via?: string | null;
  via_row_id?: string | null;
  /** Paleographic-doubt comments on the summary (badge on the collapsed strip). */
  comment_count?: number;
};

// --- Creating DB-native records --------------------------------------------

export type RegisterOption = {
  archive: string;
  series: string;
  folder: string;
  contracts: number;
};

export type NumberCheck = {
  free: boolean;
  existing: { id: string; title: string; date: string | null; folio: string | null; folder: string | null } | null;
};

export type SimilarRow = {
  row_id: string;
  table: "contract" | "sub_contract";
  id: string;
  title: string;
  date: string | null;
  folio: string | null;
  match: string;
};

export type LookupValue = { id: number; value: string; used: number };

export type ContractCreatePayload = {
  reviewer: string;
  source: string;
  archive: string;
  series: string;
  folder: string;
  folio: string;
  registration_date: string;
  register_number: number | null;
  firm_name: string;
  economic_activity: string;
  total: number | null;
  document: string;
};

export type SubContractCreatePayload = {
  reviewer: string;
  source: string;
  main_contract_id: number;
  sub_type: string;
  archive: string;
  series: string;
  folder: string;
  folio: string;
  registration_date: string;
  end_date: string;
  renewal_months: number | null;
  sub_firm_name: string;
  document: string;
};

export type WordEntryImageFolio = {
  folio: string | null;
  page_position: string | null;
  entry_folio_role: string | null;
};

export type WordEntryImage = {
  path: string;
  file: string | null;
  role: string | null;
  needs_review: boolean;
  folios: WordEntryImageFolio[];
};

export type WordEntryDetail = {
  source_entry_id: string;
  source_entry_key: string | null;
  register_id: string | null;
  label: string | null;
  date: string | null;
  folio: string | null;
  has_revisions: boolean;
  text: string;
  /** Tracked-changes token stream + comment/footnote bodies (frozen Word evidence). */
  rich?: WordEntryRich | null;
  images: WordEntryImage[];
};

/** One line of a record's change history, worded by the server: one user action
 * (which may have written several rows), or a Needs-review "Not an issue". */
export type HistoryEntry = {
  id: string;
  kind: "edit" | "added" | "removed" | "restored" | "created" | "hidden" | "dismissed";
  /** Main contract, Later act, Person entry, Partner, Stake, Place, Needs review. */
  tag: string;
  /** Whom or what the line is about when it is not the record itself. */
  subject: string | null;
  link: { kind: "person" | "contract" | "sub_contract" | "place"; id: string } | null;
  /** An edit: the field's label and its values as the page shows them (null = empty). */
  field: string | null;
  before: string | null;
  after: string | null;
  /** Repeated saves of one field merged into one line: every value in order. */
  chain: (string | null)[] | null;
  edits: number;
  /** Anything that is not a field edit: "added as general partner, 500". */
  text: string | null;
  detail: string | null;
  by: string;
  at: string;
  reason: string | null;
  source: string | null;
  status: "applied" | "conflict" | "mixed";
  status_note: string | null;
  undone: { by: string | null; at: string | null } | null;
  request_ids: string[];
};

export type RecordHistory = {
  entries: HistoryEntry[];
  /** The record's own creation on the platform (the provenance banner). */
  created: { by: string; at: string; source: string | null; reason: string | null } | null;
};

export type DbRecord = {
  table: DbBrowseTable;
  id: string;
  row_id: string;
  title: string;
  subtitle: string;
  fields: DbField[];
  /** Contracts only: people + role + capital, merged from investor/investment. */
  partners?: DbPartners | null;
  /** Contracts only: the place(s) the firm operated in (editable). */
  places?: DbPlaces | null;
  sections: DbSection[];
  document: string | null;
  /** Latest correction touching the narrative (document) field, if any. */
  document_correction?: DbFieldCorrection | null;
  /** Manuscript page candidates found by (register folder, folio) — works for
   * any record, including ones with no Word entry. Provisional map. */
  manuscript_images?: WordEntryImage[];
  word_sources: DbWordSource[];
  word_sources_note?: string | null;
  /** Contracts only: the register as the filters name it ("" when none is recorded). */
  register?: string;
  /** Contracts only: the data-entry team's mark "inferred" on the activity. */
  activity_inferred?: boolean;
  is_deleted?: boolean;
  dependents?: Record<string, number>;
  history?: RecordHistory;
  identity_status?: {
    available: boolean;
    person_ids: number[];
    active_links: PersonReferenceLink[];
    open_cases: string[];
    open_count: number;
    split_flags?: PersonSplitFlag[];
  };
};

export type CorrectionStatus =
  | "draft"
  | "proposed"
  | "approved"
  | "rejected"
  | "applied"
  | "reverted";

export type CorrectionChangeType = "correct" | "fill_missing" | "flag_uncertain" | "clear";

export type CorrectionSource = {
  source_entry_id: string | null;
  source_entry_key: string | null;
  source_quote: string | null;
  register_id: string | null;
  folio: string | null;
  link_review_id: string | null;
};

export type CorrectionProposal = {
  proposal_id: string;
  created_at: string;
  created_by: string;
  origin: "manual" | "agent_suggested";
  db_table: DbBrowseTable;
  db_row_id: string;
  primary_key: Record<string, string>;
  field: string;
  field_label: string;
  change_type: CorrectionChangeType;
  current_value: string;
  proposed_value: string;
  rationale: string;
  source: CorrectionSource;
  evidence_fingerprint: string;
  status: CorrectionStatus;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  applied_at: string | null;
  applied_by: string | null;
  applied_run_id: string | null;
  // present only from GET /api/corrections/{id}
  db_value_now?: string | null;
  is_stale?: boolean;
};

export type CorrectionListResponse = {
  total: number;
  statuses: CorrectionStatus[];
  tables: DbBrowseTable[];
  proposals: CorrectionProposal[];
};

export type CorrectionCandidateFamily = "word_db_conflict" | "db_intrinsic";
export type CorrectionCandidateStrength = "high" | "medium" | "low";

export type CandidateExistingProposal = {
  proposal_id: string;
  status: CorrectionStatus;
  proposed_value: string | null;
};

// A tracked change in the Word source that touches the same field as the conflict.
// Word is evidence, not truth: this strengthens a date/folio conflict, it never
// creates a candidate on its own.
export type CandidateRevisionEvidence = {
  insertions: string[];
  deletions: string[];
  author: string | null;
  date: string | null;
};

export type CorrectionCandidate = {
  candidate_key: string;
  db_row_id: string;
  db_table: DbBrowseTable;
  primary_key: Record<string, string>;
  field: string | null;
  field_label: string | null;
  editable: boolean;
  input_type: DbFieldInputType | null;
  options: string[] | null;
  family: CorrectionCandidateFamily;
  reason_code: string;
  title: string;
  explanation: string;
  strength: CorrectionCandidateStrength;
  priority_score: number;
  db_value: string;
  word_value: string | null;
  // adjudicated reading pre-filled into a draft (dates only); null = show, don't pre-fill
  suggested_value: string | null;
  // present only when a tracked change edited this field's source text
  revision_evidence: CandidateRevisionEvidence | null;
  source_entry_id: string | null;
  source_entry_key: string | null;
  register_id: string | null;
  source_folio: string | null;
  evidence_snippet: string;
  generated_at: string;
  builder_version: number;
  // server-annotated
  link_confirmed: boolean;
  dismissed: boolean;
  dismissed_reason: string | null;
  existing_proposal: CandidateExistingProposal | null;
  rank_score: number;
};

export type CandidateListResponse = {
  total: number;
  total_all: number;
  dismissed_count: number;
  handled_count: number;
  families: CorrectionCandidateFamily[];
  reasons: string[];
  tables: DbBrowseTable[];
  registers: string[];
  strengths: CorrectionCandidateStrength[];
  candidates: CorrectionCandidate[];
  generated_at: string | null;
};

export type CorrectionCreatePayload = {
  reviewer: string;
  db_row_id: string;
  field: string;
  change_type: CorrectionChangeType;
  proposed_value: string;
  rationale: string;
  origin: "manual" | "agent_suggested";
  source_entry_id: string;
  source_entry_key: string;
  source_quote: string;
  source_register_id: string;
  source_folio: string;
  link_review_id: string;
};

// Person picker — resolve a name mention to an existing person_id. Names are highly
// ambiguous in this corpus, so the picker offers the people already on the contract
// (with disambiguating context) plus an explicit cross-database search step.
export type ContractPerson = {
  person_id: string;
  row_id: string;
  display_name: string;
  detail: string | null;
  appears_on_contracts: number;
  first_name: string;
  last_name: string;
  identity_hint?: PersonIdentityHint;
};

export type ContractPersonsResponse = {
  contract_id: string;
  contract_title: string;
  contract_date: string;
  persons: ContractPerson[];
};

export type DecisionPayload = {
  reviewer: string;
  source_entry_key: string;
  source_entry_id: string;
  suggested_db_row_id: string;
  packet_section: string;
  register_id: string;
  recommended_review_bucket: string;
  main_judgment: string;
  image_judgment: string;
  field_correction_needed: string;
  next_action: string;
  review_note: string;
  image_candidate_paths: string;
  selected_db_row_ids: string[];
  rejected_db_row_ids: string[];
  /** Alternatives the reviewer neither selected nor rejected (no decision status). */
  unassessed_db_row_ids: string[];
  suggested_relationship_type: string;
};

// --- Global search (FTS over the database) ----------------------------------

export type SearchResult = {
  kind: "contract" | "sub_contract" | "person";
  ref: string;
  title: string;
  meta: string;
  /** Matched terms wrapped in « » (rendered as <mark>). */
  snippet: string;
};

export type SearchGroup = {
  kind: "contract" | "sub_contract" | "person";
  label: string;
  total: number;
  results: SearchResult[];
};

export type IdJump = { kind: "contract" | "sub_contract" | "person"; ref: string; title: string; meta: string };

export type SearchResponse = {
  total: number;
  groups: SearchGroup[];
  term_counts: { term: string; count: number }[] | null;
  id_jumps: IdJump[];
};

// --- Adding investors ---------------------------------------------------------

export type PersonHit = {
  person_id: string;
  display_name: string;
  father_mother: string;
  residences: string;
  appearances: number;
  is_woman?: boolean;
  identity_hint?: PersonIdentityHint;
};

export type ContractInvestment = {
  investment_id: string;
  type: string;
  cash: number | null;
  non_cash: string;
  partnership_name: string;
  members: string;
};

export type NewPersonPayload = {
  first_name: string;
  father_mother: string;
  last_name: string;
  is_woman: boolean;
};

export type InvestorCreatePayload = {
  reviewer: string;
  contract_id: number;
  person_id: number | null;
  new_person: NewPersonPayload | null;
  role: string;
  join_investment_id: number | null;
  investment_cash: number | null;
  cash_unspecified: boolean;
  investment_non_cash: string;
  partnership_name: string;
  title: string;
  residence: string;
  origin: string;
  profession: string;
  via_proxy: boolean;
  citizen_florence: boolean;
  is_widow: boolean;
  is_guardian: boolean;
  is_jewish: boolean;
  is_convert: boolean;
  heirs: boolean;
  heirs_of: boolean;
  and_c: boolean;
  note: string;
};

// --- Network view (docs/network/step1_contract.md §2) --------------------------

export type NetworkHubs = "stop" | "through" | "off";
export type NetworkKind = "person" | "institution" | "estate" | "collective" | "placeholder";

/** One person entry as entered, drawn as a node. `step` is its ring (0 the centre). */
export type NetworkNode = {
  id: number;
  step: number;
  name: string;
  name_fields: {
    first_name: string | null;
    father_mother: string | null;
    grandfather: string | null;
    last_name: string | null;
    nickname: string | null;
  };
  kind: NetworkKind;
  hub: boolean;
  woman: boolean;
  acts_in_view: number;
  acts_total: number;
  /** distinct stored role codes of the entry's live stakes on the acts in view */
  roles: string[];
  first_year: number | null;
  last_year: number | null;
  undated_acts: number;
  /** the ring-1 entry a ring-2 entry hangs from; null on rings 0 and 1 */
  parent: number | null;
  widened: boolean;
};

/** An unordered pair of drawn entries and the live acts they signed together. */
export type NetworkTie = { a: number; b: number; acts: number[] };

export type NetworkAct = {
  id: number;
  /** as stored; "0000-00-00" is an act with no registration date */
  date: string;
  year: number | null;
  firm_name: string | null;
  places: string[];
  places_inferred: boolean;
  activity: string | null;
  currency: string | null;
  total: number | null;
  signers_live: number;
  signers_in_view: number;
};

/** One (entry, act) pair of a drawn entry on an act in view. */
export type NetworkAppearance = {
  person: number;
  act: number;
  /** "gp", "lp", "both" (two rows with different roles), or null with no live stake */
  role: string | null;
  cash: number | null;
  non_cash: string | null;
  heirs_of: boolean;
  proxy: boolean;
  joint: boolean;
  /** present only when the entry has two live rows on the act */
  rows?: number;
  /** the Jewish marks as the Database record carries them: "stated" (in the act),
   * "attributed" (the editorial attribution alone), or null (added 2026-11-01;
   * absent in older fixtures) */
  jewish?: "stated" | "attributed" | null;
};

export type NetworkCircle = {
  centre: number;
  steps: number;
  cap: number;
  hubs: NetworkHubs;
  others: "on" | "off";
  widen: number[];
  nodes: NetworkNode[];
  ties: NetworkTie[];
  acts: NetworkAct[];
  appearances: NetworkAppearance[];
  counts: {
    reached: number;
    drawn: number;
    persons: number;
    others: number;
    hubs: number;
    acts: number;
    ties: number;
    /** the non-person entries drawn, by kind (added 2026-11-01; absent in older fixtures) */
    kinds?: Partial<Record<Exclude<NetworkKind, "person">, number>>;
  };
  cut: { reached: number; drawn: number } | null;
  sentence: string;
  answer: string;
  how: string[];
};

// --- Network landing (docs/network/step2b_contract.md §2) ----------------------

/** A standing figure of the corpus's network (GET /api/network/landing): a
 * label, a value and one clause, every word the server's, plain text. */
export type NetworkLandingFigure = {
  key: string;
  label: string;
  value: string;
  detail: string;
};

/** Entries active by decade on the house axis; the undated acts are named in `note`. */
export type NetworkLandingChart = {
  title: string;
  subtitle: string;
  periods: number[];
  /** entries with an act in the decade */
  active: number[];
  acts: number[];
  /** entries whose first dated act is in the decade */
  new_entries: number[];
  /** mean co-signers per active entry on that decade's acts, one decimal */
  cosigners_each: number[];
  /** the two sentences under the chart, every figure computed */
  caption: string[];
  /** null when every act is dated */
  note: string | null;
  /** Find's partial-period marks ("1445–1449", "1800–1808"), when the server sends them */
  partial?: { first?: string; last?: string };
};

/** One entry in a landing row: the name as stored, the patronymic for the namesake rule. */
export type NetworkLandingEntry = {
  id: number;
  name: string;
  father_mother: string | null;
  kind: NetworkKind;
};

/** One of the 30 entries with the most distinct co-signers over all their acts. */
export type NetworkLandingWidestRow = NetworkLandingEntry & {
  cosigners: number;
  acts: number;
  first_year: number | null;
  last_year: number | null;
  /** on more than 20 distinct acts: the drawing stops at it */
  hub: boolean;
  /** the one act that brings the most co-signers, present only when it brings more than half */
  largest_act: { id: number; year: number; firm_name: string | null; brings: number } | null;
};

/** One of the 30 pairs with the most shared acts. */
export type NetworkLandingPairRow = {
  a: NetworkLandingEntry;
  b: NetworkLandingEntry;
  acts: number;
  first_year: number | null;
  last_year: number | null;
  /** the two entries' act sets are identical */
  same_acts: boolean;
};

export type NetworkLandingList<Row> = {
  heading: string;
  /** the pairs list's "never signed apart" line; null on the widest list */
  note: string | null;
  rows: Row[];
};

/** The corpus on the Network page before an entry is chosen. */
export type NetworkLanding = {
  answer: string[];
  figures: NetworkLandingFigure[];
  chart: NetworkLandingChart;
  widest: NetworkLandingList<NetworkLandingWidestRow>;
  pairs: NetworkLandingList<NetworkLandingPairRow>;
  as_of: string;
};

// --- Network firm view (docs/network/step3_contract.md §3) ---------------------

/** A later act on a registration (termination, variation, balance, renewal; a
 * blank stored type reads "later act"); it carries no partners. */
export type NetworkFirmLater = {
  id: number;
  kind: string;
  /** as stored; "0000-00-00" is a later act with no registration date */
  date: string;
};

/** One registration carrying the firm name: the act with at least one live appearance. */
export type NetworkFirmAct = {
  id: number;
  /** as stored; "0000-00-00" is an act with no registration date */
  date: string;
  year: number | null;
  firm_name: string;
  places: string[];
  places_inferred: boolean;
  activity: string | null;
  total: number | null;
  currency: string | null;
  /** live signers on the act */
  signers: number;
  /** the live later acts of the registration, in date order */
  later: NetworkFirmLater[];
};

/** One entry's cell on one registration, as the circle's appearances carry it. */
export type NetworkFirmCell = {
  /** "gp", "lp", "both" (two rows with different roles), or null with no live stake */
  role: string | null;
  cash: number | null;
  non_cash: string | null;
  heirs_of: boolean;
  proxy: boolean;
  joint: boolean;
  jewish: "stated" | "attributed" | null;
  /** the entry's live rows on the act */
  rows: number;
};

/** One entry on the firm's registrations: a row of the figure. */
export type NetworkFirmRow = {
  id: number;
  name: string;
  name_fields: NetworkNode["name_fields"];
  kind: NetworkKind;
  woman: boolean;
  hub: boolean;
  acts_total: number;
  /** keyed by act id as a string */
  cells: Record<string, NetworkFirmCell>;
};

/** Between two consecutive dated registrations: the entries on both, on the first only, on the second only. */
export type NetworkFirmChange = { from: number; to: number; stayed: number; left: number; joined: number };

export type NetworkFirm = {
  name: string;
  spellings: string[];
  /** in date order, undated last */
  acts: NetworkFirmAct[];
  /** by first registration, then acts on the firm (most first), then id */
  rows: NetworkFirmRow[];
  changes: NetworkFirmChange[];
  counts: {
    acts: number;
    entries: number;
    later: number;
    undated: number;
    /** acts carrying the name with no live appearance, when there are any */
    empty?: number;
  };
  /** those acts, in date order, for the side column (sent only when there are any) */
  empty?: { id: number; date: string; year: number | null; firm_name: string | null }[];
  sentence: string;
  answer: string;
  how: string[];
};

// --- Network chain (docs/network/step4_contract.md §3) -------------------------

/** One entry on a chain, as the circle's node reads it minus the view's fields. */
export type NetworkChainEntry = {
  id: number;
  name: string;
  name_fields: NetworkNode["name_fields"];
  kind: NetworkKind;
  first_year: number | null;
  last_year: number | null;
  acts_total: number;
};

/** The act shown on a hop: the earliest dated act the two entries share, undated last, then the lowest id. */
export type NetworkChainAct = {
  id: number;
  /** as stored; "0000-00-00" is an act with no registration date */
  date: string;
  year: number | null;
  firm_name: string | null;
};

/** One hop: one act both entries stand on. */
export type NetworkChainHop = { from: number; to: number; act: NetworkChainAct };

/** A chain with the fewest hops: the hops in order, the number of equally short
 * chains (over entry sequences), whether the shown one passes through an entry
 * on more than 20 acts, and the length of the shortest chain through none
 * (null when none exists). */
export type NetworkChainRun = {
  hops: NetworkChainHop[];
  equal: number;
  touches_hubs: boolean;
  avoiding_hubs: number | null;
};

/** The hop-minimal chain whose acts are registered in non-decreasing date order,
 * tried from `a` and from `b`; `from` and `to` say which way it runs. */
export type NetworkChainForward = NetworkChainRun & { from: number; to: number };

export type NetworkChain = {
  a: NetworkChainEntry;
  b: NetworkChainEntry;
  connected: boolean;
  /** null when no chain runs forward in time */
  forward: NetworkChainForward | null;
  /** the fewest hops through any acts in any order; null when not connected */
  any: NetworkChainRun | null;
  /** every entry on either chain, `a` and `b` included (the strip names the
   * marks from it; an entry missing here reads as its number alone) */
  entries?: NetworkChainEntry[];
  sentence: string;
  answer: string;
  how: string[];
};
