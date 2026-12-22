import type { ReactNode } from "react";

/* A definition is plain text that a person writes. Two marks are read in it: *asterisks* set
 * a word in italics, so that Italian is told from the English around it, and
 * [words](https://address) makes those words a link. A paragraph that opens with one of the
 * headings the definitions use and a colon ("Not settled: …", "Why …: …", "How …: …") shows the heading
 * as its label, and the question for the historian is set off. Nothing else is read into the
 * text, and no HTML is taken from it. */

const MARK = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|\*([^*\n]+)\*/g;
// the openings that make a label; any other paragraph with a colon in it is left as it is
const LEAD =
  /^((?:Why|What|How|Not settled|Also not settled|Question|Tags|The tags|In English|In the sources|To list)\b[^.:\n]{0,36}):\s+([\s\S]+)$/;

function site(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function marked(text: string, key: string, links = true): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let n = 0;
  for (const m of text.matchAll(MARK)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const id = `${key}-${n}`;
    if (m[3] !== undefined) out.push(<em key={id}>{m[3]}</em>);
    else if (links)
      out.push(
        <a key={id} href={m[2]} target="_blank" rel="noopener noreferrer" title={site(m[2])}>
          {marked(m[1], id, false)}
        </a>,
      );
    else out.push(...marked(m[1], id, false));
    last = at + m[0].length;
    n += 1;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** A definition on its page: paragraphs, labels, italics and links. */
export default function DefinitionText({ text }: { text: string }) {
  const blocks = text
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean);
  return (
    <div className="ref-tag-definition">
      {blocks.map((block, i) => {
        const key = `b${i}`;
        if (i === 0 && block.length < 60 && /^Draft\b/.test(block)) {
          return (
            <p key={key} className="def-note">
              {marked(block, key)}
            </p>
          );
        }
        const lead = LEAD.exec(block);
        if (!lead) return <p key={key}>{marked(block, key)}</p>;
        return (
          <p key={key} className={/^Question\b/.test(lead[1]) ? "def-question" : undefined}>
            <span className="def-label">{marked(lead[1], `${key}l`, false)}</span>
            {marked(lead[2], key)}
          </p>
        );
      })}
    </div>
  );
}

/** A definition inside a line of running text, as in a wording's history. */
export function DefinitionInline({ text }: { text: string }) {
  return <>{marked(text.replace(/\s*\n\s*/g, " "), "i")}</>;
}
