import { syntaxTree } from "@codemirror/language"
import { StateEffect, StateField } from "@codemirror/state"
import type { EditorState, Extension, Range } from "@codemirror/state"
import { Decoration, EditorView } from "@codemirror/view"
import type { Command, DecorationSet, KeyBinding } from "@codemirror/view"
import type { SyntaxNode } from "@lezer/common"
import { calloutOf } from "./callouts.ts"
import type { Callout } from "./callouts.ts"
import { isRangeRevealed, revealField } from "./reveal.ts"

const CONTAINERS = new Set(["Document", "Blockquote", "BulletList", "OrderedList", "ListItem"])
const COLLAPSED = Decoration.mark({})
const EXPANDED = Decoration.mark({})
const HIDDEN = Decoration.replace({})
const LAST = Decoration.line({ class: "md-callout-last" })

export const setCalloutFold = StateEffect.define<{ from: number; to: number; collapsed: boolean }>()

// View-only fold toggles, keyed on the "[!type]-" marker; editing inside it drops its toggle, typing next to it keeps it
export const foldToggles = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    if (tr.docChanged) set = set.update({ filter: (from, to) => !tr.changes.touchesRange(from + 1, to - 1) }).map(tr.changes)
    for (const e of tr.effects) {
      if (!e.is(setCalloutFold)) continue
      const { from, to, collapsed } = e.value
      set = set.update({ filter: (f) => f !== from, add: [(collapsed ? COLLAPSED : EXPANDED).range(from, to)] })
    }
    return set
  },
})

// null when the callout has no fold mark
export function isCollapsed(state: EditorState, c: Callout): boolean | null {
  if (!c.fold) return null
  let toggled: boolean | undefined
  state.field(foldToggles, false)?.between(c.from, c.from, (from, _to, v) => {
    if (from === c.from) toggled = v === COLLAPSED
  })
  return toggled ?? c.fold === "-"
}

// The body opens once the cursor or a selection reaches into it; a held mouse button keeps it as is
function bodyOpen(state: EditorState, from: number, to: number): boolean {
  if (isRangeRevealed(state, from, to)) return true
  const r = state.field(revealField, false)
  return !!r?.focused && !r.frozen && state.selection.ranges.some((s) => s.from <= to && s.to >= from)
}

function build(state: EditorState): DecorationSet {
  const { doc } = state
  const out: Range<Decoration>[] = []
  syntaxTree(state).iterate({
    enter: (n) => {
      if (!CONTAINERS.has(n.name)) return false
      if (n.name !== "Blockquote") return
      const c = calloutOf(state, n.node)
      if (!c || !isCollapsed(state, c)) return
      const title = doc.lineAt(c.from), end = doc.lineAt(n.to).to
      if (end <= title.to || bodyOpen(state, title.to + 1, end)) return
      out.push(LAST.range(title.from), HIDDEN.range(title.to, end))
      return false
    },
  })
  return Decoration.set(out, true)
}

export const foldDecos = StateField.define<DecorationSet>({
  create: build,
  update(deco, tr) {
    const s = tr.startState, n = tr.state
    if (
      tr.docChanged ||
      tr.selection ||
      syntaxTree(s) !== syntaxTree(n) ||
      s.field(revealField, false) !== n.field(revealField, false) ||
      s.field(foldToggles, false) !== n.field(foldToggles)
    ) return build(n)
    return deco
  },
  provide: (f) => EditorView.decorations.from(f),
})

// In a collapsed body, its title line's end included
export function isFolded(state: EditorState, pos: number): boolean {
  let folded = false
  state.field(foldDecos, false)?.between(pos, pos, (_from, _to, v) => {
    if (v === HIDDEN) folded = true
  })
  return folded
}

function quoteAt(state: EditorState, pos: number): SyntaxNode | null {
  for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(pos, -1); n; n = n.parent) if (n.name === "Blockquote") return n
  return null
}

// Only callouts whose title line holds pos
export function toggleCalloutAt(view: EditorView, pos: number): boolean {
  const { state } = view
  if (!state.field(foldDecos, false)) return false
  const line = state.doc.lineAt(pos)
  const quote = quoteAt(state, line.to)
  const c = quote && calloutOf(state, quote)
  const collapsed = c && isCollapsed(state, c)
  if (!c || collapsed === null || state.doc.lineAt(c.from).number !== line.number) return false
  view.dispatch({ effects: setCalloutFold.of({ from: c.from, to: c.to, collapsed: !collapsed }) })
  return true
}

const toggleCalloutAtCursor: Command = (view) => toggleCalloutAt(view, view.state.selection.main.head)

export const calloutKeymap: readonly KeyBinding[] = [{ key: "Mod-Enter", run: toggleCalloutAtCursor }]

export const calloutFolds: Extension = [foldToggles, foldDecos]
