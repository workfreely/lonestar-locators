// A SLOT THAT PASSES WITHOUT PUBLISHING SHOULD SAY SO.
//
// The publish workers refuse a due post for several reasons that are not faults: it is not
// approved, it has no current render, or it is held for review. Every one of those is CORRECT —
// and every one of them was silent. The post keeps its row and its slot, the run result counts it,
// and nobody hears anything. That silence is the complaint this module answers: an operator who
// edits a scheduled video, re-renders it and does not finish approving it has no idea the slot
// went by empty until they go looking.
//
// WHAT THIS IS NOT. It does not publish anything, change a status, move a slot or relax a gate.
// The refusal has already happened by the time this runs; this only reports it. Keeping it that
// way is deliberate — a notifier that can also "fix" the post would be a second publishing path.
//
// ── WHY THERE IS NO STORED MARKER ───────────────────────────────────────────────────────────
// Sending once per slot needs to know whether this slot was already reported. The honest place for
// that is a column, and this database's migrations are applied by hand — two are outstanding right
// now — so a notice that depends on a new column would not work when it shipped.
//
// Instead the rule is stateless and anchored to the cron: the publish workers run every five
// minutes, so the FIRST run after a slot passes is the one that reports it, and the window is
// exactly that interval. A post due at 13:30 is reported by the 13:30 run (age ≈ seconds) and not
// by the 13:35 run (age = five minutes, outside the window).
//
// THE TRADEOFF, stated rather than hidden: if that first run does not happen — a cron outage, a
// long deploy — the slot gets no notice. Widening the window would instead mail the same slot
// twice, and a duplicate for every held post every five minutes for the whole lateness window is
// how operators learn to filter these out. One notice, or none, is the better failure.

/** The cron interval the publish workers run on. See the note above. */
export const SLOT_NOTICE_WINDOW_MS = 5 * 60_000

/** A slot the worker REFUSED before claiming — the original three. */
export type SlotSkipReason = "not_approved" | "no_render" | "held_for_review"

/**
 * A post that FAILED after the worker claimed it, or that could never be claimed at all.
 *
 * These are a different kind of event from the three above and need their own rule. A refusal is
 * decided by us before anything leaves the building, so it can be anchored to the slot. A failure
 * is decided downstream — by Buffer, by TikTok, by Meta, by the renderer — and arrives whenever it
 * arrives, so it is anchored to the moment the post was parked instead.
 *
 * Lisette's Crestview TikTok on 2026-11-29 is the case that earned this: approved, rendered,
 * claimed, handed to Buffer, accepted with an update id, and rejected by TikTok four minutes
 * later. Every pre-flight gate passed, so the slot rule had nothing to say, and the failure was
 * silent for two days across three posts.
 */
export type PostFailureReason =
  | "provider_rejected"   // TikTok or Instagram refused it — their words are carried verbatim
  | "buffer_failed"       // Buffer itself could not take or send it
  | "render_failed"       // the render never produced a usable file
  | "destination_lost"    // the account is disconnected, or its credential expired
  | "missed_window"       // the slot passed and nothing claimed it at all

export type NoticeReason = SlotSkipReason | PostFailureReason

export type SkippedSlot = {
  id: string
  ownerUserId: string | null
  destination: string | null
  scheduledAt: string | null
  reason: SlotSkipReason
}

/**
 * One failed post, with everything the operator needs to act without opening three tabs: whose
 * account, which surface, which property, when it was meant to go out, exactly what went wrong in
 * the provider's own words, and the link to the post.
 */
export type PostFailure = {
  id: string
  ownerUserId: string | null
  accountLabel: string | null
  platform: string | null
  destination: string | null
  propertyName: string | null
  scheduledAt: string | null
  /** When the post was parked. The anchor for reporting, in place of the slot. */
  failedAt: string | null
  reason: PostFailureReason
  /** The provider's own message, carried verbatim. This is usually the whole diagnosis. */
  detail: string | null
  /** True when the destination is deliberately paused — never reported. */
  paused: boolean
}

/**
 * Which failures belong in a notice THIS run?
 *
 * THE SAME STATELESS RULE as slotsToNotify, for the same reason (no column to mark "reported"),
 * but anchored to `failedAt`: a post parked at 07:30:32 is reported by the run that spans it and
 * by no later run. That is what stops a duplicate for every failure every five minutes.
 *
 * A PAUSED DESTINATION IS NEVER REPORTED. Pausing is the operator saying "not this account"; a
 * mail about a post that did not publish on an account they switched off is noise they would
 * learn to ignore, and the Dallas-only TikTok would generate one on every slot.
 */
export function failuresToNotify(rows: PostFailure[], nowMs: number = Date.now()): PostFailure[] {
  return rows.filter((r) => {
    if (r.paused) return false
    if (!r.failedAt) return false
    const t = new Date(r.failedAt).getTime()
    if (Number.isNaN(t)) return false
    const age = nowMs - t
    return age >= 0 && age < SLOT_NOTICE_WINDOW_MS
  })
}

/**
 * Which of these refusals belong in a notice THIS run?
 *
 * PURE. A row qualifies when its slot has passed and did so within one cron interval. A slot in
 * the future (a clock skew, a row read early) and an unreadable timestamp both answer no, because
 * neither can be reported honestly as "its time came and nothing went out".
 */
export function slotsToNotify(rows: SkippedSlot[], nowMs: number = Date.now()): SkippedSlot[] {
  return rows.filter((r) => {
    if (!r.scheduledAt) return false
    const t = new Date(r.scheduledAt).getTime()
    if (Number.isNaN(t)) return false
    const age = nowMs - t
    return age >= 0 && age < SLOT_NOTICE_WINDOW_MS
  })
}

/** One line of the email, in the operator's own words rather than a column name. */
export function reasonSentence(reason: NoticeReason): string {
  switch (reason) {
    case "not_approved":
      return "not approved yet"
    case "no_render":
      return "no finished render — it needs rendering again"
    case "held_for_review":
      return "held for review because its price or special changed"
    // The provider's own message is carried separately and says more than any wording here could,
    // so these stay short and let the detail line do the work.
    case "provider_rejected":
      return "the platform refused it"
    case "buffer_failed":
      return "Buffer could not send it"
    case "render_failed":
      return "the render failed"
    case "destination_lost":
      return "the account is disconnected or its access expired"
    case "missed_window":
      return "its time passed and nothing picked it up"
  }
}
