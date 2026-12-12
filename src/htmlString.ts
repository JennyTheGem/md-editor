const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"])
const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "\u00a0": "&nbsp;" }
const escape = (s: string, re: RegExp) => s.replace(re, (c) => ENTITIES[c])

// Just the element API static render uses, serialized like outerHTML. Attributes also escape < and >, as browsers do now.
class StringElement {
  private readonly tag: string
  private readonly attrs = new Map<string, string>()
  private kids: (StringElement | string)[] = []
  readonly style = Object.defineProperty({}, "textAlign", { set: (v: string) => this.setAttribute("style", `text-align: ${v};`) })

  constructor(tag: string) {
    this.tag = tag
  }

  set className(v: string) {
    this.attrs.set("class", v)
  }

  set textContent(v: string) {
    this.kids = [v]
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value)
  }

  append(...nodes: (StringElement | string)[]): void {
    this.kids.push(...nodes)
  }

  appendChild<T extends StringElement>(node: T): T {
    this.kids.push(node)
    return node
  }

  get outerHTML(): string {
    let s = `<${this.tag}`
    for (const [k, v] of this.attrs) s += ` ${k}="${escape(v, /[&"<>\u00a0]/g)}"`
    if (VOID.has(this.tag)) return `${s}>`
    const inner = this.kids.map((k) => (typeof k === "string" ? escape(k, /[&<>\u00a0]/g) : k.outerHTML)).join("")
    return `${s}>${inner}</${this.tag}>`
  }
}

export const createStringElement = (tag: string): HTMLElement => new StringElement(tag) as unknown as HTMLElement
