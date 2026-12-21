import { syntaxTree } from "@codemirror/language"
import type { EditorState, Extension } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import type { Command, KeyBinding } from "@codemirror/view"
import type { SyntaxNode } from "@lezer/common"
import { mdConfig } from "../options.ts"
import { toggleCalloutAt } from "./folds.ts"
import { linkUrl, safeHref } from "./inlineDom.ts"
import type { Span } from "./styles.ts"
import { setIcon } from "./widgets.ts"

function firstMarker(state: EditorState, from: number, to: number, at?: number): SyntaxNode | null {
  let found: SyntaxNode | null = null
  syntaxTree(state).iterate({
    from,
    to,
    enter: (n) => {
      if (found) return false
      if (n.name === "TaskMarker" && (at === undefined || n.from === at)) found = n.node
    },
  })
  return found
}

// Re-reads the marker text so a stale position never corrupts the line
function toggle(view: EditorView, marker: SyntaxNode | null): boolean {
  if (!marker || view.state.readOnly) return false
  const text = view.state.sliceDoc(marker.from, marker.to)
  if (!/^\[[ xX]\]$/.test(text)) return false
  view.dispatch({
    changes: { from: marker.from + 1, to: marker.from + 2, insert: /x/i.test(text) ? " " : "x" },
    userEvent: "input.toggle",
  })
  return true
}

export function toggleTaskAt(view: EditorView, pos: number): boolean {
  if (view.state.readOnly) return false
  return toggle(view, firstMarker(view.state, pos, Math.min(pos + 3, view.state.doc.length), pos))
}

const toggleTaskAtCursor: Command = (view) => {
  const line = view.state.doc.lineAt(view.state.selection.main.head)
  return toggle(view, firstMarker(view.state, line.from, line.to))
}

export const taskKeymap: readonly KeyBinding[] = [{ key: "Mod-Enter", run: toggleTaskAtCursor }]

function climb(state: EditorState, pos: number, sides: readonly (-1 | 1)[], match: (n: SyntaxNode) => boolean): SyntaxNode | null {
  const tree = syntaxTree(state)
  for (const side of sides) {
    for (let n: SyntaxNode | null = tree.resolveInner(pos, side); n; n = n.parent) if (match(n)) return n
  }
  return null
}

const timers = new WeakMap<HTMLElement, number>()

function copy(view: EditorView, btn: HTMLElement): void {
  const { state } = view
  const fence = climb(state, view.posAtDOM(btn), [-1, 1], (n) => n.name === "FencedCode")
  const code = fence ? fence.getChildren("CodeText").map((c) => state.sliceDoc(c.from, c.to)).join("").replace(/\n$/, "") : ""
  const win = view.dom.ownerDocument.defaultView ?? window

  const show = (result?: "copied" | "failed") => {
    const label = view.state.phrase(result === "copied" ? "Copied" : result === "failed" ? "Copy failed" : "Copy code")
    if (result) btn.dataset.state = result
    else delete btn.dataset.state
    btn.setAttribute("aria-label", label)
    btn.title = label
    const { icons } = view.state.facet(mdConfig)
    const icon = btn.querySelector<HTMLElement>(".md-icon")
    const url = result === "copied" ? icons.copied ?? icons.copy : icons.copy
    if (!icon) btn.textContent = label
    else if (url) setIcon(icon, url)
  }
  const done = (ok: boolean) => {
    show(ok ? "copied" : "failed")
    win.clearTimeout(timers.get(btn))
    timers.set(btn, win.setTimeout(() => show(), 1500))
  }

  try {
    const clipboard = win.navigator.clipboard as Clipboard | undefined
    if (clipboard?.writeText) clipboard.writeText(code).then(() => done(true), () => done(false))
    else done(false)
  } catch {
    done(false)
  }
}

// url excludes angle brackets, a bare url has no label
export type LinkAt = { from: number; to: number; url: Span; label: Span | null }

const bareLink = (url: SyntaxNode): LinkAt => ({ from: url.from, to: url.to, url, label: null })

// Without a destination the url in the label counts as bare
function inlineLink(node: SyntaxNode): LinkAt | null {
  const [open, close] = node.getChildren("LinkMark")
  const url = close && linkUrl(node)
  if (!url) return null
  return url.from < close.to ? bareLink(url) : { from: node.from, to: node.to, url, label: { from: open.to, to: close.from } }
}

export function linkAt(state: EditorState, pos: number): LinkAt | null {
  const tree = syntaxTree(state)
  for (const side of [1, -1] as const) {
    let found: LinkAt | null = null
    for (let n: SyntaxNode | null = tree.resolveInner(pos, side); n; n = n.parent) {
      const bare = n.name === "URL" ? n : n.name === "Autolink" ? n.getChild("URL") : null
      if (bare) found = bareLink(bare)
      else if (n.name === "Image") found = null
      else if (n.name === "Link") {
        const link = inlineLink(n)
        if (!found || link?.label) found = link
      }
    }
    if (!found) continue
    const { from, to } = found.url
    const angled = /^<.*>$/.test(state.sliceDoc(from, to))
    return { ...found, url: angled ? { from: from + 1, to: to - 1 } : { from, to } }
  }
  return null
}

export function linkHref(state: EditorState, link: LinkAt): string | null {
  return safeHref(state.sliceDoc(link.url.from, link.url.to))
}

export function openLink(view: EditorView, link: LinkAt | null): boolean {
  const href = link && linkHref(view.state, link)
  if (!href) return false
  const win = view.dom.ownerDocument.defaultView ?? window
  win.open(href, "_blank", "noopener,noreferrer")
  return true
}

export const previewClicks: Extension = EditorView.domEventHandlers({
  mousedown(e, view) {
    const target = e.target as Node | null
    if (e.button !== 0 || target?.nodeType !== 1) return false
    const el = target as Element
    const task = el.closest(".md-task")
    if (task) {
      e.preventDefault()
      toggleTaskAt(view, view.posAtDOM(task))
      return true
    }
    const head = el.closest(".md-callout-head[aria-expanded]")
    if (head) {
      e.preventDefault()
      toggleCalloutAt(view, view.posAtDOM(head))
      return true
    }
    const btn = el.closest<HTMLElement>(".md-copy")
    if (btn) {
      e.preventDefault()
      copy(view, btn)
      return true
    }
    // Table cells have their own click handler
    const link = el.closest(".md-link")
    if (link && (e.ctrlKey || e.metaKey) && !link.closest(".md-table-wrap")) {
      e.preventDefault()
      openLink(view, linkAt(view.state, view.posAtDOM(link)))
      return true
    }
    return false
  },
})
