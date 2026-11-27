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

export type SlotSkipReason = "not_approved" | "no_render" | "held_for_review"

export type SkippedSlot = {
  id: string
  ownerUserId: string | null
  destination: string | null
  scheduledAt: string | null
  reason: SlotSkipReason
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
export function reasonSentence(reason: SlotSkipReason): string {
  switch (reason) {
    case "not_approved":
      return "not approved yet"
    case "no_render":
      return "no finished render — it needs rendering again"
    case "held_for_review":
      return "held for review because its price or special changed"
  }
}
