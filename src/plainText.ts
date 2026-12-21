import type { EditorState } from "@codemirror/state"
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language"
import type { SyntaxNodeRef, Tree } from "@lezer/common"
import { isLiteralContext } from "./context.ts"
import { calloutOf } from "./preview/callouts.ts"

const DROP = new Set([
  "EmphasisMark", "StrikethroughMark", "UnderlineMark", "SuperscriptMark", "HighlightMark", "ColorMark",
  "HeaderMark", "QuoteMark", "ListMark", "TaskMarker", "CodeMark", "CodeInfo", "HorizontalRule",
  "Comment", "CommentBlock", "ProcessingInstruction", "ProcessingInstructionBlock",
])
const SPACE = new Set(["TableDelimiter", "HardBreak"])
// Nodes of the HTML parser inside an HTMLBlock
const HTML_DROP = new Set(["OpenTag", "CloseTag", "SelfClosingTag", "MismatchedCloseTag", "Comment", "ProcessingInst", "DoctypeDecl"])

export interface PlainTextOptions { timestamps?: boolean }
type Cut = { from: number; to: number; insert: string }

// The range without markdown, on one line
export function plainText(state: EditorState, from = 0, to = state.doc.length, o: PlainTextOptions = {}): string {
  return join(state, cutsOf(state, ensureSyntaxTree(state, to, 200) ?? syntaxTree(state), from, to, o), 0, from, to)
}

// plainText for many ranges in doc order, walks the tree once
export function plainTextReader(state: EditorState, tree: Tree, o: PlainTextOptions = {}): (from: number, to: number) => string {
  let cuts: Cut[] | undefined
  let i = 0
  return (from, to) => {
    cuts ??= cutsOf(state, tree, 0, state.doc.length, o)
    while (i < cuts.length && cuts[i].to <= from) i++
    return join(state, cuts, i, from, to)
  }
}

function join(state: EditorState, cuts: readonly Cut[], start: number, from: number, to: number): string {
  const src = state.sliceDoc(from, to)
  let out = "", pos = from
  for (let i = start; i < cuts.length && cuts[i].from < to; i++) {
    const c = cuts[i]
    if (c.to <= pos) continue
    if (c.from > pos) out += src.slice(pos - from, c.from - from)
    out += c.insert
    pos = c.to
  }
  return (out + src.slice(pos - from)).replace(/\s+/g, " ").trim()
}

// What to leave out of the range, sorted by start
function cutsOf(state: EditorState, tree: Tree, from: number, to: number, o: PlainTextOptions): Cut[] {
  const cuts: Cut[] = []
  const cut = (a: number, b: number, insert = "") => {
    if (a < to && b > from) cuts.push({ from: a, to: b, insert })
  }
  const tag = (n: SyntaxNodeRef) => cut(n.from, n.to, /^<br\b/i.test(state.sliceDoc(n.from, n.to)) ? " " : "")

  tree.iterate({
    from, to,
    enter: (n) => {
      if (DROP.has(n.name)) cut(n.from, n.to)
      else if (SPACE.has(n.name)) cut(n.from, n.to, " ")
      switch (n.name) {
        case "CodeText":
          return false
        case "Escape":
          cut(n.from, n.from + 1)
          return
        case "Timestamp":
          if (o.timestamps === false) cut(n.from, n.to)
          else {
            cut(n.from, n.from + 2)
            cut(n.to - 1, n.to)
          }
          return
        case "Link":
        case "Image": {
          const marks = n.node.getChildren("LinkMark")
          // Brackets without a url stay literal
          if (marks.length < 2 || !n.node.getChild("URL")) return
          cut(n.from, marks[0].to)
          cut(marks[1].from, n.to)
          return
        }
        case "Autolink":
          for (const m of n.node.getChildren("LinkMark")) cut(m.from, m.to)
          return
        case "Blockquote": {
          const c = calloutOf(state, n.node)
          if (c) cut(c.from, c.to)
          return
        }
        case "HTMLTag":
          tag(n)
          return
        case "HTMLBlock": {
          const html = n.node.enter(n.from, 1)
          if (html?.type.isTop) html.cursor().iterate((h) => {
            if (!HTML_DROP.has(h.name)) return
            tag(h)
            return false
          })
        }
      }
    },
  })

  // An end tag the color and underline syntax could not pair has no node
  const start = Math.max(0, from - 6)
  for (const m of state.sliceDoc(start, to + 6).matchAll(/<\/(?:span|u)>/gi)) {
    const at = start + m.index
    if (!isLiteralContext(state, at + 1) && tree.resolveInner(at, 1).name !== "Escape") cut(at, at + m[0].length)
  }

  return cuts.sort((a, b) => a.from - b.from)
}
