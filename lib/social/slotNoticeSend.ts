// SENDING the notice lib/social/slotNotice.ts decides on.
//
// Split from the rules on purpose: this file constructs the service-role client and the mail
// provider at import time, and the policy — which refusals are new enough to report, and how each
// one reads in a sentence — has to be testable without either. That is the same separation
// lib/social/publishQueue.ts keeps between its pure predicates and the workers that run them.

import { supabaseAdmin } from "@/lib/supabase/admin"
import { sendNotification, socialSlotNotPublishedEmail } from "@/lib/notifications"
import { slotsToNotify, reasonSentence, type SkippedSlot } from "@/lib/social/slotNotice"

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
