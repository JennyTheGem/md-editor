import { isolateHistory } from "@codemirror/commands"
import { EditorState, MapMode, Prec, StateEffect, StateField } from "@codemirror/state"
import type { Extension } from "@codemirror/state"
import { Decoration, EditorView, WidgetType } from "@codemirror/view"

interface Upload { id: number; pos: number; name: string }

const addUpload = StateEffect.define<Upload>()
const endUpload = StateEffect.define<number>()
let nextId = 0

class UploadWidget extends WidgetType {
  readonly label: string

  constructor(label: string) {
    super()
    this.label = label
  }

  eq(other: UploadWidget): boolean {
    return other.label === this.label
  }

  toDOM(): HTMLElement {
    const span = document.createElement("span")
    span.className = "md-uploading"
    span.textContent = this.label
    return span
  }

  ignoreEvent(): boolean {
    return false
  }
}

// Pending uploads as doc positions, never text: the doc and undo history only see the finished image
export const uploadField = StateField.define<readonly Upload[]>({
  create: () => [],
  update(list, tr) {
    const ended = tr.effects.find((e) => e.is(endUpload))?.value
    const out: Upload[] = []
    for (const u of list) {
      if (u.id === ended) continue
      // Uploads made later stay after the one that just landed at the same spot
      const pos = tr.changes.mapPos(u.pos, ended !== undefined && u.id > ended ? 1 : -1, MapMode.TrackDel)
      if (pos !== null) out.push({ ...u, pos })
    }
    for (const e of tr.effects) if (e.is(addUpload)) out.push(e.value)
    return out
  },
  provide: (f) => EditorView.decorations.compute([f, EditorState.phrases], (state) =>
    Decoration.set(state.field(f).map((u) =>
      Decoration.widget({ widget: new UploadWidget(state.phrase("Uploading $1", u.name)), side: -1 }).range(u.pos)), true)),
})

const escapeAlt = (name: string) => name.replace(/[[\]\\]/g, "\\$&")
// Spaces and parens only parse inside <>
const dest = (url: string) => (/[\s()]/.test(url) ? `<${url}>` : url)

function finish(view: EditorView, id: number, url: string | null, name: string): void {
  const pos = view.state.field(uploadField, false)?.find((u) => u.id === id)?.pos
  if (pos === undefined) return
  if (!url) return view.dispatch({ effects: endUpload.of(id) })
  const line = view.state.doc.lineAt(pos)
  view.dispatch({
    changes: { from: pos, insert: `${pos > line.from ? "\n" : ""}![${escapeAlt(name)}](${dest(url)})${pos < line.to ? "\n" : ""}` },
    effects: endUpload.of(id),
    annotations: isolateHistory.of("full"),
    userEvent: "input.paste",
  })
}

function upload(view: EditorView, files: FileList | null | undefined, pos: number, onImage: (file: File) => Promise<string>): boolean {
  const images = [...(files ?? [])].filter((f) => f.type.startsWith("image/"))
  if (!images.length || view.state.readOnly) return false
  const list = images.map((file) => ({ file, id: nextId++, pos, name: file.name.replace(/\.[^.]*$/, "") }))
  view.dispatch({ effects: list.map(({ id, name }) => addUpload.of({ id, pos, name })) })
  for (const { file, id, name } of list) {
    Promise.resolve().then(() => onImage(file)).then(
      (url) => finish(view, id, url, name),
      () => finish(view, id, null, name),
    )
  }
  return true
}

// Office and Numbers put a picture next to copied text, that paste stays text. A browser's copied image brings only its url.
function richText(d: DataTransfer): boolean {
  const text = d.getData("text/plain").trim()
  return !!text && !!d.getData("text/html") && !/^(https?|file|data|blob):\S*$/i.test(text)
}

// Image files only, text pastes and drops keep CodeMirror's handling
export function imageUpload(onImage: (file: File) => Promise<string>): Extension {
  return [
    uploadField,
    Prec.high(EditorView.domEventHandlers({
      paste: (e, view) =>
        !!e.clipboardData && !richText(e.clipboardData) && upload(view, e.clipboardData.files, view.state.selection.main.head, onImage),
      drop: (e, view) => upload(view, e.dataTransfer?.files, view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.selection.main.head, onImage),
    })),
  ]
}
