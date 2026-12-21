import { describe, expect, it } from "vitest"
import { extractHeadings } from "../src/headings.ts"
import { mdState } from "./helpers.ts"

describe("extractHeadings", () => {
  it("returns levels, clean text and positions in doc order", () => {
    const doc = "# One\n\ntext\n\n### Three ###\n\n###### Six\n"
    expect(extractHeadings(mdState(doc))).toEqual([
      { level: 1, text: "One", label: "One", pos: 0 },
      { level: 3, text: "Three", label: "Three", pos: doc.indexOf("###") },
      { level: 6, text: "Six", label: "Six", pos: doc.indexOf("######") },
    ])
  })

  it("skips code, setext headings and bare hashes in text", () => {
    expect(extractHeadings(mdState("```\n# no\n```\n\nSetext\n===\n\na # b\n"))).toEqual([])
  })

  it("keeps empty headings and inline markup", () => {
    expect(extractHeadings(mdState("#\n## a **b**"))).toEqual([
      { level: 1, text: "", label: "", pos: 0 },
      { level: 2, text: "a **b**", label: "a b", pos: 2 },
    ])
  })

  it("labels are plain text", () => {
    const labels = extractHeadings(mdState("# Round @[0:12] #\n> ## [a *b*](u) \\* <u>c</u>")).map((h) => h.label)
    expect(labels).toEqual(["Round 0:12", "a b * c"])
  })
})
