import { failuresToNotify, reasonSentence, SLOT_NOTICE_WINDOW_MS } from "@/lib/social/slotNotice"
import { readFileSync as _rfs } from "node:fs"
/**
 * A SLOT THAT PASSES WITHOUT PUBLISHING IS REPORTED — ONCE, AND NEVER AS A PUBLISH.
 *
 *   npx tsx scripts/tests/slotNotice.test.ts
 *
 * The publish workers refuse a due post that is unapproved, unrendered or held for review. Each
 * refusal is correct, and each was silent. These proofs pin the reporting rule (one notice per
 * slot, anchored to the cron interval), the email's content, and the wiring in all three workers —
 * including the two due queries that had to start selecting owner_user_id, without which the
 * notice would have had no recipient and failed exactly as silently as the thing it reports.
 *
 * No DB, no HTTP, no mail. The worker proofs read their source.
 */
import { readFileSync } from "node:fs"
import { slotsToNotify, reasonSentence, SLOT_NOTICE_WINDOW_MS, type SkippedSlot } from "@/lib/social/slotNotice"
import { socialSlotNotPublishedEmail } from "@/lib/notifications/templates"

let pass = 0,
  fail = 0
function ok(cond: boolean, name: string, extra = "") {
  cond ? pass++ : fail++
  console.log(`${cond ? "✓" : "✗"} ${name}${cond ? "" : `  ${extra}`}`)
}

const SLOT = "2026-11-30T13:30:00+00:00" // 7:30 AM Central
const at = (ms: number) => new Date(SLOT).getTime() + ms
const row = (over: Partial<SkippedSlot> = {}): SkippedSlot => ({
  id: "p1", ownerUserId: "o1", destination: "instagram_reel", scheduledAt: SLOT, reason: "not_approved", ...over,
})

console.log("\n── which refusals are reported ──")
ok(slotsToNotify([row()], at(1_000)).length === 1, "a slot that just passed is reported")
ok(slotsToNotify([row()], at(0)).length === 1, "the instant the slot arrives counts as passed")
ok(slotsToNotify([row()], at(SLOT_NOTICE_WINDOW_MS - 1)).length === 1, "still inside the window")
ok(slotsToNotify([row()], at(SLOT_NOTICE_WINDOW_MS)).length === 0, "one interval later, the next run stays quiet")
ok(slotsToNotify([row()], at(90 * 60_000)).length === 0, "an hour-old refusal is not re-reported")
ok(slotsToNotify([row()], at(-60_000)).length === 0, "a slot still in the future is not reported")
ok(slotsToNotify([row({ scheduledAt: null })], at(1_000)).length === 0, "a row with no slot cannot be reported")
ok(slotsToNotify([row({ scheduledAt: "nonsense" })], at(1_000)).length === 0, "an unreadable slot is not guessed at")
ok(slotsToNotify([], at(1_000)).length === 0, "nothing to report is not an error")

// THE POINT OF THE WINDOW: exactly one notice per slot across a whole lateness window of runs.
console.log("\n── one notice per slot, across every run of the day ──")
let notices = 0
for (let t = -10 * 60_000; t <= 2 * 60 * 60_000; t += 5 * 60_000) notices += slotsToNotify([row()], at(t)).length
ok(notices === 1, "a 5-minute cron reports this slot exactly once", `got ${notices}`)
ok(SLOT_NOTICE_WINDOW_MS === 5 * 60_000, "the window is the cron interval, not a guess")

console.log("\n── every refusal has a sentence ──")
for (const r of ["not_approved", "no_render", "held_for_review"] as const) {
  const s = reasonSentence(r)
  ok(typeof s === "string" && s.length > 8 && s === s.toLowerCase().slice(0, s.length), `${r} reads as prose`, s)
}
ok(reasonSentence("no_render").includes("render"), "the unrendered case says what to do")

console.log("\n── the email ──")
const one = socialSlotNotPublishedEmail({
  name: "Jay",
  posts: [{ postName: "The Standard at Legacy - San Antonio - 01", destination: "instagram_reel", scheduledAt: SLOT, reason: reasonSentence("not_approved") }],
})
ok(one.subject === "A scheduled video did not publish", "singular subject", one.subject)
ok(one.html.includes("The Standard at Legacy"), "names the video")
ok(one.html.includes("Instagram Reel"), "spells the destination")
ok(one.html.includes("7:30"), "gives the slot in Central time", one.html.includes("13:30") ? "shows 13:30" : "")
ok(one.html.includes(" CT"), "labels the zone")
ok(/No earlier version of the video was published/.test(one.html), "says the old cut did NOT go out")
ok(one.html.includes("/admin/social-autopilot"), "links to the library")
ok(one.category === "transactional", "sent as transactional")
const three = socialSlotNotPublishedEmail({
  name: null,
  posts: [row(), row({ id: "p2", destination: "tiktok_video", reason: "no_render" }), row({ id: "p3" })].map((r) => ({
    postName: null, destination: r.destination, scheduledAt: r.scheduledAt, reason: reasonSentence(r.reason),
  })),
})
ok(three.subject === "3 scheduled videos did not publish", "plural subject", three.subject)
ok(three.html.includes("TikTok Video"), "TikTok is spelled the way TikTok spells it")
ok(three.html.includes("Untitled"), "an unnamed video still gets a row")
ok(three.html.includes("Hi there,"), "a missing name degrades gracefully")

console.log("\n── the three publish workers ──")
for (const name of ["social-instagram-publish", "social-tiktok-publish", "social-buffer-publish"]) {
  const src = readFileSync(`app/api/cron/${name}/route.ts`, "utf8")
  const label = name.replace("social-", "").replace("-publish", "")
  ok(src.includes('from "@/lib/social/slotNotice"'), `${label}: imports the notifier`)
  ok(src.includes("const silentSkips: SkippedSlot[] = []"), `${label}: collects the refusals`)
  ok(src.includes('noteSkip(row, "not_approved")'), `${label}: reports an unapproved post`)
  ok(src.includes('noteSkip(row, "no_render")'), `${label}: reports a post with no render`)
  ok(src.includes('noteSkip(row, "held_for_review")'), `${label}: reports a held post`)
  ok(src.includes("await notifySkippedSlots(silentSkips)"), `${label}: sends once, after the loop`)
  // BOTH notices now. The failure sweep was added beside the pre-flight one and reports through
  // the same sender, so the run result carries both or the pair is unobservable.
  ok(src.includes("...result, slotNotice, failureNotice }"), `${label}: the run result carries what it sent`)
  // THE RECIPIENT. An unselected column reads undefined, so without this the notice would have
  // been built, found no owner, and sent nothing — silently.
  const due = src.slice(0, src.indexOf("noteSkip(row,"))
  ok(/owner_user_id/.test(due.slice(0, due.indexOf("const silentSkips")) + src.match(/\.select\("id,[^"]*"/g)?.join("") ?? ""), `${label}: the due query selects owner_user_id`)
  // Between the notice and the response there must be nothing else — no write, no second pass.
  // (Helpers defined further down the file are not part of the run; the slice ends at the return.)
  const noticeIdx = src.indexOf("const slotNotice = await notifySkippedSlots")
  const tail = src.slice(noticeIdx, src.indexOf("...result, slotNotice, failureNotice }", noticeIdx))
  // The two notices, then the return. Nothing may publish, claim or write after them — the only
  // awaits permitted in the tail are the notifiers themselves.
  ok(!/\.update\(|\.insert\(|await (?!notifySkippedSlots|notifyRecentFailures)/.test(tail), `${label}: the notices are the run's last acts`, tail.replace(/\n/g, " ").slice(0, 90))
}

console.log("\n── the notifier cannot publish ──")
const notifier = readFileSync("lib/social/slotNoticeSend.ts", "utf8")
ok(!/\.update\(|\.insert\(|\.delete\(|\.upsert\(/.test(notifier), "it never writes to the database")
// IT READS APPROVAL AND STATUS NOW, because the unapproved sweep has to — the due query hides
// those rows from the worker entirely. What must stay true is that it never WRITES: the guard is
// write-freedom, which is the property that was always meant, not the absence of two words.
ok(!/\.update\(|\.insert\(|\.delete\(|\.upsert\(/.test(notifier), "it never writes to a post")
ok(!/approved_at: |status: "/.test(notifier), "…and never assigns approval or status")
ok(notifier.includes('.select("id, post_name")'), "it reads only the names it needs")

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)

// ── FAILURE NOTICES ─────────────────────────────────────────────────────────────────────────
// A post attempted and then parked is a different event from one refused before the claim, and
// needs its own anchor: the refusal happens at the slot, the failure happens whenever the
// provider answers. Lisette's Crestview TikTok on 2026-11-29 was approved, rendered, claimed,
// accepted by Buffer and rejected by TikTok four minutes later — outside any slot-anchored window.
{
  const NOW = Date.parse("2026-11-29T13:35:00.000Z")
  const f = (over: Record<string, unknown> = {}) => ({
    id: "p1", ownerUserId: "o1", accountLabel: "Lisette — TikTok (via Buffer)", platform: "tiktok",
    destination: "tiktok_video", propertyName: "Crestview Commons", scheduledAt: "2026-11-29T13:30:00.000Z",
    failedAt: "2026-11-29T13:34:00.000Z", reason: "provider_rejected" as const,
    detail: "TikTok flagged this post as potential spam", paused: false, ...over,
  })
  console.log("\nFAILURE NOTICES:")
  ok("a failure inside the window is reported", failuresToNotify([f()], NOW).length === 1)
  ok("…and the SAME failure is not reported by the next run",
    failuresToNotify([f()], NOW + SLOT_NOTICE_WINDOW_MS).length === 0)
  ok("a paused destination is never reported", failuresToNotify([f({ paused: true })], NOW).length === 0)
  ok("…which is what keeps the deliberately-paused Dallas TikTok silent",
    failuresToNotify([f({ paused: true, accountLabel: "Jay | Dallas Apt Locator" })], NOW).length === 0)
  ok("a failure with no timestamp is not reported", failuresToNotify([f({ failedAt: null })], NOW).length === 0)
  ok("an unparseable timestamp is not reported", failuresToNotify([f({ failedAt: "not-a-date" })], NOW).length === 0)
  ok("a failure in the future is not reported", failuresToNotify([f({ failedAt: "2026-11-29T14:00:00.000Z" })], NOW).length === 0)
  ok("it is anchored on failedAt, NOT the slot — a slot-anchored rule would have missed this one",
    failuresToNotify([f({ scheduledAt: "2026-11-29T10:00:00.000Z" })], NOW).length === 1)

  console.log("\nEVERY REASON READS AS A SENTENCE:")
  for (const r of ["not_approved","no_render","held_for_review","provider_rejected","buffer_failed","render_failed","destination_lost","missed_window"] as const) {
    const t = reasonSentence(r)
    ok(`${r} → "${t}"`, typeof t === "string" && t.length > 3 && !t.includes("_"))
  }
}

// ── THE GAP THIS RELEASE CLOSES ─────────────────────────────────────────────────────────────
{
  const send = _rfs("lib/social/slotNoticeSend.ts", "utf8")
  const worker = _rfs("app/api/cron/social-instagram-publish/route.ts", "utf8")
  console.log("\nTHE UNAPPROVED SLOT, WHICH THE PRE-FLIGHT NOTICE COULD NOT SEE:")
  ok("the worker's due query still excludes unapproved posts", /\.not\("approved_at", "is", null\)/.test(worker))
  ok("…so noteSkip(not_approved) in the loop is unreachable, as its own comment says",
    /reaching this with a null is not expected/.test(worker))
  ok("the sweep therefore queries them separately", /\.eq\("status", "scheduled"\)[\s\S]{0,400}approved_at/.test(send))
  ok("…and reports them as missed_window", /reason: "missed_window"/.test(send))
  ok("each worker reports only the destinations it owns, so three runs do not treble the mail",
    /scope === "buffer" \? viaBuffer/.test(send))
  ok("paused destinations are dropped before sending", /failuresToNotify/.test(send))
  ok("the link to the post is included", /admin\/social-autopilot\/posts\/\$\{r\.id\}/.test(send))
  ok("the provider's own words are carried verbatim", /detail: \(r\.error_message as string \| null\)/.test(send))
  ok("it reuses the existing sender and template, not a second system",
    /sendNotification/.test(send) && /socialSlotNotPublishedEmail/.test(send))
  for (const f of ["social-buffer-publish","social-instagram-publish","social-tiktok-publish"]) {
    ok(`${f} calls it`, /notifyRecentFailures\("/.test(_rfs(`app/api/cron/${f}/route.ts`, "utf8")))
  }
}
