import { describe, expect, it } from "vitest"
import { renderMarkdown, renderMarkdownHTML } from "../src/render.ts"

const html = (doc: string, href?: (s: number) => string | null) =>
  renderMarkdown(doc, { timestampHref: href, phrases: { Tip: "Tipp" } }).innerHTML

describe("renderMarkdown", () => {
  it("renders highlight as mark", () => {
    expect(html("a ==b== c")).toContain('<mark class="md-highlight">b</mark>')
  })

  it("renders headings, emphasis, color and lists", () => {
    expect(html("## Title ##")).toBe("<h2>Title</h2>")
    expect(html("# Round 1\n\nx")).toBe("<h1>Round 1</h1><p>x</p>")
    expect(html("**bold** <span style=\"color:#e06c75\">red</span>")).toBe('<p><strong class="md-strong">bold</strong> <span class="md-color-red">red</span></p>')
    expect(html("3. a\n4. b")).toBe('<ol start="3"><li><p>a</p></li><li><p>b</p></li></ol>')
  })

  it("renders tasks with their state", () => {
    const out = html("- [x] done\n- [ ] open")
    expect(out).toContain('<li class="md-task md-task-done"><p><span class="md-task-box" role="checkbox" aria-checked="true" aria-disabled="true">✓</span> done</p></li>')
    expect(out).toContain('aria-checked="false"')
  })

  it("links timestamps when given an href, plain text otherwise", () => {
    expect(html("at @[1:23]", (s) => `https://v.example/?t=${s}`)).toBe('<p>at <a class="md-ts" href="https://v.example/?t=83">1:23</a></p>')
    expect(html("at @[1:23]", () => null)).toBe('<p>at <span class="md-ts">1:23</span></p>')
  })

  it("only links safe urls", () => {
    expect(html("[a](https://x.dev) [b](javascript:alert(1))")).toBe('<p><a class="md-link" href="https://x.dev">a</a> <span class="md-link">b</span></p>')
  })

  it("uses the destination of a link whose label is a url, never nests anchors", () => {
    expect(html("[https://x.dev](https://z.dev)")).toBe('<p><a class="md-link" href="https://z.dev"><span class="md-link">https://x.dev</span></a></p>')
    expect(html("[at @[1:23]](https://z.dev)", () => "https://v.example")).toBe('<p><a class="md-link" href="https://z.dev">at <span class="md-ts">1:23</span></a></p>')
  })

  it("links an angle bracket destination", () => {
    expect(html("[a](<https://x.dev/b c>)")).toBe('<p><a class="md-link" href="https://x.dev/b c">a</a></p>')
  })

  it("keeps links and timestamps in a label whose own url is no link", () => {
    expect(html("[at @[1:23] https://x.dev](./a.md)", () => "https://v.example"))
      .toBe('<p><span class="md-link">at <a class="md-ts" href="https://v.example">1:23</a> <a class="md-link" href="https://x.dev">https://x.dev</a></span></p>')
  })

  it("renders safe images, resolveImage maps the rest", () => {
    expect(html("a ![cat](https://x.dev/c.png)")).toBe('<p>a <img class="md-image" src="https://x.dev/c.png" alt="cat"></p>')
    expect(html("![x](javascript:alert(1)) ![y](./y.png)")).toBe("<p>![x](javascript:alert(1)) ![y](./y.png)</p>")
    const root = renderMarkdown("![y](./y.png) ![z](https://x.dev/z.png)", { resolveImage: (u) => (u.startsWith("./") ? `blob:${u}` : null) })
    expect(root.innerHTML).toBe('<p><img class="md-image" src="blob:./y.png" alt="y"> ![z](https://x.dev/z.png)</p>')
  })

  it("keeps raw html as text", () => {
    const root = renderMarkdown('<img src=x onerror="alert(1)">\n\nhi <b onclick="x">b</b>')
    expect(root.querySelector("img, b")).toBeNull()
    expect(root.textContent).toContain("<img src=x")
  })

  it("renders callouts, quotes, code and tables", () => {
    expect(html("> [!tip]\n> body")).toBe('<div class="md-callout md-callout-tip"><div class="md-callout-title">Tipp</div><p> body</p></div>')
    expect(html("> [!warning] Careful\n> - item")).toContain('<div class="md-callout-title">Careful</div><ul><li><p>item</p></li></ul>')
    expect(html("> quoted")).toBe("<blockquote><p>quoted</p></blockquote>")
    expect(html("```js\nlet a = 1\n```")).toBe('<pre class="md-code-block"><code>let a = 1</code></pre>')
    expect(html("| a | b |\n| - | - |\n| @[0:05] | 2 |", () => "#t")).toContain('<td data-row="1" data-col="0"><a class="md-ts" href="#t">0:05</a></td>')
  })

  it("drops quote marks and indent inside blocks, reads CRLF", () => {
    const code = (doc: string) => renderMarkdown(doc).querySelector("code")?.textContent
    expect(code("> ```\n> a\n>\n> b\n> ```")).toBe("a\n\nb")
    expect(code("- x\n  ```\n  a\n\n    b\n  ```")).toBe("a\n\n  b")
    expect(code("        deep\n    flat")).toBe("    deep\nflat")
    expect(html("> [!tip] T\n> | a |\n> | - |\n> | 1 |")).toContain("<td")
    expect(html("> [!tip]\r\n> body\r\n")).toBe('<div class="md-callout md-callout-tip"><div class="md-callout-title">Tipp</div><p> body</p></div>')
  })
})

const RICH = [
  "# Title & <stuff> ##", "",
  "**bold** *em* ~~gone~~ ==mark== <u>under</u> x^2^ <span style=\"color:#e06c75\">red</span> `a < b & \"c\"`", "",
  "[ok](https://x.dev/?a=1&b=\"2\") [bad](javascript:alert(1)) https://auto.dev and www.web.dev mailto:a@b.dev", "",
  "at @[1:23] and @[0:05]", "",
  "- [x] done\n- [ ] open\n  1. nested\n  2. more\n- plain\u00a0nbsp", "",
  "3. three\n4. four", "",
  "| a | b | c |\n| :- | :-: | -: |\n| 1 & 2 | @[0:07] | **x** |", "",
  "> [!warning] Careful <here>\n> body\n> - item", "",
  "> [!tip]\n> no title", "",
  "> plain quote", "",
  "```js\nif (a < b && c > d) x = \"y\"\n```", "",
  "<img src=x onerror=\"alert(1)\">", "",
  "![cat \"quoted\" & co](https://x.dev/c.png) ![x](javascript:alert(1)) ![y](./y.png) ![d](data:image/png;base64,AA==)", "",
  "---", "",
  "1 < 2 > 0 & \"q\" 'a' \\*esc\\*",
].join("\n")

describe("renderMarkdownHTML", () => {
  const opts = [
    {},
    { timestampHref: (s: number) => `https://v.example/?t=${s}&x="1"`, phrases: { Tip: "Tipp" } },
    { resolveImage: (u: string) => (u.startsWith("./") ? `blob:${u}` : null) },
  ]

  it("matches renderMarkdown().outerHTML", () => {
    for (const o of opts) expect(renderMarkdownHTML(RICH, o)).toBe(renderMarkdown(RICH, o).outerHTML)
    expect(renderMarkdownHTML("")).toBe('<div class="md-doc"></div>')
  })

  it("escapes < and > in attributes", () => {
    expect(renderMarkdownHTML("![a<b>](https://x.dev/c.png)")).toContain('alt="a&lt;b&gt;"')
  })

  it("runs without a document", () => {
    const expected = renderMarkdown(RICH, opts[1]).outerHTML
    const saved = globalThis.document
    // @ts-expect-error removed for this test
    delete globalThis.document
    try {
      expect(typeof document).toBe("undefined")
      expect(renderMarkdownHTML(RICH, opts[1])).toBe(expected)
    } finally {
      globalThis.document = saved
    }
  })
})
