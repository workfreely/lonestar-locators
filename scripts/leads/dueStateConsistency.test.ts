/**
 * DUE STATE — every surface must agree.
 *
 * The original bug: automatic workflow actions are DAY-scheduled, so a new lead's Contact Lead
 * was due 9:00 AM local on its creation day. The CRM board's urgencyOf normalises both sides to
 * midnight and read "Today"; the Companion's isPastDue compared instants and read "Overdue" the
 * moment the lead landed. Same lead, same timestamp, two answers.
 *
 * ── WHY THIS FILE WAS REWRITTEN ─────────────────────────────────────────────────────────────
 * It used to pin isPastDue against a LOCAL REIMPLEMENTATION of the board's rule, copied into this
 * file so "a change to either side shows up as a disagreement". That copy is exactly why the next
 * drift went unnoticed. Both the copy and isPastDue take a bare timestamp, so neither could
 * express the rule the board had meanwhile grown: TIMESTAMP_LEVEL_ACTION_KEYS, under which an
 * action with a REAL deadline — contact_lead for speed to lead, send_list for the 24-hour rule —
 * is compared as an instant rather than a day. The board went instant-level for those two while
 * the Lead Panel and the Companion stayed day-level, and three of this suite's sweeps kept
 * passing because every sample it fed had no action key at all.
 *
 * So it no longer reimplements anything. It runs the REAL shared function, lib/nextActions →
 * actionUrgency, which is now the single answer for all four surfaces, and it checks the two
 * places that used to hold their own copy are reading it rather than deciding for themselves.
 *
 * Run: npx tsx scripts/leads/dueStateConsistency.test.ts
 */
import { isPastDue, formatDueDateTime } from "@bc/companion-shared"
import { actionUrgency, isActionOverdue } from "@/lib/nextActions"

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = "") => {
  if (c) { pass++; console.log(`  ✓ ${l}`) } else { fail++; console.log(`  ✗ ${l}${d ? `\n      ${d}` : ""}`) }
}

/** Local "YYYY-MM-DDTHH:mm" → a real local Date (no UTC parsing). */
function localAt(y: number, m: number, d: number, h: number, min = 0): Date {
  return new Date(y, m - 1, d, h, min, 0, 0)
}

/** Every action key the engine emits, so a new one cannot quietly skip this suite. */
const DAY_LEVEL_KEYS = [
  "build_list", "follow_up_1", "follow_up_2", "follow_up_3", "final_follow_up",
  "setup_tour", "email_guest_card", "check_application", "get_invoice_details",
  "reconnect_client", "lease_follow_up", "tour_follow_up_1", null,
] as const
const INSTANT_LEVEL_KEYS = ["contact_lead", "send_list"] as const

async function main() {
  console.log("\nDUE STATE CONSISTENCY — one rule, every surface\n")

  console.log("THE ORIGINAL BUG — a lead created AFTER 9 AM with a same-day DAY-LEVEL action:")
  {
    // A Build List backstop seeded at 9:00 AM local: the locator has the day to do it.
    const due = localAt(2026, 10, 3, 9, 0).toISOString()

    const atCreation = localAt(2026, 10, 3, 14, 14)
    ok("it is NOT overdue the moment it lands", isActionOverdue(due, "build_list", atCreation) === false)
    ok("…and it reads as Today", formatDueDateTime(due, { now: atCreation }).startsWith("Today"))
    ok("…and the fallback the Companion keeps for old payloads says the same",
      isPastDue(due, atCreation) === false)

    const lateSameDay = localAt(2026, 10, 3, 23, 59)
    ok("still not overdue at 11:59 PM the same day", isActionOverdue(due, "build_list", lateSameDay) === false)
    const nextDay = localAt(2026, 10, 4, 0, 1)
    ok("overdue once the calendar day advances", isActionOverdue(due, "build_list", nextDay) === true)
    ok("…and the fallback agrees on both", isPastDue(due, lateSameDay) === false && isPastDue(due, nextDay) === true)
  }

  console.log("\nTHE DRIFT THAT FOLLOWED — an action with a REAL deadline:")
  {
    // Five minutes past its deadline. The board has called this overdue since speed-to-lead
    // (contact_lead) and the 24-hour rule (send_list); the other two surfaces did not.
    const nowRef = localAt(2026, 10, 3, 14, 14)
    const past = new Date(nowRef.getTime() - 5 * 60_000).toISOString()
    for (const key of INSTANT_LEVEL_KEYS) {
      ok(`${key} five minutes past its deadline is OVERDUE`, isActionOverdue(past, key, nowRef) === true)
      // This is the assertion the old suite could not make: isPastDue, which both the Lead Panel
      // and the Companion used to call, says the opposite — which is precisely why neither may
      // decide this any more.
      ok(`…while the bare-timestamp rule still says it is not, so ${key} must not use it`,
        isPastDue(past, nowRef) === false)
    }
    for (const key of DAY_LEVEL_KEYS) {
      ok(`${String(key)} five minutes past 9 AM is NOT overdue — a backstop, not a promise`,
        isActionOverdue(past, key, nowRef) === false)
      ok(`…and the bare-timestamp rule agrees for ${String(key)}, which is why it is a safe fallback`,
        isPastDue(past, nowRef) === false)
    }
  }

  console.log("\nEVERY DAY-LEVEL ACTION AGREES WITH THE FALLBACK, ACROSS A WHOLE DAY:")
  {
    // The Companion falls back to isPastDue for a payload built before `urgency` existed. That
    // fallback is only safe if the two rules match for every day-scheduled action — swept here
    // rather than asserted once, and swept over the KEYS as well as the hours.
    const due = localAt(2026, 10, 3, 9, 0).toISOString()
    const disagreements: string[] = []
    let samples = 0
    for (const key of DAY_LEVEL_KEYS) {
      for (let dayOffset = -1; dayOffset <= 1; dayOffset++) {
        for (let h = 0; h < 24; h++) {
          const now = localAt(2026, 10, 3 + dayOffset, h, 30)
          samples++
          const shared = isActionOverdue(due, key, now)
          const fallback = isPastDue(due, now)
          if (shared !== fallback) {
            disagreements.push(`${String(key)} @ ${now.toISOString()} shared=${shared} fallback=${fallback}`)
          }
        }
      }
    }
    ok(`${samples} samples across ${DAY_LEVEL_KEYS.length} keys and 72 hours, zero disagreements`,
      disagreements.length === 0, disagreements.slice(0, 5).join("\n      "))
    // And the counterpart: for the two instant-level keys the fallback MUST diverge inside the
    // due day, which is the whole reason the panel may not use it.
    const divergences = INSTANT_LEVEL_KEYS.filter((key) => {
      const now = localAt(2026, 10, 3, 14, 14)
      return isActionOverdue(due, key, now) !== isPastDue(due, now)
    })
    ok("…and both instant-level keys DO diverge from it inside the due day",
      divergences.length === INSTANT_LEVEL_KEYS.length)
  }

  console.log("\nGENUINELY PAST ACTIONS ARE STILL OVERDUE (the rule must not be blunt):")
  {
    const ref = localAt(2026, 10, 3, 14, 0)
    const yesterday = new Date(ref.getTime() - 26 * 3_600_000).toISOString()
    const lastWeek = new Date(ref.getTime() - 8 * 86_400_000).toISOString()
    const tomorrow = new Date(ref.getTime() + 26 * 3_600_000).toISOString()
    ok("yesterday's action is overdue, day-level or not",
      isActionOverdue(yesterday, "build_list", ref) && isActionOverdue(yesterday, "send_list", ref))
    ok("last week's action is overdue", isActionOverdue(lastWeek, "build_list", ref))
    ok("tomorrow's action is NOT overdue",
      !isActionOverdue(tomorrow, "build_list", ref) && !isActionOverdue(tomorrow, "send_list", ref))
    ok("a null due is not overdue, and ranks as 'none' rather than urgent",
      isActionOverdue(null, "send_list", ref) === false && actionUrgency(null, "send_list", ref) === "none")
    ok("an invalid timestamp is not overdue", isActionOverdue("not-a-date", "build_list", ref) === false)
    ok("an unknown key is treated as day-level — fail safe, never falsely urgent",
      isActionOverdue(new Date(ref.getTime() - 5 * 60_000).toISOString(), "some_future_action", ref) === false)
  }

  console.log("\nTHE BADGE AND THE LABEL CANNOT CONTRADICT EACH OTHER:")
  {
    const now = localAt(2026, 10, 3, 14, 14)
    const samples = [
      localAt(2026, 10, 3, 9, 0),
      localAt(2026, 10, 3, 23, 0),
      localAt(2026, 10, 2, 9, 0),
      localAt(2026, 10, 4, 9, 0),
    ]
    const contradictions = samples.filter((d) => {
      const i = d.toISOString()
      return formatDueDateTime(i, { now }).startsWith("Today") && isPastDue(i, now)
    })
    ok("nothing labelled 'Today' is also flagged Overdue", contradictions.length === 0)
  }

  console.log("\nZONE-AWARE WHEN A ZONE IS GIVEN (and matches the label's zone):")
  {
    const due = "2026-10-04T02:00:00.000Z"
    const now = new Date("2026-10-04T03:00:00.000Z")
    ok("not overdue in America/Chicago (both still Oct 3)", isPastDue(due, now, "America/Chicago") === false)
    ok("…and the label agrees it is Today there",
      formatDueDateTime(due, { now, timeZone: "America/Chicago" }).startsWith("Today"))
  }

  console.log("\nNOBODY KEEPS A SECOND COPY OF THE RULE:")
  {
    const { readFileSync } = await import("node:fs")
    const path = await import("node:path")
    const read = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8")
    const strip = (t: string) =>
      t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, "").replace(/(^|[^:])\/\/.*$/gm, "$1")

    const panel = strip(read("components/crm/LeadPanel.tsx"))
    ok("the CRM Lead Panel no longer defines getFollowUpStatus", !/function getFollowUpStatus/.test(panel))
    ok("…and derives its state through the shared module",
      /deriveWorkflowState\(/.test(panel) && /workflow\.statusLabel/.test(panel))

    const view = strip(read("apps/beast-companion/src/sidepanel/lead/LeadPanelView.tsx"))
    ok("the Companion reads the urgency it is sent", /openAction\.urgency === "overdue"/.test(view))
    ok("…and keeps isPastDue only as the older-payload fallback",
      /openAction\.urgency != null[\s\S]{0,120}isPastDue\(openAction\.dueAt\)/.test(view))

    const dto = strip(read("lib/companion/leadToDto.ts"))
    ok("the payload carries urgency for every action",
      /const urgency = actionUrgency\(str\(a\.due_at\), str\(a\.action_key\)\)/.test(dto) &&
      /\n\s*urgency,\n/.test(dto))
    ok("…including the computed stage action", /urgency: ranked\.primary\.urgency/.test(dto))
    const contract = read("packages/companion-shared/src/leads/contract.ts")
    ok("…and the contract declares it, so zod cannot strip it",
      /urgency: z\.enum\(\["overdue", "today", "upcoming", "none"\]\)\.nullish\(\)/.test(contract))

    const na = strip(read("lib/nextActions.ts"))
    ok("there is exactly ONE definition of the day-vs-instant rule",
      (na.match(/function urgencyOf\(/g) ?? []).length === 1 &&
      (na.match(/TIMESTAMP_LEVEL_ACTION_KEYS = new Set/g) ?? []).length === 1)
    ok("…and it is exported for the surfaces that need one action's state",
      /export function actionUrgency\(/.test(na) && /export function isActionOverdue\(/.test(na))
  }

  console.log("\nSCHEDULING ITSELF WAS NOT TOUCHED BY ANY OF THIS:")
  {
    const { readFileSync } = await import("node:fs")
    const path = await import("node:path")
    const engine = readFileSync(path.join(process.cwd(), "lib/workflowEngine.ts"), "utf8")
    // Each stage pinned to the HELPER that sets its rule, not to a literal, so there is one
    // definition of each. contact_lead moved to speedToLeadDue in a23c2eae and send_list to
    // nextWorkingMorning with the 24-hour rule; this guard asserted the pre-a23c2eae call for
    // both and had been failing ever since, which is why neither change was caught here.
    ok("a new lead's Contact Lead is the ten-minute speed-to-lead deadline",
      /actionKey: "contact_lead"/.test(engine) && /speedToLeadDue\(timeZone, workHours\)/.test(engine))
    ok("Searching's Send List is the 24-hour rule",
      /actionKey: "send_list"/.test(engine) && /nextWorkingMorning\(timeZone, workHours\)/.test(engine))
    ok("every other stage still uses the 9 AM day backstop",
      /autoDueInDays\(1, timeZone, workHours\)/.test(engine))
    const auto = readFileSync(path.join(process.cwd(), "lib/workflow/autoDueDate.ts"), "utf8")
    ok("…and the 9 AM constant is unchanged", /export const AUTO_ACTION_HOUR = 9/.test(auto))
    // The two sets must stay in step: an action compared as an instant needs a real deadline.
    const na = readFileSync(path.join(process.cwd(), "lib/nextActions.ts"), "utf8")
    ok("the instant-level set is exactly the two actions that have real deadlines",
      /TIMESTAMP_LEVEL_ACTION_KEYS = new Set\(\["contact_lead", "send_list"\]\)/.test(na))
  }

  console.log(`\n${pass} passed, ${fail} failed\n`)
  if (fail > 0) process.exit(1)
}

void main()
