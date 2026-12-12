import { describe, expect, it } from "vitest"
import { extractHeadings } from "../src/headings.ts"
import { mdState } from "./helpers.ts"

describe("extractHeadings", () => {
  it("returns levels, clean text and positions in doc order", () => {
    const doc = "# One\n\ntext\n\n### Three ###\n\n###### Six\n"
    expect(extractHeadings(mdState(doc))).toEqual([
      { level: 1, text: "One", pos: 0 },
      { level: 3, text: "Three", pos: doc.indexOf("###") },
      { level: 6, text: "Six", pos: doc.indexOf("######") },
    ])
  })

  it("skips code, setext headings and bare hashes in text", () => {
    expect(extractHeadings(mdState("```\n# no\n```\n\nSetext\n===\n\na # b\n"))).toEqual([])
  })

  it("keeps empty headings and inline markup", () => {
    expect(extractHeadings(mdState("#\n## a **b**"))).toEqual([
      { level: 1, text: "", pos: 0 },
      { level: 2, text: "a **b**", pos: 2 },
    ])
  })
})
