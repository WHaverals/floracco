/* Tools kept in the codebase but not shipped in the current pilot.
 *
 * Dev-aware on purpose: in `npm run dev` (import.meta.env.DEV === true) NOTHING
 * is hidden, so you keep developing all tools normally. In the built/deployed
 * app (DEV === false) the listed tools are left out of the nav and of the tool
 * grids on the home and Explore pages (the home page names them in one
 * "in development" line), AND their routes render the "not in this pilot"
 * placeholder, so they can't be reached — even by typing the URL. To see the
 * built state locally: `npm run build && npm run preview` (the preview proxies
 * /api to the local server like dev does).
 *
 * To bring a tool into the pilot, delete its key here and push (Render
 * auto-redeploys). No other change needed.
 *
 * A key can also name one view inside a tool: "reference-words" and
 * "reference-tags" are the Words and the Tags view of Reference's economic
 * activities, with their blocks on a phrase's page. Both are shown since
 * 2026-12-09 (WH); putting a key back in the list hides its view again (the
 * tab is left out and its address shows the list of phrases instead).
 * "reference-overview" is the overview that opens the economic activities,
 * shown since 2026-12-18 (WH); listing the key again makes the section open as
 * it did before, on the most used phrases.
 */
export const HIDDEN_TOOLS: ReadonlySet<string> = import.meta.env.DEV
  ? new Set<string>()
  : new Set<string>(["reconcile"]);

export function isToolHidden(key: string): boolean {
  return HIDDEN_TOOLS.has(key);
}
