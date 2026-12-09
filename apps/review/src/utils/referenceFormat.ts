/* Small wordings shared by the Reference screens (the lists, Words, Tags). */

export const fmtContracts = (n: number) => `${n.toLocaleString()} contract${n === 1 ? "" : "s"}`;

export const fmtPhrases = (n: number) => `${n.toLocaleString()} phrase${n === 1 ? "" : "s"}`;

/** "1633–1659", "1703", or nothing for a form with undated contracts only. */
export const fmtYears = (first: number | null, last: number | null) =>
  first === null ? "" : first === last ? String(first) : `${first}–${last}`;

/** The day of a stored timestamp, as the record pages write it: 9 Dec 2026. */
export const fmtDay = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
};
