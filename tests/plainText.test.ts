import { describe, expect, it } from "vitest"
import { plainText } from "../src/plainText.ts"
import { mdState } from "./helpers.ts"

const plain = (doc: string) => plainText(mdState(doc))

describe("plainText", () => {
  it.each([
    ["2 * 3", "2 * 3"],
    ["xX_Sniper_Xx, 2^10, a == b", "xX_Sniper_Xx, 2^10, a == b"],
    ["***a* b** ~~c~~ <u>d</u> e^f^ ==g==", "a b c d ef g"],
    ['<span style="color:red">a **b**</span>', "a b"],
    ["`a *b*` ``c ` d``", "a *b* c ` d"],
    ["\\*a\\* \\[b]", "*a* [b]"],
    ["# a **b** #", "a b"],
    ["a  b\n\n\tc  ", "a b c"],
    ["a\\\nb  \nc", "a b c"],
    ["a\n\n---\n\nb", "a b"],
    ["", ""],
  ])("inline and headings: %j", (doc, out) => expect(plain(doc)).toBe(out))

  it.each([
    ['[a **b**](https://x.y "t") c', "a b c"],
    ["![a *b*](u.png) c", "a b c"],
    ["https://x.y/a_b_c <https://z.w> me@x.com", "https://x.y/a_b_c https://z.w me@x.com"],
    ["[^1] [a][b] [ ] [**c**]", "[^1] [a][b] [ ] [c]"],
    ["![a][b]", "![a][b]"],
    ["[a]: https://x.y", "[a]: https://x.y"],
  ])("links: %j", (doc, out) => expect(plain(doc)).toBe(out))

  it.each([
    ["> - [x] do *it*\n> - [ ] not", "do it not"],
    ["1. a\n   * b\n2) c", "a b c"],
    ["> [!tip]- Title **x**\n> body\n> > nested", "Title x body nested"],
    ["> a [!tip] b", "a [!tip] b"],
    ["| a | *b* |\n|---|:-:|\n| x \\| y | `z` |", "a b x | y z"],
    ["|a|b|\n|-|-|\n|x|y|", "a b x y"],
    ["```js\nconst a = '\\n' // *b*\n```\nc", "const a = '\\n' // *b* c"],
    ["> ~~~\n> a\n> b\n> ~~~", "a b"],
    ["a<br>b <b>c</b><!-- d -->", "a b c"],
    ['<span class="x">a <span style="color:red">b</span> `</span>`</span> <u id="y">c</u>', "a b </span> c"],
    ["> <div class=\"x\">\n> a <b>b</b><br/>c\n> </div>\n\n<!-- d -->\n\ne", "a b c e"],
  ])("blocks and html: %j", (doc, out) => expect(plain(doc)).toBe(out))

  it("keeps or drops timestamps", () => {
    const state = mdState("- @[1:23] a [@[1:02:03] b](u) `@[0:01]`")
    expect(plainText(state)).toBe("1:23 a 1:02:03 b @[0:01]")
    expect(plainText(state, 0, state.doc.length, { timestamps: false })).toBe("a b @[0:01]")
  })

  it("clips nodes that cross the range", () => {
    const at = (doc: string, part: string, o = {}) => {
      const from = doc.indexOf(part)
      return plainText(mdState(doc), from, from + part.length, o)
    }
    expect(at("a **bold text** b", "ld te")).toBe("ld te")
    expect(at("a **bold text** b", "*bold")).toBe("bold")
    expect(at("[label](https://x.y) b", "bel](htt")).toBe("bel")
    expect(at("[label](https://x.y) b", "x.y) b")).toBe("b")
    expect(at("a @[1:23] b", "[1:2")).toBe("1:2")
    expect(at("a @[1:23] b", "23] b", { timestamps: false })).toBe("b")
    expect(at("a \\* b", "* b")).toBe("* b")
    expect(at('<span class="x">a b</span> c', "b</span> c")).toBe("b c")
    expect(at("> [!tip] a\n> b", "ip] a")).toBe("a")
    expect(at("**a\nb** c", "b** c")).toBe("b c")
    expect(at("abc", "")).toBe("")
  })
})
