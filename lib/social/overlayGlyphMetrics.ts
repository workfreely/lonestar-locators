// GLYPH METRICS FOR LibreBaskerville-Head.ttf — generated from the shipped font file.
//
// WHY THESE EXIST SEPARATELY FROM HEAD_ADV IN overlaySpec.
// HEAD_ADV is the FITTER's map: advances only, scaled to 100px, used to choose a font size. This
// map is the RENDERER's: it is in font units (unitsPerEm 1000) and it also carries yMax, which the
// fitter never needs and the renderer cannot do without.
//
// yMax is the top of each glyph's outline. Drawing one character at a time means every drawtext
// box is that character's OWN ascent, so with a shared y the glyphs sit on a staircase rather than
// a baseline — "AUSTIN" would step up at the I and down again at the N. Each glyph is pushed down
// by (runYMax - yMax[ch]) * fontPx / unitsPerEm, which puts every baseline back on one line.
//
// Coverage is the full overlay vocabulary: letters, digits, the price punctuation, the typographic
// quotes and the ellipsis that the Client / Me and Roomie templates use. An unknown character
// falls back to the "n" advance and the run's own yMax, which misplaces nothing — it only
// mis-measures a character no template emits.
export const GLYPH_UNITS_PER_EM = 1000

export const GLYPH_ADVANCE: Record<string, number> = {
  " ": 266, "!": 311, "\"": 392, "$": 644, "%": 712, "&": 891, "'": 213, "(": 343, ")": 343, ",": 262,
  "-": 457, ".": 260, "/": 477, "0": 755, "1": 436, "2": 651, "3": 637, "4": 664, "5": 595, "6": 674,
  "7": 516, "8": 635, "9": 674, ":": 284, ";": 295, "?": 403, A: 809, B: 797, C: 823, D: 919, E: 764,
  F: 689, G: 876, H: 945, I: 429, J: 407, K: 822, L: 755, M: 1145, N: 940, O: 943, P: 717, Q: 949,
  R: 815, S: 663, T: 827, U: 880, V: 805, W: 1227, X: 848, Y: 760, Z: 797, a: 574, b: 674, c: 564,
  d: 694, e: 585, f: 443, g: 610, h: 714, i: 361, j: 331, k: 664, l: 355, m: 1106, n: 727, o: 660,
  p: 697, q: 674, r: 498, s: 466, t: 382, u: 709, v: 624, w: 891, x: 648, y: 646, z: 568, "\u00b7": 281,
  "\u2019": 242, "\u201c": 453, "\u201d": 448, "\u2026": 754,
}

export const GLYPH_Y_MAX: Record<string, number> = {
  " ": 0, "!": 780, "\"": 830, "$": 880, "%": 780, "&": 780, "'": 830, "(": 831, ")": 831, ",": 141,
  "-": 337, ".": 141, "/": 770, "0": 780, "1": 780, "2": 780, "3": 780, "4": 780, "5": 781, "6": 780,
  "7": 830, "8": 780, "9": 780, ":": 457, ";": 457, "?": 780, A: 780, B: 770, C: 780, D: 770, E: 770,
  F: 770, G: 780, H: 770, I: 770, J: 770, K: 770, L: 770, M: 770, N: 770, O: 780, P: 770, Q: 780, R: 770,
  S: 780, T: 770, U: 770, V: 770, W: 770, X: 770, Y: 770, Z: 770, a: 540, b: 830, c: 540, d: 830, e: 540,
  f: 830, g: 540, h: 830, i: 830, j: 830, k: 830, l: 830, m: 540, n: 540, o: 540, p: 540, q: 540, r: 540,
  s: 541, t: 651, u: 530, v: 530, w: 530, x: 530, y: 530, z: 530, "\u00b7": 351, "\u2019": 830,
  "\u201c": 830, "\u201d": 830, "\u2026": 141,
}

export const GLYPH_ADVANCE_FALLBACK = GLYPH_ADVANCE["n"] ?? 500

/** Advance of one character in font units. */
export function glyphAdvance(ch: string): number {
  return GLYPH_ADVANCE[ch] ?? GLYPH_ADVANCE_FALLBACK
}

/** Width of a line in canvas px at `fontPx`, with `extraPx` of tracking between adjacent glyphs.
 *  Tracking goes BETWEEN characters, so a line of n characters carries n-1 gaps — the renderer
 *  advances by (advance + extra) after every glyph and the trailing extra is never drawn. */
export function trackedLineWidthPx(text: string, fontPx: number, extraPx: number): number {
  let adv = 0
  for (const ch of text) adv += glyphAdvance(ch)
  return (adv * fontPx) / GLYPH_UNITS_PER_EM + Math.max(0, [...text].length - 1) * extraPx
}
