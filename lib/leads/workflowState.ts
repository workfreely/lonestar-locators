/**
 * A LEAD'S WORKFLOW STATE — one derivation, for every surface.
 *
 * Five things make up what the CRM says about where a client stands:
 *
 *   Last Action      what the locator most recently DID
 *   Next Action      what they should do now
 *   Due date         when it is owed
 *   Action status    the resting state of that action ("Waiting for Reply", "Scheduled", …)
 *   Overdue status   whether its deadline has passed
 *
 * ── WHY THIS MODULE EXISTS ──────────────────────────────────────────────────────────────────
 * Four surfaces answer those five questions — the Lead Board (components/crm/LeadCard), the
 * Agenda (components/crm/FollowUpRow), the CRM Lead Panel (components/crm/LeadPanel) and Beast
 * Companion (lib/companion/leadToDto → apps/beast-companion). Next Action and Due date were
 * already shared, through rankLeadActions. The other three were not, and each had TWO OR THREE
 * independent implementations that had drifted apart:
 *
 *   Overdue        lib/nextActions urgencyOf (board, Agenda) — knows which actions have real
 *                  deadlines rather than day backstops
 *                  LeadPanel.getFollowUpStatus — day-level, blind to the action key
 *                  companion-shared isPastDue — day-level, blind to the action key
 *                  → a Send List or Contact Lead past its deadline read OVERDUE on the board
 *                    and "In Progress" in the Lead Panel and the Companion, all day.
 *
 *   Action status  leadToDto's statusLabel — matched on action_key
 *                  LeadPanel's inline pill — matched on the display TITLE, with a different and
 *                  partly non-overlapping set of labels
 *                  → a Contact FU read "Waiting for Reply" in the Companion and "In Progress"
 *                    in the Lead Panel; Setup Tour read "Scheduled" in the Panel only.
 *
 *   Last Action    leadToDto's deriveLastAction — outreach attempts, completed rows, and a
 *                  "Lead Created" floor — PLUS three milestone relabelling rules it applied
 *                  afterwards ("Toured · Property", "Lease Signed · Property", and the
 *                  application-outcome labels)
 *                  LeadPanel's inline ternary — none of those, so the same lead read "Sent Text"
 *                  in the Companion and showed nothing at all in the Panel, and leads #84 and #90
 *                  read "Application Approved · Altitude at Brooks" in one and "Check App" in the
 *                  other at the same moment.
 *
 * Everything here is PURE and I/O-free, so every surface can call it — server components, client
 * components and the payload builder alike — and so all of it is testable without a database.
 *
 * ── WHAT THIS MODULE DOES NOT DECIDE ────────────────────────────────────────────────────────
 * It does not rank. rankLeadActions (lib/nextActions) remains the one ranker and the one
 * suppression chokepoint; this calls it rather than reimplementing any part of it. It does not
 * label action titles either — formatWorkflowActionLabel still owns display wording.
 */
import { rankLeadActions, actionUrgency, type ManualNextAction, type RankedAction } from "@/lib/nextActions"
import { APPLICATION_LAST_ACTION_LABELS, isApplicationStatus } from "@bc/companion-shared"

/** The urgency vocabulary, re-exported so a caller needs one import, not two. */
export type ActionUrgency = RankedAction["urgency"]

/**
 * The lead's most recent NON-successful outreach, from lead_timeline — a No-Answer call or a
 * sent-but-unanswered text. It is the discriminator behind both "Called — No Answer" / "Sent
 * Text" as a Last Action and "No Answer" / "Waiting for Reply" as a status. Null when the lead
 * has had no such attempt.
 */
export type LatestOutreach = {
  type: "contact_attempt" | "text_sent" | string
  method: "call" | "text" | "email" | string | null
  occurredAt: string
} | null

export type LastAction = {
  title: string
  completedAt: string | null
  propertyName: string | null
  completedVia: string | null
} | null

function str(v: unknown): string | null {
  if (v === null || v === undefined) return null
  const s = String(v).trim()
  return s.length ? s : null
}

// ── LAST ACTION ─────────────────────────────────────────────────────────────────────────────

/**
 * The most recent NON-successful outreach, expressed as its Last Action title.
 *
 * ── IT IS NOT GATED ON THE STAGE ────────────────────────────────────────────────────────────
 * It used to require crm_status === "new", which made it unreachable in practice. The one path
 * that records these events — recordPendingOutreach, for a call that went unanswered or a text
 * that was sent — advances the lead New → Contacted in the SAME call. So by the time anything
 * re-read the lead its stage was never "new", the attempt was discarded, and a lead that had
 * genuinely been texted fell through to the "Lead Created" floor.
 *
 * An outbound attempt is the last thing the locator did whatever stage the lead is in, so it
 * competes on its timestamp like every other candidate below.
 */
function outreachLastActionTitle(latestOutreach: LatestOutreach): string | null {
  if (!latestOutreach) return null
  return latestOutreach.type === "text_sent" ? "Sent Text" : "Called — No Answer"
}

/**
 * LAST ACTION — the most recent thing the locator DID on this lead.
 *
 * Four kinds of candidate, all competing on one timestamp:
 *
 *   1. a genuine first contact, signalled by the persisted leads.first_text_sent_at (there is no
 *      completed "Contact Lead" row for it — the timestamp IS the completion)
 *   2. the latest outbound ATTEMPT, from lead_timeline
 *   3. every genuinely completed lead_next_actions row, on its completed_at
 *   4. the lead's own creation — the floor, and reached ONLY when there is no activity at all,
 *      so a lead is never blank. It is the real created_at event, never a stage-derived guess.
 *
 * Newest wins. An EXACT tie goes to a real completion rather than an attempt: completing a
 * Contact FU writes its text_sent timeline event and the row's completed_at from the same
 * timestamp, and "Contact FU1" is the more informative of the two.
 */
export function deriveLastAction(
  lead: any,
  actions: any[] = [],
  latestOutreach: LatestOutreach = null,
): LastAction {
  // `isAttempt` marks the attempt candidate so an exact tie resolves in favour of a completion
  // (see the sort below). It is stripped before returning, so it never reaches a caller.
  const candidates: {
    title: string
    completedAt: string
    propertyName: string | null
    completedVia: string | null
    isAttempt?: boolean
  }[] = []

  const firstContact = str(lead.first_text_sent_at)
  if (firstContact) {
    // WHO reached them, carried alongside the title rather than instead of it: the task is
    // always "Contact Lead", and completedVia says whether a person or the Follow-Up Agent
    // finished it. Null for a legacy row, which then shows no method at all.
    const contactVia =
      (actions || []).find(
        (a: any) =>
          String(a.lead_id) === String(lead.id) &&
          String(a.action_key ?? "").toLowerCase() === "contact_lead" &&
          (a.completed === true || a.status === "completed"),
      )?.completed_via ?? null
    candidates.push({ title: "Contact Lead", completedAt: firstContact, propertyName: null, completedVia: contactVia })
  }

  const outreachTitle = outreachLastActionTitle(latestOutreach)
  if (outreachTitle && latestOutreach) {
    candidates.push({
      title: outreachTitle,
      completedAt: latestOutreach.occurredAt,
      propertyName: null,
      completedVia: null,
      isAttempt: true,
    })
  }

  for (const a of actions || []) {
    if (String(a.lead_id) !== String(lead.id)) continue
    const done = a.completed === true || a.status === "completed"
    const at = str(a.completed_at)
    const title = str(a.title)
    // Per-property completions (Tour Scheduled = setup_tour, Guest Card Sent = email_guest_card)
    // carry their Favorite name so the line can read "Tour Scheduled · The Foundry".
    // EVERY action keeps its own name: the completion method travels beside the title, never
    // over it.
    if (done && at && title) {
      candidates.push({ title, completedAt: at, propertyName: str(a.property_name), completedVia: str(a.completed_via) })
    }
  }

  if (candidates.length === 0) {
    const createdAt = str(lead.created_at)
    return createdAt ? { title: "Lead Created", completedAt: createdAt, propertyName: null, completedVia: null } : null
  }

  candidates.sort((x, y) => {
    if (x.completedAt !== y.completedAt) return x.completedAt < y.completedAt ? 1 : -1
    return (x.isAttempt ? 1 : 0) - (y.isAttempt ? 1 : 0)
  })
  const { title, completedAt, propertyName, completedVia } = candidates[0]
  return { title, completedAt, propertyName, completedVia }
}

// ── ACTION STATUS ───────────────────────────────────────────────────────────────────────────

/** Pre-list contact chase. Its resting status comes from the latest ATTEMPT, not the row. */
const CONTACT_CHASE_STATUS_KEYS: ReadonlySet<string> = new Set([
  "contacted_follow_up", // retired single-step row, still present on older leads
  "contact_follow_up_1",
  "contact_follow_up_2",
  "contact_follow_up_3",
])

/** Post-List-Sent follow-up ladder. Waiting only once the current step has actually been sent. */
const LIST_FOLLOW_UP_STATUS_KEYS: ReadonlySet<string> = new Set([
  "follow_up_1",
  "follow_up_2",
  "follow_up_3",
  "final_follow_up",
])

/**
 * Actions whose resting state is "Scheduled" rather than "In Progress" — the step is booked or
 * sits months out, so there is nothing to be in the middle of until its date arrives.
 */
const SCHEDULED_STATUS_KEYS: ReadonlySet<string> = new Set(["setup_tour", "lease_follow_up", "reconnect_client"])

/** Actions that are waiting on somebody who is not the locator. */
const WAITING_ON_CLIENT_STATUS_KEYS: ReadonlySet<string> = new Set(["check_application"])

export const DEFAULT_ACTION_STATUS = "In Progress"

/**
 * Has the ladder's CURRENT step been sent, so it is waiting on a reply?
 *
 * Anchored on a text_sent outreach at or after the most recently COMPLETED follow-up, so a fresh
 * FU1 with nothing sent yet, and any stale New-lead text, both read as In Progress rather than
 * claiming a reply is awaited. Derived only — never stored. Moved here from leadToDto so the Lead
 * Panel's pill can say it too; it previously could not, and showed "In Progress" instead.
 */
export function isListFollowUpWaiting(
  lead: any,
  actions: any[] = [],
  latestOutreach: LatestOutreach = null,
): boolean {
  if (String(lead?.crm_status ?? "") !== "list_sent") return false
  if (latestOutreach?.type !== "text_sent") return false
  const lastCompletedFollowUpAt =
    (actions || [])
      .filter(
        (a: any) =>
          String(a.lead_id) === String(lead.id) &&
          (a.completed === true || a.status === "completed") &&
          LIST_FOLLOW_UP_STATUS_KEYS.has(String(a.action_key)) &&
          !!str(a.completed_at),
      )
      .map((a: any) => str(a.completed_at) as string)
      .sort()
      .pop() ?? null
  if (lastCompletedFollowUpAt == null) return false
  return latestOutreach.occurredAt >= lastCompletedFollowUpAt
}

/**
 * ACTION STATUS — the one resting-state label, for the Lead Panel's pill and the Companion's.
 *
 * ── IT IS THE UNION OF WHAT THE TWO SURFACES USED TO SAY, KEYED ON action_key ───────────────
 * Nothing was dropped in merging them. The Companion's key-matched set contributed "No Answer" /
 * "Waiting for Reply" for the chase and the ladder; the Lead Panel's title-matched set
 * contributed "Scheduled" for Setup Tour and Renewal Follow-Up and "Waiting on Client" for Check
 * App. Each surface gains the labels it was missing and neither loses one.
 *
 * Matching moved from the TITLE to the KEY, because the title is presentation and the key is
 * identity — renaming a display label must not silently change a status, and a locator renaming
 * their own manual task certainly must not.
 *
 * OVERDUE WINS over every resting state: once a deadline has passed, what the action is waiting
 * for stops being the useful thing to say about it.
 */
export function actionStatusLabel(args: {
  urgency: ActionUrgency
  actionKey: string | null | undefined
  /** The lead's crm_status — the chase's resting status only applies while it is still running. */
  crmStatus?: string | null
  /** Set once the lead has been genuinely reached; the chase status stands down then. */
  firstContactAt?: string | null
  latestOutreach?: LatestOutreach
  /** True when the ladder's current step has been sent and is awaiting a reply. */
  listFollowUpWaiting?: boolean
}): string {
  if (args.urgency === "overdue") return "Overdue"

  const key = String(args.actionKey ?? "").toLowerCase()

  if (CONTACT_CHASE_STATUS_KEYS.has(key)) {
    // The chase lives in {new, contacted}; a genuine first contact ends it. Previously gated on
    // crm_status === "new" alone, which the New → Contacted advance made unreachable — the same
    // defect as the Last Action gate above.
    const stage = String(args.crmStatus ?? "new")
    const chasing = (stage === "new" || stage === "contacted") && !str(args.firstContactAt)
    if (chasing && args.latestOutreach) {
      return args.latestOutreach.type === "text_sent" ? "Waiting for Reply" : "No Answer"
    }
    return DEFAULT_ACTION_STATUS
  }

  if (LIST_FOLLOW_UP_STATUS_KEYS.has(key)) {
    return args.listFollowUpWaiting ? "Waiting for Reply" : DEFAULT_ACTION_STATUS
  }

  if (SCHEDULED_STATUS_KEYS.has(key)) return "Scheduled"
  if (WAITING_ON_CLIENT_STATUS_KEYS.has(key)) return "Waiting on Client"

  return DEFAULT_ACTION_STATUS
}

/**
 * THE MILESTONE RELABELLING, applied over the candidate-based answer above.
 *
 * Some Last Actions are not "the most recent completed row" but the MILESTONE that row represents
 * — a completed check_application on an approved lead is not "Check App", it is "Application
 * Approved", named for the property it was approved at. These rules used to sit in
 * lib/companion/leadToDto, AFTER its deriveLastAction call, so only Beast Companion had them: the
 * CRM Lead Panel showed "Check App" for the same lead at the same moment. Two live production
 * leads (#84 and #90) read differently on the two surfaces for exactly this reason.
 *
 * ORDER IS PRESERVED EXACTLY as the Companion applied it, including the one case that looks odd:
 *
 *   1. "Toured · Property" — the surfaced Tour Follow-Up's OWN tour has happened. Property-scoped
 *      to the action being surfaced, so it can never show a different property's tour.
 *   2. a completed Get Invoice Details leaves the candidate answer alone — "Got Invoice Details ·
 *      Property" is already the terminal record.
 *   3. else a completed Confirm Lease → "Lease Signed · Property".
 *   4. else an application outcome on leads.application_status → the contextual label, anchored on
 *      the check_application row (OPEN for Still Pending, which is re-dated rather than completed;
 *      completed for the terminal outcomes).
 *
 * `tours` is optional: without it rule 1 cannot fire and the other three still do, which is
 * exactly what a caller that has no tours loaded would have shown anyway.
 */
function applyMilestoneLabel(
  base: LastAction,
  args: { lead: any; actions: any[]; tours?: any[]; primary: RankedAction },
): LastAction {
  const { lead, actions, tours = [], primary } = args
  let out = base

  // 1. Toured · Property.
  const primaryRow = primary.manualAction as (Record<string, unknown> | undefined)
  const primaryPropertyName = primaryRow ? str(primaryRow.property_name) : null
  if (primary.title.trim().toLowerCase() === "tour follow-up" && primaryPropertyName) {
    const propId = primaryRow?.property_id ?? null
    const tour = (tours || []).find(
      (t: any) =>
        propId != null &&
        String(t.property_id ?? "") === String(propId) &&
        (String(t.status ?? "scheduled") === "scheduled" || String(t.status ?? "") === "completed") &&
        Number.isFinite(new Date(t.scheduled_at).getTime()) &&
        new Date(t.scheduled_at).getTime() <= Date.now(),
    )
    if (tour) out = { title: "Toured", completedAt: str(tour.scheduled_at), propertyName: primaryPropertyName, completedVia: null }
  }

  // 2–4. The application phase, in canonical order — later milestones win.
  const forLead = (actions || []).filter((a: any) => String(a.lead_id) === String(lead.id))
  const isKey = (a: any, key: string, title: string) =>
    String(a.action_key ?? "") === key || String(a.title ?? "").trim().toLowerCase() === title
  const completedInvoice = forLead.some(
    (a: any) => (a.completed === true || a.status === "completed") && isKey(a, "get_invoice_details", "get invoice details"),
  )
  const completedLease = forLead
    .filter((a: any) => (a.completed === true || a.status === "completed") && isKey(a, "confirm_lease", "confirm lease") && !!str(a.completed_at))
    .sort((x: any, y: any) => (str(x.completed_at)! < str(y.completed_at)! ? 1 : -1))[0]
  const appStatus = str(lead.application_status)

  if (completedInvoice) {
    // Terminal: the candidate answer already says "Got Invoice Details · Property".
  } else if (completedLease) {
    out = { title: "Lease Signed", completedAt: str(completedLease.completed_at), propertyName: str(completedLease.property_name), completedVia: null }
  } else if (isApplicationStatus(appStatus)) {
    const check = forLead
      .filter((a: any) => isKey(a, "check_application", "check app"))
      .sort((x: any, y: any) => ((str(x.completed_at) ?? "") < (str(y.completed_at) ?? "") ? 1 : -1))[0]
    if (check) {
      const done = check.completed === true || check.status === "completed"
      out = {
        title: APPLICATION_LAST_ACTION_LABELS[appStatus],
        completedAt: done ? str(check.completed_at) : null,
        propertyName: str(check.property_name),
        completedVia: null,
      }
    }
  }

  return out
}

// ── THE WHOLE STATE, IN ONE CALL ────────────────────────────────────────────────────────────

export type WorkflowState = {
  lastAction: LastAction
  /** The primary open action, exactly as rankLeadActions chose it. */
  primary: RankedAction
  /** Everything else still open, in the same canonical order. */
  others: RankedAction[]
  dueAt: string | null
  urgency: ActionUrgency
  overdue: boolean
  /** The resting-state label for `primary`. */
  statusLabel: string
}

/**
 * Derive all five fields for one lead. THE call every surface should make.
 *
 * `automaticLabel` is the caller's own wording for the computed stage action (getNextAction), kept
 * as a parameter for the reason rankLeadActions keeps it: this module decides which action wins
 * and what state it is in, never what to call it.
 */
export function deriveWorkflowState(args: {
  lead: any
  /** The lead's FULL row set, completed rows included — rankLeadActions' suppression gates scan them. */
  actions: ManualNextAction[] | any[]
  automaticLabel: string
  latestOutreach?: LatestOutreach
  /** This lead's lead_tours rows. Only "Toured · Property" needs them; omitted, that one rule
   *  cannot fire and the rest of the derivation is unaffected. */
  tours?: any[]
}): WorkflowState {
  const { lead, actions, automaticLabel, latestOutreach = null, tours = [] } = args
  const listFollowUpWaiting = isListFollowUpWaiting(lead, actions as any[], latestOutreach)
  const { primary, others } = rankLeadActions(lead, actions as ManualNextAction[], automaticLabel)

  // The primary's own key: a real row carries one, the computed stage action has none (which is
  // day-level, and correct — a computed action's date is the lead's cached next_action_date).
  const actionKey = (primary.manualAction as { action_key?: string | null } | undefined)?.action_key ?? null

  // rankLeadActions already computed this for the primary; read it rather than recomputing, so
  // there is exactly one urgency per action in the system.
  const urgency = primary.urgency

  return {
    lastAction: applyMilestoneLabel(deriveLastAction(lead, actions as any[], latestOutreach), {
      lead, actions: actions as any[], tours, primary,
    }),
    primary,
    others,
    dueAt: primary.dueAt,
    urgency,
    overdue: urgency === "overdue",
    statusLabel: actionStatusLabel({
      urgency,
      actionKey,
      crmStatus: lead?.crm_status ?? null,
      firstContactAt: lead?.first_text_sent_at ?? null,
      latestOutreach,
      listFollowUpWaiting,
    }),
  }
}

/** Re-exported so a surface needing one action's due state has nowhere else to look. */
export { actionUrgency }
