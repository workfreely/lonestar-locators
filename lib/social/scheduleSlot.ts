// IS THE EDITOR RE-SENDING THE SLOT THIS POST ALREADY HOLDS?
//
// ── THE BUG THIS EXISTS TO FIX ───────────────────────────────────────────────────────────────
// The composer's Save Draft ALWAYS posts `scheduledAt`. The field is loaded from the post's own
// scheduled_at (isoToLocalInput in PostEditor) and handed straight back on every save, so "a
// scheduledAt arrived" never meant "the operator asked for a different time".
//
// The approval gate in the posts PATCH route read it that way regardless. That gate exists to stop
// a publishing date being SET or MOVED on a post nobody has approved — a real hole, correctly
// closed. But applied to a re-sent value it refused every edit to a scheduled post that was not
// approved: adding a voiceover to a scheduled video answered 409 not_approved, which the editor
// shows as the bare "Couldn't save." Every one of the 40 scheduled posts in production on
// 27 Nov 2026 was in that state, because approval is granted shortly before a slot and a
// re-render clears it again.
//
// This is the same distinction lib/social/renderInvalidation.ts draws for the rendered artifact:
// compare the incoming value against the stored one and act on a real difference, never on the
// mere presence of a key.
//
// ── MINUTE GRANULARITY, DELIBERATELY ────────────────────────────────────────────────────────
// A datetime-local field cannot express seconds, so a slot stored as 02:17:04.905 — which is how
// the Story companions are placed — round-trips through the editor as 02:17:00.000. That is the
// same slot being re-sent, not a reschedule, and comparing exact instants would call it a move
// and refuse the save for precisely the reason the key-presence test did.
//
// PURE, so the policy is testable without a database or an HTTP request.

/** The minute a timestamp falls in, or null when there is no usable timestamp. */
function slotMinute(v: unknown): number | null {
  if (typeof v !== "string" || !v.trim()) return null
  const t = new Date(v).getTime()
  return Number.isNaN(t) ? null : Math.floor(t / 60_000)
}

/**
 * Do these two timestamps name the same publishing slot?
 *
 * FALSE WHEN EITHER SIDE IS ABSENT OR UNREADABLE — a post with no slot yet is genuinely having
 * one SET, which is the case the approval gate is for. Only a match can relax a gate, so "we
 * could not tell" must answer no.
 */
export function sameSlot(stored: unknown, incoming: unknown): boolean {
  const a = slotMinute(stored)
  const b = slotMinute(incoming)
  return a !== null && b !== null && a === b
}
