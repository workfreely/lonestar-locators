import { actionRelevanceRank, RELEVANCE_FOREGROUND, type RelevanceRank } from "@/lib/leads/actionRelevance"
import { isOnHold } from "@/lib/leads/holdWorkflow"
import { isTourFollowUpRow as isLadderRow } from "@bc/companion-shared"

// Unified Next Action ranking (CRM v1.1.0 Phase 1).
//
// Every lead may have one automatic stage action (computed, never stored —
// see lib/nextAction.ts) and zero or more manual actions (stored in
// lead_next_actions). This module picks a single "primary" action to
// display and returns the rest as "other open actions" — it never deletes
// or replaces the automatic action, only decides which one currently wins.
//
// Ranking: due-date urgency first (overdue, then today, then upcoming/none),
// `priority` as a tiebreaker within the same urgency bucket. The automatic
// action participates using the lead's next_action_date at priority
// "medium" — a null next_action_date is NOT treated as overdue (matches
// the existing Follow-Ups sidebar behavior, where a due-less lead is only
// surfaced via the separate "Urgent" = new-lead rule, not the date queue).
//
// Deliberately ranking-only, not labeling — LeadPanel and FollowUpRow each
// already have their own (differently-worded) automatic-action label
// function. Forcing both to share one label string would silently change
// visible text neither caller asked to change, so the automatic label is
// passed in by the caller rather than computed here.

export type ManualNextAction = {
  id: number
  lead_id: number
  title: string
  due_at: string
  priority: "low" | "medium" | "high"
  completed: boolean
  completed_at: string | null
  notes: string | null
  created_at: string
  // Set only on property-specific actions (Email Guest Card) — see
  // lib/leads/guestCardWorkflow.ts.
  property_id?: number | null
  property_name?: string | null
  // Workflow identity (present on real lead_next_actions rows) — used for
  // workflow-relevance ranking. Optional so callers/tests can omit it.
  action_key?: string | null
  action_type?: string | null
}

export type RankedAction = {
  kind: "automatic" | "manual"
  title: string
  dueAt: string | null
  priority: "low" | "medium" | "high"
  urgency: "overdue" | "today" | "upcoming" | "none"
  // Workflow-relevance tier (0 foreground / 1 background). Foreground actions —
  // the current stage's objective/prerequisites/transaction, the automatic action,
  // same-stage multi-property work, and manual tasks — always outrank background
  // (stale earlier-context) actions, regardless of the background action's urgency.
  relevance: RelevanceRank
  manualAction?: ManualNextAction
}

// A Ready-to-Tour lead whose "Schedule Tour" (setup_tour) action has been
// COMPLETED via the explicit "Yes, Scheduled" confirmation and has no open one
// left. Scheduling a tour is a one-time event, so the stage's automatic Schedule
// Tour must NOT re-surface (the lead stays Ready to Tour; the actual tour is a
// separate later step). Shared by rankLeadActions (suppresses the automatic) and
// the CRM Lead Panel (neutralizes the Next Action display) so the rule lives in
// exactly one place. Identity is matched on the stable action_key / legacy title.
export function isTourScheduled(lead: any, actions: { lead_id: number | string; title: string; completed: boolean; action_key?: string | null; status?: string }[]): boolean {
  if (lead.crm_status !== "ready_to_tour") return false
  const isSetupTourRow = (a: { title: string; action_key?: string | null }) => {
    const k = String(a.action_key ?? "").toLowerCase()
    const t = String(a.title ?? "").trim().toLowerCase()
    return k === "setup_tour" || t === "setup tour"
  }
  const forThisLead = actions.filter((a) => String(a.lead_id) === String(lead.id) && isSetupTourRow(a))
  const hasCompleted = forThisLead.some((a) => a.completed === true || a.status === "completed")
  const hasOpen = forThisLead.some((a) => a.completed !== true && a.status !== "completed")
  return hasCompleted && !hasOpen
}

// An Applied lead whose application outcome has already been RECORDED: its
// `check_application` row is completed and none is open. "What's the application
// status?" is answered once (lib/leads/applicationOutcomeWorkflow.ts), so the
// Applied stage's automatic "Check App" must NOT re-surface — the successor the
// outcome produced (Confirm Lease for Approved, the reopened Schedule Tour for
// Denied/Canceled, the dated Follow Up for Other) is the real next step.
//
// This matters because the lead KEEPS its old `next_action_date` — the date the
// Check Application was due — so without this gate the automatic action ranks
// "overdue" and outranks the successor, which is due now. Every surface reads the
// same ranking, so the Agenda, the board card, the Lead Panel and Beast Companion
// all showed the answered step, and the Companion's button for it resolved to a
// computed id with no row behind it and did nothing.
//
// Pending is deliberately NOT covered: its check_application is re-dated and kept
// OPEN, so it is still the next step (and `hasEquivalentManual` already suppresses
// the duplicate automatic entry). A later application for another property creates
// a new open row, which reopens the gate exactly as it should.
//
// Same shape as isTourScheduled, with one difference: a `canceled` row is a closed
// state here too, so it never counts as "still open".
export function isApplicationOutcomeRecorded(
  lead: any,
  actions: { lead_id: number | string; title: string; completed: boolean; action_key?: string | null; status?: string }[],
): boolean {
  if (lead.crm_status !== "applied") return false
  const isCheckApplicationRow = (a: { title: string; action_key?: string | null }) => {
    const k = String(a.action_key ?? "").toLowerCase()
    const t = String(a.title ?? "").trim().toLowerCase()
    return k === "check_application" || t === "check app" || t === "check application"
  }
  const forThisLead = actions.filter((a) => String(a.lead_id) === String(lead.id) && isCheckApplicationRow(a))
  const hasCompleted = forThisLead.some((a) => a.completed === true || a.status === "completed")
  const hasOpen = forThisLead.some(
    (a) => a.completed !== true && a.status !== "completed" && a.status !== "canceled",
  )
  return hasCompleted && !hasOpen
}

const PRIORITY_RANK: Record<"low" | "medium" | "high", number> = { high: 0, medium: 1, low: 2 }
const URGENCY_RANK: Record<RankedAction["urgency"], number> = { overdue: 0, today: 1, upcoming: 2, none: 3 }

/**
 * Action keys whose deadline is a real MOMENT rather than a day.
 *
 * Deliberately a two-key set, not a flag on every action. Day-level urgency is correct for the
 * rest of the workflow — a Build List backstop due "today at 9 AM" should not turn red at 9:01,
 * because the locator has the day to do it. These two are the exceptions, because for them the
 * deadline IS the product rule rather than a backstop:
 *
 *   contact_lead  speed to lead. Due ten minutes after the lead arrived; rounding that to a
 *                 calendar day throws away the entire point of it.
 *   send_list     the 24-hour rule for a client who has entered Searching. Its deadline is the
 *                 start of the locator's next working day (lib/workflow/autoDueDate →
 *                 nextWorkingMorning), which is inside 24 hours. Under day-level urgency that
 *                 deadline read "Today" for the whole of the day it landed on and only turned
 *                 overdue the following morning — an effective two-day SLA on a one-day promise.
 *
 * Every other action keeps the behaviour it has always had.
 */
const TIMESTAMP_LEVEL_ACTION_KEYS = new Set(["contact_lead", "send_list"])

/** True when this action's due time should be compared as an instant, not a date. */
function isTimestampLevel(action: { action_key?: string | null } | null | undefined): boolean {
  const key = String(action?.action_key ?? "").toLowerCase()
  return TIMESTAMP_LEVEL_ACTION_KEYS.has(key)
}

/**
 * THE ONE PUBLIC ANSWER TO "is this action overdue, and how urgent is it?"
 *
 * Every surface reads its due state from here — the Lead Board and the Agenda through
 * rankLeadActions below, the CRM Lead Panel directly, and Beast Companion from the value this
 * computes and lib/companion/leadToDto ships in its payload.
 *
 * It exists because there were THREE implementations of "overdue" and they disagreed:
 * this module's day-or-instant rule, a local getFollowUpStatus in components/crm/LeadPanel,
 * and isPastDue in packages/companion-shared. The two copies were day-level and took only a
 * timestamp, so neither could see TIMESTAMP_LEVEL_ACTION_KEYS. An action with a real deadline —
 * contact_lead since speed-to-lead, send_list since the 24-hour rule — therefore read OVERDUE on
 * the board and the Agenda while the Lead Panel and the Companion both said "In Progress" for the
 * rest of the day. Same lead, same timestamp, two answers depending on where you looked.
 *
 * The action KEY is required, not optional, because it is what decides day-level versus
 * instant-level. A caller holding only a timestamp genuinely cannot answer this question, and
 * passing null says "day-level" explicitly rather than by omission.
 */
export function actionUrgency(
  dueAt: string | null | undefined,
  actionKey: string | null | undefined,
  /** Injectable clock. Production never passes it; tests must, or they assert against the day
   *  they happen to run on — the failure mode that let the last drift through unnoticed. */
  now: Date = new Date(),
): RankedAction["urgency"] {
  return urgencyOf(dueAt ?? null, isTimestampLevel({ action_key: actionKey ?? null }), now)
}

/** Shorthand for the one question most callers ask of actionUrgency. */
export function isActionOverdue(
  dueAt: string | null | undefined,
  actionKey: string | null | undefined,
  now: Date = new Date(),
): boolean {
  return actionUrgency(dueAt, actionKey, now) === "overdue"
}

/**
 * Urgency bucket for a due timestamp.
 *
 * `exact` switches from day comparison to instant comparison. In exact mode an action is overdue
 * the moment its deadline passes; before that it is "today" when it falls on the local calendar
 * day and "upcoming" otherwise — so a late-evening lead deferred to 9 AM tomorrow correctly reads
 * as upcoming rather than as something to chase tonight.
 */
function urgencyOf(dueAt: string | null, exact = false, now: Date = new Date()): RankedAction["urgency"] {
  if (!dueAt) return "none"
  const d = new Date(dueAt)

  // An UNPARSEABLE due_at falls through to the day-level path below, where NaN
  // comparisons yield "upcoming" — exactly what it has always returned. Callers store
  // non-date sentinels (payload fixtures use "t0"/"t1" ordering markers), and silently
  // reclassifying those would reorder actions that have nothing to do with this change.
  if (exact && !Number.isNaN(d.getTime())) {
    if (d.getTime() < now.getTime()) return "overdue"
    const startOfToday = new Date(now.getTime())
    startOfToday.setHours(0, 0, 0, 0)
    const startOfTomorrow = new Date(startOfToday.getTime())
    startOfTomorrow.setDate(startOfTomorrow.getDate() + 1)
    return d.getTime() < startOfTomorrow.getTime() ? "today" : "upcoming"
  }

  const today = new Date(now.getTime())
  const day = new Date(d.getTime())
  today.setHours(0, 0, 0, 0)
  day.setHours(0, 0, 0, 0)
  if (day.getTime() < today.getTime()) return "overdue"
  if (day.getTime() === today.getTime()) return "today"
  return "upcoming"
}

function compareActions(a: RankedAction, b: RankedAction): number {
  // Workflow relevance FIRST: a foreground action (advances the client's current
  // objective/transaction) always outranks a background one (stale earlier-context /
  // competing-property), even when the background action is more overdue. Within the
  // same relevance tier the existing urgency → priority → due ordering decides.
  const relevanceDiff = a.relevance - b.relevance
  if (relevanceDiff !== 0) return relevanceDiff

  const urgencyDiff = URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency]
  if (urgencyDiff !== 0) return urgencyDiff

  const priorityDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
  if (priorityDiff !== 0) return priorityDiff

  // Earlier due date wins within the same urgency + priority bucket.
  if (a.dueAt && b.dueAt) return new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime()
  if (a.dueAt) return -1
  if (b.dueAt) return 1
  return 0
}

/**
 * Ranks a lead's automatic stage action against its open manual actions.
 * Returns the single highest-priority action as `primary`, everything
 * else (including the automatic action when a manual one wins) as
 * `others`, already sorted the same way.
 *
 * `automaticLabel` is the caller's own label for the automatic action
 * (e.g. lib/nextAction.ts's getNextAction(), or FollowUpRow's own wording)
 * — this module only decides which action wins, never what to call it.
 */
export function rankLeadActions(
  lead: any,
  manualActions: ManualNextAction[],
  automaticLabel: string
): { primary: RankedAction; others: RankedAction[] } {
  // Archived AND On Hold leads are out of the active workflow — neither the
  // automatic stage action nor any open manual action should ever surface as
  // due/overdue. Nothing is deleted here (the lead's next_action_date and its
  // lead_next_actions rows are untouched), so restoring/resuming the lead
  // resumes ranking normally. A held lead keeps its real crm_status; this is the
  // ONE canonical suppression chokepoint every surface (board card, Agenda,
  // Companion) shares. The returned sentinel is "none" urgency, so a held/
  // archived lead never lands in the Agenda's due queue — the hold reminder is
  // surfaced separately from hold_follow_up_at.
  if (lead.crm_status === "archived" || isOnHold(lead)) {
    return {
      primary: {
        kind: "automatic",
        title: automaticLabel,
        dueAt: null,
        priority: "medium",
        urgency: "none",
        relevance: RELEVANCE_FOREGROUND,
      },
      others: [],
    }
  }

  // "canceled" is a closed state (like completed): a superseded action — e.g. a
  // Contact FU canceled when the lead is reached mid-chase — must never surface as
  // an open Next Action. It is NOT a Last Action either (that filters on completed).
  let openManual = manualActions.filter((a) => !a.completed && (a as any).status !== "canceled" && a.lead_id === lead.id)

  // Once a lead is Closed, its required next step is "Get Invoice Details". The
  // Applied-stage "Check App" row is created earlier and never auto-deleted, so
  // it can linger as an open row and (if overdue) outrank the invoice step —
  // making a Closed lead show "Check App" as its current Next Action. Suppress
  // that stale row for Closed leads so the invoice action wins. (The card badge
  // can't show it anyway — getNextAction is purely stage-derived.)
  if (lead.crm_status === "closed") {
    openManual = openManual.filter((a) => a.title.trim().toLowerCase() !== "check app")
  }

  // Once a lead reaches Searching, its next step is Send List — the Contacted-
  // stage "Build List" row is completed on the transition, but suppress any
  // lingering open one here too so a stale Build List can never compete with or
  // outrank Send List. (Same backstop pattern as the Closed/"Check App" case.)
  if (lead.crm_status === "searching") {
    openManual = openManual.filter((a) => a.title.trim().toLowerCase() !== "build list")
  }

  // Guest Card gating (Schedule Tour → Send Guest Card → Tour Follow-Up): while
  // ANY per-property "Send Guest Card" is still open, the Tour Follow-Up must not
  // become the Next Action — even if the tour time has passed and the follow-up is
  // "overdue". Suppress the follow-up from ranking until every scheduled property's
  // guest card is sent. The tour_follow_up row is untouched (its tour+2h due
  // stands); it simply isn't surfaced yet, then wins once no guest card is open.
  const isGuestCardRow = (a: ManualNextAction) =>
    String((a as any).action_key ?? "").toLowerCase() === "email_guest_card" ||
    a.title.trim().toLowerCase() === "email guest card"
  // ANY rung of the ladder. The local copy this replaces matched rung 1 only, so a
  // 2nd/3rd Tour Follow-Up escaped the guest-card precedence rule below.
  const isTourFollowUpRow = (a: ManualNextAction) =>
    isLadderRow({ action_key: (a as any).action_key ?? null, title: a.title ?? null })
  if (openManual.some(isGuestCardRow)) {
    openManual = openManual.filter((a) => !isTourFollowUpRow(a))
  }

  // The Workflow Engine (lib/workflowEngine.ts) now creates real
  // lead_next_actions rows for most stage transitions, often titled
  // exactly what this automatic label already says (e.g. "Contact Lead",
  // "Setup Tour", "Check App"). Once that real row exists, showing the
  // placeholder automatic entry too would just be a duplicate of the
  // same action — so it's dropped whenever an open manual action shares
  // its title. Leads/stages the engine hasn't touched yet (or has no
  // rule for) are completely unaffected: the automatic entry still
  // participates exactly as before.
  const hasEquivalentManual = openManual.some(
    (a) => a.title.trim().toLowerCase() === automaticLabel.trim().toLowerCase()
  )

  // Guest Card progression: once a List Sent lead has an open "Email Guest
  // Card" or "Setup Tour" action, it has moved past the follow-up chase — so
  // the computed FU automatic action is suppressed (see lib/leads/
  // guestCardWorkflow.ts). The lead stays in List Sent regardless.
  const hasGuestCardProgression =
    lead.crm_status === "list_sent" &&
    openManual.some((a) => {
      const t = a.title.trim().toLowerCase()
      return t === "email guest card" || t === "setup tour"
    })

  // Follow-up sequence complete: the Final Follow-Up has been COMPLETED and no
  // follow-up remains open. The engine creates no successor after Final, so
  // WITHOUT this the automatic stage action (getNextAction) would re-surface the
  // same follow-up — repeating "Final Follow-Up" (or "1st Follow-Up" when the
  // count is 0). Suppress it so the client simply drops off the queue, staying in
  // List Sent for the locator to move / reconnect / archive manually. Identity is
  // matched on the stable action_key / legacy title, never the display label.
  const isFollowUpRow = (a: ManualNextAction) => {
    const k = String((a as any).action_key ?? "").toLowerCase()
    if (k === "follow_up_1" || k === "follow_up_2" || k === "follow_up_3" || k === "final_follow_up") return true
    const t = a.title.trim().toLowerCase()
    return ["fu1", "fu2", "fu3", "final", "final fu"].includes(t)
  }
  const finalFollowUpCompleted =
    lead.crm_status === "list_sent" &&
    manualActions.some((a) => {
      if (String(a.lead_id) !== String(lead.id)) return false
      if (!(a.completed === true || (a as any).status === "completed")) return false
      const k = String((a as any).action_key ?? "").toLowerCase()
      const t = a.title.trim().toLowerCase()
      return k === "final_follow_up" || t === "final" || t === "final fu"
    })
  const sequenceComplete = finalFollowUpCompleted && !openManual.some(isFollowUpRow)

  // Tour scheduled: the setup_tour action has been completed ("Yes, Scheduled")
  // and none is open. Suppress the stage's automatic Schedule Tour so it does not
  // re-surface — the lead stays Ready to Tour until the actual tour, handled
  // later. Same shape as sequenceComplete; the predicate is the shared source.
  const tourScheduledComplete = isTourScheduled(lead, manualActions)

  // Application outcome recorded: the check_application row is completed and none is
  // open, so the Applied stage's automatic "Check App" must not re-surface over the
  // successor the outcome produced. Same shape as tourScheduledComplete; the
  // predicate is the shared source.
  const applicationAnswered = isApplicationOutcomeRecorded(lead, manualActions)

  // Pre-list contact chase: a Contacted lead reached via an UNANSWERED attempt sits
  // in Contacted with an open Contact FU (contact_follow_up_1/2/3) — it is being
  // chased for a reply, NOT yet ready to build. Suppress the Contacted stage's
  // automatic "Build List" so the open Contact FU is the Next Action. (A REACHED
  // lead has an open build_list row instead, so hasEquivalentManual already
  // suppresses the automatic there — this branch never affects the reached path.)
  const isContactFollowUpRow = (a: ManualNextAction) => {
    const k = String((a as any).action_key ?? "").toLowerCase()
    if (k === "contact_follow_up_1" || k === "contact_follow_up_2" || k === "contact_follow_up_3") return true
    return ["contact fu1", "contact fu2", "contact fu3"].includes(a.title.trim().toLowerCase())
  }
  const hasContactChase = lead.crm_status === "contacted" && openManual.some(isContactFollowUpRow)

  const automatic: RankedAction | null = hasEquivalentManual || hasGuestCardProgression || sequenceComplete || tourScheduledComplete || applicationAnswered || hasContactChase ? null : {
    kind: "automatic",
    title: automaticLabel,
    dueAt: lead.next_action_date ?? null,
    priority: "medium",
    urgency: urgencyOf(lead.next_action_date ?? null),
    // The automatic action IS the stage's own action → always foreground.
    relevance: actionRelevanceRank(lead, { isAutomatic: true }),
  }

  const manualRanked: RankedAction[] = openManual.map((a) => ({
    kind: "manual",
    title: a.title,
    dueAt: a.due_at,
    priority: a.priority,
    urgency: urgencyOf(a.due_at, isTimestampLevel(a as { action_key?: string | null })),
    relevance: actionRelevanceRank(lead, { action_key: (a as any).action_key, action_type: (a as any).action_type }),
    manualAction: a,
  }))

  const all: RankedAction[] = automatic
    ? [automatic, ...manualRanked].sort(compareActions)
    : manualRanked.sort(compareActions)

  // No actionable item (e.g. the follow-up sequence is complete and nothing else
  // is open): return a non-due sentinel so callers never see `undefined`. Its
  // "none" urgency keeps it out of the Agenda's due queue.
  if (all.length === 0) {
    return {
      primary: { kind: "automatic", title: automaticLabel, dueAt: null, priority: "medium", urgency: "none", relevance: RELEVANCE_FOREGROUND },
      others: [],
    }
  }

  return { primary: all[0], others: all.slice(1) }
}
