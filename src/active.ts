import { ensureSyntaxTree, syntaxTree } from "@codemirror/language"
import { StateField } from "@codemirror/state"
import type { EditorState, Extension, Line } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import type { Tree } from "@lezer/common"
import { filledLines, headingPrefix, listPrefix } from "./commands/blocks.ts"
import type { ListKind } from "./commands/blocks.ts"
import { activeColor } from "./commands/color.ts"
import { INLINE_FORMATS, hasFormat } from "./commands/inline.ts"
import { ancestor, enclosing, inCodeLine, isBlank, rangeLines, segments, shared, tableAt } from "./commands/util.ts"
import { calloutOf } from "./preview/callouts.ts"

// Command names, plus h4 to h6 and host color names
export type MdActiveFormats = ReadonlySet<string>

const PARSE_MS = 50
const LISTS: Readonly<Record<ListKind, string>> = { bullet: "bulletList", ordered: "orderedList", task: "taskList" }

// The innermost quote on the line decides
function quoteKind(state: EditorState, tree: Tree, line: Line): "quote" | "callout" | null {
  const end = line.from + line.text.trimEnd().length
  const quote = ancestor(tree.resolveInner(end, -1), ["Blockquote"]) ?? ancestor(tree.resolveInner(line.from, 1), ["Blockquote"])
  return quote && (calloutOf(state, quote) ? "callout" : "quote")
}

function* outsideTables(state: EditorState, tree: Tree, lines: readonly Line[]): Generator<Line> {
  for (const l of lines) if (!tableAt(state, l, tree)) yield l
}

function inLink(state: EditorState, tree: Tree, from: number, to: number): boolean {
  if (enclosing(state, from, to, "Link", tree)?.getChild("URL") || enclosing(state, from, to, "Autolink", tree)) return true
  const url = enclosing(state, from, to, "URL", tree)
  return !!url && url.parent?.name !== "Image" && url.parent?.name !== "LinkReference"
}

export function activeFormats(state: EditorState): MdActiveFormats {
  const out = new Set<string>()
  const { from, to } = state.selection.main
  const tree = ensureSyntaxTree(state, Math.min(to + 1, state.doc.length), PARSE_MS)
  // Not parsed this far yet: report nothing, the field runs again when the tree grows
  if (!tree) return out

  const lines = rangeLines(state, from, to)
  const prose = lines.filter((l) => !inCodeLine(state, l, tree))
  // Lazy, so a mixed selection stops at its first line
  const segs = () => (from < to ? segments(state, from, to, tree, prose) : [])
  for (const [name, fmt] of Object.entries(INLINE_FORMATS)) if (hasFormat(state, tree, fmt, from, to, segs())) out.add(name)
  const color = activeColor(state, tree, from, to, segs())
  if (color) out.add(color)
  if (inLink(state, tree, from, to)) out.add("link")

  const level = shared(outsideTables(state, tree, prose), (l) => headingPrefix(l).level || null)
  if (level) out.add(`h${level}`)
  const list = shared(filledLines(prose), (l) => listPrefix(l).kind)
  if (list) out.add(LISTS[list])

  const filled = filledLines(lines)
  const quote = shared(filled, (l) => quoteKind(state, tree, l))
  if (quote) out.add(quote)
  if (shared(filled, (l) => !!tableAt(state, l, tree) || null)) out.add("table")
  if (prose.length < lines.length && prose.every((l) => isBlank(l.text))) out.add("codeBlock")
  if (out.has("inlineCode") || out.has("codeBlock")) out.add("code")
  return out
}

const same = (a: MdActiveFormats, b: MdActiveFormats) => a.size === b.size && [...a].every((k) => b.has(k))

const activeField = StateField.define<MdActiveFormats>({
  create: activeFormats,
  update(value, tr) {
    if (!tr.docChanged && !tr.selection && syntaxTree(tr.startState) === syntaxTree(tr.state)) return value
    const next = activeFormats(tr.state)
    return same(value, next) ? value : next
  },
})

// Fires on changes only, never for the initial state
export function activeFormatsListener(onChange: (formats: MdActiveFormats) => void): Extension {
  return [activeField, EditorView.updateListener.of((u) => {
    const next = u.state.field(activeField)
    if (next !== u.startState.field(activeField, false)) onChange(next)
  })]
}
