import type { EditorState } from "@codemirror/state"
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language"
import { plainTextReader } from "./plainText.ts"

export interface MdHeading {
  level: number
  text: string
  label: string
  pos: number
}

export function extractHeadings(state: EditorState): MdHeading[] {
  const tree = ensureSyntaxTree(state, state.doc.length, 200) ?? syntaxTree(state)
  const label = plainTextReader(state, tree)
  const out: MdHeading[] = []
  tree.iterate({
    enter: (n) => {
      const m = /^ATXHeading([1-6])$/.exec(n.name)
      if (!m) return
      const marks = n.node.getChildren("HeaderMark")
      const open = marks[0]
      const close = marks.length > 1 ? marks[marks.length - 1] : null
      const from = open ? open.to : n.from
      const text = state.sliceDoc(from, close ? close.from : n.to).trim()
      out.push({ level: Number(m[1]), text, label: label(n.from, n.to), pos: n.from })
    },
  })
  return out
}
