import { syntaxTree } from "@codemirror/language"
import { RangeSet, StateField } from "@codemirror/state"
import type { EditorState, Range } from "@codemirror/state"
import { Decoration, EditorView, WidgetType } from "@codemirror/view"
import type { DecorationSet } from "@codemirror/view"
import { mdConfig } from "../options.ts"
import { foldDecos, isFolded } from "./folds.ts"
import { imageOf, imageSrc } from "./inlineDom.ts"

const SKIP = new Set(["Table", "FencedCode", "CodeBlock", "HTMLBlock", "InlineCode"])

export class ImageWidget extends WidgetType {
  readonly src: string
  readonly alt: string

  constructor(src: string, alt: string) {
    super()
    this.src = src
    this.alt = alt
  }

  eq(other: ImageWidget): boolean {
    return other.src === this.src && other.alt === this.alt
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement("div")
    wrap.className = "md-image-wrap"
    const img = wrap.appendChild(document.createElement("img"))
    img.className = "md-image"
    img.alt = this.alt
    img.draggable = false
    img.addEventListener("load", () => view.requestMeasure())
    img.addEventListener("error", () => {
      wrap.style.display = "none"
      view.requestMeasure()
    })
    img.src = this.src
    return wrap
  }

  ignoreEvent(): boolean {
    return false
  }
}

function build(state: EditorState): DecorationSet {
  const resolve = state.facet(mdConfig).resolveImage
  const out: Range<Decoration>[] = []
  syntaxTree(state).iterate({
    enter: (n) => {
      if (SKIP.has(n.name)) return false
      if (n.name !== "Image") return
      const img = imageOf(n.node, (a, b) => state.sliceDoc(a, b))
      const src = img && imageSrc(img.url, resolve)
      const at = state.doc.lineAt(n.to).to
      if (img && src && !isFolded(state, at)) {
        out.push(Decoration.widget({ widget: new ImageWidget(src, img.alt), block: true, side: 1 }).range(at))
      }
      return false
    },
  })
  return Decoration.set(out, true)
}

const folds = (state: EditorState) => [state.field(foldDecos, false) ?? Decoration.none]

// Each image shows below its line, the markdown stays as is
export const imageField = StateField.define<DecorationSet>({
  create: build,
  update(deco, tr) {
    const s = tr.startState, n = tr.state
    if (
      tr.docChanged ||
      syntaxTree(s) !== syntaxTree(n) ||
      s.facet(mdConfig) !== n.facet(mdConfig) ||
      !RangeSet.eq(folds(s), folds(n))
    ) return build(n)
    return deco
  },
  provide: (f) => EditorView.decorations.from(f),
})
