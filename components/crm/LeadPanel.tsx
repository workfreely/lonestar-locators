"use client"

import { supabase } from "@/lib/supabase/client"
import { normalizeMustHaveAmenities, mustHaveAmenityLabel } from "@bc/companion-shared"
import { getNextAction } from "@/lib/nextAction"
import { useState, useEffect, useRef } from "react"
import { formatPhone } from "@/lib/utils/formatPhone"
import GuestCardModal from "./GuestCardModal"
import type { GuestCardAgent } from "@/lib/leads/guestCard"
import type { ResolvedAgentIdentity } from "@/lib/notifications/agentSignature"
import { isGuestCardTitle } from "@/lib/leads/guestCardWorkflow"
import { recordTimelineEvent } from "@/lib/leads/timeline"
import { recordFirstContact as recordFirstContactCascade } from "@/lib/leads/contactWorkflow"
import CompletedActionLine from "@/components/crm/CompletedActionLine"
import { compactDesiredAreas, criminalScreeningLine } from "@bc/companion-shared"
import { advanceBuildListToSearching } from "@/lib/leads/buildListWorkflow"
import { isDemoLeadId } from "@/lib/demo/demoWorkspace"
import LeadSourceBadge from "./LeadSourceBadge"
import { ARCHIVE_REASONS } from "@/lib/leads/archiveReasons"
import { deriveWorkflowState, type LatestOutreach } from "@/lib/leads/workflowState"
import { getNextFollowUpAction, createWorkflowActionIfNeeded } from "@/lib/workflowEngine"
import { autoDueInDays } from "@/lib/workflow/autoDueDate"
import { followUpSuccessorDueAt } from "@/lib/workflow/moveDateCadence"
import { emitWorkflowActionCreated } from "@/lib/workflowToast"
import { getActionIcon, formatDueDateTime } from "@/lib/actionDisplay"
import { formatPersonName, formatDateDisplay, formatMonthDisplay } from "@bc/companion-shared"
import { formatWorkflowActionLabel, formatLastActionLabel, isFollowUpAction } from "@/lib/leads/workflowActionLabels"
import AiVoiceScriptModal from "./AiVoiceScriptModal"
import ConfirmDialog from "./ConfirmDialog"
import AddNextActionModal from "./AddNextActionModal"
import { SectionCard } from "./LeadPanelSections"
import InvoiceDetailsSection from "./InvoiceDetailsSection"
import { clientCommuteCriterion } from "@/lib/commute/commuteReason"
import { completeAction } from "@/lib/leads/actionCompletion"

// ─── Helpers ──────────────────────────────────────────────────────────────────

// Canonical, shared person-name display formatter (see packages/companion-shared
// /format/name). Aliased so the existing call sites are unchanged, but every
// surface — Agenda, Card, Panel, Companion — now formats names identically.
const normalizeName = formatPersonName

/**
 * TIMESTAMPS ONLY (deleted_at and friends) — never a date-only column.
 *
 * `new Date(v)` is correct for a full ISO timestamp, which carries its own
 * instant. It is WRONG for a date-only "YYYY-MM-DD" such as leads.move_date:
 * that parses as UTC midnight and renders the previous day in any timezone
 * behind UTC. Use formatDateDisplay for those — see the Move Date row below.
 */
function formatDate(date: string) {
  if (!date) return "—"
  return new Date(date).toLocaleDateString("en-US", {
    month: "2-digit",
    day: "2-digit",
    year: "numeric",
  })
}

// "Thursday, 7/24/26" — used only for Other Open Actions' due-date column,
// where the weekday name makes it faster to scan several actions at once.
function formatActionDueDate(date: string) {
  return new Date(date).toLocaleDateString("en-US", {
    weekday: "long",
    month: "numeric",
    day: "numeric",
    year: "2-digit",
  })
}

// Desired Areas display. When the client selected an entire market, the
// neighborhoods carry an "All of {city}" entry — collapse that to just the
// market name so the panel doesn't list every neighborhood. Specific
// selections render as-is.
function formatDesiredAreas(neighborhoods: unknown, city: string | null | undefined): string | null {
  const raw = (neighborhoods ?? "").toString().trim()
  if (!raw) return null
  if (/all of/i.test(raw)) return (city ?? "").trim() || raw.replace(/^all of\s*/i, "").trim()
  // DISPLAY ONLY — the city has its own row in this card, so "Downtown San Antonio" reads
  // "Downtown". The saved value is untouched and matching never reads this. One shared
  // implementation with Beast Companion, so the two panels cannot drift.
  return compactDesiredAreas(raw, city)
}

// A saved value is "meaningful" only when present and non-blank. The single
// gate for conditional rendering: an uncollected field is omitted entirely —
// never shown as a blank, "$0", "Not listed", a placeholder dash, or "Not
// specified". The lead's saved submission is the source of truth, so a
// previously-collected value still shows even if the field was later disabled
// on the current SmartLead Form.
function hasValue(v: unknown): boolean {
  if (v === null || v === undefined) return false
  if (typeof v === "string") return v.trim().length > 0
  return true
}

function formatRent(rent: string) {
  if (!rent) return "Not listed"
  const matches = rent.match(/\d[\d,]*/g)
  if (!matches || matches.length === 0) return "Not listed"
  const formatted = matches
    .map((v) => {
      const n = Number(v.replace(/,/g, ""))
      return Number.isNaN(n) ? null : `$${n.toLocaleString()}`
    })
    .filter(Boolean)
  if (formatted.length >= 2) return `${formatted[0]} – ${formatted[1]}`
  return formatted[0] ?? "Not listed"
}

// getFollowUpStatus — THE PANEL'S OWN OVERDUE RULE — lived here. It was a day-level comparison
// over a bare timestamp, so it could not see which actions carry a real deadline rather than a
// 9 AM backstop, and this panel said "In Progress" about an action the Lead Board and the Agenda
// were already showing as Overdue. lib/leads/workflowState → actionUrgency is now the one answer,
// and every surface reads it.

function formatStatus(status: string) {
  if (!status) return "New"
  return status.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
}

const STATUS_STYLES: Record<string, string> = {
  new:           "bg-amber-100 text-amber-800 border-amber-300",
  contacted:     "bg-blue-100 text-blue-800 border-blue-300",
  searching:     "bg-violet-100 text-violet-800 border-violet-300",
  list_sent:     "bg-emerald-100 text-emerald-800 border-emerald-300",
  ready_to_tour: "bg-orange-100 text-orange-800 border-orange-300",
  done_touring:  "bg-yellow-100 text-yellow-900 border-yellow-300",
  applied:       "bg-gray-100 text-gray-800 border-gray-300",
  closed:        "bg-green-100 text-green-800 border-green-300",
  archived:      "bg-slate-100 text-slate-700 border-slate-300",
}

// Source badge styles moved to lib/leads/sourceStyles.ts (getSourceStyle) —
// the single canonical source-styling module shared with LeadCard,
// DashboardStats, and the Performance page.

// ─── Sub-components ───────────────────────────────────────────────────────────

// SectionCard + CollapsibleNotes moved to ./LeadPanelSections (shared with the
// right-panel Favorite Properties + Notes components).

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <span className="text-[12.5px] text-[var(--crm-text-secondary)] flex-none">{label}</span>
      <span className="text-[12.5px] font-semibold text-[var(--crm-text-primary)] text-right">{value || "—"}</span>
    </div>
  )
}

// ─── Main Component ───────────────────────────────────────────────────────────

export default function LeadPanel({
  lead,
  topMatches = [],
  nextActions = [],
  setNextActions,
  favorites = [],
  agent,
  signature = null,
  onClose,
  onUpdateLead,
  pendingEditActionId,
  onPendingEditHandled,
  timeZone,
  latestOutreach,
  tours = [],
}: {
  lead: any
  topMatches?: any[]
  nextActions?: any[]
  setNextActions?: React.Dispatch<React.SetStateAction<any[]>>
  favorites?: any[]
  agent?: GuestCardAgent
  signature?: ResolvedAgentIdentity | null
  onClose: () => void
  onUpdateLead?: (updatedLead: any) => void
  // Saved locator IANA timezone — Next Action Due/Completed render in this zone,
  // and the auto follow-up cache date is computed in it (matches the created row).
  timeZone?: string | null
  // Set by the Workflow Engine's "✓ Next Action Created" toast's Edit
  // button — when this matches one of this lead's own open actions, the
  // Next Action editor opens for it automatically. Cleared via
  // onPendingEditHandled once handled, whether or not it matched (the
  // toast may point at a different lead than the one currently open).
  pendingEditActionId?: number | null
  onPendingEditHandled?: () => void
  // THIS lead's most recent unanswered call / sent text, from lead_timeline. The SAME value the
  // Companion payload is built with (DashboardClient's outreachFor), so the two surfaces derive
  // Last Action and the resting status from identical inputs. Omitted → no attempt is known, and
  // the derivation simply has one fewer candidate.
  latestOutreach?: LatestOutreach
  // THIS lead's lead_tours rows. Only the "Toured · Property" Last Action needs them, and only
  // while a per-property Tour Follow-Up is the surfaced action. The SAME rows the Companion
  // payload is built with, so the two surfaces reach the same milestone label.
  tours?: any[]
}) {
  if (!lead) return null

  const [nextActionDate, setNextActionDate] = useState(lead.next_action_date || null)
  const [doneMsg, setDoneMsg] = useState<string | null>(null)
  // Messaging Tools: the contextual follow-up control is INERT until Phase 3.5
  // wires editable templates + the canonical-key completion route. This note is
  // its only side effect for now.
  const [fuToolNote, setFuToolNote] = useState<string | null>(null)
  const [showVoiceScript, setShowVoiceScript] = useState(false)
  const [archiveReason, setArchiveReason] = useState(lead.archive_reason || "")
  const [showArchiveConfirm, setShowArchiveConfirm] = useState(false)
  const [showAddAction, setShowAddAction] = useState(false)
  const [editingAction, setEditingAction] = useState<any | null>(null)
  // Copy-the-phone-number affordance in the header (revealed on phone hover).
  const [copiedPhone, setCopiedPhone] = useState(false)

  async function copyPhone(e: React.MouseEvent) {
    e.preventDefault()
    e.stopPropagation()
    if (!lead.phone) return
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(lead.phone)
      } else {
        const ta = document.createElement("textarea")
        ta.value = lead.phone
        document.body.appendChild(ta)
        ta.select()
        document.execCommand("copy")
        document.body.removeChild(ta)
      }
      setCopiedPhone(true)
      setTimeout(() => setCopiedPhone(false), 1500)
    } catch (err) {
      console.error("Copy failed:", err)
    }
  }
  // Auto-completion of the current action: armed when the user opens the
  // action's template/workflow, then stamped Completed when they return to the
  // app (i.e. after actually sending the message / making the call).
  const [completedAtTs, setCompletedAtTs] = useState<string | null>(null)
  const armedActionRef = useRef(false)
  const [showGuestCard, setShowGuestCard] = useState(false)
  // The specific property + action the open Guest Card modal is emailing about
  // (each Favorite Property has its own guest card).
  const [guestCardProperty, setGuestCardProperty] = useState<any | null>(null)
  const [activeGuestCardActionId, setActiveGuestCardActionId] = useState<number | null>(null)

  // The locator's Preferred Name (first token) for outbound message templates
  // — e.g. "Hey Sarah it's Jay!". Falls back to "Jay" for the single-operator
  // default when no profile name is set yet.
  const locatorFirstName = ((agent?.name || "").trim().split(/\s+/)[0]) || "Jay"

  const leadFavorites = favorites.filter((f) => f.lead_id === lead.id)

  useEffect(() => {
    setNextActionDate(lead.next_action_date || null)
    setArchiveReason(lead.archive_reason || "")
  }, [lead.id, lead.follow_up_count, lead.next_action_date, lead.archive_reason])


  // Workflow Engine toast "Edit" — open the editor for the action it
  // named, but only once this lead's own next-actions have actually
  // loaded it (it may belong to whichever lead the toast fired for,
  // which isn't necessarily the one currently open in this panel).
  useEffect(() => {
    if (pendingEditActionId == null) return
    const match = nextActions.find((a) => a.id === pendingEditActionId)
    if (match) {
      setEditingAction(match)
      setShowAddAction(true)
      onPendingEditHandled?.()
    }
  }, [pendingEditActionId, nextActions])

  function openSMS(message: string) {
    if (!lead.phone) return
    window.open(`sms:${lead.phone}?&body=${encodeURIComponent(message)}`, "_self")
  }

  // ─── Shared "first contact was made" bookkeeping ───────────────────────
  // Extracted from what used to be all of handleFirstText — the stage
  // advance and first_text_sent_at write represent "this lead was
  // contacted," independent of *how* (text or call). Splitting it out
  // lets handleCallClient below record the exact same signal a text
  // would have, so the 7-day no-response auto-archive cron (which reads
  // first_text_sent_at) keeps working correctly no matter which first-
  // contact method preference the user has selected. The field is still
  // named first_text_sent_at — a legacy name from when only texting
  // existed — but it has always really meant "first contact," and that's
  // preserved exactly as-is here; only the trigger point moved.

  function recordFirstContact(method: "call" | "text") {
    // Delegates to the canonical shared cascade (lib/leads/contactWorkflow) so
    // the CRM Lead Panel and Beast Companion run the EXACT same first-contact
    // automation — no duplicated workflow. Behavior is unchanged: onUpdateLead =
    // optimistic merge, the created successor action is appended to this panel's
    // open-actions list, and the "✓ Next Action Created" toast fires inside the
    // shared cascade.
    recordFirstContactCascade({
      lead,
      method,
      onOptimistic: (updated) => onUpdateLead?.(updated),
      onWorkflowAction: (a) => setNextActions?.((prev) => [...prev, a]),
    })
  }

  // ─── Shared First Text handler ─────────────────────────────────────────
  // Called by both the Quick Actions button and handleNextActionClick().

  function handleFirstText() {
    const name = normalizeName(lead.first_name || "")
    const bedsText =
      lead.property_type === "Studio" ? "studio" :
      lead.property_type === "High-Rise" ? "high-rise" :
      lead.beds ? `${String(lead.beds).replace("-", "").trim()} bed` : ""
    // The month a CLIENT reads in this text. `new Date(move_date)` put a
    // first-of-the-month move in the PREVIOUS month ("your move in October" for a
    // November 1 date), because a date-only value parses as UTC midnight.
    const monthText = lead.move_date ? ` in ${formatMonthDisplay(lead.move_date)}` : ""
    openSMS(`Hey ${name} it's ${locatorFirstName}! I got your form for a ${bedsText} move${monthText}. Are you trying to stay near a specific address or side of town?`)
    recordFirstContact("text")
  }

  // ─── Call Client (first-contact preference: "call" or "ask") ──────────
  // Same "this lead was contacted" bookkeeping as handleFirstText — only
  // the actual contact method differs (tel: link instead of an SMS body).
  function handleCallClient() {
    if (!lead.phone) return
    window.open(`tel:${lead.phone}`, "_self")
    recordFirstContact("call")
  }

  // ─── Header Call / Text Client buttons ────────────────────────────────
  // These live under the phone number and are available at every stage as
  // generic communication shortcuts. But on a NEW lead, a call or a text IS
  // first contact — so they run the exact same automation as Contact Lead
  // (complete Contact Lead, stamp the contact time, advance New → Contacted,
  // generate the next action). No confirmation. On leads already past New
  // they stay pure comms and never rewrite the first-contact timestamp.
  function handleHeaderCall() {
    if (!lead.phone) return
    window.open(`tel:${lead.phone}`, "_self")
    if (lead.crm_status === "new") recordFirstContact("call")
  }

  function handleHeaderText() {
    if (!lead.phone) return
    window.open(`sms:${lead.phone}`, "_self")
    if (lead.crm_status === "new") recordFirstContact("text")
  }

  // ─── Archive reason (archived leads only) ──────────────────────────────

  async function handleArchiveReasonChange(reason: string) {
    setArchiveReason(reason)
    if (onUpdateLead) onUpdateLead({ ...lead, archive_reason: reason })
    if (isDemoLeadId(lead.id)) return // demo: optimistic only

    const { error } = await supabase
      .from("leads")
      .update({ archive_reason: reason })
      .eq("id", lead.id)

    if (error) {
      console.error("[archive-reason] update failed:", error)
    }
  }

  // ─── Delete / Restore (soft delete only — never a physical DELETE) ─────

  // Archive (never a permanent delete) — moves the lead out of the active CRM
  // while preserving everything (notes, workflow/comms history, analytics) and
  // recording pre_delete_status so it can be restored at any time. Uses the
  // existing soft-delete columns (deleted_at/deleted_by/pre_delete_status) as
  // archive metadata.
  async function handleArchiveLead() {
    setShowArchiveConfirm(false)

    const { data: { user } } = await supabase.auth.getUser()

    // Archiving pauses the workflow — it does not erase it. next_action_date,
    // the automatic action's own driving field, is deliberately left as-is:
    // rankLeadActions/FollowUpRow/LeadCard all already treat archived leads
    // as inactive regardless of this value, so there's no need to null it
    // out here — and nulling it would mean restoring the lead couldn't
    // resume the workflow without the user manually resetting a due date.
    const updates = {
      crm_status: "archived",
      archive_reason: "archived_by_user",
      deleted_at: new Date().toISOString(),
      deleted_by: user?.email ?? null,
      pre_delete_status: lead.crm_status,
    }

    setArchiveReason("archived_by_user")
    if (onUpdateLead) onUpdateLead({ ...lead, ...updates })
    if (isDemoLeadId(lead.id)) return // demo: optimistic only

    const { error } = await supabase
      .from("leads")
      .update(updates)
      .eq("id", lead.id)

    if (error) {
      console.error("[archive-lead] update failed:", error)
    }
  }

  async function handleRestoreLead() {
    const updates = {
      crm_status: lead.pre_delete_status || "new",
      archive_reason: null,
      deleted_at: null,
      deleted_by: null,
      pre_delete_status: null,
    }

    setArchiveReason("")
    if (onUpdateLead) onUpdateLead({ ...lead, ...updates })
    if (isDemoLeadId(lead.id)) return // demo: optimistic only

    const { error } = await supabase
      .from("leads")
      .update(updates)
      .eq("id", lead.id)

    if (error) {
      console.error("[restore-lead] update failed:", error)
    }
  }

  // ─── Manual Next Actions (CRM v1.1.0 Phase 1) ──────────────────────────
  // Extends, never replaces, the automatic stage action above — see
  // lib/nextActions.ts for how the two are ranked against each other.

  async function handleCreateAction(input: {
    title: string
    dueAt: string
    priority: "low" | "medium" | "high"
    notes: string
  }): Promise<boolean> {
    // Demo leads: add a local-only action row (identical UX, no DB write).
    if (isDemoLeadId(lead.id)) {
      const demoAction = {
        id: `demo-act-${Date.now()}`,
        lead_id: lead.id,
        title: input.title,
        due_at: input.dueAt,
        priority: input.priority,
        notes: input.notes || null,
        completed: false,
      }
      setNextActions?.((prev) => [...prev, demoAction])
      setShowAddAction(false)
      return true
    }

    // Custom "Add Task" — a MANUAL row. Tagged explicitly (not via DB default)
    // so it is never mistaken for a workflow action: no canonical action_key,
    // action_type=manual, origin=custom → exempt from workflow dedup.
    const { data, error } = await supabase
      .from("lead_next_actions")
      .insert([{
        lead_id: lead.id,
        title: input.title,
        due_at: input.dueAt,
        priority: input.priority,
        notes: input.notes || null,
        action_key: null,
        action_type: "manual",
        origin: "custom",
        status: "open",
      }])
      .select("*")
      .single()

    if (error) {
      console.error("[next-action] create failed:", error)
      return false
    }

    setNextActions?.((prev) => [...prev, data])
    setShowAddAction(false)
    return true
  }

  // Backs the "Edit" button on the Workflow Engine's "✓ Next Action
  // Created" toast — updates the action in place rather than creating a
  // second one.
  async function handleUpdateAction(actionId: number, input: {
    title: string
    dueAt: string
    priority: "low" | "medium" | "high"
    notes: string
  }): Promise<boolean> {
    // Demo leads: update the local action row only (no DB write).
    if (isDemoLeadId(lead.id)) {
      setNextActions?.((prev) =>
        prev.map((a) =>
          a.id === actionId
            ? { ...a, title: input.title, due_at: input.dueAt, priority: input.priority, notes: input.notes || null }
            : a
        )
      )
      setShowAddAction(false)
      setEditingAction(null)
      return true
    }

    const { data, error } = await supabase
      .from("lead_next_actions")
      .update({
        title: input.title,
        due_at: input.dueAt,
        priority: input.priority,
        notes: input.notes || null,
      })
      .eq("id", actionId)
      .select("*")
      .single()

    if (error) {
      console.error("[next-action] update failed:", error)
      return false
    }

    setNextActions?.((prev) => prev.map((a) => (a.id === actionId ? data : a)))

    // B3 Phase 2 — reschedule trigger. A canonical follow-up action's due date
    // (or title) just changed, so patch its EXISTING Google Calendar event via
    // the same sync route (same google_event_id, no duplicate). Fire-and-forget
    // and best-effort — a sync failure must never affect the edit.
    if (["follow_up_1", "follow_up_2", "follow_up_3", "final_follow_up"].includes(data?.action_key)) {
      void fetch("/api/admin/leads/followup-calendar/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actionId }),
        keepalive: true,
      }).catch(() => {
        /* best-effort */
      })
    }

    setShowAddAction(false)
    setEditingAction(null)
    return true
  }

  // Favorite Properties + Client/Locator Notes moved to the right workspace
  // panel (LeadFavorites.tsx / LeadNotes.tsx) for V1.

  // ─── Derived values ────────────────────────────────────────────────────

  // Automatic stage action from the lead's OWN current follow_up_count (kept in
  // sync by the canonical completion path). Formerly read a local `followUps`
  // mirror that only reset on lead switch; using the prop directly is what the
  // Kanban/Agenda already do, so all surfaces stay consistent.
  const action = getNextAction(lead)
  const statusStyle = STATUS_STYLES[lead.crm_status] ?? "bg-gray-100 text-gray-700 border-gray-300"

  // ONE DERIVATION, SHARED WITH EVERY OTHER SURFACE.
  //
  // It still ranks the automatic stage action (labelled exactly as the button above always has)
  // against this lead's open manual actions, and completing or adding a manual action still never
  // deletes or replaces the automatic one — deriveWorkflowState calls the same rankLeadActions
  // this used to call directly, so that behaviour is unchanged. What it ADDS is the Last Action,
  // the resting status and the due state, which this panel used to work out for itself and
  // differently from Beast Companion.
  const workflow = deriveWorkflowState({
    lead: { ...lead, next_action_date: nextActionDate },
    actions: nextActions,
    automaticLabel: action,
    latestOutreach: latestOutreach ?? null,
    tours,
  })
  const primaryAction = workflow.primary

  // The Next Action card answers two questions in order: "what did I just do?"
  // (Last Action) and "what should I do next?" (Next Action).
  //
  // justContacted, tourScheduled / completedSetupTourAt and completedContactVia all lived here,
  // to build the three Last Action branches this panel used to have. deriveLastAction answers all
  // three from the same rows and one rule — "Contact Lead" at the persisted first_text_sent_at,
  // every completed row on its own completed_at, newest wins — and carries completedVia and the
  // property name with whichever candidate won, so none of them needs restating.
  //
  // The direct rankLeadActions and isTourScheduled imports went with them: this panel now reaches
  // the ranker through deriveWorkflowState, which calls it, so there is one entry point rather
  // than four surfaces each calling it with slightly different arguments. isTourScheduled is
  // still the shared tour-booked predicate — it is simply no longer used to derive a second Last
  // Action here, and rankLeadActions still applies it inside the ranker.

  // LAST ACTION comes from the shared derivation. The three branches this replaces — first
  // contact, the just-completed overlay, tour scheduled — were a narrower version of what
  // deriveLastAction already works out from the same data: "Contact Lead" at first_text_sent_at,
  // every completed row on its completed_at, newest wins. It also brings the two candidates this
  // panel never had, which is why the same lead could read "Sent Text" in Beast Companion and
  // show nothing at all here: an outbound ATTEMPT, and the "Lead Created" floor.
  //
  // completedAtTs STAYS, and is the one thing layered over the shared answer. It is not a second
  // derivation: it is the return-to-focus stamp for an action completed in place a moment ago,
  // live local state the database has not caught up with yet. It drops away on the next refetch,
  // when the completed row itself becomes the newest candidate and says the same thing.
  const lastAction: { title: string; completedAt: string; completedVia: "manual" | "followup_agent" | null; propertyName?: string | null } | null =
    completedAtTs
      ? { title: primaryAction.title, completedAt: completedAtTs, completedVia: (primaryAction as any)?.completed_via ?? null }
      : workflow.lastAction && workflow.lastAction.completedAt
      ? {
          title: workflow.lastAction.title,
          completedAt: workflow.lastAction.completedAt,
          completedVia: (workflow.lastAction.completedVia as "manual" | "followup_agent" | null) ?? null,
          propertyName: workflow.lastAction.propertyName,
        }
      : null

  // Next Action — the next OPEN, actionable task. Null when the primary was just
  // completed in place (completedAtTs) or is the passive "Waiting for Response"
  // state, which is a workflow status, never surfaced as an action here. Tied to
  // `primaryAction` so the button's openAction() always targets the right task.
  const nextOpenAction =
    completedAtTs || primaryAction.title === "Waiting for Response" ? null : primaryAction


  // Message templates for the Next Action button (openAction). NOTE: opening a
  // message never completes an action — a follow-up is completed only by the
  // Beast Companion "Yes, Sent" confirmation (the authoritative path).
  const MESSAGE_TEMPLATES: Record<string, (name: string) => string> = {
    "Follow Up": (name) => `Hey ${name}! Just checking in — have you had a chance to look at your options? Let me know if you have any questions!`,
    "Send List": (name) => `Hey ${name}, I just sent your list over!\n\nCan you ❤️ your top 2–3 favorites?\n\nI'll get tours set up or tweak the list for you`,
    "FU1": () => `Hey! Did you see any properties on the list that you'd like to tour?`,
    "FU2": () => `Is there one that stands out or would you like me to narrow the list down a bit more?`,
    "FU3": () => `I'm calling communities you were interested in to get updated pricing and specials. Are you still looking to move?`,
    "Final": (name) => `Hey ${name}, I haven't heard back so I'll pause your search for now. No rush, just let me know when you'd like me to pick it back up!`,
    "Reconnect Client": (name) => `Hey ${name}! Just checking in — your move date is getting closer. Are you still planning to move, and would you like me to start setting up tours?`,
  }

  // Open (NOT complete) the current action so the user can actually perform it.
  // Message-based actions open the prefilled SMS template so the user can
  // review/edit before sending; a manual action with no template opens its
  // details in the editor. Opening never marks the action complete or advances
  // the workflow — that's the Complete button's job.
  function openAction() {
    const title = primaryAction.title
    const name = normalizeName(lead.first_name || "")

    // Email Guest Card opens its own workflow (PDF + email preview) for THIS
    // action's specific property, not a text template — and it's completed
    // from inside the modal, so it must never arm the return-to-focus
    // auto-complete.
    if (isGuestCardTitle(title)) {
      const ma = primaryAction.manualAction
      const prop =
        (ma?.property_id != null ? leadFavorites.find((f) => f.id === ma.property_id) : null) ??
        (ma?.property_name ? { property_name: ma.property_name } : null) ??
        leadFavorites[0] ??
        null
      setGuestCardProperty(prop)
      setActiveGuestCardActionId(ma?.id ?? null)
      setShowGuestCard(true)
      return
    }

    // Contact Lead IS first contact — clicking it must ADVANCE the workflow
    // (New → Contacted + generate the next action), not merely open the message
    // and wait for a return-to-focus "complete" (which only stamps a visual
    // Completed for automatic actions and never persists anything). handleFirstText
    // opens the same first-contact SMS AND runs recordFirstContact(). Do NOT arm
    // the auto-complete here: recordFirstContact advances the stage, which retires
    // the Contact Lead action on its own.
    if (title === "Contact Lead") {
      handleFirstText()
      return
    }

    const template = MESSAGE_TEMPLATES[title]
    if (template) {
      openSMS(template(name))
      // A List Sent follow-up (1st/2nd/3rd/Final) is completed ONLY by the explicit
      // Beast Companion "Yes, Sent" confirmation — opening the message or returning
      // focus must never complete or advance it. So do NOT arm the return-to-focus
      // auto-complete for a follow-up. Other message-based actions keep their
      // existing arm-on-open behavior (unchanged).
      if (!isFollowUpAction(title)) armedActionRef.current = true
      return
    }

    // Non-message action (Setup Tour, Check App, custom manual action) — open
    // its details so the user can review/edit what needs doing.
    if (primaryAction.kind === "manual" && primaryAction.manualAction) {
      setEditingAction(primaryAction.manualAction)
      setShowAddAction(true)
    }
  }

  // The Guest Card email for one property was launched — mark THAT action
  // complete. Only once every property's guest card is done do we open the
  // next step, Setup Tour (the lead stays in List Sent until a tour is
  // actually scheduled). If more properties are added later, each spawns its
  // own guest card that ranks ahead of Setup Tour.
  async function handleGuestCardSent() {
    const id = activeGuestCardActionId
    // Demo leads: skip the DB write (optimistic removal below still runs; the
    // Setup-Tour creation is centrally no-op'd in createWorkflowActionIfNeeded).
    if (id != null && !isDemoLeadId(lead.id)) {
      // THREE-FIELD, and the result is checked. The old two-field shape is
      // rejected by the live `(status='completed') = (completed=true)` CHECK, and
      // the result was discarded entirely — so the row stayed open while the
      // panel removed it from view and created Setup Tour.
      if (!(await completeAction(supabase, id))) {
        alert("Could not record the guest card as sent. Please try again.")
        return
      }
    }
    // Any OTHER guest cards still pending for this lead?
    const remainingGuestCards = nextActions.filter(
      (a) => a.lead_id === lead.id && !a.completed && a.id !== id && isGuestCardTitle(a.title)
    )
    let created: any = null
    if (remainingGuestCards.length === 0) {
      // Demo leads chain the Setup Tour LOCALLY (identical UX, no DB write).
      created = isDemoLeadId(lead.id)
        ? {
            id: `demo-act-${Date.now()}`,
            lead_id: lead.id,
            title: "Setup Tour",
            due_at: new Date().toISOString(),
            priority: "medium",
            completed: false,
          }
        : await createWorkflowActionIfNeeded(supabase, lead.id, {
            title: "Setup Tour",
            dueAt: new Date().toISOString(),
            actionKey: "setup_tour",
          })
    }
    setNextActions?.((prev) => {
      let next = id != null ? prev.filter((a) => a.id !== id) : prev
      if (created) next = [...next, created]
      return next
    })
    setActiveGuestCardActionId(null)
  }

  // Reset the per-action completion display when switching leads.
  useEffect(() => {
    setCompletedAtTs(null)
    armedActionRef.current = false
    setShowGuestCard(false)
    setGuestCardProperty(null)
    setActiveGuestCardActionId(null)
  }, [lead.id])

  // Auto-complete: opening an action's template arms it; the next time the app
  // regains focus (the user came back from sending the text / making the call)
  // we stamp the action Completed. Opening alone never marks it complete.
  useEffect(() => {
    function onReturn() {
      if (document.visibilityState !== "visible") return
      if (!armedActionRef.current || completedAtTs) return
      armedActionRef.current = false
      // Follow-ups are never armed above and must never be completed by returning
      // focus — the authoritative completion is the explicit Companion "Yes, Sent"
      // confirmation. Guard here too so this can never regress.
      if (isFollowUpAction(primaryAction.title)) return
      const ts = new Date().toISOString()
      // Persist for a real manual-action row. Demo leads are client-side only —
      // their string ids can't key the bigint table, so skip the write entirely
      // (the earlier "demo rows match nothing" assumption was wrong: a demo id
      // throws a bigint cast error, it doesn't no-op).
      if (primaryAction.kind === "manual" && primaryAction.manualAction && !isDemoLeadId(lead.id)) {
        // THREE-FIELD, and `setCompletedAtTs` now runs only AFTER the write
        // lands. Previously the timestamp — which IS this panel's Last Action —
        // was set first and the write was a two-field shape with `.then(() => {})`
        // swallowing the rejection, so the panel showed a completion the database
        // had refused.
        void completeAction(supabase, primaryAction.manualAction.id, ts).then((ok) => {
          if (ok) setCompletedAtTs(ts)
          else console.error("[lead-panel] focus auto-complete failed; not marking it done")
        })
      } else if (isDemoLeadId(lead.id)) {
        setCompletedAtTs(ts)
      }
    }
    document.addEventListener("visibilitychange", onReturn)
    window.addEventListener("focus", onReturn)
    return () => {
      document.removeEventListener("visibilitychange", onReturn)
      window.removeEventListener("focus", onReturn)
    }
  }, [completedAtTs, primaryAction])

  // ─── Render ────────────────────────────────────────────────────────────

  return (
    <>
    <div className="w-full h-full flex flex-col bg-[var(--crm-panel)]">

      {/* ── Panel header ── */}
      <div className="flex-none bg-[var(--crm-panel)] border-b border-[var(--crm-border)] px-4 pt-4 pb-3 shadow-[0_1px_4px_rgba(var(--crm-shadow-color),0.08)]">

        <div className="flex items-start justify-between gap-3 mb-1">
          <div className="min-w-0 flex-1">
            {/* Name + status together — status stays in the header, next to
                the client, separate from the communication + workflow below. */}
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="min-w-0 text-[22px] font-bold text-[var(--crm-text-primary)] tracking-tight leading-tight truncate">
                {normalizeName(lead.first_name)} {normalizeName(lead.last_name)}
              </h2>
              <span className={`flex-none text-[11px] font-semibold px-2.5 py-1 rounded-full border ${statusStyle}`}>
                {formatStatus(lead.crm_status)}
              </span>
            </div>
            {lead.phone && (
              // group/phone: the Copy action only appears while hovering the
              // phone number (or the button itself), then stays visible briefly
              // after a copy to confirm it.
              <div className="group/phone flex items-center gap-2 mt-0.5 mb-1.5">
                <a
                  href={`tel:${lead.phone}`}
                  className="text-lg font-semibold text-[var(--kb-accent)] hover:underline"
                >
                  {formatPhone(lead.phone)}
                </a>
                <button
                  type="button"
                  onClick={copyPhone}
                  aria-label="Copy phone number"
                  className={`flex-none text-[11px] font-semibold px-2 py-0.5 rounded-md border transition-all ${
                    copiedPhone
                      ? "opacity-100 bg-emerald-500 text-white border-emerald-500"
                      : "opacity-0 group-hover/phone:opacity-100 border-[var(--crm-border)] text-[var(--crm-text-secondary)] hover:bg-[var(--crm-card)]"
                  }`}
                >
                  {copiedPhone ? "✓ Copied" : "Copy"}
                </button>
              </div>
            )}
          </div>

          <div className="flex-none flex items-center gap-1 mt-0.5">
            {lead.crm_status !== "archived" && (
              <button
                onClick={() => setShowArchiveConfirm(true)}
                className="w-7 h-7 flex items-center justify-center rounded-lg text-[var(--crm-text-muted)] hover:text-[var(--crm-text-primary)] hover:bg-[var(--crm-card)] transition-colors"
                aria-label="Archive Lead"
                title="Archive Lead"
              >
                {/* Archive box/tray icon */}
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="2.5" y="3.5" width="19" height="5" rx="1.2" />
                  <path d="M4.5 8.5V19a1.5 1.5 0 001.5 1.5h12a1.5 1.5 0 001.5-1.5V8.5" />
                  <path d="M10 12.5h4" />
                </svg>
              </button>
            )}

            <button
              onClick={onClose}
              className="w-7 h-7 flex items-center justify-center rounded-lg text-[var(--crm-text-muted)] hover:text-[var(--crm-text-primary)] hover:bg-[var(--crm-card)] transition-colors"
              aria-label="Close"
            >
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                <path d="M1 1l12 12M13 1L1 13" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
              </svg>
            </button>
          </div>
        </div>

        {/* Communication actions — always available beneath the phone number,
            independent of the workflow. The two most common actions, one tap
            away, so a locator never hunts for how to reach a client. */}
        {lead.phone && (
          <div className="grid grid-cols-2 gap-2 mb-3">
            <button
              type="button"
              onClick={handleHeaderCall}
              className="crm-cta-soft inline-flex items-center justify-center gap-1.5 text-[13px] font-semibold px-3 py-2 rounded-lg transition-colors"
            >
              <span aria-hidden>📞</span> Call Client
            </button>
            <button
              type="button"
              onClick={handleHeaderText}
              className="crm-cta-soft inline-flex items-center justify-center gap-1.5 text-[13px] font-semibold px-3 py-2 rounded-lg transition-colors"
            >
              <span aria-hidden>💬</span> Text Client
            </button>
          </div>
        )}

        {/* Archive Reason — archived leads only */}
        {lead.crm_status === "archived" && (
          <div className="mb-4">
            <label className="text-[10px] font-semibold text-[var(--crm-text-muted)] uppercase tracking-widest mb-1 block">
              Archive Reason
            </label>
            <select
              value={archiveReason}
              onChange={(e) => handleArchiveReasonChange(e.target.value)}
              className="w-full text-[13px] font-medium text-[var(--crm-text-primary)] border border-[var(--crm-border)] rounded-lg px-2.5 py-1.5 bg-[var(--crm-inset)]"
            >
              <option value="">Select reason...</option>
              {ARCHIVE_REASONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>

            {(archiveReason === "archived_by_user" || archiveReason === "deleted_by_user") && (
              <div className="mt-2 bg-[var(--crm-inset)] border border-[var(--crm-border)] rounded-lg px-3 py-2.5">
                <p className="text-[11.5px] text-[var(--crm-text-secondary)]">
                  Archived{lead.deleted_by ? ` by ${lead.deleted_by}` : ""}
                  {lead.deleted_at ? ` on ${formatDate(lead.deleted_at)}` : ""}.
                </p>
                <button
                  onClick={handleRestoreLead}
                  className="mt-2 w-full px-3 py-1.5 rounded-lg bg-[var(--crm-panel)] border border-[var(--crm-border)] text-[var(--crm-text-primary)] text-[12.5px] font-semibold hover:bg-[var(--crm-card)] transition-colors"
                >
                  ↩️ Restore Lead
                </button>
              </div>
            )}
          </div>
        )}

        </div>

      {/* ── Panel body ── */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-7">
        {/* Next Action card — answers two questions in order: "what did I just
            do?" (Last Action) then "what should I do next?" (Next Action). */}
        <div className="bg-[var(--crm-card)] border border-[var(--crm-border-soft)] rounded-2xl shadow-[0_1px_2px_rgba(var(--crm-shadow-color),0.04),0_4px_10px_rgba(var(--crm-shadow-color),0.06)] px-4 py-3.5">
          {/* LAST ACTION — what was just completed + when. The timestamp comes
              from persisted state, so it survives a close/reopen and a refresh. */}
          {lastAction && (
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--crm-text-secondary)]">Last Action</div>
              {/* The completed state is ONE shared component so this panel and every other
                  surface showing a finished action present it identically. The old bordered
                  pill plus a right-hand "Completed" column said the same thing twice; the
                  green check and the green timestamp carry it, and the row beneath says HOW
                  it was completed — which is the fact an agent could not previously see. */}
              <div className="mt-2">
                <CompletedActionLine
                  label={formatLastActionLabel(lastAction.title)}
                  completedAtDisplay={formatDueDateTime(lastAction.completedAt, { timeZone: timeZone ?? undefined })}
                  completedVia={lastAction.completedVia}
                />
              </div>
            </div>
          )}

          {/* Divider between the two sections when both are present */}
          {lastAction && nextOpenAction && <div className="my-3.5 border-t border-[var(--crm-border-soft)]" />}

          {/* NEXT ACTION — the next OPEN, actionable task. "Waiting for Response"
              is a workflow state, not an action, so it never appears here. */}
          {nextOpenAction && (
            <div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--crm-text-secondary)]">Next Action</span>
                <span className="w-24 flex-none text-right text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--crm-text-secondary)]">Status</span>
              </div>
              <div className="mt-2 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={openAction}
                  title={`Open this action — ${formatWorkflowActionLabel(nextOpenAction.title)}`}
                  className="crm-cta max-w-[62%] truncate rounded-lg px-6 py-2 text-sm font-semibold"
                >
                  {formatWorkflowActionLabel(nextOpenAction.title)}
                </button>
                <span className="w-24 flex-none text-right text-sm font-semibold">
                  {(() => {
                    // THE SHARED LABEL, not a local one. The rule this replaces matched on the
                    // display TITLE and knew five cases; actionStatusLabel matches on action_key
                    // and is the union of this set and the Companion's, so the two pills agree.
                    // Every label this used to produce is still produced — plus "No Answer" and
                    // "Waiting for Reply", which this panel could never say.
                    const s = workflow.statusLabel
                    const c = s === "Overdue" ? "text-red-500" : "text-[var(--crm-text-primary)]"
                    return <span className={c}>{s}</span>
                  })()}
                </span>
              </div>

              {/* Which property this guest card is for (each Favorite Property
                  gets its own Email Guest Card action). */}
              {isGuestCardTitle(nextOpenAction.title) && nextOpenAction.manualAction?.property_name && (
                <div className="mt-1.5 truncate text-[12.5px] font-semibold text-[var(--crm-text-primary)]">
                  {nextOpenAction.manualAction.property_name}
                </div>
              )}

              <div className="mt-2.5 truncate text-left text-[12.5px] text-[var(--crm-text-muted)]">
                Due:{" "}
                <span className="font-medium text-[var(--crm-text-secondary)]">
                  {nextOpenAction.dueAt ? formatDueDateTime(nextOpenAction.dueAt, { timeZone: timeZone ?? undefined }) : "—"}
                </span>
              </div>
            </div>
          )}

          {/* Add a manual action */}
          <button
            type="button"
            onClick={() => {
              setEditingAction(null)
              setShowAddAction(true)
            }}
            className="mt-6 w-full text-[12px] font-semibold px-3 py-2 rounded-lg border-2 border-dashed border-[var(--crm-border)] text-[var(--crm-text-secondary)] hover:bg-[var(--crm-card)] hover:border-[var(--crm-accent)] hover:text-[var(--crm-text-primary)] transition-colors"
          >
            + Add Task
          </button>
        </div>

        {/* Section: Search Criteria — canonical order; each row shows only when
            the lead actually has that saved value, and the whole section hides
            when the lead has none of them. No blank/"$0"/"Not listed"/dash rows.
            Income = the SmartLead Form's Monthly Household Income range, rendered
            verbatim (incl. "/ month"), directly after Budget. */}
        {(() => {
          const cityValue = lead.city
          const bedsBaths = lead.beds || lead.baths ? `${lead.beds || "—"} / ${lead.baths || "—"}` : null
          // Date-only column — formatDateDisplay, never formatDate above.
          const moveDate = hasValue(lead.move_date) ? formatDateDisplay(lead.move_date) : null
          const areas = formatDesiredAreas(lead.neighborhoods, lead.city)
          // Stored as canonical values — render the full client-facing labels.
          const mustHaves = normalizeMustHaveAmenities(String(lead.must_have_amenities ?? "").split(","))
            .map(mustHaveAmenityLabel)
            .join(", ")
          const anyPresent =
            hasValue(cityValue) || hasValue(lead.desired_rent) || hasValue(lead.income) ||
            hasValue(lead.property_type) || hasValue(bedsBaths) || hasValue(moveDate) ||
            hasValue(areas) || hasValue(lead.source) || hasValue(mustHaves) ||
            hasValue(lead.commute_anchor_label)
          if (!anyPresent) return null
          return (
            <SectionCard title="Search Criteria" shaded collapsible defaultOpen={true} storageKey="search-criteria">
              {hasValue(cityValue) && <Field label="City" value={cityValue} />}
              {hasValue(lead.desired_rent) && <Field label="Budget" value={formatRent(lead.desired_rent)} />}
              {hasValue(lead.income) && <Field label="Income" value={lead.income} />}
              {hasValue(lead.property_type) && <Field label="Property Type" value={lead.property_type} />}
              {hasValue(mustHaves) && <Field label="Must-Haves" value={mustHaves} />}
              {hasValue(bedsBaths) && <Field label="Beds / Baths" value={bedsBaths} />}
              {hasValue(moveDate) && <Field label="Move Date" value={moveDate} />}
              {hasValue(areas) && <Field label="Desired Areas" value={areas} />}
              {/* Directly under Desired Areas — the same placement the edit forms
                  use (LeadFields puts it under Preferred Locations). Read-only
                  here, like every other row in this card: Search Criteria is a
                  display surface, and Edit Client is its one edit path. */}
              {hasValue(lead.commute_anchor_label) && (
                <Field
                  label="Commute / Destination"
                  // The maximum folds into THIS row rather than earning one of its
                  // own — it is not a second criterion, it is what qualifies the
                  // destination, and a card this dense reads better as one phrase.
                  //
                  // Through the SHARED formatter, never hand-rolled here: Beast
                  // Companion renders this same criterion from its own DTO, and the
                  // only thing keeping the two surfaces honest is that they call one
                  // function. See clientCommuteCriterion for why it is not
                  // commuteReasonText (requirement vs measured result).
                  value={clientCommuteCriterion(lead.commute_anchor_label, lead.commute_max_minutes)}
                />
              )}
              {hasValue(lead.source) && (
                <div className="flex items-start justify-between gap-4">
                  <span className="text-[12.5px] text-[var(--crm-text-muted)] flex-none">Source</span>
                  <LeadSourceBadge source={lead.source} className="text-[11px] px-2 py-0.5" />
                </div>
              )}
            </SectionCard>
          )
        })()}

        {/* Section: Screening — each row shows only when the lead has that saved
            value, and the whole section hides when there is no screening data.
            Broken Lease / Eviction appear only when the history indicates one,
            with the age folded in. Criminal Background shows the saved answer
            (incl. "None" when that was actually recorded) but is omitted
            entirely when the field was never collected — no invented rows. */}
        {(() => {
          // THE BALANCE IS PART OF THE ANSWER, not an optional extra. Both lead forms ask
          // "Approximate balance owed" right beside "How old is the broken lease?", both store
          // it, and this row read only the age — so a renter who answered $500–$1,000 showed as
          // "3 years ago" and the single number that decides which properties will even consider
          // them was invisible. Same omission, same shape, on the eviction row.
          //
          // hasValue is what keeps an explicit "$0" visible: it tests for a non-blank string, so
          // a renter who owes nothing reads "$0" rather than disappearing like an unasked field.
          const historyDetail = (age: unknown, balance: unknown): string =>
            [hasValue(age) ? `${age} ago` : null, hasValue(balance) ? `balance ${balance}` : null]
              .filter(Boolean).join(" · ") || "Yes"
          const brokenLease = String(lead.credit_history || "").toLowerCase().includes("broken")
            ? historyDetail(lead.broken_lease_age, lead.broken_lease_amount)
            : null
          const eviction = lead.credit_history === "Eviction"
            ? historyDetail(lead.eviction_age, lead.eviction_balance)
            : null
          // THE SAME SENTENCE BEAST COMPANION SHOWS. This card composed "Felony (3 years)" while
          // the Companion showed the bare word, and the offense CATEGORY the Smart Form collects
          // appeared on neither. One shared formatter now, one row, no new card.
          const criminal = criminalScreeningLine({
            background: lead.criminal_background,
            charge: lead.criminal_charge,
            felonyAge: lead.felony_age,
            misdemeanorAge: lead.misdemeanor_age,
          })
          const anyPresent =
            hasValue(lead.credit_score) || hasValue(lead.credit_history) ||
            hasValue(brokenLease) || hasValue(eviction) || hasValue(criminal)
          if (!anyPresent) return null
          return (
            <SectionCard title="Credit Screening" collapsible defaultOpen={true} storageKey="credit-screening">
              {hasValue(lead.credit_score) && <Field label="Credit Score" value={lead.credit_score} />}
              {hasValue(lead.credit_history) && <Field label="Credit History" value={lead.credit_history} />}
              {hasValue(brokenLease) && <Field label="Broken Lease" value={brokenLease} />}
              {hasValue(eviction) && <Field label="Eviction" value={eviction} />}
              {hasValue(criminal) && <Field label="Criminal Background" value={criminal} />}
            </SectionCard>
          )
        })()}

        {/* Section: Invoice Details — post-close lease + commission record.
            Only for Closed leads; collapsed by default like the others. */}
        {lead.crm_status === "closed" && (
          <InvoiceDetailsSection lead={lead} onUpdateLead={onUpdateLead} />
        )}

        {/* Section: Messaging Tools — message shortcuts only (not workflow/status
            actions). Contact Lead + List Sent removed (Call/Text live in the
            header; List Sent is a workflow action). The four-FU row is replaced
            by ONE contextual follow-up control. */}
        <SectionCard title="Messaging Tools" collapsible defaultOpen={false} storageKey="quick-actions">
          <div>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => {
                  const name = normalizeName(lead.first_name || "")
                  const message = `Hey ${name}, I found 3 excellent options for you!\n\n${topMatches.slice(0, 3).map((p, i) => {
                    const url = p.website?.startsWith("http") ? p.website : `https://${p.website || ""}`
                    return `${i + 1}. ${p.name}\n${url}`
                  }).join("\n\n")}\n\nWhich one do you like most?`
                  if (lead.phone) window.open(`sms:${lead.phone}?&body=${encodeURIComponent(message)}`, "_self")
                }}
                className="text-xs font-medium px-3 py-2 rounded-lg border bg-[var(--crm-panel)] text-[var(--crm-text-secondary)] border-[var(--crm-border)] hover:bg-[var(--crm-card)] hover:border-[var(--crm-text-muted)] transition-colors"
              >
                Text Top 3
              </button>

              <button
                onClick={() => setShowVoiceScript(true)}
                className="text-xs font-medium px-3 py-2 rounded-lg border bg-[var(--crm-panel)] text-[var(--crm-text-secondary)] border-[var(--crm-border)] hover:bg-[var(--crm-card)] hover:border-[var(--crm-text-muted)] transition-colors"
              >
                AI Voice Script
              </button>
            </div>

            {/* Contextual follow-up control — the single next follow-up step for
                this lead. INERT for now (no template, no send, no completion, no
                follow-up-count write). Phase 3.5 wires the editable template. */}
            {isFollowUpAction(action) && (
              <div className="mt-3">
                <button
                  type="button"
                  onClick={() => {
                    setFuToolNote("Editable follow-up templates are coming soon.")
                    setTimeout(() => setFuToolNote(null), 2500)
                  }}
                  title={`Send ${formatWorkflowActionLabel(action)} (template coming soon)`}
                  className="w-full text-xs font-semibold px-3 py-2 rounded-lg border bg-[var(--crm-panel)] text-[var(--crm-text-secondary)] border-[var(--crm-border)] hover:bg-[var(--crm-card)] hover:border-[var(--crm-text-muted)] transition-colors"
                >
                  Send {formatWorkflowActionLabel(action)}
                </button>
                {fuToolNote && (
                  <p className="mt-1.5 text-[11px] text-[var(--crm-text-muted)]">{fuToolNote}</p>
                )}
              </div>
            )}
          </div>
        </SectionCard>

      </div>
    </div>

    <AiVoiceScriptModal
      open={showVoiceScript}
      onClose={() => setShowVoiceScript(false)}
      lead={lead}
      topMatches={topMatches}
      locatorName={locatorFirstName}
    />

    <ConfirmDialog
      open={showArchiveConfirm}
      title="Archive this lead?"
      message="This lead will be removed from your active CRM but can be restored at any time from Archived Leads."
      confirmLabel="Archive Lead"
      cancelLabel="Cancel"
      onConfirm={handleArchiveLead}
      onCancel={() => setShowArchiveConfirm(false)}
    />

    <AddNextActionModal
      open={showAddAction}
      onClose={() => {
        setShowAddAction(false)
        setEditingAction(null)
      }}
      onCreate={handleCreateAction}
      onUpdate={handleUpdateAction}
      editing={editingAction}
      crmStatus={lead.crm_status}
    />

    <GuestCardModal
      open={showGuestCard}
      onClose={() => setShowGuestCard(false)}
      lead={lead}
      property={guestCardProperty}
      agent={agent ?? {}}
      signature={signature}
      onSent={handleGuestCardSent}
    />

    </>
  )
}
