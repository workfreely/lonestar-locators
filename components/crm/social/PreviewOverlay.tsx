import type { CSSProperties } from "react"
import { OVERLAY_CANVAS, OVERLAY_LAYER, OVERLAY_TRACKING_PREFERRED_PX, chooseTrackingPx, cssBlurRadiusForSigma, type OverlayBlock, type OverlayLayout } from "@/lib/social/overlaySpec"
import { safeAreaFor } from "@/lib/social/platformSafeArea"

// ── THE PREVIEW IS DRIVEN FROM THE RENDERER'S OWN NUMBERS ───────────────────────────────────
// It used to approximate: an 8-direction black edge at edgeEm plus a hard-ish drop, with a
// shadowBlurEm that EXISTED ONLY HERE because drawtext has no blur parameter. So the editor
// always showed a softer, better separated lockup than the video it was previewing, and the
// export came to be judged by a preview that did not match it.
//
// Both sides now read OVERLAY_LAYER. The render blurs the layer's alpha with a gaussian of
// `sigma`; CSS text-shadow takes a BLUR RADIUS, which is about twice that sigma — the one
// conversion between them, in cssBlurRadiusForSigma, shared rather than guessed at each end.
//
// The white stroke is -webkit-text-stroke with paint-order: stroke fill, so the stroke is painted
// UNDER the fill exactly as borderw is. Painted over it, a stroke eats into the glyph's own shape.
//
// EVERY LENGTH IS CANVAS-RELATIVE, like the font size above it. The treatment's numbers are
// pixels of the 1080x1920 delivery canvas, and this element is rendered at whatever width the
// editor gives it — a few hundred pixels inline, more in the lightbox. Writing `0.75px` here
// would be three quarters of a SCREEN pixel at every preview size, which at a 300px-wide preview
// is about 3.6x too heavy. `cqh` resolves against the container's height, which is the same
// proportion the render uses, so the preview holds at any size.
const cq = (px: number) => `${((px / OVERLAY_CANVAS.h) * 100).toFixed(4)}cqh`

function depthShadow(): string {
  const drop = `0 ${cq(OVERLAY_LAYER.dropOffsetPx)} ${cq(cssBlurRadiusForSigma(OVERLAY_LAYER.dropSigmaPx))} rgba(0,0,0,${OVERLAY_LAYER.dropAlpha})`
  const lift = `0 0 ${cq(cssBlurRadiusForSigma(OVERLAY_LAYER.liftSigmaPx))} rgba(0,0,0,${OVERLAY_LAYER.liftAlpha})`
  return `${lift}, ${drop}`
}

// SHARED overlay composition (pre-render CSS approximation) used by BOTH the inline Post Editor
// preview and the enlarged 9:16 lightbox, so they can never drift. It renders whatever the chosen
// TEMPLATE's layout (computeOverlayLayout) produces — Hero, Center Hook, or Center Hook + Detail —
// at the same font/size/position/spacing the FFmpeg render uses. Font sizes are in `cqh`, so this
// element sets containerType:size and fills a 9:16 parent. Editing APPROXIMATION only.
// Overlay face (must match the FFmpeg render): Libre Baskerville Bold 700 for BOTH headline and
// detail alike. The second face this component used to carry has been removed from the system.
const FONT_HEAD = '"OverlayHead", Georgia, "Times New Roman", serif'

function blockStyle(b: OverlayBlock, weight: number, fontFamily: string, trackingPx: number): CSSProperties {
  const H = OVERLAY_CANVAS.h
  return {
    position: "absolute",
    top: `${(b.topPx / H) * 100}%`,
    // ── CENTRED ON THE CANVAS, NOT INSIDE THE MARGIN BOX ──────────────────────────────────────
    // The rule both surfaces are meant to share is platformSafeArea's: "Both renderers centre text
    // on the CANVAS, not inside the box" — FFmpeg draws every line at x=(w-text_w)/2.
    //
    // This used to be expressed as left: sideMargin / right: sideMargin + textAlign:center, which
    // centres on the canvas ONLY WHILE THE LINE FITS THE BOX. text-align can only distribute space
    // that exists: once a line is wider than its box there is none, the line starts at the box's
    // left content edge and the whole overflow goes to the RIGHT, so the ink centre moves right by
    // half the overflow. Nothing warns — it degrades silently, and only for long copy.
    //
    // It bit T1 + AI Presenter. The presenter narrows the detail box to 764px; "Exact unit shown:
    // $1,200/month" measures 894px against "Starting at $1,200/month" at 688px, so the same
    // template with the same price drew one mode centred and the other 65px right of centre, out
    // of agreement with its own headline AND with the burned-in render.
    //
    // Centring the shrink-wrapped line on the canvas axis states the rule directly, so it holds at
    // any length instead of only short ones. For every line that already fit, this is arithmetically
    // the same position it had — a symmetric box centred at 540 and the canvas centred at 540 are
    // the same axis — so nothing that fits moves by a pixel.
    //
    // The margins keep their real job, which was never positioning: they are the FIT/wrap budget
    // (headlineFit, DETAIL_TEXT_AVAIL_PX) and the safe-area contract. b.sideMarginPx is therefore
    // still carried on the block and still asserted by the layout suites; it is simply no longer
    // asked to do an alignment job it cannot do.
    left: "50%",
    transform: "translateX(-50%)",
    width: "max-content",
    maxWidth: "none",
    textAlign: "center",
    color: "white",
    fontFamily,
    fontWeight: weight,
    lineHeight: 1.12,
    fontSize: `${(b.fontPx / H) * 100}cqh`,
    // THE SAME ADAPTIVE TRACKING THE RENDER WILL USE, resolved from the same function against the
    // same platform box — canvas-relative like the font size, so it survives any preview width.
    //
    // One known and deliberate difference: CSS letter-spacing adds its space after EVERY glyph,
    // including the last, while the renderer advances between glyphs only. The preview is
    // therefore one tracking step (2-3px of 1080) wider than the burned-in line. That is under a
    // third of a percent and it errs on the side of showing less room than there is, which is the
    // safe direction for a preview whose job is to warn about overflow.
    letterSpacing: cq(trackingPx),
    textShadow: depthShadow(),
    // The same 0.75px of white the render adds with borderw, under the fill rather than over it.
    WebkitTextStroke: `${cq(OVERLAY_LAYER.strokePx)} #ffffff`,
    paintOrder: "stroke fill",
    whiteSpace: "pre",
  }
}

// ONE face. Weight and family no longer depend on the block: OverlayFace has a single member, so
// a per-block lookup would be a branch that can only go one way. Kept as a function purely so the
// call sites read unchanged.
const faceOf = (_b: OverlayBlock): [number, string] => [700, FONT_HEAD]

const blockText = (b: OverlayBlock) => (b.uppercase ? b.lines.join("\n").toUpperCase() : b.lines.join("\n"))

// COMPOUND two-line hero: the block carries a size AND a top per line, so each line is its own
// absolutely-positioned div at that exact top. Both go through blockStyle, so both are centred on
// the canvas axis — the same axis FFmpeg's x=(w-text_w)/2 uses — with no padding applied to
// either, and they stay on it even when one line is wider than the safe box (which is where the
// old symmetric-margin centring quietly stopped holding). Null when there is no per-line geometry.
function perLineBlocks(b: OverlayBlock, trackingPx: number): React.ReactElement[] | null {
  if (!b.linePx || !b.lineTopPx) return null
  const [weight, fontFamily] = faceOf(b)
  return b.lines.map((line, i) => (
    <div key={i} style={{
      ...blockStyle({ ...b, fontPx: b.linePx![i], topPx: b.lineTopPx![i] }, weight, fontFamily, trackingPx),
    }}>{b.uppercase ? line.toUpperCase() : line}</div>
  ))
}

export default function PreviewOverlay({ layout }: { layout: OverlayLayout | null }) {
  if (!layout) return null
  // No per-template text style is resolved any more: OVERLAY_LAYER is one treatment for every
  // template, in absolute pixels. That is the point — an em-relative value that rounded to 2px on
  // one template and 1px on another is how the approved look stopped being the shipped look.
  // ONE value for the whole lockup, chosen exactly as the renderer chooses it: every line of
  // every block, against this platform's text box, widest rung of the approved ladder that fits.
  const trackedLines = [
    ...layout.headline.lines.filter((l) => l.trim()).map((text, i) => ({
      text: layout.headline.uppercase ? text.toUpperCase() : text,
      fontPx: layout.headline.linePx?.[i] ?? layout.headline.fontPx,
    })),
    ...(layout.detail?.lines ?? []).filter((l) => l.trim()).map((text) => ({ text, fontPx: layout.detail!.fontPx })),
  ]
  const trackingPx = trackedLines.length
    ? chooseTrackingPx(trackedLines, safeAreaFor(layout.platform as Parameters<typeof safeAreaFor>[0]).text.w).px
    : OVERLAY_TRACKING_PREFERRED_PX
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden style={{ containerType: "size" }}>
      {/* Libre Baskerville Bold is a single baked weight (700); the @font-face maps 100–900 onto it
          with no synthetic bolding, so the preview cannot be heavier than the render. Headline AND
          detail both use it. There is no outline — the face carries its own weight. */}
      {layout.headline.lines.length > 0 && (perLineBlocks(layout.headline, trackingPx)
        ?? <div style={blockStyle(layout.headline, ...faceOf(layout.headline), trackingPx)}>{blockText(layout.headline)}</div>)}
      {layout.detail && layout.detail.lines.length > 0 && <div style={blockStyle(layout.detail, ...faceOf(layout.detail), trackingPx)}>{blockText(layout.detail)}</div>}
    </div>
  )
}
