import { describe, expect, it } from "vitest"
import { ensureSyntaxTree } from "@codemirror/language"
import type { EditorState } from "@codemirror/state"
import { createMdState } from "../src/editor.ts"
import { mdConfig } from "../src/options.ts"
import type { MdConfig } from "../src/options.ts"
import { ImageWidget, imageField } from "../src/preview/images.ts"
import { mdState, mdView } from "./helpers.ts"

function images(state: EditorState): { at: number; src: string; alt: string; block: boolean }[] {
  ensureSyntaxTree(state, state.doc.length, 5000)
  const out: { at: number; src: string; alt: string; block: boolean }[] = []
  state.field(imageField).between(0, state.doc.length, (from, _to, v) => {
    const w = v.spec.widget as ImageWidget
    out.push({ at: from, src: w.src, alt: w.alt, block: v.spec.block === true })
  })
  return out
}

const of = (doc: string, config: Partial<MdConfig> = {}) => images(mdState(doc, { extensions: [mdConfig.of(config), imageField] }))

describe("imageField", () => {
  it("puts a block widget below the image's line", () => {
    const doc = "a ![cat](https://x.dev/c.png) b\nnext"
    expect(of(doc)).toEqual([{ at: doc.indexOf("\n"), src: "https://x.dev/c.png", alt: "cat", block: true }])
    expect(of("> ![q](<http://x.dev/a b.png>)")).toMatchObject([{ src: "http://x.dev/a b.png", alt: "q" }])
    expect(of("[![i](https://x.dev/i.png)](https://l.dev)")).toHaveLength(1)
  })

  it("previews only http, https and data:image without a resolver", () => {
    expect(of("![a](data:image/png;base64,AA)")).toHaveLength(1)
    for (const url of ["javascript:alert(1)", "./local.png", "data:text/html,x", "blob:abc"]) expect(of(`![a](${url})`)).toHaveLength(0)
    expect(of("![r][ref]\n\n[ref]: https://x.dev/r.png")).toHaveLength(0)
  })

  it("maps urls through resolveImage, null shows nothing", () => {
    const resolveImage = (url: string) => (url.startsWith("./") ? `blob:${url.slice(2)}` : null)
    expect(of("![a](./a.png)\n![b](https://x.dev/b.png)", { resolveImage })).toMatchObject([{ src: "blob:a.png" }])
    expect(images(createMdState("![a](./a.png)", { resolveImage }))).toMatchObject([{ src: "blob:a.png", alt: "a" }])
  })

  it("skips images in tables and code", () => {
    expect(of("| ![a](https://x.dev/a.png) |\n| - |")).toHaveLength(0)
    expect(of("```\n![a](https://x.dev/a.png)\n```")).toHaveLength(0)
    expect(of("`![a](https://x.dev/a.png)`")).toHaveLength(0)
  })

  it("keeps an eq widget when editing elsewhere", () => {
    const s = mdState("![a](https://x.dev/a.png)\n", { extensions: [mdConfig.of({}), imageField] })
    const next = s.update({ changes: { from: s.doc.length, insert: "x" } }).state
    const widget = (st: EditorState) => st.field(imageField).iter().value!.spec.widget as ImageWidget
    const a = widget(s), b = widget(next)
    expect(b).not.toBe(a)
    expect(b.eq(a)).toBe(true)
    expect(b.eq(new ImageWidget(a.src, "other"))).toBe(false)
  })
})

describe("images in a view", () => {
  it("renders the image and keeps the markdown, hides on a load error", () => {
    const doc = "![cat](https://x.dev/c.png)"
    const view = mdView(doc, [mdConfig.of({}), imageField])
    try {
      const img = view.contentDOM.querySelector<HTMLImageElement>(".md-image-wrap > img.md-image")!
      expect(img.getAttribute("src")).toBe("https://x.dev/c.png")
      expect(img.alt).toBe("cat")
      expect(view.contentDOM.querySelector(".cm-line")?.textContent).toBe(doc)
      img.dispatchEvent(new Event("error"))
      expect(img.parentElement!.style.display).toBe("none")
    } finally {
      view.destroy()
    }
  })
})
