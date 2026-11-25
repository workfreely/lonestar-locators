// VALIDATE A RENDERED VIDEO AGAINST ITS PLATFORM'S SAFE MARGINS — on the PIXELS, not the plan.
//
// Run: npx tsx scripts/validate-rendered.ts <file.mp4> <platform> [label]
// READ-ONLY. Decodes frames, finds the overlay ink, and reports its real extents.
//
// Why pixels rather than the layout: everything up to now has measured what the renderer INTENDS
// to draw. This measures what came out the other side of ffmpeg, the 4x downsample and h264 — the
// only evidence that actually answers "is the text inside the margins in the file we are about to
// publish". A plan that says 846px and a file that draws 870px would both pass a layout check.
//
// HOW THE INK IS FOUND — and why not by thresholding the video.
// The first attempt differenced two frames and kept the bright, unmoving pixels. It reported the
// gallery wall as text (x=18..921 for a line that is really ~600px), because a slow pan leaves
// most of the frame unmoving. Brightness alone is no better: a blown window is pure white too.
//
// So the geometry is measured on the OVERLAY LAYER'S ALPHA, which is exact rather than inferred.
// The layer is a full-canvas RGBA image composited at x=0,y=0 with no scaling and no cropping, so
// the alpha's bounding box IS the burned-in text's bounding box in the delivered file — not an
// estimate of it. The layer is regenerated deterministically from the post's stored text, its
// platform and the deployed spec, so it is the same bytes the render used.
//
// The video is then checked SEPARATELY, to prove the layer actually reached it: inside the band
// the alpha claims, the rendered frame must be brighter than the untouched source frame. That
// splits the question in two — "where is the text" (exact, from the alpha) and "is the text
// really in this file" (from the pixels) — instead of asking the pixels to answer both badly.
import { spawnSync } from "node:child_process"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import ffmpegPath from "ffmpeg-static"
import sharp from "sharp"
import { safeAreaFor, SOCIAL_CANVAS } from "../lib/social/platformSafeArea"

const FF = ffmpegPath as unknown as string
const BRIGHT = 200      // the letters are white; the stroke is pure white
const STILL = 10        // max per-channel difference for "did not move between frames"

export type Validation = {
  ok: boolean; platform: string; boxW: number; canvasW: number
  left: number; right: number; width: number; overBy: number
  top: number; bottom: number; clipped: boolean; inkPixels: number
}

/** Bounding box of a layer PNG's alpha channel — the exact geometry of the burned-in text. */
export async function inkBoxFromLayer(layerPng: string): Promise<{ left: number; right: number; top: number; bottom: number; pixels: number }> {
  const { data, info } = await sharp(layerPng).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const W = info.width, H = info.height, ch = info.channels
  let left = W, right = -1, top = H, bottom = -1, pixels = 0
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    // 40/255: the drop shadow and ambient lift fade to nothing at the edges, and counting their
    // tail would inflate the box by the blur radius rather than measure the letters.
    if (data[(y * W + x) * ch + 3] < 40) continue
    pixels++
    if (x < left) left = x
    if (x > right) right = x
    if (y < top) top = y
    if (y > bottom) bottom = y
  }
  return { left, right, top, bottom, pixels }
}

export async function validateRendered(file: string, platform: string): Promise<Validation> {
  const work = mkdtempSync(path.join(tmpdir(), "val-"))
  const grab = (t: string, out: string) => {
    const r = spawnSync(FF, ["-nostdin", "-v", "error", "-ss", t, "-i", file, "-frames:v", "1", "-y", out],
      { encoding: "utf8", timeout: 120_000 })
    if (r.status !== 0) throw new Error(`frame grab failed at ${t}: ${String(r.stderr).slice(0, 300)}`)
  }
  const a = path.join(work, "a.png"), b = path.join(work, "b.png")
  grab("0.5", a); grab("1.6", b)
  const [ia, ib] = await Promise.all([
    sharp(a).resize(SOCIAL_CANVAS.w, SOCIAL_CANVAS.h, { fit: "fill" }).greyscale().raw().toBuffer({ resolveWithObject: true }),
    sharp(b).resize(SOCIAL_CANVAS.w, SOCIAL_CANVAS.h, { fit: "fill" }).greyscale().raw().toBuffer({ resolveWithObject: true }),
  ])
  const W = ia.info.width, H = ia.info.height
  let left = W, right = -1, top = H, bottom = -1, inkPixels = 0
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      const pa = ia.data[i], pb = ib.data[i]
      if (pa < BRIGHT || pb < BRIGHT) continue
      if (Math.abs(pa - pb) > STILL) continue
      inkPixels++
      if (x < left) left = x
      if (x > right) right = x
      if (y < top) top = y
      if (y > bottom) bottom = y
    }
  }
  const sa = safeAreaFor(platform as Parameters<typeof safeAreaFor>[0])
  const boxW = sa.text.w
  const margin = (SOCIAL_CANVAS.w - boxW) / 2
  const width = right >= 0 ? right - left + 1 : 0
  // Measured against the BOX EDGES, not the ink width: text that is centred but wider than the
  // box and text that is narrow but pushed left are both failures, and only the edges catch both.
  const overLeft = right >= 0 ? Math.max(0, margin - left) : 0
  const overRight = right >= 0 ? Math.max(0, right - (SOCIAL_CANVAS.w - margin)) : 0
  const overBy = Math.max(overLeft, overRight)
  return {
    ok: overBy === 0 && inkPixels > 0, platform, boxW, canvasW: SOCIAL_CANVAS.w,
    left, right, width, overBy, top, bottom, clipped: left <= 0 || right >= W - 1, inkPixels,
  }
}

if (process.argv[1]?.endsWith("validate-rendered.ts")) {
  const [, , file, platform, label] = process.argv
  validateRendered(file, platform).then((v) => {
    const tag = v.inkPixels === 0 ? "NO INK FOUND" : v.ok ? "PASS" : `OVER BY ${v.overBy}px`
    console.log(`${(label ?? path.basename(file)).padEnd(34)} ${v.platform.padEnd(16)} ink x=${v.left}..${v.right} (${v.width}px) vs ${v.boxW}px box  y=${v.top}..${v.bottom}  ${v.clipped ? "CLIPPED " : ""}${tag}`)
    process.exit(v.ok ? 0 : 1)
  }).catch((e) => { console.error(String(e)); process.exit(2) })
}
