// Social Beast — WHAT THE DUE QUERY MAY SPEND ITS SLOTS ON.
//
// ── THE INCIDENT THIS EXISTS TO PREVENT (25–26 Nov 2026) ────────────────────────────────────
// Every publish worker reads at most MAX_PER_RUN due rows, oldest first, and then decides row by
// row whether each may publish. Three of the gates it applies — too late, destination paused, not
// approved — can NEVER come true for a given row on a later run of the same shape:
//
//   * a row past MAX_LATENESS_MS only gets later
//   * a paused destination stays paused until a person resumes it
//   * an unapproved row stays unapproved until a person approves it
//
// So a row refused for one of those reasons is not "skipped this time"; it is a permanent
// occupant of one of the run's slots. On 26 Nov the Buffer worker's three slots were held by one
// expired row and two rows on the account that had just been paused, and the four eligible posts
// behind them — two accounts' 7:30pm Reels and TikToks — were never examined at all. Nothing
// logged, because all three refusals are silent by design: they are not faults.
//
// THE FIX IS A NARROWING, NOT A NEW RULE. These predicates mirror gates the workers already apply
// in code, and those gates STAY exactly where they are: the query decides what is worth reading,
// the code decides what may publish, and the code remains the authority. A row this module
// excludes would have been refused a few lines later anyway — the only difference is that it no
// longer costs a slot that an eligible post needed.
//
// WHAT IS DELIBERATELY NOT NARROWED: the reconcile sweeps. A row already handed to a provider must
// be recorded whatever its account's pause state, or a live post shows as 'publishing' for ever.
import { MAX_LATENESS_MS } from "@/lib/social/autoPosting"

/** Mirrors isWithinLatenessWindow: the oldest slot a due row may still publish for. */
export function latenessFloorIso(now: number = Date.now()): string {
  return new Date(now - MAX_LATENESS_MS).toISOString()
}

/**
 * Connections whose destination is paused, as a list the due query can exclude.
 *
 * A SEPARATE QUERY RATHER THAN A JOIN FILTER, on purpose. Filtering an embedded resource in
 * PostgREST only does what it looks like it does when the embed is `!inner`, and making these
 * embeds inner would silently drop rows whose connection_id is null — which are exactly the rows
 * the workers fail with "this post has no publishing destination selected". Narrowing the queue
 * must not swallow a configuration error that a person needs to see.
 *
 * Returns null when the pause list cannot be read, which callers treat as "narrow nothing": the
 * in-code pause gate still refuses those rows, so the worst case is the behaviour we had before.
 */
export async function pausedConnectionIds(
  db: { from: (t: string) => any },
): Promise<string[] | null> {
  const { data, error } = await db
    .from("social_connections")
    .select("id")
    .eq("posting_paused", true)
  if (error) return null
  return ((data ?? []) as { id: string }[]).map((r) => String(r.id))
}

/** PostgREST `in` list syntax for .not("connection_id", "in", …). */
export function inList(ids: readonly string[]): string {
  return `(${ids.join(",")})`
}

/**
 * A connection id that exists nowhere, so `not in (…, NO_SUCH_CONNECTION)` is always a valid
 * non-empty list and never excludes a real row. It lets a worker whose `select` is a string
 * literal keep its due query in one unbroken chain — reassigning the builder makes supabase-js's
 * inferred type recurse past the compiler's limit (TS2589) on those routes.
 */
export const NO_SUCH_CONNECTION = "00000000-0000-0000-0000-000000000000"
