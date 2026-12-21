import { StrictMode, createRef } from "react"
import { fireEvent, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { CompletionContext } from "@codemirror/autocomplete"
import type { CompletionResult, CompletionSource } from "@codemirror/autocomplete"
import { undoDepth } from "@codemirror/commands"
import { EditorState } from "@codemirror/state"
import { EditorView, runScopeHandlers } from "@codemirror/view"
import { mdEditor } from "../src/editor.ts"
import { MarkdownEditor, createMdState, mdCommands, setDoc, updateMdEditor } from "../src/index.ts"
import { revealField, setFocused } from "../src/preview/reveal.ts"
import type { MarkdownEditorHandle, MdEditorOptions } from "../src/index.ts"
import { nodes } from "./helpers.ts"

const views: EditorView[] = []
afterEach(() => {
  for (const v of views.splice(0)) {
    const parent = v.dom.parentElement
    v.destroy()
    parent?.remove()
  }
})

function mount(doc: string, o: MdEditorOptions = {}): EditorView {
  const parent = document.body.appendChild(document.createElement("div"))
  const view = new EditorView({ parent, state: createMdState(doc, o) })
  views.push(view)
  return view
}

const clock = (seek: (s: number) => void = () => {}) => ({ now: () => 83.9, seek })
const firstLine = (v: EditorView) => v.contentDOM.querySelector(".cm-line")?.textContent
const pill = (v: EditorView) => v.contentDOM.querySelector<HTMLElement>(".md-ts")

// Calls every input handler the way CM does for a typed '#', then applies the default insert if none took it
function typeHash(view: EditorView, pos: number): boolean {
  const insert = () => view.state.update({ changes: { from: pos, insert: "#" }, selection: { anchor: pos + 1 }, userEvent: "input.type" })
  const handled = view.state.facet(EditorView.inputHandler).some((h) => h(view, pos, pos, "#", insert))
  if (!handled) view.dispatch(insert())
  return handled
}

async function slashLabels(o: MdEditorOptions): Promise<string[]> {
  const state = EditorState.create({ doc: "/t", selection: { anchor: 2 }, extensions: mdEditor(o) })
  const sources = state.languageDataAt<CompletionSource>("autocomplete", 2)
  const results = await Promise.all(sources.map((s) => s(new CompletionContext(state, 2, false))))
  return results.flatMap((r: CompletionResult | null) => r?.options.map((c) => c.label) ?? [])
}

describe("headless", () => {
  it("parses headings", () => {
    expect(nodes(createMdState("# x"))).toContain("ATXHeading1:# x")
  })

  it("setDoc replaces the doc with a fresh history and no onChange", () => {
    const onChange = vi.fn()
    const view = mount("a", { onChange })
    view.dispatch({ changes: { from: 1, insert: "b" }, userEvent: "input.type" })
    expect(undoDepth(view.state)).toBe(1)
    expect(onChange).toHaveBeenCalledTimes(1)
    setDoc(view, "new", { onChange })
    expect(view.state.doc.toString()).toBe("new")
    expect(undoDepth(view.state)).toBe(0)
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it("setDoc keeps the focus flag", () => {
    const view = mount("a")
    view.focus()
    setDoc(view, "b")
    expect(view.state.field(revealField).focused).toBe(true)
  })

  it("switches live preview at runtime and keeps undo", () => {
    const doc = "**b**\n\n| a | b |\n| - | - |\n| 1 | 2 |"
    const view = mount(doc)
    view.dispatch({ changes: { from: doc.length, insert: "\n\nend" }, userEvent: "input.type" })
    expect(firstLine(view)).toBe("b")
    expect(view.contentDOM.querySelector(".md-table-wrap")).not.toBeNull()
    updateMdEditor(view, { livePreview: false })
    expect(firstLine(view)).toBe("**b**")
    expect(view.contentDOM.querySelector(".md-table-wrap")).toBeNull()
    expect(undoDepth(view.state)).toBe(1)
    updateMdEditor(view, { livePreview: true })
    expect(firstLine(view)).toBe("b")
    expect(view.contentDOM.querySelector(".md-table-wrap")).not.toBeNull()
  })

  it("folds callouts in live preview only, setDoc resets toggles to the marks", () => {
    const doc = "> [!tip]- Hi\n> body\n> ![a](https://x.y/a.png)\n\nend"
    const view = mount(doc, { livePreview: false })
    const lines = () => [...view.contentDOM.querySelectorAll(".cm-line")].map((l) => l.textContent)
    const images = () => view.contentDOM.querySelectorAll(".md-image").length
    expect(lines()).toHaveLength(5)
    updateMdEditor(view, { livePreview: true })
    expect(lines()).toEqual(["Hi", "", "end"])
    expect(images()).toBe(0)
    fireEvent.mouseDown(view.contentDOM.querySelector(".md-callout-head")!)
    expect(lines()).toHaveLength(5)
    expect(images()).toBe(1)
    setDoc(view, doc)
    expect(lines()).toEqual(["Hi", "", "end"])
    expect(images()).toBe(0)
  })

  it("hides an image on a collapsed callout's title line without a stray line", () => {
    const view = mount("> [!tip]- Hi ![a](https://x.y/a.png)\n> body\n\nend")
    expect([...view.contentDOM.children].map((c) => c.className.split(" ")[0])).toEqual(["cm-line", "cm-line", "cm-line"])
  })

  it("spellcheck is off by default and switches at runtime", () => {
    const view = mount("a")
    const attrs = () => ["spellcheck", "autocorrect", "autocapitalize"].map((a) => view.contentDOM.getAttribute(a))
    expect(attrs()).toEqual(["false", "off", "off"])
    updateMdEditor(view, { spellcheck: true })
    expect(attrs()).toEqual(["true", "on", "sentences"])
    updateMdEditor(view, { spellcheck: false })
    expect(attrs()).toEqual(["false", "off", "off"])
  })

  it("readOnly refuses commands and Tab, and switches at runtime", () => {
    const view = mount("a", { readOnly: true })
    view.dispatch({ selection: { anchor: 0, head: 1 } })
    expect(view.contentDOM.getAttribute("aria-readonly")).toBe("true")
    expect(mdCommands.bold(view)).toBe(false)
    expect(runScopeHandlers(view, new KeyboardEvent("keydown", { key: "Tab" }), "editor")).toBe(false)
    expect(view.state.doc.toString()).toBe("a")
    updateMdEditor(view, { readOnly: false })
    expect(view.contentDOM.hasAttribute("aria-readonly")).toBe(false)
    expect(mdCommands.bold(view)).toBe(true)
    expect(view.state.doc.toString()).toBe("**a**")
  })

  it("switches phrases at runtime on the same view", () => {
    const view = mount("@[1:23]", { timestamps: clock() })
    expect(pill(view)?.getAttribute("aria-label")).toBe("Jump to 1:23")
    expect(view.contentDOM.getAttribute("aria-label")).toBe("Markdown editor")
    updateMdEditor(view, { phrases: { "Jump to $1": "Springe zu $1", "Markdown editor": "Notizen" } })
    expect(pill(view)?.getAttribute("aria-label")).toBe("Springe zu 1:23")
    expect(view.contentDOM.getAttribute("aria-label")).toBe("Notizen")
  })

  it("does not dispatch when no runtime key is present", () => {
    const view = mount("x")
    const spy = vi.spyOn(view, "dispatch")
    updateMdEditor(view, {})
    expect(spy).not.toHaveBeenCalled()
  })

  it("registers the slash and emoji sources as two functions", () => {
    const sources = createMdState("x").languageDataAt<unknown>("autocomplete", 1)
    expect(sources).toHaveLength(2)
    expect(sources.every((s) => typeof s === "function")).toBe(true)
  })

  it("calls onChange once per doc change", () => {
    const onChange = vi.fn()
    const view = mount("a", { onChange })
    view.dispatch({ selection: { anchor: 0 } })
    expect(onChange).not.toHaveBeenCalled()
    view.dispatch({ changes: { from: 1, insert: "b" } })
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenLastCalledWith("ab", view.state)
    view.dispatch({ changes: { from: 2, insert: "c" } })
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it("reports active formats on change and after setDoc, silent on plain typing", () => {
    const onActiveFormats = vi.fn()
    const view = mount("a **b** c", { onActiveFormats })
    view.dispatch({ selection: { anchor: 4 } })
    expect([...onActiveFormats.mock.lastCall![0]]).toEqual(["bold"])
    view.dispatch({ changes: { from: 4, insert: "x" }, selection: { anchor: 5 }, userEvent: "input.type" })
    expect(onActiveFormats).toHaveBeenCalledTimes(1)
    setDoc(view, "# new", { onActiveFormats })
    expect([...onActiveFormats.mock.lastCall![0]]).toEqual(["h1"])
  })

  it("tracks active formats only with the option", () => {
    const listeners = (o: MdEditorOptions) => createMdState("**b**", o).facet(EditorView.updateListener).length
    expect(listeners({ onActiveFormats: () => {} })).toBe(listeners({}) + 1)
  })

  it("shows the link popover unless it is turned off", () => {
    for (const linkPopover of [undefined, false]) {
      const view = mount("see [t](https://a.b)", { linkPopover })
      view.dispatch({ effects: setFocused.of(true) })
      view.dispatch({ selection: { anchor: 6 } })
      expect(!!view.dom.querySelector(".md-link-popover")).toBe(linkPopover !== false)
    }
  })

  it("Mod-Enter toggles a task before it opens a link", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    const press = (v: EditorView) => runScopeHandlers(v, new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true }), "editor")
    const task = mount("- [ ] [t](https://a.b)")
    task.dispatch({ selection: { anchor: 8 } })
    press(task)
    expect(task.state.doc.toString()).toBe("- [x] [t](https://a.b)")
    expect(open).not.toHaveBeenCalled()
    const link = mount("[t](https://a.b)")
    link.dispatch({ selection: { anchor: 2 } })
    press(link)
    expect(open).toHaveBeenCalledTimes(1)
    open.mockRestore()
  })

  it("binds Mod-b to bold", () => {
    const view = mount("word")
    view.dispatch({ selection: { anchor: 0, head: 4 } })
    expect(runScopeHandlers(view, new KeyboardEvent("keydown", { key: "b", ctrlKey: true }), "editor")).toBe(true)
    expect(view.state.doc.toString()).toBe("**word**")
  })

  it("keeps a no-op format key from falling through", () => {
    const key = (k: string) => runScopeHandlers(view, new KeyboardEvent("keydown", { key: k, ctrlKey: true }), "editor")
    const view = mount("`abc`")
    view.dispatch({ selection: { anchor: 2 } })
    expect(key("i")).toBe(true)
    expect(key("b")).toBe(true)
    expect(key("u")).toBe(true)
    expect(view.state.doc.toString()).toBe("`abc`")
    expect(view.state.selection.main.from).toBe(2)
    expect(view.state.selection.main.empty).toBe(true)
  })

  it("opens find on Mod-f and replace on Mod-h, translated, revealing the cursor line", () => {
    const key = (k: string) => runScopeHandlers(view, new KeyboardEvent("keydown", { key: k, ctrlKey: true }), "editor")
    const view = mount("x\n**b**", { phrases: { Find: "Suchen" } })
    view.dispatch({ selection: { anchor: 4 } })
    expect(view.contentDOM.querySelectorAll(".cm-line")[1].textContent).toBe("b")
    expect(key("f")).toBe(true)
    expect(document.activeElement).toBe(view.dom.querySelector(".md-find [name=search]"))
    expect(view.dom.querySelector<HTMLInputElement>(".md-find [name=search]")?.placeholder).toBe("Suchen")
    expect(view.contentDOM.querySelectorAll(".cm-line")[1].textContent).toBe("**b**")
    expect(key("h")).toBe(true)
    expect(document.activeElement).toBe(view.dom.querySelector(".md-find [name=replace]"))
    expect(view.dom.querySelector(".md-find-expand")?.getAttribute("aria-expanded")).toBe("true")
  })

  it("counts matches, tracks the current one and flags a bad regexp", () => {
    const view = mount("ab ab ab", { phrases: { "$1 of $2": "$1 von $2", "No results": "Keine" } })
    runScopeHandlers(view, new KeyboardEvent("keydown", { key: "f", ctrlKey: true }), "editor")
    const find = view.dom.querySelector<HTMLInputElement>(".md-find [name=search]")!
    const count = () => view.dom.querySelector(".md-find-count")?.textContent
    const type = (text: string) => {
      find.value = text
      find.dispatchEvent(new Event("input"))
    }
    type("ab")
    expect(count()).toBe("? von 3")
    find.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
    expect(count()).toBe("1 von 3")
    type("zz")
    expect(count()).toBe("Keine")
    // count, previous, next, close
    expect(view.dom.querySelectorAll<HTMLButtonElement>(".md-find-tools button")[1].disabled).toBe(true)
    view.dom.querySelectorAll<HTMLButtonElement>(".md-find-toggle")[2].click()
    type("(")
    expect(find.getAttribute("aria-invalid")).toBe("true")
  })
})

describe("vim", () => {
  const press = (v: EditorView, key: string, ctrlKey = false) =>
    v.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey, bubbles: true, cancelable: true }))
  const panel = (v: EditorView) => v.dom.querySelector(".cm-vim-panel")

  // First, while the package is not cached yet
  it("drops a load that lands after vim was turned off or the view was destroyed", async () => {
    const off = mount("abc", { vim: true })
    updateMdEditor(off, { vim: false })
    new EditorView({ state: createMdState("abc", { vim: true }) }).destroy()
    const on = mount("abc", { vim: true })
    await vi.waitFor(() => expect(panel(on)).not.toBeNull())
    expect(panel(off)).toBeNull()
  })

  it("loads lazily, runs normal mode keys first, survives setDoc and turns off at runtime", async () => {
    const view = mount("abc", { vim: true })
    await vi.waitFor(() => expect(panel(view)?.textContent).toContain("NORMAL"))
    press(view, "x")
    expect(view.state.doc.toString()).toBe("bc")
    press(view, "i")
    press(view, "b", true)
    expect(panel(view)?.textContent).toContain("INSERT")
    expect(view.state.doc.toString()).toBe("**text**bc")
    setDoc(view, "new", { vim: true })
    expect(panel(view)).not.toBeNull()
    updateMdEditor(view, { vim: false })
    expect(panel(view)).toBeNull()
    press(view, "x")
    expect(view.state.doc.toString()).toBe("new")
  })

  it("stays off without the option", () => {
    expect(panel(mount("x"))).toBeNull()
  })
})

describe("timestamps are opt-in", () => {
  it("renders no pill without the option", () => {
    const view = mount("@[1:23]")
    expect(pill(view)).toBeNull()
    expect(firstLine(view)).toBe("@[1:23]")
  })

  it("keeps '#' literal without the option", () => {
    const view = mount("x ")
    expect(typeHash(view, 2)).toBe(false)
    expect(view.state.doc.toString()).toBe("x #")
    const on = mount("x ", { timestamps: clock() })
    expect(typeHash(on, 2)).toBe(true)
    expect(on.state.doc.toString()).toBe("x @[1:23]")
  })

  it("has no timestamp command without the option", () => {
    expect(mdCommands.timestamp(mount("x"))).toBe(false)
  })

  it("lists the slash Timestamp entry only with the option", async () => {
    expect(await slashLabels({})).not.toContain("Timestamp")
    expect(await slashLabels({ timestamps: clock() })).toContain("Timestamp")
  })
})

describe("MarkdownEditor", () => {
  it("mounts one editor under StrictMode and none after unmount", () => {
    const { container, unmount } = render(<StrictMode><MarkdownEditor defaultValue="x" className="notes" /></StrictMode>)
    expect(document.querySelectorAll(".cm-editor")).toHaveLength(1)
    expect(container.querySelector(".mdEditor.notes .cm-editor")).not.toBeNull()
    unmount()
    expect(document.querySelectorAll(".cm-editor")).toHaveLength(0)
  })

  it("previews images through the newest resolveImage", () => {
    const ref = createRef<MarkdownEditorHandle>()
    const { container, rerender } = render(<MarkdownEditor ref={ref} defaultValue="![a](./a.png)" resolveImage={(u) => `blob:${u}`} />)
    const src = () => container.querySelector("img.md-image")?.getAttribute("src")
    expect(src()).toBe("blob:./a.png")
    rerender(<MarkdownEditor ref={ref} defaultValue="![a](./a.png)" resolveImage={(u) => `blob:new/${u}`} />)
    ref.current!.view!.dispatch({ changes: { from: 0, insert: "x\n" } })
    expect(src()).toBe("blob:new/./a.png")
  })

  it("exposes a working handle", () => {
    const ref = createRef<MarkdownEditorHandle>()
    render(<MarkdownEditor ref={ref} defaultValue="x" />)
    const h = ref.current
    if (!h?.view) throw new Error("no handle")
    expect(h.getDoc()).toBe("x")
    h.setDoc("y")
    expect(h.getDoc()).toBe("y")
    expect(undoDepth(h.view.state)).toBe(0)
    h.view.dispatch({ selection: { anchor: 0, head: 1 } })
    expect(h.run("bold")).toBe(true)
    expect(h.getDoc()).toBe("**y**")
    h.view.dispatch({ selection: { anchor: 0, head: 5 } })
    expect(h.run("red")).toBe(true)
    expect(h.getDoc()).toBe('<span style="color:#e06c75">**y**</span>')
    expect(h.run("timestamp")).toBe(false)
    expect(h.run("find")).toBe(true)
    expect(document.activeElement).toBe(h.view.dom.querySelector(".md-find [name=search]"))
  })

  it("reveal flashes the line without moving the cursor, then clears", () => {
    vi.useFakeTimers()
    const ref = createRef<MarkdownEditorHandle>()
    render(<MarkdownEditor ref={ref} defaultValue={"a\nb\nc"} />)
    const h = ref.current
    if (!h?.view) throw new Error("no handle")
    const content = h.view.contentDOM
    const flashed = () => [...content.querySelectorAll(".md-flash")].map((l) => l.textContent)
    h.reveal(3)
    expect(flashed()).toEqual(["b"])
    expect(h.view.state.selection.main.head).toBe(0)
    h.reveal(99)
    expect(flashed()).toEqual(["c"])
    vi.advanceTimersByTime(1500)
    expect(flashed()).toEqual([])
    vi.useRealTimers()
  })

  it("calls only the newest onChange without a remount", () => {
    const first = vi.fn()
    const second = vi.fn()
    const ref = createRef<MarkdownEditorHandle>()
    const { rerender } = render(<MarkdownEditor ref={ref} defaultValue="x" onChange={first} />)
    const view = ref.current?.view
    rerender(<MarkdownEditor ref={ref} defaultValue="x" onChange={second} />)
    expect(ref.current?.view).toBe(view)
    view?.dispatch({ changes: { from: 1, insert: "y" } })
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledWith("xy", view?.state)
  })

  it("reports active formats on mount, through the newest callback", () => {
    const a = vi.fn(), b = vi.fn()
    const ref = createRef<MarkdownEditorHandle>()
    const { rerender } = render(<MarkdownEditor ref={ref} defaultValue="# x" onActiveFormats={a} />)
    expect([...a.mock.lastCall![0]]).toEqual(["h1"])
    rerender(<MarkdownEditor ref={ref} defaultValue="# x" onActiveFormats={b} />)
    ref.current!.setDoc("plain")
    expect(a).toHaveBeenCalledTimes(1)
    expect(b.mock.lastCall![0].size).toBe(0)
  })

  it("applies new phrases without a remount and skips shallow-equal ones", () => {
    const ref = createRef<MarkdownEditorHandle>()
    const { rerender } = render(<MarkdownEditor ref={ref} phrases={{ "Markdown editor": "Notes" }} />)
    const view = ref.current?.view
    if (!view) throw new Error("no view")
    expect(view.contentDOM.getAttribute("aria-label")).toBe("Notes")
    rerender(<MarkdownEditor ref={ref} phrases={{ "Markdown editor": "Notizen" }} />)
    expect(ref.current?.view).toBe(view)
    expect(view.contentDOM.getAttribute("aria-label")).toBe("Notizen")
    const spy = vi.spyOn(view, "dispatch")
    rerender(<MarkdownEditor ref={ref} phrases={{ "Markdown editor": "Notizen" }} />)
    expect(spy).not.toHaveBeenCalled()
  })

  it("seeks through the newest timestamps object", () => {
    const first = vi.fn()
    const second = vi.fn()
    const ref = createRef<MarkdownEditorHandle>()
    const { rerender } = render(<MarkdownEditor ref={ref} defaultValue="@[1:23]" timestamps={clock(first)} />)
    rerender(<MarkdownEditor ref={ref} defaultValue="@[1:23]" timestamps={clock(second)} />)
    const el = ref.current?.view && pill(ref.current.view)
    if (!el) throw new Error("no pill")
    fireEvent.mouseDown(el, { button: 0 })
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledWith(83)
  })
})
