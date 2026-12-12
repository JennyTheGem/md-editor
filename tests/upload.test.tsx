import { render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { undo, undoDepth } from "@codemirror/commands"
import { EditorView } from "@codemirror/view"
import { MarkdownEditor, createMdState, renderMarkdown } from "../src/index.ts"
import type { MdEditorOptions } from "../src/index.ts"
import { uploadField } from "../src/upload.ts"

const views: EditorView[] = []
afterEach(() => {
  for (const v of views.splice(0)) {
    v.dom.parentElement?.remove()
    v.destroy()
  }
})

function mount(doc: string, cursor: number, o: MdEditorOptions = {}): EditorView {
  const parent = document.body.appendChild(document.createElement("div"))
  const view = new EditorView({ parent, state: createMdState(doc, o) })
  view.dispatch({ selection: { anchor: cursor } })
  views.push(view)
  return view
}

function fire(target: HTMLElement, type: "paste" | "drop", files: File[], text = ""): Event {
  const e = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(e, type === "paste" ? "clipboardData" : "dataTransfer", { value: { files, getData: () => text } })
  target.dispatchEvent(e)
  return e
}

function deferred() {
  let resolve: (url: string) => void = () => {}
  let reject: () => void = () => {}
  const promise = new Promise<string>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const png = (name: string) => new File(["x"], name, { type: "image/png" })
const flush = () => new Promise((r) => setTimeout(r, 0))
const marks = (v: EditorView) => [...v.contentDOM.querySelectorAll(".md-uploading")].map((m) => m.textContent)
const doc = (v: EditorView) => v.state.doc.toString()

describe("image upload", () => {
  it("marks each image, then inserts them in order on their own lines, one undo step each", async () => {
    const a = deferred(), b = deferred()
    const onImage = vi.fn().mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise)
    const view = mount("ab", 1, { onImage, phrases: { "Uploading $1": "Lade $1" } })
    const e = fire(view.contentDOM, "paste", [png("a.png"), new File(["t"], "t.txt", { type: "text/plain" }), png("b[1].x.jpg")])
    expect(e.defaultPrevented).toBe(true)
    expect(doc(view)).toBe("ab")
    expect(marks(view)).toEqual(["Lade a", "Lade b[1].x"])
    a.resolve("u1")
    await flush()
    expect(onImage.mock.calls.map(([f]) => f.name)).toEqual(["a.png", "b[1].x.jpg"])
    b.resolve("u2")
    await flush()
    expect(doc(view)).toBe("a\n![a](u1)\n![b\\[1\\].x](u2)\nb")
    expect(marks(view)).toEqual([])
    expect(undoDepth(view.state)).toBe(2)
    undo(view)
    expect(doc(view)).toBe("a\n![a](u1)\nb")
  })

  it("drops at the drop point", async () => {
    const view = mount("ab\ncd", 0, { onImage: async () => "u" })
    vi.spyOn(view, "posAtCoords").mockReturnValue(3)
    expect(fire(view.contentDOM, "drop", [png("a.png")]).defaultPrevented).toBe(true)
    await flush()
    expect(doc(view)).toBe("ab\n![a](u)\ncd")
  })

  it("leaves the doc as it was when the upload fails", async () => {
    const view = mount("ab", 2, { onImage: () => Promise.reject(new Error("no")) })
    fire(view.contentDOM, "paste", [png("a.png")])
    await flush()
    expect(doc(view)).toBe("ab")
    expect(marks(view)).toEqual([])
    expect(undoDepth(view.state)).toBe(0)
  })

  it("follows the mark through edits made before the upload lands", async () => {
    const up = deferred()
    const view = mount("ab", 2, { onImage: () => up.promise })
    fire(view.contentDOM, "paste", [png("a.png")])
    view.dispatch({ changes: [{ from: 0, insert: "XY" }, { from: 2, insert: "c" }] })
    up.resolve("u")
    await flush()
    expect(doc(view)).toBe("XYab\n![a](u)\nc")
  })

  it("inserts nothing when the mark was deleted", async () => {
    const up = deferred()
    const view = mount("abcd", 2, { onImage: () => up.promise })
    fire(view.contentDOM, "paste", [png("a.png")])
    view.dispatch({ changes: { from: 1, to: 3 } })
    expect(marks(view)).toEqual([])
    up.resolve("u")
    await flush()
    expect(doc(view)).toBe("ad")
  })

  it("leaves text pastes to CodeMirror, also rich text that carries a picture", async () => {
    const onImage = vi.fn(async () => "u")
    const view = mount("ab", 2, { onImage })
    expect(fire(view.contentDOM, "paste", [], "hi").defaultPrevented).toBe(true)
    fire(view.contentDOM, "paste", [png("cells.png")], "a\tb")
    expect(onImage).not.toHaveBeenCalled()
    expect(doc(view)).toBe("abhia\tb")
    fire(view.contentDOM, "paste", [png("copied.png")], "https://x.dev/copied.png")
    await flush()
    expect(onImage).toHaveBeenCalledTimes(1)
  })

  it("keeps odd names and urls parseable, an empty url inserts nothing", async () => {
    const urls = ["my file (1).png", ""]
    const view = mount("", 0, { onImage: async () => urls.shift()! })
    fire(view.contentDOM, "paste", [png("a\\b].png"), png("c.png")])
    await flush()
    expect(doc(view)).toBe("![a\\\\b\\]](<my file (1).png>)")
    expect(renderMarkdown(doc(view), { resolveImage: (u) => u }).querySelector("img")?.getAttribute("src")).toBe("my file (1).png")
    expect(marks(view)).toEqual([])
  })

  it("refuses in a read-only editor and is off without onImage", () => {
    const onImage = vi.fn()
    const ro = mount("ab", 2, { onImage, readOnly: true })
    fire(ro.contentDOM, "paste", [png("a.png")])
    expect(onImage).not.toHaveBeenCalled()
    expect(marks(ro)).toEqual([])
    expect(doc(ro)).toBe("ab")
    expect(mount("ab", 2).state.field(uploadField, false)).toBeUndefined()
  })

  it("reaches the host through MarkdownEditor", async () => {
    const onChange = vi.fn()
    const { container } = render(<MarkdownEditor onImage={async () => "u"} onChange={onChange} />)
    fire(container.querySelector<HTMLElement>(".cm-content")!, "paste", [png("a.png")])
    await flush()
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange.mock.calls[0][0]).toBe("![a](u)")
  })
})
