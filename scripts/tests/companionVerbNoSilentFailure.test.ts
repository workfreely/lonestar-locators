/**
 * Beast Companion verb bridge — a button must never be a no-op:
 *   npx tsx scripts/tests/companionVerbNoSilentFailure.test.ts
 *
 * Every "open the modal" verb the panel posts carries an action id, and the CRM
 * resolves that id (then a key/title fallback) to a real `lead_next_actions` row.
 * Each of those handlers used to end an unresolved lookup with a bare `return`, so
 * the locator clicked and nothing happened anywhere — no modal, no message, no
 * refresh. That is how the answered-application ranking bug reached the agent: the
 * panel's computed `computed-<leadId>` headline has no row behind it, so the lookup
 * could not succeed. It is also what a stale panel produces on its own, with no bug
 * at all, when the row was completed in another tab.
 *
 * These are SOURCE assertions, deliberately. The handlers live inside the dashboard
 * component's message listener — there is no seam to call them through — but the
 * invariant is still checkable: no open-* handler may end an unresolved lookup
 * without reporting it and re-pushing the active client. Catching the shape in the
 * source is what keeps the next handler from being added with a bare return.
 */
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { getNextAction } from "@/lib/nextAction"
import { formatWorkflowActionLabel, isFollowUpAction, isContactFollowUpAction, isTourFollowUpRow } from "@bc/companion-shared"

let pass = 0,
  fail = 0
function ok(cond: boolean, name: string, extra = "") {
  cond ? pass++ : fail++
  console.log(`${cond ? "✓" : "✗"} ${name}${cond ? "" : `  ${extra}`}`)
}

const src = readFileSync(resolve(process.cwd(), "components/crm/DashboardClient.tsx"), "utf8")

// The helper that replaced the silence: it reports through the error toast the CRM
// already renders, and re-pushes the active client so the panel re-reads the truth.
ok(src.includes("function companionStepUnavailable("), "the shared unresolved-step reporter exists")
{
  const body = src.slice(src.indexOf("function companionStepUnavailable("), src.indexOf("function openTourFollowUpForAction("))
  ok(body.includes("setStageError("), "it reports to the locator (the existing error toast)")
  ok(body.includes("postCompanionActiveClient("), "it re-pushes the active client, so the dead click is self-healing")
}

// Every open-* verb handler. The handler's block is the text from its `verb ===`
// test to the next `payload.verb ===`, which is where the following handler starts.
const OPEN_VERBS = [
  "open-guest-card",
  "open-tour-follow-up",
  "open-apply",
  "open-check-application",
  "open-confirm-lease",
  "open-invoice-details",
  "open-send-invoice",
  "open-commission-paid",
  "open-send-rebate",
]
for (const verb of OPEN_VERBS) {
  const marker = `payload.verb === "${verb}"`
  const at = src.indexOf(marker, src.indexOf("function onVerb("))
  ok(at > 0, `${verb}: handled in the verb bridge`)
  if (at <= 0) continue
  const after = src.indexOf("payload.verb === ", at + marker.length)
  const block = src.slice(at, after > 0 ? after : at + 4000)
  // Guest Card resolves an unresolved id by DISPATCHING the aggregate objective
  // instead of reporting — a different answer to the same question, and not silent.
  // Tour Follow-Up reports from inside openTourFollowUpForAction.
  const reports =
    block.includes("companionStepUnavailable(") ||
    block.includes("dispatchGuestCardObjective(") ||
    block.includes("openTourFollowUpForAction(")
  ok(reports, `${verb}: an unresolved row is reported, never silently dropped`)
  ok(!/if \(!action\) return\b/.test(block), `${verb}: no bare \`if (!action) return\``)
}

// The tour ladder's opener needs BOTH a rung and the tour it is about. The second
// guard is the one that bit hardest: it also runs after a CONFIRMED send, so the
// text had already gone out and the outcome modal never appeared.
{
  const at = src.indexOf("function openTourFollowUpForAction(")
  const block = src.slice(at, src.indexOf("function onVerb(", at))
  ok(!/if \(!tf\) return\b/.test(block), "tour opener: a missing rung is reported")
  ok(!/if \(!tour\) return\b/.test(block), "tour opener: a missing tour is reported, not swallowed after a sent text")
  ok((block.match(/companionStepUnavailable\(/g) ?? []).length === 2, "tour opener: both guards report")
}

// And the completion that could not name its own step.
ok(!/if \(!completedTitle\) return\b/.test(src), "complete-follow-up: an unnameable follow-up is reported")

// ── Every stage's COMPUTED action must select a real button ─────────────────────
//
// The panel chooses its button from the headline's TITLE, and the headline can be the
// stage's automatic action, which exists only as a computed string — `getNextAction`
// is the complete list of them. A title no predicate matches falls through to the
// coming-soon note, which reads like the real control (the label comes from
// formatWorkflowActionLabel) and does nothing. That is how the Closed stage's
// "Invoice Details" behaved: the row the workflow creates is titled "Get Invoice
// Details", so a raw string compare matched the row and never the stage.
//
// This mirrors LeadPanelView's selection chain, in its order. If a stage's computed
// label ever stops matching a button, this fails instead of shipping a note.
const STAGES: { stage: string; followUps?: number[] }[] = [
  { stage: "new" },
  { stage: "contacted" },
  { stage: "searching" },
  { stage: "list_sent", followUps: [0, 1, 2, 3, 4] },
  { stage: "ready_to_tour" },
  { stage: "done_touring" },
  { stage: "applied" },
  { stage: "closed" },
]
function buttonFor(title: string): string | null {
  const t = title.trim().toLowerCase()
  if (t === "build list") return "onBuildList"
  if (t === "contact lead") return "onContactLead"
  if (t === "send list") return "onSendList"
  if (isFollowUpAction(title) || isContactFollowUpAction(title)) return "onSendFollowUp"
  if (t === "setup tour") return "onScheduleTour"
  if (t === "email guest card") return "onSendGuestCard"
  if (isTourFollowUpRow({ action_key: null, title })) return "onTourFollowUp"
  if (t === "apply") return "onStartApplication"
  if (t === "check app") return "onCheckApplication"
  if (t === "confirm lease") return "onConfirmLease"
  if (formatWorkflowActionLabel(title) === "Get Invoice Details") return "onGetInvoiceDetails"
  if (t === "send invoice") return "onSendInvoice"
  if (t === "confirm payment") return "onConfirmPayment"
  if (t === "send rebate") return "onSendRebate"
  return null // → the coming-soon note
}
for (const { stage, followUps } of STAGES) {
  for (const fu of followUps ?? [0]) {
    const title = getNextAction({ crm_status: stage, follow_up_count: fu })
    // "Next Action" is the spent sentinel; leadToDto never surfaces it as a headline.
    if (title === "Next Action") {
      ok(true, `${stage}${followUps ? ` fu=${fu}` : ""}: spent sentinel, never surfaced`)
      continue
    }
    const handler = buttonFor(title)
    ok(
      handler !== null,
      `${stage}${followUps ? ` fu=${fu}` : ""}: computed "${title}" selects a real button`,
      `falls through to the coming-soon note, labelled "${formatWorkflowActionLabel(title)}"`,
    )
  }
}
// The Closed stage's two spellings must land on the same control.
ok(buttonFor("Invoice Details") === "onGetInvoiceDetails", "the stage's \"Invoice Details\" opens Get Invoice Details")
ok(buttonFor("Get Invoice Details") === "onGetInvoiceDetails", "the row's \"Get Invoice Details\" opens the same control")
{
  const panel = readFileSync(resolve(process.cwd(), "apps/beast-companion/src/sidepanel/lead/LeadPanelView.tsx"), "utf8")
  ok(
    /const isGetInvoice = formatWorkflowActionLabel\(/.test(panel),
    "LeadPanelView resolves the invoice step by canonical label, not a raw title",
  )
}

console.log(`\n${fail === 0 ? "ALL PASS ✅" : "FAILURES ❌"}  (${pass} passed, ${fail} failed)`)
if (fail > 0) process.exit(1)
