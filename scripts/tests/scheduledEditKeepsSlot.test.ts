/**
 * A SCHEDULED VIDEO CAN BE EDITED WITHOUT LOSING ITS SLOT — and without being approved first.
 *
 *   npx tsx scripts/tests/scheduledEditKeepsSlot.test.ts
 *
 * The editor's Save Draft re-sends the slot the post already holds, so the posts PATCH route's
 * approval gate refused every edit to a scheduled-but-unapproved post with 409 not_approved,
 * which the composer shows as "Couldn't save." These proofs pin the narrowing: an UNCHANGED slot
 * is a no-op, a MOVED slot is still gated, and nothing may write scheduled_at on the relaxed path.
 *
 * No DB, no HTTP. The route proofs read its source.
 */
import { readFileSync } from "node:fs"
import { sameSlot } from "@/lib/social/scheduleSlot"

let pass = 0,
  fail = 0
function ok(cond: boolean, name: string, extra = "") {
  cond ? pass++ : fail++
  console.log(`${cond ? "✓" : "✗"} ${name}${cond ? "" : `  ${extra}`}`)
}

// ── sameSlot ────────────────────────────────────────────────────────────────────────────────
console.log("\n── sameSlot ──")
ok(sameSlot("2026-11-30T13:30:00+00:00", "2026-11-30T13:30:00.000Z"), "the same instant, written two ways")
ok(sameSlot("2026-11-27T02:17:04.905+00:00", "2026-11-27T02:17:00.000Z"), "seconds the editor's field cannot express")
ok(sameSlot("2026-11-30T13:30:59.999Z", "2026-11-30T13:30:00.000Z"), "anywhere inside the same minute")
ok(!sameSlot("2026-11-30T13:30:00+00:00", "2026-11-30T13:31:00.000Z"), "one minute later is a move")
ok(!sameSlot("2026-11-30T13:30:00+00:00", "2026-11-30T19:30:00.000Z"), "a different hour is a move")
ok(!sameSlot("2026-11-30T13:30:00+00:00", "2026-12-01T13:30:00.000Z"), "a different day is a move")
ok(!sameSlot(null, "2026-11-30T13:30:00.000Z"), "a post with no slot is having one SET, not re-sent")
ok(!sameSlot(undefined, "2026-11-30T13:30:00.000Z"), "an unread column cannot relax the gate")
ok(!sameSlot("", "2026-11-30T13:30:00.000Z"), "an empty stored value is absent, not equal")
ok(!sameSlot("2026-11-30T13:30:00+00:00", ""), "an empty incoming value is not a match")
ok(!sameSlot("not a date", "2026-11-30T13:30:00.000Z"), "unreadable stored value answers no")
ok(!sameSlot("2026-11-30T13:30:00+00:00", "also not a date"), "unreadable incoming value answers no")
ok(!sameSlot(null, null), "two absences are not the same slot")

// ── The editor's own round trip, in several zones ────────────────────────────────────────────
// isoToLocalInput() renders the stored instant in the browser's zone to minute precision and
// scheduleToIso() parses that back. Mirrored here (Date's own local zone is whatever TZ says) so
// the proof is about the VALUES, not about one machine's clock.
console.log("\n── the Save Draft round trip ──")
const pad2 = (n: number) => String(n).padStart(2, "0")
const roundTrip = (iso: string): string => {
  const d = new Date(iso)
  const local = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  return new Date(local).toISOString()
}
for (const slot of [
  "2026-11-27T13:30:00+00:00", // today's 7:30 AM Central slot
  "2026-11-29T01:30:00+00:00", // 7:30 PM Central the evening before
  "2026-11-30T13:30:00+00:00", // The Standard at Legacy
  "2026-03-08T13:30:00+00:00", // a US DST spring-forward day
  "2026-11-01T06:30:00+00:00", // a fall-back day, inside the repeated hour
]) {
  ok(sameSlot(slot, roundTrip(slot)), `re-saving ${slot} is not a reschedule`)
}

// ── The route ───────────────────────────────────────────────────────────────────────────────
console.log("\n── app/api/admin/social-autopilot/posts/[id]/route.ts ──")
const route = readFileSync("app/api/admin/social-autopilot/posts/[id]/route.ts", "utf8")
ok(route.includes('import { sameSlot } from "@/lib/social/scheduleSlot"'), "imports sameSlot")

// The bare-scheduledAt branch, isolated so these proofs cannot be satisfied by the intent:
// "schedule" path above it.
const bare = route.slice(route.indexOf('} else if ("scheduledAt" in body) {'))
const branch = bare.slice(0, bare.indexOf("\n  }\n"))
ok(branch.length > 0 && branch.length < 4000, "found the bare scheduledAt branch", String(branch.length))
ok(branch.includes("select(\"approved_at, scheduled_at\")"), "reads the stored slot alongside approval, fresh")
ok(branch.includes("if (!sameSlot(current?.scheduled_at, when.toISOString()))"), "gates only when the slot actually changes")
const notApprovedIdx = branch.indexOf('error: "not_approved"')
const gateIdx = branch.indexOf("if (!sameSlot(")
ok(notApprovedIdx > gateIdx && gateIdx !== -1, "the 409 sits INSIDE the changed-slot gate")
ok(/if \(!sameSlot\([^]*?patch\.scheduled_at = when\.toISOString\(\)/.test(branch), "scheduled_at is written only on a real move")
// Nothing may write the column outside that gate on this path — an unchanged slot must leave the
// stored value, seconds and all, exactly as it is.
const writes = branch.match(/patch\.scheduled_at = /g) ?? []
ok(writes.length === 2, "exactly two writes on this path: the move, and unscheduling", `found ${writes.length}`)
ok(branch.includes("else patch.scheduled_at = null"), "unscheduling with an empty value still works")

// ── No regression of the hole the gate was added for ────────────────────────────────────────
console.log("\n── the intent:\"schedule\" gate is untouched ──")
const sched = route.slice(route.indexOf('if (intent === "schedule") {'))
const schedBranch = sched.slice(0, sched.indexOf('} else if (intent === "unschedule")'))
ok(!schedBranch.includes("sameSlot"), "scheduling an unapproved post is still refused outright")
ok(schedBranch.includes('error: "not_approved"'), "its approval gate is still there")
ok(schedBranch.includes('patch.status = "scheduled"'), "and it is the only path that sets status")

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
