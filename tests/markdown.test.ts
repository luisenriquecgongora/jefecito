import test from "node:test";
import assert from "node:assert/strict";
import { escapeHtml, isSafeImageDataUrl, isSafeUrl, renderInline, renderMarkdown } from "../src/markdown.ts";

test("escapes raw HTML instead of passing it through", () => {
  const html = renderMarkdown('<script>alert(1)</script>\n\n<img src=x onerror="x()">');
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes("<img"));
  assert.ok(html.includes("&lt;script&gt;"));
});

test("keeps only http(s) links", () => {
  assert.equal(isSafeUrl("https://example.com/a?b=1"), true);
  assert.equal(isSafeUrl("javascript:alert(1)"), false);
  assert.equal(isSafeUrl("data:text/html,hi"), false);
  const bad = renderInline("[click](javascript:alert(1))");
  assert.ok(!bad.includes("<a"));
  const good = renderInline("[docs](https://example.com/x_y_z)");
  assert.equal(good, '<a href="https://example.com/x_y_z" data-external-link="true" rel="noopener noreferrer">docs</a>');
});

test("links bare URLs without swallowing trailing punctuation", () => {
  const html = renderInline("See https://claude.ai/artifact/abc.");
  assert.ok(html.includes('href="https://claude.ai/artifact/abc"'));
  assert.ok(html.endsWith("</a>."));
});

test("a quote in a URL cannot break out of the href attribute", () => {
  const html = renderInline('[x](https://a.com/"onmouseover="y)');
  assert.ok(!html.includes('"onmouseover="'));
});

test("renders headings, emphasis and inline code", () => {
  assert.equal(renderMarkdown("## Root causes"), "<h2>Root causes</h2>");
  assert.equal(renderInline("**bold** and *it* and `a<b`"), "<strong>bold</strong> and <em>it</em> and <code>a&lt;b</code>");
});

test("renders tables with header and body rows", () => {
  const html = renderMarkdown("| # | Change |\n|---|---|\n| 1 | Move maps to R2 |\n| 2 | Trim **logs** |");
  assert.ok(html.startsWith("<table><thead><tr><th>#</th><th>Change</th></tr></thead><tbody>"));
  assert.ok(html.includes("<td>Move maps to R2</td>"));
  assert.ok(html.includes("<td>Trim <strong>logs</strong></td>"));
});

test("renders bullet, ordered and task lists", () => {
  assert.equal(renderMarkdown("- one\n- two"), "<ul><li>one</li><li>two</li></ul>");
  assert.equal(renderMarkdown("1. first\n2. second"), "<ol><li>first</li><li>second</li></ol>");
  const tasks = renderMarkdown("- [x] done\n- [ ] todo");
  assert.ok(tasks.includes('<input type="checkbox" disabled checked /> done'));
  assert.ok(tasks.includes('<input type="checkbox" disabled /> todo'));
});

test("code fences keep content verbatim and escaped", () => {
  const html = renderMarkdown("```\nconst a = '<b>**x**</b>';\n```");
  assert.equal(html, "<pre><code>const a = &#39;&lt;b&gt;**x**&lt;/b&gt;&#39;;</code></pre>");
});

test("non-mermaid language fences still render plain code blocks", () => {
  const html = renderMarkdown("```ts\nconst x: number = 1;\n```");
  assert.equal(html, "<pre><code>const x: number = 1;</code></pre>");
});

test("mermaid code fences emit escaped placeholder with code fallback", () => {
  const html = renderMarkdown('```mermaid\nflowchart LR\n  A["User"] --> B["<script>x</script>"]\n```');
  assert.ok(html.startsWith('<div class="md-mermaid" data-mermaid="'));
  assert.ok(html.includes("<pre><code>flowchart LR"));
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&lt;script&gt;x&lt;/script&gt;"));
  assert.ok(html.includes("&quot;User&quot;"));
});

test("mermaid fence matching is case-insensitive", () => {
  const html = renderMarkdown("```MERMAID\ngraph TD\n  A --> B\n```");
  assert.ok(html.includes('class="md-mermaid"'));
});

test("paragraph lines join and stop at the next block", () => {
  const html = renderMarkdown("line one\nline two\n# Next");
  assert.equal(html, "<p>line one line two</p>\n<h1>Next</h1>");
});

test("escapeHtml covers all five characters", () => {
  assert.equal(escapeHtml(`&<>"'`), "&amp;&lt;&gt;&quot;&#39;");
});

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

test("embedded base64 images render as <img>", () => {
  const html = renderMarkdown(`#### Mockup 1\n\n![Setup wizard](${PNG})`);
  assert.ok(html.includes(`<img class="md-img" src="${PNG}" alt="Setup wizard" loading="lazy" />`), html);
  assert.ok(renderInline(`![x](${PNG.replace("png", "webp")})`).includes("<img"), "webp");
});

test("only base64 png/jpeg/gif/webp data URLs become images; nothing remote, nothing scriptable", () => {
  assert.equal(isSafeImageDataUrl(PNG), true);
  assert.equal(isSafeImageDataUrl("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="), false, "SVG can carry script");
  assert.equal(isSafeImageDataUrl("data:text/html;base64,PGI+"), false);
  assert.equal(isSafeImageDataUrl("data:image/png;base64,abc\"onerror=x"), false);
  assert.equal(isSafeImageDataUrl("https://example.com/a.png"), false);
  assert.ok(!renderInline("![x](https://example.com/a.png)").includes("<img"), "remote images stay text");
  assert.ok(!renderInline("![x](data:image/svg+xml;base64,PHN2Zz4=)").includes("<img"));
  const alt = renderInline(`![a "quote" <b>](${PNG})`);
  assert.ok(alt.includes('alt="a &quot;quote&quot; &lt;b&gt;"'), alt);
});
