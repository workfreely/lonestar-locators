// SENDING the notice lib/social/slotNotice.ts decides on.
//
// Split from the rules on purpose: this file constructs the service-role client and the mail
// provider at import time, and the policy — which refusals are new enough to report, and how each
// one reads in a sentence — has to be testable without either. That is the same separation
// lib/social/publishQueue.ts keeps between its pure predicates and the workers that run them.

import { supabaseAdmin } from "@/lib/supabase/admin"
import { sendNotification, socialSlotNotPublishedEmail } from "@/lib/notifications"
import { slotsToNotify, failuresToNotify, reasonSentence, SLOT_NOTICE_WINDOW_MS, type SkippedSlot, type PostFailure, type PostFailureReason } from "@/lib/social/slotNotice"

/**
 * Report the slots this run let pass. Never throws and never blocks publishing: callers await it
 * after their loop, and a mail failure is logged by sendNotification, not raised.
 *
 * Returns what it did so the run result can carry it — a notice nobody can observe is one nobody
 * notices breaking.
 */
export async function notifySkippedSlots(
  rows: SkippedSlot[],
  nowMs: number = Date.now(),
): Promise<{ considered: number; notified: number; recipients: number }> {
  const due = slotsToNotify(rows, nowMs)
  if (due.length === 0) return { considered: rows.length, notified: 0, recipients: 0 }

  // Names are read here rather than added to three separate due queries — this runs only when
  // there is something to report.
  const names = new Map<string, string>()
  const { data: posts } = await supabaseAdmin
    .from("social_posts")
    .select("id, post_name")
    .in("id", due.map((r) => r.id))
  for (const p of (posts ?? []) as { id: string; post_name: string | null }[]) {
    if (p.post_name) names.set(p.id, p.post_name)
  }

  const byOwner = new Map<string, SkippedSlot[]>()
  for (const r of due) {
    if (!r.ownerUserId) continue
    byOwner.set(r.ownerUserId, [...(byOwner.get(r.ownerUserId) ?? []), r])
  }
  if (byOwner.size === 0) return { considered: rows.length, notified: 0, recipients: 0 }

  const { data: profiles } = await supabaseAdmin
    .from("profiles")
    .select("id, email, first_name, full_name")
    .in("id", [...byOwner.keys()])

  let notified = 0
  let recipients = 0
  for (const p of (profiles ?? []) as { id: string; email: string | null; first_name: string | null; full_name: string | null }[]) {
    const mine = byOwner.get(p.id) ?? []
    if (!p.email || mine.length === 0) continue
    const res = await sendNotification({
      to: p.email,
      ...socialSlotNotPublishedEmail({
        name: p.full_name || p.first_name,
        posts: mine.map((r) => ({
          postName: names.get(r.id) ?? null,
          destination: r.destination,
          scheduledAt: r.scheduledAt,
          reason: reasonSentence(r.reason),
        })),
      }),
    })
    if (res.ok) {
      recipients++
      notified += mine.length
    }
  }
  return { considered: rows.length, notified, recipients }
}


/**
 * WHICH WORKER OWNS WHICH FAILURES.
 *
 * All three publish workers run every five minutes, so a sweep that reported every recent failure
 * would send the same mail three times. Each worker therefore reports only the destinations it
 * actually publishes: Buffer-routed posts belong to the Buffer worker, everything else to the
 * worker for its platform. That is the same split the due queries already make, so a failure has
 * exactly one reporter and the dedupe needs no state.
 */
export type FailureScope = "buffer" | "instagram" | "tiktok"

/** Map a parked post to the reason the operator should see. */
function classify(errorMessage: string | null, renderStatus: string | null): PostFailureReason {
  const m = (errorMessage ?? "").toLowerCase()
  if (!m) return renderStatus === "failed" ? "render_failed" : "missed_window"
  // The provider's own refusal, relayed by Buffer or returned directly by Meta.
  if (m.includes("flagged") || m.includes("spam") || m.includes("violat") || m.includes("rejected") || m.includes("refused")) {
    return "provider_rejected"
  }
  if (m.includes("disconnected") || m.includes("removed") || m.includes("expired") || m.includes("token") || m.includes("not found")) {
    return "destination_lost"
  }
  if (m.includes("buffer")) return "buffer_failed"
  if (renderStatus === "failed" || m.includes("render")) return "render_failed"
  return "provider_rejected"
}

/**
 * Report posts this worker's own destinations PARKED in the last cron interval.
 *
 * Anchored on updated_at rather than the slot, because a provider refusal arrives minutes after
 * the slot and would otherwise never fall inside the window. Paused destinations are dropped by
 * failuresToNotify, so the deliberately-paused Dallas TikTok never mails.
 *
 * Same shape as notifySkippedSlots: never throws, never blocks publishing, returns what it did.
 */
export async function notifyRecentFailures(
  scope: FailureScope,
  nowMs: number = Date.now(),
): Promise<{ considered: number; notified: number; recipients: number }> {
  const since = new Date(nowMs - SLOT_NOTICE_WINDOW_MS).toISOString()
  const { data: parked } = await supabaseAdmin
    .from("social_posts")
    .select("id, post_name, owner_user_id, platform, destination, connection_id, scheduled_at, updated_at, error_message, render_status, source:source_content_id(property_name)")
    .eq("status", "needs_attention")
    .gte("updated_at", since)
  const rowsRaw = (parked ?? []) as Record<string, unknown>[]

  // One connection lookup for both sweeps below — paused state and the Buffer split come from it.
  const { data: conns } = await supabaseAdmin
    .from("social_connections")
    .select("id, label, provider, posting_paused, buffer_channel_id")
  const byConn = new Map((conns ?? []).map((c: Record<string, unknown>) => [c.id as string, c]))
  const byConn2 = byConn

  const rows: PostFailure[] = []
  for (const r of rowsRaw) {
    const c = byConn.get(r.connection_id as string)
    const viaBuffer = !!c?.buffer_channel_id
    // The ownership split described above.
    const owned = scope === "buffer" ? viaBuffer : !viaBuffer && String(r.platform ?? "") === scope
    if (!owned) continue
    const src = Array.isArray(r.source) ? r.source[0] : r.source
    rows.push({
      id: r.id as string,
      ownerUserId: (r.owner_user_id as string | null) ?? null,
      accountLabel: (c?.label as string | null) ?? null,
      platform: (r.platform as string | null) ?? null,
      destination: (r.destination as string | null) ?? null,
      propertyName: ((src as Record<string, unknown> | null)?.property_name as string | null) ?? null,
      scheduledAt: (r.scheduled_at as string | null) ?? null,
      failedAt: (r.updated_at as string | null) ?? null,
      reason: classify((r.error_message as string | null) ?? null, (r.render_status as string | null) ?? null),
      detail: (r.error_message as string | null) ?? null,
      paused: c?.posting_paused === true,
    })
  }

  // ── SLOTS THE DUE QUERY NEVER READ ──────────────────────────────────────────────────────────
  // noteSkip(row, "not_approved") in each worker is unreachable, and its own comment says so: the
  // due query carries `.not("approved_at","is",null)`, so an unapproved post "is never even READ
  // here" and cannot be collected inside the loop. That makes the single most common reason a slot
  // passes — the operator did not finish approving — the one case the pre-flight notice could not
  // report. Six posts went unpublished on 2026-11-28 for exactly this, in silence.
  //
  // So the unapproved are swept separately, from the same window and the same ownership split.
  // Anchored on the SLOT, like slotsToNotify, because nothing happened to these rows at all.
  const { data: unclaimed } = await supabaseAdmin
    .from("social_posts")
    .select("id, post_name, owner_user_id, platform, destination, connection_id, scheduled_at, approved_at, render_status, source:source_content_id(property_name)")
    .eq("status", "scheduled")
    .is("external_post_id", null)
    .gte("scheduled_at", since)
    .lte("scheduled_at", new Date(nowMs).toISOString())
  for (const r of (unclaimed ?? []) as Record<string, unknown>[]) {
    if (r.approved_at) continue // it was readable by the worker; the loop already owns its fate
    const c2 = byConn2.get(r.connection_id as string)
    const viaBuffer2 = !!c2?.buffer_channel_id
    const owned2 = scope === "buffer" ? viaBuffer2 : !viaBuffer2 && String(r.platform ?? "") === scope
    if (!owned2) continue
    const src2 = Array.isArray(r.source) ? r.source[0] : r.source
    rows.push({
      id: r.id as string,
      ownerUserId: (r.owner_user_id as string | null) ?? null,
      accountLabel: (c2?.label as string | null) ?? null,
      platform: (r.platform as string | null) ?? null,
      destination: (r.destination as string | null) ?? null,
      propertyName: ((src2 as Record<string, unknown> | null)?.property_name as string | null) ?? null,
      scheduledAt: (r.scheduled_at as string | null) ?? null,
      // The slot IS the event here — nothing was attempted, so there is no failure moment.
      failedAt: (r.scheduled_at as string | null) ?? null,
      reason: "missed_window",
      detail: "It was not approved, so the publisher never picked it up.",
      paused: c2?.posting_paused === true,
    })
  }

  const due = failuresToNotify(rows, nowMs)
  if (due.length === 0) return { considered: rows.length, notified: 0, recipients: 0 }

  const byOwner = new Map<string, PostFailure[]>()
  for (const r of due) {
    if (!r.ownerUserId) continue
    byOwner.set(r.ownerUserId, [...(byOwner.get(r.ownerUserId) ?? []), r])
  }
  if (byOwner.size === 0) return { considered: rows.length, notified: 0, recipients: 0 }

  const { data: profiles } = await supabaseAdmin
    .from("profiles").select("id, email, first_name, full_name").in("id", [...byOwner.keys()])

  const base = process.env.NEXT_PUBLIC_SITE_URL ?? "https://locatorbeast.com"
  let notified = 0, recipients = 0
  for (const p of (profiles ?? []) as { id: string; email: string | null; first_name: string | null; full_name: string | null }[]) {
    const mine = byOwner.get(p.id) ?? []
    if (!p.email || mine.length === 0) continue
    const res = await sendNotification({
      to: p.email,
      ...socialSlotNotPublishedEmail({
        name: p.full_name || p.first_name,
        kind: "failed",
        posts: mine.map((r) => ({
          postName: nameOf(rowsRaw, r.id),
          destination: r.destination,
          scheduledAt: r.scheduledAt,
          reason: reasonSentence(r.reason),
          accountLabel: r.accountLabel,
          propertyName: r.propertyName,
          detail: r.detail,
          url: `${base}/admin/social-autopilot/posts/${r.id}`,
        })),
      }),
    })
    if (res.ok) { recipients++; notified += mine.length }
  }
  return { considered: rows.length, notified, recipients }
}

function nameOf(rows: Record<string, unknown>[], id: string): string | null {
  const r = rows.find((x) => x.id === id)
  return (r?.post_name as string | null) ?? null
}
