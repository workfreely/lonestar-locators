// ─── INVESTIGATED 2026-11-28: THIS IS AN ABANDONED FOUNDATION, NOT A SECOND LIVE RULE ───────
//
// It was flagged as "unused duplicate workflow logic" during the workflow-state unification,
// because isPrimaryActionDue/isPrimaryActionOverdue below each hold a day-level date comparison
// that LOOKS like a copy of the one in lib/nextActions. It is not a copy, and it is not a
// consistency risk:
//
//   • NOTHING imports this module — not one product file, not one test. Verified by grep.
//   • Its TABLE DOES NOT EXIST in production. `lead_primary_actions` is absent from the schema,
//     and so is `leads.primary_action`; the migration this file mirrors was never applied.
//   • It models a DIFFERENT shape. PrimaryAction carries its own `status`
//     (due | scheduled | waiting | completed), and both predicates below return false unless
//     status === "due" — a gate the live system has no equivalent of. The live model is
//     zero-or-more lead_next_actions rows ranked against one computed stage action.
//
// So it cannot disagree with any surface, because it is never called and nothing is stored for
// it to read. The design it prepared was superseded by lead_next_actions + rankLeadActions, and
// the one answer to "is this action overdue?" is now lib/nextActions → actionUrgency, reached
// through lib/leads/workflowState. Do not adopt anything here without deciding that question
// again; it is kept, unmodified, only because deleting a documented architectural artifact is a
// product decision rather than a cleanup.
//
// ─────────────────────────────────────────────────────────────────────────────────────────────
//
// Foundation types for the future workflow engine (CRM v1.1.0, workflow
// phase). Mirrors supabase/migrations/20260719010000_add_lead_primary_action.sql.
//
// NOT wired into any UI yet. The Follow-Ups sidebar and Lead Panel keep
// running entirely on the existing lead_next_actions / lib/nextActions.ts
// ranking system (see FollowUpRow.tsx, LeadPanel.tsx) — this file exists
// so a future workflow engine has a data shape and a status rule ready to
// build on, without this phase deciding how leads actually move through
// it. Do not import PrimaryAction or isPrimaryActionDue into FollowUpRow
// or LeadPanel as part of this phase.

export type PrimaryActionStatus = "due" | "scheduled" | "waiting" | "completed"

export type PrimaryAction = {
  id: number
  lead_id: number
  // Free text, not a fixed enum — the real set of workflow steps (Send
  // Apartment List, Setup Tour, Confirm Application, ...) isn't decided
  // yet, and constraining it here would bake in an assumption this phase
  // is explicitly meant to avoid.
  action_type: string
  status: PrimaryActionStatus
  activation_date: string | null
  due_date: string | null
  completed: boolean
  created_at: string
  updated_at: string
}

/**
 * Whether a primary action should surface in the Today work queue: only
 * "due" actions with a due_date of today or earlier. "scheduled" and
 * "waiting" stay hidden regardless of their due_date until a future
 * workflow engine promotes them to "due".
 */
export function isPrimaryActionDue(action: Pick<PrimaryAction, "status" | "due_date">): boolean {
  if (action.status !== "due") return false
  if (!action.due_date) return false
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const due = new Date(action.due_date)
  due.setHours(0, 0, 0, 0)
  return due.getTime() <= today.getTime()
}

/**
 * Whether a "due" primary action is specifically overdue (due_date
 * strictly before today), as distinct from due today.
 */
export function isPrimaryActionOverdue(action: Pick<PrimaryAction, "status" | "due_date">): boolean {
  if (action.status !== "due") return false
  if (!action.due_date) return false
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const due = new Date(action.due_date)
  due.setHours(0, 0, 0, 0)
  return due.getTime() < today.getTime()
}
