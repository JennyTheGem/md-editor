import { syntaxTree } from "@codemirror/language"
import { EditorState, Prec, StateEffect, StateField } from "@codemirror/state"
import type { Extension } from "@codemirror/state"
import { keymap, showTooltip } from "@codemirror/view"
import type { Command, EditorView, KeyBinding, Tooltip } from "@codemirror/view"
import type { MdPhrase } from "../phrases.ts"
import { linkAt, linkHref, openLink } from "./clicks.ts"
import type { LinkAt } from "./clicks.ts"
import { revealField } from "./reveal.ts"

type Action = readonly [label: MdPhrase, run: (view: EditorView, link: LinkAt) => void]

const closePopover = StateEffect.define<null>()

const OPEN: Action = ["Open link", openLink]

const EDIT: Action = ["Edit link", (view, { url }) => {
  view.focus()
  view.dispatch({
    selection: { anchor: url.from, head: url.to }, effects: closePopover.of(null), scrollIntoView: true, userEvent: "select",
  })
}]

const REMOVE: Action = ["Remove link", (view, { from, to, label }) => {
  if (!label || view.state.readOnly) return
  view.focus()
  // Two deletions, so a cursor in the label stays put
  view.dispatch({ changes: [{ from, to: label.from }, { from: label.to, to }], userEvent: "input.format" })
}]

const currentLink = (state: EditorState) => linkAt(state, state.selection.main.head)

function render(view: EditorView, url: string, label: string, actions: readonly (readonly [string, Action[1]])[]): HTMLElement {
  const dom = document.createElement("div")
  dom.className = "md-link-popover"
  dom.setAttribute("role", "toolbar")
  dom.setAttribute("aria-label", label)
  // Fixed position, so a css percentage would mean the window
  dom.style.maxWidth = `${view.dom.clientWidth}px`
  dom.addEventListener("mousedown", (e) => e.preventDefault())
  const text = dom.appendChild(document.createElement("span"))
  text.className = "md-link-url"
  text.textContent = url
  for (const [name, run] of actions) {
    const btn = dom.appendChild(document.createElement("button"))
    btn.type = "button"
    // Tabbing here would blur the editor and close the popover
    btn.tabIndex = -1
    btn.textContent = name
    btn.addEventListener("click", () => {
      const link = currentLink(view.state)
      if (link) run(view, link)
    })
  }
  return dom
}

function tooltipFor(state: EditorState, link: LinkAt): Tooltip | null {
  const actions = [...(linkHref(state, link) ? [OPEN] : []), ...(link.label && !state.readOnly ? [EDIT, REMOVE] : [])]
  if (!actions.length) return null
  const url = state.sliceDoc(link.url.from, link.url.to)
  const label = state.phrase("Link")
  const named = actions.map(([name, run]) => [state.phrase(name), run] as const)
  return { pos: link.from, above: true, create: (view) => ({ dom: render(view, url, label, named) }) }
}

// armed: the last selection move had no edit or close after it
type Popover = { readonly armed: boolean; readonly link: LinkAt | null; readonly tooltip: Tooltip | null }

const CLOSED: Popover = { armed: false, link: null, tooltip: null }

const sameLink = (a: LinkAt | null, b: LinkAt | null) =>
  a?.from === b?.from && a?.to === b?.to && a?.url.from === b?.url.from && a?.url.to === b?.url.to

const popoverField = StateField.define<Popover>({
  create: () => CLOSED,
  update(v, tr) {
    if (tr.docChanged || tr.effects.some((e) => e.is(closePopover))) return CLOSED
    if (!v.armed && !tr.selection) return v
    const s = tr.startState, n = tr.state
    const relabel = s.readOnly !== n.readOnly || s.facet(EditorState.phrases) !== n.facet(EditorState.phrases)
    if (!tr.selection && !relabel && syntaxTree(s) === syntaxTree(n)) return v
    const link = n.selection.main.empty ? currentLink(n) : null
    if (v.armed && !relabel && sameLink(v.link, link)) return v
    return { armed: true, link, tooltip: link && tooltipFor(n, link) }
  },
  provide: (f) => showTooltip.compute([f, revealField], (s) => shown(s)),
})

const shown = (state: EditorState): Tooltip | null =>
  state.field(revealField, false)?.focused ? state.field(popoverField).tooltip : null

const close: Command = (view) => {
  if (!shown(view.state)) return false
  view.dispatch({ effects: closePopover.of(null) })
  // Escape then Tab still leaves the editor
  view.setTabFocusMode(2000)
  return true
}

const openAtCursor: Command = (view) => openLink(view, currentLink(view.state))

export const linkKeymap: readonly KeyBinding[] = [{ key: "Mod-Enter", run: openAtCursor }]

export const linkPopover: Extension = [popoverField, Prec.high(keymap.of([{ key: "Escape", run: close }]))]
