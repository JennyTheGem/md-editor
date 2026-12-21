import { afterEach, describe, expect, it, vi } from "vitest"
import { EditorSelection, EditorState } from "@codemirror/state"
import type { EditorView } from "@codemirror/view"
import { activeFormats, activeFormatsListener } from "../src/active.ts"
import type { MdActiveFormats } from "../src/active.ts"
import { setColorSpec } from "../src/commands/color.ts"
import { mdCommandSpecs } from "../src/commands/index.ts"
import { mdConfig } from "../src/options.ts"
import { paletteOf } from "../src/colors.ts"
import { mdState, mdView } from "./helpers.ts"

const R = '<span style="color:#e06c75">'
const B = '<span style="color:#61afef">'
const E = "</span>"
const FENCE = "```\n# **code**\n\n- x\n```"
const TABLE = "| a | **b** |\n| --- | --- |\n| c | d |"

// "|" is the cursor, two are a selection; "¦" where the doc itself has pipes
function active(marked: string, sep = "|", extensions: Parameters<typeof mdState>[1] = {}): string[] {
  const [a, b, c] = marked.split(sep)
  const doc = a + b + (c ?? "")
  const state = mdState(doc, { anchor: a.length, head: c === undefined ? a.length : a.length + b.length, ...extensions })
  return [...activeFormats(state)].sort()
}

describe("activeFormats", () => {
  it.each<[string, string[]]>([
    ["|", []],
    ["  |  ", []],
    ["pl|ain", []],
    ["a **b|c** d", ["bold"]],
    ["a **|bc|** d", ["bold"]],
    ["a |**bc**| d", ["bold"]],
    ["|a **bc**| d", []],
    ["a **bc**| d", []],
    ["***a|b***", ["bold", "italic"]],
    ["~~a|b~~ x", ["strike"]],
    ["<u>a|b</u>", ["underline"]],
    ["==a|b==", ["highlight"]],
    ["x^2|3^", ["sup"]],
    ["a `b|c` d", ["code", "inlineCode"]],
    ["|- **one**\n- **two**|", ["bold", "bulletList"]],
    ["|- **one**\n- two|", ["bulletList"]],
  ])("inline: %j", (doc, want) => expect(active(doc)).toEqual(want))

  it.each<[string, string[]]>([
    [`${R}a|b${E}`, ["red"]],
    [`${R}|ab|${E}`, ["red"]],
    [`|${R}ab${E}|`, ["red"]],
    [`|${R}ab${E} c|`, []],
    [`|- ${R}a${E}\n- ${R}b${E}|`, ["bulletList", "red"]],
    [`|- ${R}a${E}\n- ${B}b${E}|`, ["bulletList"]],
    [`${R}a${B}b|c${E}d${E}`, ["blue"]],
    ['<span style="color:pink">a|b</span>', []],
  ])("color: %j", (doc, want) => expect(active(doc)).toEqual(want))

  it("reports host colors by name", () => {
    const extensions = [mdConfig.of({ colors: paletteOf({ purple: "#c678dd" }) })]
    expect(active('<span style="color:#c678dd">a|b</span>', "|", { extensions })).toEqual(["purple"])
  })

  it.each<[string, string[]]>([
    ["[a|b](https://x.y)", ["link"]],
    ["|[ab](https://x.y)|", ["link"]],
    ["[ab](https://x|.y)", ["link"]],
    ["[a **b|c**](https://x.y)", ["bold", "link"]],
    ["see https://x|.y now", ["link"]],
    ["see <https://x|.y> now", ["link"]],
    ["|see [ab](https://x.y)|", []],
    ["![a|b](https://x.y/z.png)", []],
    ["![ab](https://x|.y/z.png)", []],
    ["[a|b]", []],
  ])("link: %j", (doc, want) => expect(active(doc)).toEqual(want))

  it.each<[string, string[]]>([
    ["# a|b", ["h1"]],
    ["|###### ab", ["h6"]],
    ["|# a\n# b|", ["h1"]],
    ["|# a\n## b|", []],
    ["|# a\nb|", []],
    ["# a\n|b", []],
    ["|# a\n|b", ["h1"]],
    ["- ## a|b", ["bulletList", "h2"]],
    ["- a|b", ["bulletList"]],
    ["* a\n\n|* b", ["bulletList"]],
    ["|- a\n\n- b|", ["bulletList"]],
    ["1. a|b", ["orderedList"]],
    ["- [x] a|b", ["taskList"]],
    ["|- a\n- [ ] b|", []],
    ["1. a\n   - b|c", ["bulletList"]],
    ["- a\n  wrap|ped", []],
    ["- a\nla|zy", []],
  ])("lines: %j", (doc, want) => expect(active(doc)).toEqual(want))

  it.each<[string, string[]]>([
    ["> a|b", ["quote"]],
    ["> a\nla|zy", ["quote"]],
    ["> a\n>|", ["quote"]],
    ["> a\n|", []],
    ["|> a\nb|", ["quote"]],
    ["|> a\n\nb|", []],
    ["|> a\n\n> b|", ["quote"]],
    ["> - a|b", ["bulletList", "quote"]],
    ["> [!tip] a\n> b|c", ["callout"]],
    ["|> [!tip] a\n\n> b|", []],
    ["> a\n> > [!tip] b|c", ["callout"]],
    ["> [!tip] a\n> > b|c", ["quote"]],
  ])("quotes: %j", (doc, want) => expect(active(doc)).toEqual(want))

  it("tables and code blocks", () => {
    expect(active(TABLE.replace("**b", "**¦b"), "¦")).toEqual(["bold", "table"])
    expect(active(`¦${TABLE}¦`, "¦")).toEqual(["table"])
    expect(active(`¦${TABLE}\n\ntext¦`, "¦")).toEqual([])
    expect(active(FENCE.replace("co", "c|o"))).toEqual(["code", "codeBlock"])
    expect(active(FENCE.replace("\n\n", "\n|\n"))).toEqual(["code", "codeBlock"])
    expect(active(`|${FENCE}|`)).toEqual(["code", "codeBlock"])
    expect(active(`${FENCE}\n|`)).toEqual([])
    expect(active(`|${FENCE}\n\ntext|`)).toEqual([])
    expect(active("text\n\n    # co|de")).toEqual(["code", "codeBlock"])
    expect(active(`> ${FENCE.replaceAll("\n", "\n> ").replace("co", "c|o")}`)).toEqual(["code", "codeBlock", "quote"])
  })

  it("follows the main range only", () => {
    const state = mdState("**ab** cd", { extensions: [EditorState.allowMultipleSelections.of(true)] })
      .update({ selection: EditorSelection.create([EditorSelection.cursor(3), EditorSelection.cursor(8)], 1) }).state
    expect(activeFormats(state).size).toBe(0)
  })
})

describe("matches the commands", () => {
  const INLINE = ["bold", "italic", "underline", "strike", "inlineCode", "highlight", "sup"] as const
  const LINES = ["h1", "h2", "h3", "bulletList", "orderedList", "taskList"] as const
  const COLORS = ["red", "blue", "green"] as const

  // Toggling on always inserts something, toggling off only deletes
  function removes(name: (typeof INLINE)[number] | (typeof LINES)[number], state: EditorState): boolean {
    const spec = mdCommandSpecs[name](state)
    if (!spec) return false
    let inserted = 0
    state.update(spec).changes.iterChanges((_a, _b, _c, _d, text) => { inserted += text.length })
    return inserted === 0
  }

  function clears(color: string, state: EditorState): boolean {
    const spec = setColorSpec(color)(state), clear = setColorSpec(null)(state)
    return !!spec && !!clear && state.update(spec).state.doc.eq(state.update(clear).state.doc)
  }

  it.each([
    "a **b** *c* ***d***",
    "**a `b` c** ~~d~~",
    "- **a**\n- **b** ==c==\n\nd^2^",
    "# <u>a</u>\n# b\n\n## c",
    "1. a\n   - [ ] b\n   c\n- d",
    "> - **a**\n> b\n\n**c**",
    TABLE,
    `**x**\n\n${FENCE}\n\n**y**`,
    `**${R}a **b** c${E}** d`,
    `${R}a **b${E}** ${B}c${E}`,
    `${R}a **b ${B}c${E}** d${E}`,
  ])("for every selection in %j", (doc) => {
    // Cursors inside a color tag only cost time
    const tags = [...doc.matchAll(/<span.*?>|<\/span>/g)].map((m) => [m.index, m.index + m[0].length])
    const spots = Array.from({ length: doc.length + 1 }, (_, i) => i).filter((i) => !tags.some(([x, y]) => x < i && i < y))
    for (const a of spots) {
      for (const b of spots.filter((i) => i >= a)) {
        const state = mdState(doc, { anchor: a, head: b })
        const formats = activeFormats(state)
        const got = [...INLINE, ...LINES, ...(a < b ? COLORS : [])].filter((n) => formats.has(n))
        const want = [...[...INLINE, ...LINES].filter((n) => removes(n, state)), ...(a < b ? COLORS.filter((c) => clears(c, state)) : [])]
        expect(got, `${a}..${b}`).toEqual(want)
      }
    }
  })
})

describe("activeFormatsListener", () => {
  let view: EditorView
  afterEach(() => view.destroy())

  function open(doc: string, anchor: number) {
    const onChange = vi.fn<(f: MdActiveFormats) => void>()
    view = mdView(doc, [activeFormatsListener(onChange)], anchor)
    return onChange
  }

  it("fires when the set changes, not on mount or when it stays equal", () => {
    const onChange = open("**ab** cd", 3)
    expect(onChange).not.toHaveBeenCalled()
    view.dispatch({ selection: { anchor: 4 } })
    expect(onChange).not.toHaveBeenCalled()
    view.dispatch({ selection: { anchor: 8 } })
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange.mock.calls[0][0].size).toBe(0)
    view.dispatch(mdCommandSpecs.bold(view.state)!)
    expect(onChange).toHaveBeenCalledTimes(2)
    expect([...onChange.mock.calls[1][0]]).toEqual(["bold"])
  })

  it("stays silent on plain typing", () => {
    const onChange = open("text", 4)
    for (const ch of " more words") {
      const head = view.state.selection.main.head
      view.dispatch({ changes: { from: head, insert: ch }, selection: { anchor: head + 1 }, userEvent: "input.type" })
    }
    expect(view.state.doc.toString()).toBe("text more words")
    expect(onChange).not.toHaveBeenCalled()
  })
})
