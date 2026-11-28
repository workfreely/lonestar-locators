// ONE SOURCE OF TRUTH for a lead's workflow state.
//
// Five fields describe where a client stands — Last Action, Next Action, Due date, Action status,
// Overdue status — and four surfaces show them: the Lead Board, the Agenda, the CRM Lead Panel
// and Beast Companion. Next Action and Due date were already shared through rankLeadActions. The
// other three were not:
//
//   Overdue        three implementations — lib/nextActions urgencyOf (board, Agenda),
//                  LeadPanel.getFollowUpStatus, companion-shared isPastDue. The last two were
//                  day-level and took a bare timestamp, so neither could see which actions carry
//                  a real deadline. A Send List or Contact Lead past its deadline read OVERDUE on
//                  the board and "In Progress" in the Panel and the Companion, all day.
//   Action status  two implementations — leadToDto matched on action_key, the Panel matched on
//                  the display TITLE, and each produced labels the other could not.
//   Last Action    two implementations — the Panel's had neither the outbound-attempt candidate
//                  nor the "Lead Created" floor, so a texted lead read "Sent Text" in the
//                  Companion and showed NOTHING in the Panel.
//
// This file pins the merge: one function answers each question, the surfaces read it rather than
// deciding, and nothing any surface used to be able to say was lost in combining them.
//
// Run: npx tsx scripts/leads/workflowStateShared.test.ts
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  deriveWorkflowState, deriveLastAction, actionStatusLabel, isListFollowUpWaiting,
  actionUrgency, DEFAULT_ACTION_STATUS, type LatestOutreach,
} from "@/lib/leads/workflowState"
import { rankLeadActions, isActionOverdue } from "@/lib/nextActions"
import { getNextAction } from "@/lib/nextAction"

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = "") => { if (c) { pass++; console.log(`  ✓ ${l}`) } else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ""}`) } }
const eq = (l: string, a: unknown, b: unknown) => ok(`${l}${a === b ? "" : `  (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`}`, a === b)

const read = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8")
const strip = (t: string) =>
  t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, "").replace(/(^|[^:])\/\/.*$/gm, "$1")

const HOUR = 3_600_000
const ahead = (h: number) => new Date(Date.now() + h * HOUR).toISOString()
const behind = (h: number) => new Date(Date.now() - h * HOUR).toISOString()

const row = (o: Record<string, unknown> = {}) => ({
  id: 1, lead_id: 1, title: "Send List", action_key: "send_list", action_type: "workflow",
  origin: "workflow", due_at: ahead(6), priority: "medium" as const, notes: null,
  completed: false, completed_at: null, completed_via: null, property_name: null,
  created_at: "2026-11-01T00:00:00Z", status: "open", ...o,
})
const mkLead = (o: Record<string, unknown> = {}) => ({
  id: 1, crm_status: "searching", next_action_date: null, follow_up_count: 0,
  first_text_sent_at: null, created_at: "2026-11-01T12:00:00Z", ...o,
})
const state = (lead: any, actions: any[], latestOutreach: LatestOutreach = null) =>
  deriveWorkflowState({ lead, actions, automaticLabel: getNextAction(lead), latestOutreach })

// ── 1. OVERDUE: ONE ANSWER ──────────────────────────────────────────────────────────────────
console.log("\nOVERDUE STATUS — the shared rule, and nobody else's:")
{
  // The ranker (board + Agenda) and deriveWorkflowState (Panel + Companion) on the same rows.
  const cases: [string, string, string][] = [
    ["send_list", "searching", "Send List"],
    ["contact_lead", "new", "Contact Lead"],
    ["build_list", "contacted", "Build List"],
    ["setup_tour", "ready_to_tour", "Setup Tour"],
    ["check_application", "applied", "Check App"],
    ["follow_up_1", "list_sent", "FU1"],
  ]
  let disagreements = 0
  for (const [key, stage, title] of cases) {
    for (const due of [behind(0.1), behind(30), ahead(6), ahead(30)]) {
      const lead = mkLead({ crm_status: stage })
      const actions = [row({ action_key: key, title, due_at: due })]
      const board = rankLeadActions(lead as any, actions as any, getNextAction(lead)).primary.urgency
      const shared = state(lead, actions).urgency
      if (board !== shared) { disagreements++; console.log(`      ${key} due ${due}: board=${board} shared=${shared}`) }
    }
  }
  eq("24 lead/deadline combinations, zero disagreements", disagreements, 0)
}
{
  // The two actions whose deadline is a promise rather than a backstop.
  const sl = mkLead()
  eq("Send List six minutes past its deadline is Overdue everywhere",
    state(sl, [row({ due_at: behind(0.1) })]).statusLabel, "Overdue")
  const cl = mkLead({ crm_status: "new" })
  eq("Contact Lead six minutes past its deadline too",
    state(cl, [row({ action_key: "contact_lead", title: "Contact Lead", due_at: behind(0.1) })]).statusLabel, "Overdue")
  // And the backstops keep the whole day, on every surface at once.
  const bl = mkLead({ crm_status: "contacted" })
  const blState = state(bl, [row({ action_key: "build_list", title: "Build List", due_at: behind(0.1) })])
  eq("a Build List backstop minutes past 9 AM is NOT overdue", blState.overdue, false)
  eq("…and its status is the ordinary resting one", blState.statusLabel, DEFAULT_ACTION_STATUS)
}
{
  eq("overdue and urgency can never contradict each other (overdue)",
    state(mkLead(), [row({ due_at: behind(5) })]).overdue, true)
  const s = state(mkLead(), [row({ due_at: behind(5) })])
  eq("…they are the same fact read twice", s.overdue, s.urgency === "overdue")
  eq("the one-action helper agrees with the whole-state one",
    isActionOverdue(behind(5), "send_list"), s.overdue)
  eq("…and so does actionUrgency", actionUrgency(behind(5), "send_list"), s.urgency)
}

// ── 2. ACTION STATUS: THE UNION, NOTHING DROPPED ────────────────────────────────────────────
console.log("\nACTION STATUS — every label both surfaces used to produce, and no more:")
{
  // From the CRM Lead Panel's old title-matched set.
  eq("setup_tour → Scheduled (the Panel had this; the Companion did not)",
    actionStatusLabel({ urgency: "today", actionKey: "setup_tour" }), "Scheduled")
  eq("lease_follow_up → Scheduled (Renewal Follow-Up, months out)",
    actionStatusLabel({ urgency: "upcoming", actionKey: "lease_follow_up" }), "Scheduled")
  eq("check_application → Waiting on Client",
    actionStatusLabel({ urgency: "today", actionKey: "check_application" }), "Waiting on Client")
  eq("build_list → In Progress", actionStatusLabel({ urgency: "today", actionKey: "build_list" }), "In Progress")
  eq("send_list → In Progress", actionStatusLabel({ urgency: "today", actionKey: "send_list" }), "In Progress")

  // From the Companion's old key-matched set.
  const texted: LatestOutreach = { type: "text_sent", method: "text", occurredAt: behind(2) }
  const called: LatestOutreach = { type: "contact_attempt", method: "call", occurredAt: behind(2) }
  eq("a chase row after a sent text → Waiting for Reply",
    actionStatusLabel({ urgency: "today", actionKey: "contact_follow_up_1", crmStatus: "contacted", latestOutreach: texted }),
    "Waiting for Reply")
  eq("…after an unanswered call → No Answer",
    actionStatusLabel({ urgency: "today", actionKey: "contact_follow_up_1", crmStatus: "contacted", latestOutreach: called }),
    "No Answer")
  eq("the retired single-step contacted_follow_up row is still understood",
    actionStatusLabel({ urgency: "today", actionKey: "contacted_follow_up", crmStatus: "contacted", latestOutreach: texted }),
    "Waiting for Reply")

  // The gate that used to make this unreachable.
  eq("THE FIX: a chase row on a CONTACTED lead still says Waiting for Reply",
    actionStatusLabel({ urgency: "today", actionKey: "contact_follow_up_2", crmStatus: "contacted", latestOutreach: texted }),
    "Waiting for Reply")
  eq("…and stands down once the client is genuinely reached",
    actionStatusLabel({ urgency: "today", actionKey: "contact_follow_up_2", crmStatus: "contacted", firstContactAt: behind(1), latestOutreach: texted }),
    DEFAULT_ACTION_STATUS)
  eq("…and does not leak past the chase",
    actionStatusLabel({ urgency: "today", actionKey: "contact_follow_up_2", crmStatus: "searching", latestOutreach: texted }),
    DEFAULT_ACTION_STATUS)

  // Overdue outranks every resting state.
  for (const key of ["setup_tour", "check_application", "contact_follow_up_1", "lease_follow_up", null]) {
    eq(`overdue wins over the resting state for ${String(key)}`,
      actionStatusLabel({ urgency: "overdue", actionKey: key, crmStatus: "contacted", latestOutreach: texted }), "Overdue")
  }
  eq("an unknown key gets the default, never a guess",
    actionStatusLabel({ urgency: "today", actionKey: "some_future_action" }), DEFAULT_ACTION_STATUS)
  eq("a manual task (no key) gets the default too",
    actionStatusLabel({ urgency: "today", actionKey: null }), DEFAULT_ACTION_STATUS)
}
{
  // The ladder's "waiting" rule, which only the Companion could express before.
  const lead = mkLead({ crm_status: "list_sent" })
  const completedFu = row({ id: 9, action_key: "follow_up_1", title: "FU1", completed: true, status: "completed", completed_at: behind(3) })
  const openFu2 = row({ id: 10, action_key: "follow_up_2", title: "FU2", due_at: ahead(6) })
  const sentAfter: LatestOutreach = { type: "text_sent", method: "text", occurredAt: behind(2) }
  const sentBefore: LatestOutreach = { type: "text_sent", method: "text", occurredAt: behind(9) }
  eq("a text sent AFTER the last completed follow-up → waiting",
    isListFollowUpWaiting(lead, [completedFu, openFu2], sentAfter), true)
  eq("…a text sent BEFORE it does not count", isListFollowUpWaiting(lead, [completedFu, openFu2], sentBefore), false)
  eq("…a fresh FU1 with nothing completed yet does not either",
    isListFollowUpWaiting(lead, [openFu2], sentAfter), false)
  eq("…and it is scoped to List Sent", isListFollowUpWaiting(mkLead(), [completedFu, openFu2], sentAfter), false)
  eq("the whole-state call picks it up", state(lead, [completedFu, openFu2], sentAfter).statusLabel, "Waiting for Reply")
}

// ── 3. LAST ACTION: ONE DERIVATION, FOUR CANDIDATES ─────────────────────────────────────────
console.log("\nLAST ACTION — the same answer on the Lead Panel and in the Companion:")
{
  const texted: LatestOutreach = { type: "text_sent", method: "text", occurredAt: "2026-11-27T22:09:12.670Z" }

  // Darlene Wilkerson's exact production shape: both chase rows CANCELED, nothing completed.
  const darlene = mkLead({ id: 118, created_at: "2026-11-27T15:15:29.798Z" })
  const canceled = [
    row({ id: 198, lead_id: 118, action_key: "contact_lead", title: "Contact Lead", status: "canceled" }),
    row({ id: 199, lead_id: 118, action_key: "contact_follow_up_1", title: "Contact FU1", status: "canceled" }),
  ]
  const la = deriveLastAction(darlene, canceled, texted)
  eq("the attempt is the Last Action, whatever stage the lead reached", la?.title, "Sent Text")
  eq("…timestamped from the timeline event", la?.completedAt, "2026-11-27T22:09:12.670Z")
  eq("an unanswered CALL reads differently",
    deriveLastAction(darlene, canceled, { type: "contact_attempt", method: "call", occurredAt: behind(1) })?.title,
    "Called — No Answer")
  eq("with no attempt and nothing completed, the floor is the lead's creation",
    deriveLastAction(darlene, canceled, null)?.title, "Lead Created")
  eq("…and it is the real created_at, never invented",
    deriveLastAction(darlene, canceled, null)?.completedAt, "2026-11-27T15:15:29.798Z")
  ok("a lead with no created_at stays null rather than fabricating one",
    deriveLastAction(mkLead({ created_at: null }), [], null) === null)
}
{
  // Precedence: newest wins, and a real completion beats a same-instant attempt.
  const t = "2026-11-20T10:00:00.000Z"
  const attempt: LatestOutreach = { type: "text_sent", method: "text", occurredAt: t }
  const completedAtSameInstant = row({ action_key: "contact_follow_up_1", title: "Contact FU1", completed: true, status: "completed", completed_at: t })
  eq("an exact tie goes to the completion, which says more",
    deriveLastAction(mkLead(), [completedAtSameInstant], attempt)?.title, "Contact FU1")
  const laterCompletion = row({ action_key: "send_list", title: "Send List", completed: true, status: "completed", completed_at: "2026-11-21T10:00:00.000Z" })
  eq("a later completion outranks an earlier attempt",
    deriveLastAction(mkLead(), [laterCompletion], attempt)?.title, "Send List")
  const laterAttempt: LatestOutreach = { type: "text_sent", method: "text", occurredAt: "2026-11-22T10:00:00.000Z" }
  eq("…and a later attempt outranks an earlier completion",
    deriveLastAction(mkLead(), [laterCompletion], laterAttempt)?.title, "Sent Text")
  eq("a genuine first contact competes on first_text_sent_at",
    deriveLastAction(mkLead({ first_text_sent_at: "2026-11-23T10:00:00.000Z" }), [laterCompletion], laterAttempt)?.title,
    "Contact Lead")
  eq("…carrying the method from the row that recorded it",
    deriveLastAction(
      mkLead({ first_text_sent_at: "2026-11-23T10:00:00.000Z" }),
      [row({ action_key: "contact_lead", completed: true, status: "completed", completed_at: "2026-11-23T10:00:00.000Z", completed_via: "followup_agent" })],
      null,
    )?.completedVia,
    "followup_agent")
  eq("a per-property completion keeps its property name",
    deriveLastAction(mkLead(), [row({ action_key: "email_guest_card", title: "Email Guest Card", completed: true, status: "completed", completed_at: ahead(0), property_name: "The Foundry" })], null)?.propertyName,
    "The Foundry")
  ok("another lead's rows never leak in",
    deriveLastAction(mkLead({ id: 1 }), [row({ lead_id: 999, completed: true, status: "completed", completed_at: ahead(0), title: "Someone Else" })], null)?.title === "Lead Created")
  ok("a canceled row is not a completion", deriveLastAction(mkLead(), [row({ status: "canceled" })], null)?.title === "Lead Created")
}

// ── 3b. THE MILESTONE RELABELLING ───────────────────────────────────────────────────────────
// Three rules that turn "the most recent completed row" into the MILESTONE it represents. They
// lived in lib/companion/leadToDto alone, so Beast Companion had them and the CRM Lead Panel did
// not: production leads #84 and #90 read "Application Approved" in one and "Check App" in the
// other at the same moment.
console.log("\nMILESTONE LABELS — both surfaces, not just the Companion:")
{
  const applied = mkLead({ crm_status: "applied", application_status: "approved" })
  const checkDone = row({
    id: 20, action_key: "check_application", title: "Check App",
    completed: true, status: "completed", completed_at: behind(4), property_name: "Altitude at Brooks",
  })
  const confirmLease = row({ id: 21, action_key: "confirm_lease", title: "Confirm Lease", due_at: behind(2) })
  const withoutMilestones = deriveLastAction(applied, [checkDone, confirmLease], null)
  eq("the raw candidate answer is the completed row's own name", withoutMilestones?.title, "Check App")
  const s1 = state(applied, [checkDone, confirmLease])
  eq("…and the milestone layer relabels it", s1.lastAction?.title, "Application Approved")
  eq("…property-scoped to where they applied", s1.lastAction?.propertyName, "Altitude at Brooks")
  eq("…keeping the completion's own timestamp", s1.lastAction?.completedAt, behind(4))

  // Still Pending anchors on an OPEN check_application (re-dated, never completed) → no timestamp.
  const pending = mkLead({ crm_status: "applied", application_status: "pending" })
  const checkOpen = row({ id: 22, action_key: "check_application", title: "Check App", due_at: ahead(6), property_name: "Altitude at Brooks" })
  const s2 = state(pending, [checkOpen])
  ok("Still Pending is labelled from the OPEN row", (s2.lastAction?.title ?? "").startsWith("Application"))
  eq("…with no completion time, because nothing completed", s2.lastAction?.completedAt, null)

  // A completed Confirm Lease outranks the application outcome.
  const leaseDone = row({ id: 23, action_key: "confirm_lease", title: "Confirm Lease", completed: true, status: "completed", completed_at: behind(1), property_name: "Altitude at Brooks" })
  eq("a signed lease outranks the application label",
    state(applied, [checkDone, leaseDone]).lastAction?.title, "Lease Signed")

  // A completed Get Invoice Details is terminal: the candidate answer stands.
  const invoiceDone = row({ id: 24, action_key: "get_invoice_details", title: "Get Invoice Details", completed: true, status: "completed", completed_at: behind(0.5), property_name: "Altitude at Brooks" })
  eq("a completed invoice step is terminal and keeps its own name",
    state(mkLead({ crm_status: "closed", application_status: "approved" }), [checkDone, leaseDone, invoiceDone]).lastAction?.title,
    "Get Invoice Details")

  // Toured · Property — needs the tour rows, and is scoped to the SURFACED action's property.
  const touring = mkLead({ crm_status: "done_touring" })
  const tourFu = row({ id: 25, action_key: "tour_follow_up_1", title: "Tour Follow-Up", due_at: ahead(2), property_name: "The Foundry", property_id: 55 })
  const tourRow = { lead_id: 1, property_id: 55, status: "scheduled", scheduled_at: behind(3) }
  const withTours = deriveWorkflowState({ lead: touring, actions: [tourFu], automaticLabel: getNextAction(touring), tours: [tourRow] })
  eq("the surfaced Tour Follow-Up's own tour having happened reads as Toured", withTours.lastAction?.title, "Toured")
  eq("…named for that same property", withTours.lastAction?.propertyName, "The Foundry")
  const otherProperty = { lead_id: 1, property_id: 99, status: "scheduled", scheduled_at: behind(3) }
  ok("another property's tour can never be shown against this action",
    deriveWorkflowState({ lead: touring, actions: [tourFu], automaticLabel: getNextAction(touring), tours: [otherProperty] }).lastAction?.title !== "Toured")
  const future = { lead_id: 1, property_id: 55, status: "scheduled", scheduled_at: ahead(3) }
  ok("a tour that has not happened yet is not a Last Action",
    deriveWorkflowState({ lead: touring, actions: [tourFu], automaticLabel: getNextAction(touring), tours: [future] }).lastAction?.title !== "Toured")
  ok("with no tours supplied the rule simply cannot fire, and the rest still works",
    deriveWorkflowState({ lead: touring, actions: [tourFu], automaticLabel: getNextAction(touring) }).lastAction?.title !== "Toured")
}
{
  // Both surfaces must now read the same milestone answer.
  const dto = strip(read("lib/companion/leadToDto.ts"))
  const panel = strip(read("components/crm/LeadPanel.tsx"))
  ok("the payload builder keeps no override of its own",
    !/dto\.lastAction = \{ title: "Toured"/.test(dto) && !/dto\.lastAction = \{ title: "Lease Signed"/.test(dto) &&
    !/APPLICATION_LAST_ACTION_LABELS\[appStatus\]/.test(dto))
  ok("…and takes the whole state from one call", /const ws = deriveWorkflowState\(/.test(dto) && /lastAction: ws\.lastAction/.test(dto))
  ok("the Lead Panel is given the tours the Toured rule needs", /tours,/.test(panel))
  const dash = strip(read("components/crm/DashboardClient.tsx"))
  ok("…from the same rows the payload uses", /tours=\{localTours\}/.test(dash) && /latestOutreach=\{outreachFor\(selectedLead\.id\)\}/.test(dash))
  const ws = strip(read("lib/leads/workflowState.ts"))
  ok("the milestone order is preserved — invoice terminal, then lease, then the outcome",
    ws.indexOf("completedInvoice") < ws.indexOf("completedLease") && ws.indexOf("completedLease") < ws.indexOf("isApplicationStatus(appStatus)"))
}

// ── 4. SUPPRESSION STILL BELONGS TO THE RANKER ──────────────────────────────────────────────
console.log("\nTHE RANKER IS STILL THE ONE SUPPRESSION CHOKEPOINT:")
{
  const archived = mkLead({ crm_status: "archived" })
  const s = state(archived, [row({ due_at: behind(30) })])
  eq("an archived lead is inert, however overdue its rows", s.urgency, "none")
  eq("…and its status is not Overdue", s.statusLabel, DEFAULT_ACTION_STATUS)
  const held = mkLead({ held_at: new Date().toISOString() })
  eq("a held lead is inert too", state(held, [row({ due_at: behind(30) })]).urgency, "none")
  // Last Action is history and is NOT suppressed — an archived lead still shows what was done.
  eq("but Last Action still reports the history",
    deriveLastAction(archived, [row({ completed: true, status: "completed", completed_at: behind(2), title: "Send List" })], null)?.title,
    "Send List")
}
{
  // The whole-state call must return exactly what the ranker chose, never a re-pick.
  const lead = mkLead({ crm_status: "list_sent" })
  const actions = [
    row({ id: 1, action_key: "follow_up_1", title: "FU1", due_at: ahead(2) }),
    row({ id: 2, action_key: null, action_type: "manual", title: "Call back", due_at: ahead(1) }),
  ]
  const ranked = rankLeadActions(lead as any, actions as any, getNextAction(lead))
  const s = state(lead, actions)
  eq("primary is the ranker's primary", s.primary.title, ranked.primary.title)
  eq("…and dueAt comes from it", s.dueAt, ranked.primary.dueAt)
  eq("…and the rest are carried in the same order", s.others.map((o) => o.title).join(","), ranked.others.map((o) => o.title).join(","))
}

// ── 5. NO SURFACE KEEPS ITS OWN COPY ────────────────────────────────────────────────────────
console.log("\nNO SURFACE DERIVES ANY OF THE FIVE FOR ITSELF:")
{
  const panel = strip(read("components/crm/LeadPanel.tsx"))
  ok("the Lead Panel's own overdue rule is gone", !/function getFollowUpStatus/.test(panel))
  ok("…its own Last Action branches are gone",
    !/justContacted &&\s*lead\.first_text_sent_at/.test(panel) && !/const completedContactVia/.test(panel))
  ok("…its title-matched status rule is gone",
    !/if \(t === "Build List" \|\| t === "Send List"\) s = "In Progress"/.test(panel))
  ok("…and it calls the shared derivation once", (panel.match(/deriveWorkflowState\(/g) ?? []).length === 1)
  ok("…reading the status from it", /const s = workflow\.statusLabel/.test(panel))

  const dto = strip(read("lib/companion/leadToDto.ts"))
  ok("the payload builder's own Last Action is gone",
    !/function deriveLastAction/.test(dto) && !/function outreachLastActionTitle/.test(dto))
  ok("…and its own status sets are gone",
    !/const pendingFollowUpStatus/.test(dto) && !/const followUpWaitingStatus/.test(dto) &&
    !/const FOLLOW_UP_KEYS = new Set/.test(dto))
  ok("…it takes the whole state from the shared module in ONE call",
    /from "@\/lib\/leads\/workflowState"/.test(dto) &&
    /deriveWorkflowState/.test(dto) && /actionStatusLabel/.test(dto) &&
    (dto.match(/deriveWorkflowState\(/g) ?? []).length === 1)

  const view = strip(read("apps/beast-companion/src/sidepanel/lead/LeadPanelView.tsx"))
  ok("the Companion reads the urgency it is sent", /openAction\.urgency === "overdue"/.test(view))
  ok("…and the status it is sent", /openAction\.statusLabel/.test(view))

  const ws = strip(read("lib/leads/workflowState.ts"))
  ok("the shared module does not reimplement the ranker",
    /rankLeadActions\(/.test(ws) && !/function urgencyOf/.test(ws) && !/URGENCY_RANK/.test(ws))
  ok("…and is pure: no fetch, no supabase, no React",
    !/fetch\(/.test(ws) && !/supabase/.test(ws) && !/useState|useEffect/.test(ws))
  ok("…and hardcodes no lead, client or workspace", !/\b118\b/.test(ws) && !/Darlene|Wilkerson/i.test(ws))
}

// ── 6. WHAT MUST NOT HAVE CHANGED ───────────────────────────────────────────────────────────
console.log("\nHISTORY, DEADLINES AND CLIENT-SPECIFIC DATA ARE UNTOUCHED:")
{
  const ws = strip(read("lib/leads/workflowState.ts"))
  ok("the shared module is read-only — it writes nothing, anywhere",
    !/\.update\(/.test(ws) && !/\.insert\(/.test(ws) && !/\.delete\(/.test(ws) && !/completed_at:/.test(ws))
  const panel = strip(read("components/crm/LeadPanel.tsx"))
  ok("the in-place completion stamp still overlays the shared answer",
    /completedAtTs\s*\n?\s*\? \{ title: primaryAction\.title, completedAt: completedAtTs/.test(panel))
  const engine = strip(read("lib/workflowEngine.ts"))
  ok("the engine still only ever checks-then-inserts",
    /if \(existing && existing\.length > 0\) return null/.test(engine) &&
    !/\.from\("lead_next_actions"\)\s*\n?\s*\.update\(/.test(engine))
  // Per-client data: the status and the Last Action are derived from THIS lead's rows only.
  const foreign = [row({ lead_id: 777, completed: true, status: "completed", completed_at: ahead(0) })]
  eq("another client's rows cannot reach this lead's state",
    state(mkLead({ id: 1 }), foreign).primary.kind, "automatic")
}

console.log(`\nShared workflow state: ${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
