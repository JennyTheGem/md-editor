import { afterEach, describe, expect, it, vi } from "vitest"
import { history, undo } from "@codemirror/commands"
import { forceParsing } from "@codemirror/language"
import { Compartment, EditorState } from "@codemirror/state"
import { runScopeHandlers } from "@codemirror/view"
import type { EditorView } from "@codemirror/view"
import { mdConfig } from "../src/options.ts"
import { linkAt, previewClicks } from "../src/preview/clicks.ts"
import { linkKeymap, linkPopover } from "../src/preview/linkPopover.ts"
import { revealTracking, setFocused } from "../src/preview/reveal.ts"
import { stylesPlugin } from "../src/preview/styles.ts"
import { mdState, mdView } from "./helpers.ts"

const LINK = "see [my **label**](https://a.b/c) end"
const readOnly = new Compartment()
const phrases = new Compartment()

const views: EditorView[] = []
function mount(doc: string, anchor?: number, focused = true): EditorView {
  const view = mdView(doc, [
    mdConfig.of({}), revealTracking, stylesPlugin, previewClicks, history(), linkPopover,
    readOnly.of([]), phrases.of([]),
  ])
  views.push(view)
  if (anchor !== undefined) view.dispatch({ selection: { anchor } })
  if (focused) view.dispatch({ effects: setFocused.of(true) })
  return view
}
const popover = (view: EditorView) => view.dom.querySelector<HTMLElement>(".md-link-popover")
const url = (view: EditorView) => popover(view)?.querySelector(".md-link-url")?.textContent
const labels = (view: EditorView) => [...popover(view)?.querySelectorAll("button") ?? []].map((b) => b.textContent)
const button = (view: EditorView, label: string) =>
  [...popover(view)!.querySelectorAll("button")].find((b) => b.textContent === label)!
const press = (view: EditorView, key: string) => runScopeHandlers(view, new KeyboardEvent("keydown", { key }), "editor")
const selected = (view: EditorView) => view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)
const stubOpen = () => vi.spyOn(window, "open").mockReturnValue(null)

afterEach(() => {
  views.splice(0).forEach((v) => v.destroy())
  vi.restoreAllMocks()
})

describe("linkAt", () => {
  const urlAt = (doc: string, pos: number) => {
    const s = mdState(doc)
    const link = linkAt(s, pos)
    return link && s.sliceDoc(link.url.from, link.url.to)
  }

  it("takes the target, not a url in the label", () => {
    expect(urlAt("[https://x.y](https://z.z)", 4)).toBe("https://z.z")
    expect(urlAt("[x **https://x.y** b](https://z.z)", 8)).toBe("https://z.z")
  })

  it("falls back to a url in the label, like the preview", () => {
    for (const doc of ["[see https://x.y]", "[see https://x.y][r]"]) expect(urlAt(doc, 1), doc).toBe("https://x.y")
    expect(urlAt("[https://x.y or https://z.z]", 20)).toBe("https://z.z")
  })

  it("counts an image in a link as the link, never the image itself", () => {
    expect(urlAt("[![i](u.png)](https://z.z)", 7)).toBe("https://z.z")
    expect(urlAt("![i](https://z.z)", 8)).toBeNull()
    expect(urlAt("![https://x.y](u)", 5)).toBeNull()
  })

  it("strips angle brackets", () => {
    expect(urlAt("[a](<https://x y>)", 1)).toBe("https://x y")
    for (const pos of [0, 5, 13]) expect(urlAt("<https://x.y>", pos)).toBe("https://x.y")
  })
})

describe("visibility", () => {
  it("shows for a link anywhere in it and at both ends", () => {
    for (const pos of [4, 7, 18, 25, 33]) {
      const view = mount(LINK, pos)
      expect(url(view), String(pos)).toBe("https://a.b/c")
      expect(labels(view)).toEqual(["Open link", "Edit link", "Remove link"])
    }
    const dom = popover(mount(LINK, 7))!
    expect(dom.getAttribute("role")).toBe("toolbar")
    expect(dom.getAttribute("aria-label")).toBe("Link")
  })

  it("gives bare and autolink urls only Open", () => {
    for (const doc of ["https://a.b", "<https://a.b>", "www.a.b", "[see https://a.b]", "[see https://a.b][r]"]) expect(labels(mount(doc, 5)), doc).toEqual(["Open link"])
  })

  it("stays away from images, code, reference links, plain text and unsafe bare urls", () => {
    const docs = ["![i](https://a.b)", "`https://a.b`", "```\nhttps://a.b\n```", "[ab cd][r]\n\n[r]: /x", "plain text", "<javascript:alert>"]
    for (const doc of docs) expect(popover(mount(doc, 6)), doc).toBeNull()
  })

  it("hides for a selection and without focus", () => {
    const view = mount(LINK, 7)
    view.dispatch({ selection: { anchor: 6, head: 9 } })
    expect(popover(view)).toBeNull()
    view.dispatch({ selection: { anchor: 7 } })
    expect(popover(view)).not.toBeNull()
    view.dispatch({ effects: setFocused.of(false) })
    expect(popover(view)).toBeNull()
    expect(press(view, "Escape")).toBe(false)
    expect(popover(mount(LINK, 7, false))).toBeNull()
  })

  it("closes on typing and stays closed until the cursor moves", () => {
    const view = mount(LINK, 7)
    view.dispatch({ changes: { from: 7, insert: "x" }, selection: { anchor: 8 }, userEvent: "input.type" })
    expect(popover(view)).toBeNull()
    view.dispatch({ effects: readOnly.reconfigure(EditorState.readOnly.of(false)) })
    expect(popover(view)).toBeNull()
    view.dispatch({ selection: { anchor: 9 } })
    expect(popover(view)).not.toBeNull()
  })

  it("closes on Escape, which passes through when nothing shows", () => {
    const view = mount(LINK, 7)
    expect(press(view, "Escape")).toBe(true)
    expect(popover(view)).toBeNull()
    expect(press(view, "Escape")).toBe(false)
  })

  it("keeps its DOM while the cursor moves inside one link", () => {
    const view = mount(`${LINK} [b](https://b.b)`, 7)
    const dom = popover(view)
    view.dispatch({ selection: { anchor: 22 } })
    expect(popover(view)).toBe(dom)
    view.dispatch({ selection: { anchor: 40 } })
    expect(popover(view)).not.toBe(dom)
    expect(url(view)).toBe("https://b.b")
  })

  it("catches up when the syntax tree arrives late, unless closed", () => {
    const doc = "text\n\n".repeat(20000) + LINK
    for (const edited of [false, true]) {
      const view = mount(doc, doc.length - 20)
      expect(popover(view)).toBeNull()
      if (edited) view.dispatch({ changes: { from: doc.length, insert: "!" } })
      forceParsing(view, view.state.doc.length, 5000)
      expect(!!popover(view)).toBe(!edited)
    }
  })

  it("relabels when phrases change", () => {
    const view = mount(LINK, 7)
    view.dispatch({ effects: phrases.reconfigure(EditorState.phrases.of({ "Open link": "Link öffnen" })) })
    expect(labels(view)[0]).toBe("Link öffnen")
  })
})

describe("actions", () => {
  it("keeps focus on mousedown and opens on click", () => {
    const open = stubOpen()
    const view = mount(LINK, 7)
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true })
    button(view, "Open link").dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    button(view, "Open link").click()
    expect(open).toHaveBeenCalledExactlyOnceWith("https://a.b/c", "_blank", "noopener,noreferrer")
  })

  it("offers no Open for unsafe urls", () => {
    for (const target of ["javascript:alert", "data:text/html,x", "/local"]) {
      expect(labels(mount(`[a](${target})`, 1)), target).toEqual(["Edit link", "Remove link"])
    }
  })

  it("Ctrl-click opens a styled label with its url inside", () => {
    const open = stubOpen()
    const el = mount("[see https://x.y]").dom.querySelector(".md-link")!
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, ctrlKey: true, metaKey: true }))
    expect(open).toHaveBeenCalledExactlyOnceWith("https://x.y", "_blank", "noopener,noreferrer")
  })

  it("Mod-Enter opens a safe link, else passes through", () => {
    const open = stubOpen()
    const run = linkKeymap[0].run!
    expect(run(mount("www.a.b", 3))).toBe(true)
    expect(open).toHaveBeenCalledExactlyOnceWith("https://www.a.b", "_blank", "noopener,noreferrer")
    expect(run(mount("[a](javascript:alert)", 1))).toBe(false)
    expect(run(mount("plain", 1))).toBe(false)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it("Edit selects exactly the url and closes", () => {
    for (const [doc, want] of [[LINK, "https://a.b/c"], ['see [a](<https://a b> "t")', "https://a b"]]) {
      const view = mount(doc, 5)
      button(view, "Edit link").click()
      expect(selected(view)).toBe(want)
      expect(popover(view)).toBeNull()
      expect(view.state.doc.toString()).toBe(doc)
    }
  })

  it("Remove keeps the label and the cursor in it, one undo step", () => {
    const view = mount(LINK, 7)
    button(view, "Remove link").click()
    expect(view.state.doc.toString()).toBe("see my **label** end")
    expect(view.state.selection.main.head).toBe(6)
    expect(popover(view)).toBeNull()
    undo(view)
    expect(view.state.doc.toString()).toBe(LINK)
  })

  it("read-only leaves only Open, or nothing", () => {
    const lock = readOnly.reconfigure(EditorState.readOnly.of(true))
    const view = mount(LINK, 7)
    const stale = button(view, "Remove link")
    view.dispatch({ effects: lock })
    expect(labels(view)).toEqual(["Open link"])
    stale.click()
    expect(view.state.doc.toString()).toBe(LINK)
    const local = mount("[a](/local)", 1)
    local.dispatch({ effects: lock })
    expect(popover(local)).toBeNull()
  })

  it("acts on the link's current position after an edit elsewhere", () => {
    const view = mount(LINK, 7)
    const [edit, remove] = [button(view, "Edit link"), button(view, "Remove link")]
    view.dispatch({ changes: { from: 0, insert: "new line\n" } })
    edit.click()
    expect(selected(view)).toBe("https://a.b/c")
    remove.click()
    expect(view.state.doc.toString()).toBe("new line\nsee my **label** end")
    remove.click()
    expect(view.state.doc.toString()).toBe("new line\nsee my **label** end")
  })
})
