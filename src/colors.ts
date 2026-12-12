import type { MdColor } from "./options.ts"

export type MdPalette = Readonly<Record<string, string>>

export const MD_COLORS = { red: "#e06c75", blue: "#61afef", green: "#98c379" } as const satisfies MdPalette

export const COLOR_OPEN_RE = /^<span\s+style\s*=\s*(["'])\s*color\s*:\s*([^"';<>]+?)\s*;?\s*\1\s*>/i
export const COLOR_CLOSE_TAG = "</span>"

const NAME_RE = /^[a-z][a-z0-9-]*$/
const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/

// Defaults plus the host's colors; names and hex that could break CSS or a class are dropped
export function paletteOf(colors: MdPalette = {}): MdPalette {
  const out: Record<string, string> = { ...MD_COLORS }
  for (const [name, hex] of Object.entries(colors ?? {})) {
    const h = typeof hex === "string" ? hex.trim().toLowerCase() : ""
    if (NAME_RE.test(name) && HEX_RE.test(h)) out[name] = h
  }
  return out
}

const DEFAULT = paletteOf()

// The legacy hex still match, so old notes keep their color if a host remaps red
export function colorFromValue(value: string, palette: MdPalette = DEFAULT): MdColor | null {
  const v = value.trim().toLowerCase()
  for (const p of [palette, MD_COLORS]) {
    for (const [name, hex] of Object.entries(p)) if (name === v || hex === v) return name
  }
  return null
}

export function colorOfOpenTag(tag: string, palette: MdPalette = DEFAULT): MdColor | null {
  const m = COLOR_OPEN_RE.exec(tag)
  return m ? colorFromValue(m[2], palette) : null
}

export function colorOpenTag(color: MdColor, palette: MdPalette = DEFAULT): string | null {
  return Object.hasOwn(palette, color) ? `<span style="color:${palette[color]}">` : null
}
