/**
 * Minimal, dependency-free Markdown → HTML renderer for ticket plans.
 *
 * Safety model: every piece of source text is HTML-escaped BEFORE any markup is
 * added, and the only tags emitted are the fixed set below. Links are kept only
 * for http(s) URLs. Plans are written by agents and pasted by people, so this
 * must never pass raw HTML through.
 *
 * Supported: # headings (1-6), paragraphs, - / * / 1. lists (one level, with
 * [ ] / [x] checkboxes), > quotes, ``` code fences, | tables |, --- rules,
 * **bold**, *italic*, `code`, [text](url), bare https:// links, and embedded
 * images ![alt](data:image/png|jpeg|gif|webp;base64,...). Images are only
 * allowed as base64 data URLs: nothing is fetched from the network.
 */

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, ch => ESCAPES[ch]);
}

export function isSafeUrl(url: string): boolean {
  return /^https?:\/\/[^\s"<>]+$/i.test(url);
}

/** Largest embedded image accepted, as base64 text (about 6 MB of image). */
export const MAX_IMAGE_DATA_URL = 8 * 1024 * 1024;

/** Only base64 PNG, JPEG, GIF or WebP data URLs; the payload must be plain base64. */
export function isSafeImageDataUrl(url: string): boolean {
  return url.length <= MAX_IMAGE_DATA_URL && /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(url);
}

/** Inline formatting. Input is raw text; output is safe HTML. */
export function renderInline(raw: string): string {
  // Finished fragments (code spans, links) are parked here behind placeholders,
  // so the bold/italic passes below never rewrite inside them.
  const stash: string[] = [];
  const park = (html: string) => { stash.push(html); return `\u0000${stash.length - 1}\u0000`; };
  const link = (url: string, label: string) =>
    park(`<a href="${url}" data-external-link="true" rel="noopener noreferrer">${label}</a>`);

  let text = raw.replace(/\u0000/g, "");
  // Pull out `code` first so nothing inside it is formatted.
  text = text.replace(/`([^`]+)`/g, (_m, code: string) => park(`<code>${escapeHtml(code)}</code>`));
  text = escapeHtml(text);
  // ![alt](data:image/...;base64,...): base64 has no characters escapeHtml changes, so the URL is intact.
  text = text.replace(/!\[([^\]]*)\]\((data:[^)\s]+)\)/g, (m, alt: string, url: string) =>
    isSafeImageDataUrl(url) ? park(`<img class="md-img" src="${url}" alt="${alt}" loading="lazy" />`) : m,
  );
  // [label](url) — the URL was escaped too, so check it in its escaped form.
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label: string, url: string) =>
    isSafeUrl(url) ? link(url, label) : m,
  );
  // Bare links that are not already inside an href or anchor text.
  text = text.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_m, pre: string, url: string) => {
    const trimmed = url.replace(/[.,;:!?]+$/, "");
    const tail = url.slice(trimmed.length);
    return `${pre}${link(trimmed, trimmed)}${tail}`;
  });
  text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, "$1<em>$2</em>");
  text = text.replace(/(^|[^_\w])_([^_\s][^_]*)_(?!\w)/g, "$1<em>$2</em>");
  // A link label can itself hold a parked code span, so unpark until none remain.
  for (let pass = 0; pass < 3 && text.includes("\u0000"); pass++) {
    text = text.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => stash[Number(i)]);
  }
  return text;
}

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  return s.split("|").map(c => c.trim());
}

const TABLE_DIVIDER = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const LIST_ITEM = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/;

function listItem(content: string): string {
  const box = /^\[( |x|X)\]\s+(.*)$/.exec(content);
  if (box) {
    const checked = box[1].toLowerCase() === "x";
    return `<li class="md-task"><input type="checkbox" disabled${checked ? " checked" : ""} /> ${renderInline(box[2])}</li>`;
  }
  return `<li>${renderInline(content)}</li>`;
}

export function renderMarkdown(source: string): string {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) { i++; continue; }

    const fence = /^\s*```([a-zA-Z0-9_-]*)/.exec(line);
    if (fence) {
      const lang = (fence[1] || "").toLowerCase();
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i++]);
      i++; // closing fence (or end of input)
      const escaped = escapeHtml(body.join("\n"));
      if (lang === "mermaid") {
        out.push(`<div class="md-mermaid" data-mermaid="${escaped}"><pre><code>${escaped}</code></pre></div>`);
      } else {
        out.push(`<pre><code>${escaped}</code></pre>`);
      }
      continue;
    }

    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      out.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
      i++;
      continue;
    }

    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push("<hr />"); i++; continue; }

    if (line.includes("|") && i + 1 < lines.length && TABLE_DIVIDER.test(lines[i + 1])) {
      const head = splitRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(splitRow(lines[i++]));
      const th = head.map(c => `<th>${renderInline(c)}</th>`).join("");
      const tb = rows.map(r => `<tr>${head.map((_, k) => `<td>${renderInline(r[k] ?? "")}</td>`).join("")}</tr>`).join("");
      out.push(`<table><thead><tr>${th}</tr></thead><tbody>${tb}</tbody></table>`);
      continue;
    }

    if (/^\s*>/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ""));
      out.push(`<blockquote>${renderMarkdown(body.join("\n"))}</blockquote>`);
      continue;
    }

    const first = LIST_ITEM.exec(line);
    if (first) {
      const ordered = !first[1];
      const items: string[] = [];
      while (i < lines.length) {
        const m = LIST_ITEM.exec(lines[i]);
        if (m && !m[1] === ordered) { items.push(m[3]); i++; continue; }
        // Indented continuation of the previous item.
        if (items.length && /^\s{2,}\S/.test(lines[i]) && !LIST_ITEM.test(lines[i])) { items[items.length - 1] += " " + lines[i].trim(); i++; continue; }
        break;
      }
      const tag = ordered ? "ol" : "ul";
      out.push(`<${tag}>${items.map(listItem).join("")}</${tag}>`);
      continue;
    }

    const para: string[] = [];
    while (
      i < lines.length && lines[i].trim() &&
      !/^\s*(```|#{1,6}\s|>)/.test(lines[i]) && !LIST_ITEM.test(lines[i]) &&
      !(lines[i].includes("|") && i + 1 < lines.length && TABLE_DIVIDER.test(lines[i + 1]))
    ) para.push(lines[i++].trim());
    out.push(`<p>${renderInline(para.join(" "))}</p>`);
  }

  return out.join("\n");
}
