import type { CompletionContext, CompletionResult, CompletionSource } from "@codemirror/autocomplete"
import { isLiteralContext } from "../context.ts"
import type { MdLinkCompletion } from "../options.ts"

const escapeLabel = (s: string) => s.replace(/\s+/g, " ").replace(/[\\[\]]/g, "\\$&")
// ASCII controls, spaces, parens and angle brackets end the destination, a backslash escapes
const pct = (c: string) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")
const escapeUrl = (s: string) => [...s].map((c) => (c <= " " || c === "\x7f" || "()<>\\".includes(c) ? pct(c) : c)).join("")

export const linkMarkdown = (l: MdLinkCompletion): string => `[${escapeLabel(l.label)}](${escapeUrl(l.url)})`

// "[[" opens it while typing, a single "[" only on Ctrl-Space
export function linkSource(fetch: (query: string) => Promise<readonly MdLinkCompletion[]>): CompletionSource {
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const m = context.matchBefore(/\[\[?[^[\]\n]*$/)
    if (!m) return null
    const { state, pos } = context
    const wiki = m.text.startsWith("[[")
    if ((!wiki && !context.explicit) || state.sliceDoc(m.from - 1, m.from) === "!") return null
    if (isLiteralContext(state, m.from) || isLiteralContext(state, m.from + 1)) return null
    let items: readonly MdLinkCompletion[]
    try {
      items = await fetch(m.text.slice(wiki ? 2 : 1))
    } catch {
      return null
    }
    if (context.aborted || !items?.length) return null
    // Swallow the "]]" or "]" closeBrackets added, unless a "(url)" already follows
    const close = wiki ? "]]" : "]"
    const after = state.sliceDoc(pos, pos + close.length + 1)
    const to = after.startsWith(close) && after[close.length] !== "(" ? pos + close.length : pos
    return {
      from: m.from,
      to,
      filter: false,
      options: items.map((l) => ({ label: l.label, detail: l.url, type: "md-link", apply: linkMarkdown(l) })),
    }
  }
}
