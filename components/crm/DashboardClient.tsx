"use client"
import { useEffect, useMemo, useRef, useState, useCallback } from "react"
import BeastPropertyExplorer from "@/components/crm/explorer/BeastPropertyExplorer"
import MapPropertyEditor from "@/components/crm/MapPropertyEditor"
import { favoriteMoveBlock, visibleRecommendations } from "@/lib/leads/propertyCollections"
import { useRouter } from "next/navigation"
import Link from "next/link"
import FollowUpRow from "./FollowUpRow"
import LeadBoard from "./LeadBoard"
import LeadPanel from "./LeadPanel"
import LeadInsights from "./LeadInsights"
import LeadFavorites from "./LeadFavorites"
import LeadNotes from "./LeadNotes"
import BestMatches from "./BestMatches"
import SentListsPanel from "./SentListsPanel"
import LeadFormModal from "../LeadFormModal"
import FollowUpTemplatesModal from "./FollowUpTemplatesModal"
import WorkflowActionToast from "./WorkflowActionToast"
import FollowUpCalendarSync from "./FollowUpCalendarSync"
import BeastMilestoneToast from "./BeastMilestoneToast"
import { useBeastMilestones } from "@/lib/beastMilestones/useBeastMilestones"
import { emitWorkflowActionCreated, type WorkflowToastAction } from "@/lib/workflowToast"
import { readAgendaExpanded, writeAgendaExpanded, DEFAULT_AGENDA_EXPANDED, readDemoBannerDismissed, writeDemoBannerDismissed, readCrmWorkspace, writeCrmWorkspace, DEFAULT_CRM_WORKSPACE, type CrmWorkspace } from "@/lib/preferences"
import { exitDemoWorkspace } from "@/lib/demo/exitDemo"
import { isDemoLeadId, getDemoBrief } from "@/lib/demo/demoWorkspace"
import { sortRecommendations } from "@/lib/leads/recommendationOrder"
import { sortFavorites } from "@/lib/leads/favoriteOrder"
import FirstRunChecklist from "./FirstRunChecklist"
import AppHeader from "./AppHeader"
import { CRM_PRIMARY_BUTTON, CRM_SECONDARY_BUTTON } from "@/lib/crmButtonStyles"
import type { GuestCardAgent } from "@/lib/leads/guestCard"
import { buildActiveClientPayload, COMPANION_MSG_SOURCE, type LatestOutreach, type CompanionLocator } from "@/lib/companion/leadToDto"
import { toCompanionProperty, placeUrl, placeIdFromPropertyUrl } from "@/lib/propertyExplorer/types"
import { attachCatalogRatings } from "@/lib/propertyExplorer/catalog"
import { resolveExternalCatalog } from "@/lib/propertyExplorer/resolveExternalCatalog"
import { recordFirstContact } from "@/lib/leads/contactWorkflow"
import { recordPendingOutreach } from "@/lib/leads/pendingOutreach"
import { completeBuildList, startBuildList } from "@/lib/leads/buildListWorkflow"
import { completeSendList } from "@/lib/leads/sendListWorkflow"
import { completeFollowUp } from "@/lib/leads/followUpWorkflow"
import { completeAction, completedPatch } from "@/lib/leads/actionCompletion"
import { completeContactFollowUp } from "@/lib/leads/contactFollowUpWorkflow"
import { isContactFollowUpAction } from "@/lib/leads/workflowActionLabels"
import { crmMayConfirm } from "@/lib/workflow/promptOwnership"
import { completeSetupTour, rescheduleTour, cancelTour, localTourToUtc } from "@/lib/leads/setupTourWorkflow"
import { createManualTask } from "@/lib/leads/createManualTask"
import GuestCardModal from "./GuestCardModal"
import AddPropertyModal from "./AddPropertyModal"
import TourFollowUpModal from "./TourFollowUpModal"
import CheckApplicationModal from "./CheckApplicationModal"
import GetInvoiceDetailsModal from "./GetInvoiceDetailsModal"
import SendInvoiceModal from "./SendInvoiceModal"
import InvoiceDetailsSection from "./InvoiceDetailsSection"
import { autoInvoicePropertyName, formatInvoiceCurrency } from "@/lib/leads/invoiceFields"
import { leaseFollowUpDueAt } from "@/lib/leads/leaseFollowUp"
import { recordTimelineEvent } from "@/lib/leads/timeline"
import { buildHoldUpdate, buildResumeUpdate, buildRescheduleHoldUpdate } from "@/lib/leads/holdWorkflow"
import ConfirmDialog from "./ConfirmDialog"
import { isGuestCardTitle, createGuestCardForProperty } from "@/lib/leads/guestCardWorkflow"
import {
  resolveGuardPropertyId,
  isGuestCardHandled,
} from "@/lib/leads/guestCardGuard"
import { FAVORITE_ORIGIN, isClientFavorite, isApplicationIdentity } from "@/lib/leads/favoriteOrigin"
import { planGuestCardSent } from "@/lib/leads/appliedGuestCard"
import { outstandingFavoriteGuestCards } from "@/lib/leads/guestCardAggregate"
import GuestCardBulkModal, { type BulkGuestCardItem } from "./GuestCardBulkModal"
import GuestCardGuardModal, { type GuestCardGuardView } from "./GuestCardGuardModal"
import { completeTourFollowUp } from "@/lib/leads/tourFollowUpWorkflow"
import { isTourFollowUpRow, tourFollowUpKeyOf, rungAfter, isAwaitingReply, type TourFollowUpKey, type TourFollowUpStatus } from "@/lib/leads/tourFollowUp"

// Which rung a row IS, and whether a further attempt can be scheduled once it
// completes. One resolver for every path that opens the outcome modal (the
// property card, the Companion hand-off, the voice command) so they can never
// disagree about the question asked or whether a date is offered. A row with no
// recognisable key or title is rung 1 — the shape every follow-up had before
// action_key existed.
function tourRungState(row: { action_key?: string | null; title?: string | null } | null | undefined): {
  rung: TourFollowUpKey
  canScheduleNext: boolean
} {
  const rung = tourFollowUpKeyOf({ action_key: row?.action_key ?? null, title: row?.title ?? null }) ?? "tour_follow_up"
  return { rung, canScheduleNext: rungAfter(rung) !== null }
}
import { completeApplicationOutcome } from "@/lib/leads/applicationOutcomeWorkflow"
import { completeConfirmLease } from "@/lib/leads/confirmLeaseWorkflow"
import { DEFAULT_PROJECTION_METHOD, type ProjectionMethod } from "@/lib/leads/commissionEstimate"
import { createWorkflowActionIfNeeded } from "@/lib/workflowEngine"
import type { TourOutcome, ApplicationStatus } from "@bc/companion-shared"
import { supabase } from "@/lib/supabase/client"
import { loadReasonsForLead, saveReasons as saveCanonicalReasons, saveWasherDryer, saveAverageRent } from "@/lib/leads/propertyReasons"
import type { AverageRentInputs } from "@/lib/leads/averageRent"
import type { WasherDryerStatus } from "@/lib/leads/washerDryer"
import { loadQuickMatchCollection } from "@/lib/quickMatch/collection"
import { loadCatalogWasherDryer, type CatalogWasherDryer } from "@/lib/propertyIntel/washerDryerCatalog"
import type { QuickMatchProperty } from "@/lib/quickMatch/types"
import { ensureCommuteReasons } from "@/lib/commute/ensureCommute"
import { getNextFollowUpAction } from "@/lib/workflowEngine"
import { followUpSuccessorDueAt } from "@/lib/workflow/moveDateCadence"
import { autoDueInDays, type WorkHours } from "@/lib/workflow/autoDueDate"
import { DEFAULT_TIMEZONE } from "@/lib/timezone"
import { dialUrl, launchExternalProtocol } from "@/lib/leads/launchCommunication"
import { formatPersonName, greetingName, buildIntroSmsBody, type FollowUpOverrides,
  resolveClientContext, evaluateLocationFit, evaluateBudget, evaluateApproval,
  evaluateAmenities, evaluateSpecials, collectRecommendationReasons } from "@bc/companion-shared"
import { assessLocationFit } from "@/lib/propertyExplorer/locationFit"
import type { ResolvedAgentIdentity } from "@/lib/notifications/agentSignature"
import type { CanonicalFlow } from "@/lib/leads/stageTransition"
import { composeDesiredAreas } from "@/lib/propertyExplorer/multiArea"

// The legacy Lead Panel is HIDDEN in every environment (localhost AND production)
// so the current Workspace is the one visible CRM layout while we finish Beast
// Companion. It is intentionally HIDDEN, NOT deleted: `LeadPanel.tsx` and all of
// its wiring/props (render block, import, pendingEditActionId, workflow) stay
// fully intact so we can later retire it or offer it as an optional view. This
// flag is the single on/off switch — set it back to `true` to show it again.
const SHOW_LEGACY_LEAD_PANEL = false
// Per-tab persistence of Focus Mode (survives refresh; cleared on Exit Focus). Not URL-derived,
// so lead-detail URLs are never forced into Focus.
const FOCUS_KEY = "lb-crm-focus"

// The signed-in locator's contact identity for Schedule Tour autofill (message
// field only — never the client contact fields). Reuses the CRM's already-resolved
// agent identity (ResolvedAgentIdentity), so no extra fetch. Name is split into
// first/last from the resolved display name. Returns null when nothing is known.
function toCompanionLocator(signature: ResolvedAgentIdentity | null, agentName?: string | null): CompanionLocator | null {
  const full = ((signature?.name ?? agentName) ?? "").trim()
  if (!full && !signature) return null
  const parts = full ? full.split(/\s+/) : []
  return {
    firstName: parts.length ? parts[0] : null,
    lastName: parts.length > 1 ? parts.slice(1).join(" ") : null,
    phone: signature?.phone ?? null,
    email: signature?.email ?? null,
    title: signature?.title ?? null,
    brokerage: signature?.brokerage ?? null,
  }
}

export default function DashboardClient({ leads, nextActions, favorites, recommendations = [], outreach = [], tours = [], sentGuestCards = [], demoMode = false, firstName = "", googleConnected = false, agent, signature = null, avgCommission = 1000, projectionMethod = DEFAULT_PROJECTION_METHOD, timeZone = DEFAULT_TIMEZONE, workHours = {}, automatedTextingAuthorized = false, voiceEnabled = false, companionOwner = "", userId = "", serviceAreaSlugs = [], primaryMarket = null, licenseState = null, followUpTemplates = {}, pricingEditorEnabled = false }: { leads: any[]; nextActions: any[]; favorites: any[]; recommendations?: any[]; outreach?: any[]; tours?: any[]; sentGuestCards?: any[]; demoMode?: boolean; firstName?: string; googleConnected?: boolean; agent?: GuestCardAgent; signature?: ResolvedAgentIdentity | null; avgCommission?: number; projectionMethod?: ProjectionMethod; timeZone?: string; /** Locator Working Hours (Profile setting); {} → 9–21 default window. */ workHours?: WorkHours; /** Account-level Automated Texting authorization (private rollout), server-resolved. Gates the per-client control. */ automatedTextingAuthorized?: boolean; /** Beast Voice alpha — true only for a platform admin, resolved server-side. */ voiceEnabled?: boolean; /** Owner-only property pricing pencil on Recommended Properties cards — true only for a platform admin, resolved server-side. Presentation only; the API re-checks. */ pricingEditorEnabled?: boolean;
  /** Opaque "<userId>:<workspaceId>" for the signed-in locator. Beast Companion
   *  binds every stored client record to it so a different account on the same
   *  browser can never see this locator's client. Server-derived. */
  companionOwner?: string;
  /** Signed-in user id — namespaces the one-time demo welcome and first-run
   *  checklist so another account on the same browser never suppresses them. */
  userId?: string;
  /** Workspace markets in SELECTION order — the first is the primary market and
   *  decides Beast Property Explorer's initial viewport. */
  serviceAreaSlugs?: string[];
  /** Saved default market — where the map opens with no client selected. */
  primaryMarket?: string | null;
  /** Canonical licensed state — Property Explorer may not leave it. */
  licenseState?: string | null;
  /** Workspace-level follow-up message TEXT overrides (content only), already
   *  sanitized server-side. Threaded to the CRM intro / Text Top 3 and into the
   *  Companion active-client payload. Never per-lead; never workflow. */
  followUpTemplates?: FollowUpOverrides }) {
  const router = useRouter()
  // MAP PROPERTY EDITOR — which place the right-side panel is pointed at, and a nonce the
  // explorer watches so a save re-reads that one property's catalog row. Null = panel closed.
  const [mapEditorPlaceId, setMapEditorPlaceId] = useState<string | null>(null)
  const [mapEditorRefresh, setMapEditorRefresh] = useState<{ placeId: string; nonce: number } | null>(null)
  const [selectedLeadId, setSelectedLeadId] = useState<string | number | null>(null)
  // The client the SESSION is on — the one Beast Companion is showing. It is a
  // REACTIVE twin of companionLeadIdRef (that ref serves the non-reactive guard in
  // postCompanionActiveClient; the Map has to RENDER from this, and a ref change
  // alone would leave Property Explorer on the previous client's market).
  const [companionLeadId, setCompanionLeadId] = useState<string | number | null>(null)
  // Centered CRM contact modal for a New→Contacted DRAG (the Kanban presentation
  // of the canonical contact flow). Identity captured at drag time is immutable —
  // the modal + write stay bound to this leadId regardless of the active client.
  const [dragContact, setDragContact] = useState<null | {
    leadId: string | number
    name: string
    phone: string | null
    method: "call" | "text" | null
    phase: "choose-method" | "confirm-result"
  }>(null)
  const [bannerVisible, setBannerVisible] = useState(false)
  const [leavingDemo, setLeavingDemo] = useState(false)

  // Show the sample-workspace banner once per user (until Explore/Start Fresh).
  useEffect(() => {
    if (demoMode) setBannerVisible(!readDemoBannerDismissed(userId))
  }, [demoMode, userId])

  function exploreDemo() {
    writeDemoBannerDismissed(true, userId)
    setBannerVisible(false)
  }

  // Turn the demo workspace off and reveal the real (clean) CRM.
  async function startFresh() {
    setLeavingDemo(true)
    await exitDemoWorkspace()
    setBannerVisible(false)
    router.refresh()
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const id = params.get("id")
    if (id) setSelectedLeadId(id)
    // Restore Focus Mode from sessionStorage so a refresh (board OR lead detail) stays in Focus
    // until the user explicitly Exits. Per-tab session only — a fresh tab/visit is normal, and
    // Focus is never inferred from the URL, so lead-detail URLs are not forced into Focus.
    try {
      if (sessionStorage.getItem(FOCUS_KEY) === "1") setFocusMode(true)
    } catch {
      /* storage unavailable — Focus simply won't persist */
    }
  }, [])

  // Testing-only persistence of the Agenda side (no DB). Reads once on mount.
  useEffect(() => {
    try {
      const saved = localStorage.getItem("lb-agenda-side")
      if (saved === "left" || saved === "right") setAgendaSide(saved)
    } catch {
      /* ignore */
    }
  }, [])

  function toggleAgendaSide() {
    setAgendaSide((s) => {
      const next = s === "left" ? "right" : "left"
      try {
        localStorage.setItem("lb-agenda-side", next)
      } catch {
        /* ignore */
      }
      return next
    })
  }

  const [topMatches, setTopMatches] = useState<any[]>([])
  const [localLeads, setLocalLeads] = useState(leads)
  const [localNextActions, setLocalNextActions] = useState(nextActions)
  // Durable "Guest Card Sent" signal per property (completed email_guest_card rows,
  // loaded separately from the open-only queue). Seeded from the server and appended
  // optimistically on completion so the Favorite card flips immediately AND survives
  // a refresh — individual or bulk. Never merged into localNextActions (keeps the
  // open queue/ranking/agenda/Companion DTO untouched).
  const [localSentGuestCards, setLocalSentGuestCards] = useState<any[]>(sentGuestCards)
  // ── Send Recommendations + Sent List History (canonical client-share flow) ──
  // Send Recommendations mirrors the Beast Companion "Send List" workflow: prepare/
  // reuse the immutable snapshot (POST /api/admin/client-shares) and open ONLY the Send
  // modal (no auto-preview tab — Preview in the modal is the sole opener of the
  // /r/<token> page). The sheet offers a 2×2 grid —
  // Text List / Email List / Copy Link / Preview. Text List and Email List launch the
  // client's composer with the link; only AFTER that does the canonical "Did you send
  // {name}'s list?" confirmation appear, and only an affirmative runs the same
  // complete-send-list verb the Companion posts (stamps sent_at AND advances Searching →
  // List Sent + FU1). Copy Link / Preview NEVER touch sent state. Sent History opens the
  // existing SentListsPanel scoped to this lead. Nothing here touches Favorites, schema,
  // snapshot semantics, or the public page.
  const [sendSheet, setSendSheet] = useState<
    | { leadId: number | string; fullName: string; firstName: string; phone: string | null; email: string | null; url: string | null; shareId: string | null; error: string | null }
    | null
  >(null)
  const [sendBusy, setSendBusy] = useState(false)
  const [sendCopied, setSendCopied] = useState(false)
  // Revealed only after Text List / Email List is initiated — the canonical
  // "Did you send {name}'s list?" confirmation. Copy Link / Preview never set it.
  const [sendConfirm, setSendConfirm] = useState(false)
  // A direct stage move that the server rejected or that never reached it. The
  // optimistic card has already been reverted by the board; this tells the locator
  // why, instead of the UI silently disagreeing with the database.
  const [stageError, setStageError] = useState<string | null>(null)
  const [sentHistory, setSentHistory] = useState<{ leadId: number | string; clientName: string } | null>(null)
  const shareClientName = (l: any) =>
    ([l?.preferred_name, [l?.first_name, l?.last_name].filter(Boolean).join(" ")].find((n) => (n ?? "").trim()) as string) || "this client"

  const closeSendSheet = () => {
    setSendSheet(null)
    setSendConfirm(false)
  }

  // The message a client receives — a short intro plus the stable /r/<token> link. Kept
  // minimal and inline (no shared-package/template-editor change); the link is the point.
  function recommendationTextBody(firstName: string, url: string) {
    const hi = firstName ? `Hey ${firstName}, ` : "Hey, "
    // Blank line before the URL so the rich link preview has breathing room and does
    // not visually run into the intro sentence. Link/preview behavior is unchanged.
    return `${hi}here are the rental options I put together for you:\n\n${url}`
  }

  // Record the send through the canonical Companion path (workflow-verb → the existing
  // complete-send-list handler): stamps sent_at on the snapshot AND completes send_list
  // + advances Searching → List Sent + creates FU1. The SAME verb the Companion posts —
  // no parallel send-state mechanism. Closes the sheet; the workflow toast confirms.
  function recordListSent(leadId: number | string, shareId: string | null) {
    window.postMessage(
      { source: COMPANION_MSG_SOURCE, type: "workflow-verb", payload: { leadId, verb: "complete-send-list", shareId: shareId ?? undefined } },
      window.location.origin,
    )
    closeSendSheet()
  }

  async function handleSendRecommendations(lead: any): Promise<string | null> {
    if (!lead?.id) return null
    setSendBusy(true)
    setSendCopied(false)
    setSendConfirm(false)
    const firstName = formatPersonName(lead.first_name || "") || ""
    const fullName = formatPersonName([lead.first_name, lead.last_name].filter(Boolean).join(" ")) || firstName || shareClientName(lead)
    const base = { leadId: lead.id, fullName, firstName, phone: lead.phone ?? null, email: lead.email ?? null }
    try {
      const res = await fetch("/api/admin/client-shares", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leadId: Number(lead.id) }),
      })
      const json: any = await res.json().catch(() => ({}))
      if (res.ok && typeof json?.url === "string" && typeof json?.shareId === "string") {
        // Prepare/reuse the snapshot and open ONLY the Send modal — no auto-preview tab.
        // Preview (in the modal) is the sole action that opens the client /r/<token> page.
        setSendSheet({ ...base, url: json.url, shareId: json.shareId, error: null })
        return json.shareId as string
      }
      setSendSheet({ ...base, url: null, shareId: null, error: "Couldn't prepare the recommendation list. Please try again." })
      return null
    } catch {
      setSendSheet({ ...base, url: null, shareId: null, error: "Something went wrong. Please try again." })
      return null
    } finally {
      setSendBusy(false)
    }
  }

  /**
   * THE one entry point for a drag into a destination a canonical workflow owns.
   *
   * It performs NO stage write and NO workflow logic of its own — it opens the
   * exact confirmation the Next Action button opens, and that existing handler
   * does every write it already does. So dragging and clicking converge on one
   * implementation, and "Not Yet" leaves the lead untouched because nothing has
   * happened yet.
   *
   * The card is never moved optimistically for these, so cancelling needs no
   * revert: the lead simply never left its column.
   */
  async function requestCanonicalTransition(lead: any, destination: string, flow: CanonicalFlow) {
    const openAction = (key: string) =>
      localNextActionsRef.current.find(
        (a: any) => String(a.lead_id) === String(lead.id) && a.action_key === key && !a.completed && a.status !== "canceled",
      ) ?? null

    switch (flow) {
      case "send_list": {
        // Prepare/reuse the snapshot exactly as the Send Recommendations button
        // does, then reveal the SAME "Did you send {name}'s list?" confirmation.
        // If prep failed there is no share to mark sent, so the sheet shows its
        // own error and the confirmation is deliberately not offered.
        const shareId = await handleSendRecommendations(lead)
        if (shareId) setSendConfirm(true)
        return
      }
      case "tour_outcome": {
        // The tour outcome modal owns Done Touring: it captures the outcome, sets
        // Top Pick and creates start_application. A bare stage move left the lead
        // with no Next Action at all, since done_touring has no workflow rule.
        // ANY open rung — the voice command means "record the tour outcome", and the
        // property's open follow-up may be the 2nd or 3rd.
        const action = findOpenTourFollowUp(lead.id) ?? null
        const favId = action?.property_id ?? lead.top_pick_favorite_id ?? null
        const favorite = (localFavoritesRef.current ?? []).find((f: any) => String(f.id) === String(favId)) ?? null
        const tour = (localToursRef.current ?? []).find(
          (t: any) => String(t.lead_id) === String(lead.id) && t.status === "scheduled",
        ) ?? null
        setTourFollowUp({ lead, tour, favorite, actionId: action?.id ?? null, ...tourRungState(action) })
        return
      }
      case "application": {
        // "Did the client submit their application?" → the shared Guest Card guard
        // → Applied. Synthesizes a minimal action when no start_application row
        // exists (a drag can precede it); applyApplicationSubmitted already guards
        // on action.id != null before completing a row.
        const action = openAction("start_application") ?? {
          id: null,
          property_id: lead.top_pick_favorite_id ?? null,
          property_name: null,
        }
        setConfirmApply({ lead, action })
        return
      }
      case "confirm_lease": {
        const action = openAction("confirm_lease") ?? {
          id: null,
          property_id: lead.top_pick_favorite_id ?? null,
          property_name: null,
        }
        setConfirmLease({ lead, action })
        return
      }
      case "build_list": {
        // Contacted → Searching is Build List's START move. Run the canonical one
        // so build_list stays OPEN and send_list is NOT created early — the exact
        // semantics skipWorkflowAction exists to preserve.
        startBuildList({
          lead,
          onOptimistic: (updated: any) =>
            setLocalLeads((prev) => prev.map((l: any) => (String(l.id) === String(lead.id) ? { ...l, ...updated } : l))),
        })
        return
      }
    }
  }

  // Text List — open the SMS composer pre-addressed to the client with the link, then
  // reveal the canonical confirmation. Launching alone NEVER marks the list sent.
  function textList() {
    const s = sendSheet
    if (!s?.url || !s.phone) return
    launchExternalProtocol(dialUrl("text", s.phone, recommendationTextBody(s.firstName, s.url)))
    setSendConfirm(true)
  }

  // Email List — open the email composer with the link, then reveal the confirmation.
  // Launching alone NEVER marks the list sent.
  function emailList() {
    const s = sendSheet
    if (!s?.url || !s.email) return
    const subject = "Your rental recommendations"
    const body = recommendationTextBody(s.firstName, s.url)
    launchExternalProtocol(`mailto:${s.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`)
    setSendConfirm(true)
  }

  async function copySendSheetUrl() {
    const url = sendSheet?.url
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      setSendCopied(true)
      setTimeout(() => setSendCopied(false), 1800)
    } catch {
      /* clipboard blocked — the client link is still reachable via Preview */
    }
  }

  // Latest NON-successful outreach per lead (leadId → {type, method, occurredAt}),
  // the discriminator that turns a still-New lead's Follow Up into "Called — No
  // Answer" / "No Answer" vs "Sent Text" / "Waiting for Reply". Seeded from the
  // server (survives refresh) and updated optimistically on each No Answer / Text
  // Sent so the Companion reflects it immediately. `outreach` is ordered newest-
  // first, so the FIRST row seen per lead is the latest — keep that one.
  const [latestOutreach, setLatestOutreach] = useState<Record<string, LatestOutreach>>(() => {
    const map: Record<string, LatestOutreach> = {}
    for (const e of outreach || []) {
      const key = String(e.lead_id)
      if (map[key]) continue
      map[key] = { type: e.type, method: e.method ?? null, occurredAt: e.occurred_at }
    }
    return map
  })
  const latestOutreachRef = useRef(latestOutreach)
  useEffect(() => { latestOutreachRef.current = latestOutreach }, [latestOutreach])
  const outreachFor = (leadId: string | number): LatestOutreach =>
    latestOutreachRef.current[String(leadId)] ?? null
  const [localFavorites, setLocalFavorites] = useState(favorites)
  // Canonical per-client Recommendations (lead_recommendations), same local-state
  // pattern as localFavorites. Written by the Companion "+ Recommendation" verb
  // (Phase 2C); the CRM has no refetch path, so we advance this optimistically.
  const [localRecommendations, setLocalRecommendations] = useState(recommendations)
  // CANONICAL client-property reasons — one map per selected client, read by BOTH
  // Favorites and Recommendations so the two can never diverge. Keyed by
  // canonical_property_key ('pid:<place id>'), which both collections already store.
  const [reasonsByKey, setReasonsByKey] = useState<Map<string, string[]>>(new Map())
  // The washer/dryer half of the SAME canonical rows, flattened separately rather than widening
  // reasonsByKey — that map is read by two sections and passed to the Companion payload, and a
  // second small map is a far smaller change than a new shape for both.
  const [washerDryerByKey, setWasherDryerByKey] = useState<Map<string, WasherDryerStatus | null>>(new Map())
  // The curated collection's RECORDED screening criteria, by canonical_property_key. Read once
  // for the workspace through lb_quick_match_candidates — the same additive read path the
  // engine uses, granted to `authenticated` and never to `anon`, so this adds no query shape
  // and no second source of truth. Nothing here is written, ranked or matched: the Quick Match
  // chip discloses these five values and nothing else reads the map.
  const [quickMatchCriteriaByKey, setQuickMatchCriteriaByKey] =
    useState<Map<string, QuickMatchProperty>>(new Map())
  // PROPERTY-level washer/dryer for the properties currently on screen, by
  // canonical_property_key. One ID-scoped batch, re-run when the set of recommended
  // properties changes — which is what makes it correct immediately after a Quick Match run
  // adds rows, rather than only after a reload.
  const [catalogWasherDryerByKey, setCatalogWasherDryerByKey] =
    useState<Map<string, CatalogWasherDryer>>(new Map())
  // The average-rent figures from the SAME canonical rows, flattened alongside the others.
  const [averageRentByKey, setAverageRentByKey] = useState<Map<string, AverageRentInputs>>(new Map())
  // AI Client Insights for the active lead, cached per lead id — the ≤4 bullets
  // from ai_client_briefs (real) or getDemoBrief (demo). Read-only; fetched lazily
  // when a client is selected and passed to buildActiveClientPayload so Companion's
  // Location Fit can read the client's current (conversation-derived) context. Never
  // generated here. Keyed by lead id; "" fetch = [] so we don't refetch endlessly.
  const [insightsByLead, setInsightsByLead] = useState<Record<string, string[]>>({})
  // Canonical lead_tours appointments (read-only in the Workspace). Seeded from
  // the server and appended optimistically on "Yes, Scheduled" so the Favorite's
  // "Tour Scheduled" line appears without a manual refresh (same optimistic-state
  // pattern as localFavorites / localNextActions — the CRM has no refetch path).
  const [localTours, setLocalTours] = useState(tours)
  // Send Guest Card composer (reuses GuestCardModal). Opened per scheduled
  // property from the Workspace Favorite or a Companion verb; completing it marks
  // that property's email_guest_card done and lets Tour Follow-Up surface.
  const [guestCard, setGuestCard] = useState<null | { lead: any; property: any; actionId: number | string | null; onSent?: () => void }>(null)
  // Bulk Guest Cards — sequential orchestration over 2+ outstanding genuine-Favorite
  // Guest Cards (independent property-scoped actions, one composer at a time).
  const [guestCardBulk, setGuestCardBulk] = useState<null | { lead: any; items: BulkGuestCardItem[] }>(null)
  // Tour Follow-Up outcome modal ("How did the tour go?"). Scoped to ONE
  // tour/property; completing it records the outcome + drives the next canonical
  // action. Opened from the Workspace Favorite or the Companion verb.
  // fromConfirmedSend: this open came from the Companion's "Yes, Sent", so the
  // modal pre-selects Waiting for Reply. Every other open (Workspace card, Beast
  // Voice, the open-tour-follow-up verb) leaves it unselected.
  const [tourFollowUp, setTourFollowUp] = useState<null | { lead: any; tour: any; favorite: any; actionId: number | string | null; rung: TourFollowUpKey; canScheduleNext: boolean; fromConfirmedSend?: boolean }>(null)
  // "Apply" (start_application) confirmation — advancing to 'applied' only on the
  // agent's explicit confirmation that the client submitted the application.
  const [confirmApply, setConfirmApply] = useState<null | { lead: any; action: any }>(null)
  // Check Application outcome modal ("What's the application status?"). Scoped to
  // the Top Pick's open check_application; completing it records the durable
  // application_status + drives the next canonical action. Opened from the
  // Workspace Favorite or the Companion verb.
  const [checkApplication, setCheckApplication] = useState<null | { lead: any; action: any; property: any }>(null)
  // Confirm Lease confirmation ("Did the client sign their lease for {Property}?").
  // 'closed' is reached ONLY on the agent's explicit "Yes, Lease Signed" — approval
  // alone never marks Closed. Scoped to the Top Pick's open confirm_lease.
  const [confirmLease, setConfirmLease] = useState<null | { lead: any; action: any }>(null)

  // ── Property-specific Guest Card guard (shared by manual drag + Beast Voice) ──
  // Runs before a lead advances to Applied/Closed; protects the commission by
  // ensuring the guest card was handled for the applied/leased property. The
  // pending state carries the target stage, the resolved property, and the
  // `proceed` callback that continues the original move once handled/confirmed.
  const [guestCardGuard, setGuestCardGuard] = useState<
    | null
    | {
        lead: any
        targetStage: "applied" | "closed"
        // The applied/leased property when it was resolved from EXISTING recorded
        // state (a lead_favorites id) — the "known property" path. null while Step 1
        // is open or when the property is a provisional Step-1 selection (see pending).
        favId: number | string | null
        // A provisional Step-1 selection, held in memory only. NOTHING is written for
        // it (no favorite row, no Top Pick, no guest-card record) until the workflow
        // completes, so "Change property" can never leave an accidental selection as
        // recorded state. Resolved into a real favorite id at completion (finalize).
        pending?:
          | { kind: "favorite"; favId: number | string; name: string }
          | { kind: "property"; propertyUrl: string; name: string; address?: string | null }
        proceed: () => void
        view: GuestCardGuardView
      }
  >(null)
  // Add Property sub-modal opened from the guard's Step 1 (reuses the existing
  // AddPropertyModal form); its onSaved persists a favorite and resumes the guard.
  const [guardAddProperty, setGuardAddProperty] = useState<null | { seed: string }>(null)
  // Session record of guest cards the agent confirmed externally this session, as
  // `${leadId}:${propertyId}` — so a confirmed property doesn't re-prompt within
  // the session (the truthful persistent record is the guest_card timeline event).
  const confirmedGuestCardsRef = useRef<Set<string>>(new Set())
  // Get Invoice Details intake modal (compact batch form). Opened from the Closed
  // lead's Top Pick Favorite or the Companion verb; Save persists the canonical
  // invoice_* fields and completes the get_invoice_details action.
  const [getInvoice, setGetInvoice] = useState<null | { lead: any; action: any; property: any }>(null)
  // Send Invoice composer + "Did you send the invoice?" confirmation. Opening the
  // email never marks it sent — only the explicit Yes completes send_invoice and
  // sets the durable Invoice Sent state (leads.invoice_submitted).
  const [sendInvoice, setSendInvoice] = useState<null | { lead: any; action: any; property: any }>(null)
  const [confirmInvoiceSent, setConfirmInvoiceSent] = useState<null | { lead: any; action: any }>(null)
  // "Did you receive the commission payment?" confirmation — the terminal closing
  // milestone. Yes sets the durable invoice_commission_paid; Not Yet keeps it open.
  const [confirmPayment, setConfirmPayment] = useState<null | { lead: any; action: any }>(null)
  // "Send Rebate" confirmation (Cash Rebate only) — completing send_rebate is the
  // durable Rebate Sent state (no leads.* flag). Not a payment, just a workflow log.
  const [confirmRebate, setConfirmRebate] = useState<null | { lead: any; action: any }>(null)
  const [showLeadModal, setShowLeadModal] = useState(false)
  // The lead currently open in Edit Client mode (Companion hamburger → "edit-client"
  // verb). Non-null opens the shared LeadFormModal in edit mode, pre-populated. The
  // save UPDATEs by lead.id (never a new row), so the lead ID is preserved.
  const [editLead, setEditLead] = useState<any>(null)
  // Follow-up template editor (Companion hamburger → "edit-templates" verb). Live
  // copy of the workspace overrides so a save applies to sends immediately.
  const [editTemplatesOpen, setEditTemplatesOpen] = useState(false)
  const [localFollowUpTemplates, setLocalFollowUpTemplates] = useState<FollowUpOverrides>(followUpTemplates)
  const [followUpsOpen, setFollowUpsOpen] = useState(DEFAULT_AGENDA_EXPANDED)
  const [pendingEditActionId, setPendingEditActionId] = useState<number | null>(null)

  // Agenda orientation — DEFAULT "left" (approved layout) or ALTERNATE "right",
  // a pure mirror so the CRM complements the user's chosen Chrome Companion side.
  // Testing-only for now: local state + localStorage (key below), NO DB/schema.
  // Defaults to "left", so production/first-load is unchanged.
  const [agendaSide, setAgendaSide] = useState<"left" | "right">("left")
  // Board vs Beast Property Explorer. Purely which workspace fills the centre —
  // Agenda, Companion and Focus are untouched by it.
  const [workspace, setWorkspace] = useState<CrmWorkspace>(DEFAULT_CRM_WORKSPACE)

  // Restore the last primary view AFTER mount, never in the useState
  // initializer: localStorage does not exist during SSR, so reading it there
  // would render Board on the server and Map on the client and trip a hydration
  // mismatch. Same approach LeadBoard already uses for Kanban density.
  useEffect(() => {
    setWorkspace(readCrmWorkspace())
  }, [])

  // Persist on change. Only the view NAME — nothing transient rides along.
  const selectWorkspace = useCallback((next: CrmWorkspace) => {
    setWorkspace(next)
    writeCrmWorkspace(next)
  }, [])

  // Main-view ↔ Companion tab sync. The main CRM view and the Companion's
  // top-level tab track each other so the agent never sees duplicate property
  // info: Map is a property-research context (Current Property / Recommendations
  // / Beast Suggestions live in the Companion's Properties tab), while the
  // Board/Workspace already shows Recommended/Favorite Properties itself, so the
  // Companion is most useful on Client there.
  //   • board → map   → post "map"       → Companion defaults to Properties
  //   • map   → board → post "workspace" → Companion defaults to Client
  //
  // Fires ONLY on an actual transition. A ref (not the effect's dependency list
  // alone) holds the previous workspace, so the frequent re-renders this component
  // does — search keystrokes, marker updates, pin hover, pin click, lead
  // mutations — cannot re-post while the workspace itself is unchanged. Each post
  // is a CONTEXTUAL DEFAULT the agent can override: the panel switches once per
  // transition and never fights a manual tab change made afterward.
  const prevWorkspaceRef = useRef(workspace)
  useEffect(() => {
    const prev = prevWorkspaceRef.current
    prevWorkspaceRef.current = workspace
    if (prev === workspace) return
    const mode = prev === "board" && workspace === "map" ? "map"
      : prev === "map" && workspace === "board" ? "workspace"
      : null
    if (!mode) return
    window.postMessage(
      { source: COMPANION_MSG_SOURCE, type: "workspace-mode", mode },
      window.location.origin,
    )
  }, [workspace])

  // Beast Milestones — watches the live board for newly-earned achievements
  // (First Lease, monthly commission thresholds) and fires a celebration.
  // Silent on mount for anything already earned, so only fresh crossings pop.
  useBeastMilestones(localLeads, avgCommission, demoMode)

  // Workflow Engine — a drag-triggered stage change created this action;
  // mirror it into local state and show the toast the same way
  // LeadPanel's own trigger points (First Text, FU chain completion) do.
  function handleWorkflowAction(action: WorkflowToastAction) {
    setLocalNextActions((prev) => [...prev, action])
    emitWorkflowActionCreated(action)
  }

  useEffect(() => {
    setFollowUpsOpen(readAgendaExpanded())
  }, [])

  function toggleFollowUps() {
    setFollowUpsOpen((prev) => {
      const next = !prev
      writeAgendaExpanded(next)
      return next
    })
  }

  const selectedLead = localLeads.find(
    (l) => String(l.id) === String(selectedLeadId)
  )

  // The client the MAP resolves its market from.
  //
  // Not `selectedLead`. closeWorkspace() sets selectedLeadId to null to return to
  // the board, but the CRM deliberately never posts a "clear" — so Companion goes
  // on showing that client. Reading the CRM selection here meant the Map asked a
  // different question than the panel next to it: select an Austin client, close
  // the workspace, switch to Map, and the selection was already gone, so the map
  // fell through to the agent's Primary Market and opened the wrong city while
  // Companion still displayed the Austin client.
  //
  // companionLeadId is the same value the active-client broadcast last sent, so
  // the two surfaces now agree by construction. Demo and real leads both live in
  // localLeads and are looked up identically — there is no demo-specific path.
  const sessionClientLead =
    selectedLead ??
    localLeads.find((l: any) => String(l.id) === String(companionLeadId)) ??
    null

  // ── AI Client Insights fetch for the active lead (read-only, Location Fit) ──
  // On selection, load the lead's ai_client_briefs.insights ONCE (demo clients use
  // the in-memory getDemoBrief; real leads query the brief row). Cached by lead id
  // in insightsByLead; a lead with no brief caches [] so we never refetch it. This
  // reuses the EXISTING batch-generated insights — it never triggers generation.
  const insightsByLeadRef = useRef(insightsByLead)
  useEffect(() => { insightsByLeadRef.current = insightsByLead }, [insightsByLead])
  const insightsFor = (leadId: string | number): string[] =>
    insightsByLeadRef.current[String(leadId)] ?? []
  useEffect(() => {
    if (!selectedLead) return
    const id = String(selectedLead.id)
    if (id in insightsByLeadRef.current) return // already fetched (or known-empty)
    let cancelled = false
    const commit = (list: string[]) => {
      if (cancelled) return
      setInsightsByLead((prev) => (id in prev ? prev : { ...prev, [id]: list }))
    }
    if (isDemoLeadId(selectedLead.id)) {
      const brief = getDemoBrief(selectedLead.id)
      commit(Array.isArray(brief?.insights) ? brief!.insights : [])
      return
    }
    supabase
      .from("ai_client_briefs")
      .select("insights")
      .eq("lead_id", selectedLead.id)
      .maybeSingle()
      .then(
        ({ data }) => commit(Array.isArray(data?.insights) ? (data!.insights as string[]) : []),
        () => commit([]), // brief fetch is best-effort; absence just means no insights
      )
    return () => { cancelled = true }
  }, [selectedLead])

  // ── Beast Companion: active-client broadcast (Phase 2, read-only) ──────────
  // When a client is selected (Kanban/Agenda → workspace), push a read-only DTO
  // to the Companion through the local content-script bridge (window.postMessage
  // → content script → chrome.storage.local). Re-posts when the selected lead's
  // data or its next-actions change, so Companion stays in sync. It NEVER posts a
  // clear: closing the workspace (X) leaves selectedLead undefined, so the last
  // active client persists in Companion — matching the required lifecycle.
  useEffect(() => {
    if (!selectedLead) return
    if (typeof window === "undefined") return
    try {
      const payload = buildActiveClientPayload(selectedLead, localNextActions, agent?.name, outreachFor(selectedLead.id), timeZone, localFavorites, localTours, localRecommendations, insightsFor(selectedLead.id), companionOwner, signature?.photoUrl ?? null, localFollowUpTemplates, toCompanionLocator(signature, agent?.name), { authorized: automatedTextingAuthorized, enrolled: !!(selectedLead as any).followup_opt_in })
      companionLeadIdRef.current = selectedLead.id // this lead is now what Companion shows
      setCompanionLeadId(selectedLead.id) // …and the Map resolves its market from it
      window.postMessage(
        { source: COMPANION_MSG_SOURCE, type: "active-client", payload },
        window.location.origin
      )
    } catch {
      /* bridge is best-effort; never block the CRM on a Companion push */
    }
  }, [selectedLead, localNextActions, agent?.name, latestOutreach, localFavorites, localTours, localRecommendations, insightsByLead, localFollowUpTemplates])

  // ── Beast Companion → CRM workflow verbs (Phase 3, Slice A: Contact) ────────
  // Refs so the once-registered verb listener always sees current CRM state
  // without re-subscribing on every keystroke of state change.
  const localLeadsRef = useRef(localLeads)
  const localNextActionsRef = useRef(localNextActions)
  // Reload the canonical reasons on client switch. Cheap (one indexed query per
  // client) and it keeps Favorites/Recommendations in step after any move.
  // The place ids currently on screen for this client, as a stable string so the effect below
  // re-runs when the SET changes — after a Quick Match run adds rows, after a ✕, after a move
  // to Favorites — and not merely when the array identity does.
  const recommendedPlaceIds = useMemo(() => {
    const rows = visibleRecommendations(localRecommendations, localFavorites, selectedLead?.id)
    const ids = rows
      .map((r: any) => placeIdFromPropertyUrl(r?.property_url))
      .filter((v: string | null): v is string => !!v)
    return [...new Set(ids)].sort()
  }, [localRecommendations, localFavorites, selectedLead?.id])

  // ONE ID-scoped batch for those properties, through the washer/dryer lookup. Read-only, and
  // a failure (including the function not existing yet) leaves the map empty, which renders no
  // line rather than breaking the card.
  useEffect(() => {
    let active = true
    if (recommendedPlaceIds.length === 0) { setCatalogWasherDryerByKey(new Map()); return }
    void (async () => {
      const byPlace = await loadCatalogWasherDryer(supabase, recommendedPlaceIds)
      if (!active) return
      setCatalogWasherDryerByKey(new Map([...byPlace].map(([pid, v]) => [`pid:${pid}`, v])))
    })()
    return () => { active = false }
  }, [recommendedPlaceIds.join(",")])

  // ONE load for the whole workspace, not per client: the criteria belong to the PROPERTY, so
  // they do not change when the selected client does. A failure leaves the map empty, which the
  // card reads as "nothing known" — the chip then offers no disclosure rather than printing
  // five Unknowns, because silence and "we asked and nobody said" are different facts.
  useEffect(() => {
    let active = true
    void (async () => {
      const { properties } = await loadQuickMatchCollection(supabase)
      if (!active) return
      setQuickMatchCriteriaByKey(new Map(properties.map((p) => [`pid:${p.placeId}`, p])))
    })()
    return () => { active = false }
  }, [])

  useEffect(() => {
    let active = true
    const id = selectedLeadId
    if (id == null || isDemoLeadId(id)) { setReasonsByKey(new Map()); setWasherDryerByKey(new Map()); setAverageRentByKey(new Map()); return }
    void (async () => {
      const map = await loadReasonsForLead(id)
      if (!active) return
      const flat = new Map<string, string[]>()
      const wd = new Map<string, WasherDryerStatus | null>()
      const ar = new Map<string, AverageRentInputs>()
      for (const row of map.values()) {
        flat.set(String(row.canonical_property_key), row.reasons)
        wd.set(String(row.canonical_property_key), row.washer_dryer_status ?? null)
        ar.set(String(row.canonical_property_key), {
          quotedRent: row.avg_rent_quoted_rent,
          concessionWeeks: row.avg_rent_concession_weeks,
          concessionMonths: row.avg_rent_concession_months,
          leaseMonths: row.avg_rent_lease_months,
          show: row.avg_rent_show,
        })
      }
      setReasonsByKey(flat)
      setWasherDryerByKey(wd)
      setAverageRentByKey(ar)
      // Then fill any missing/stale drive times. Runs AFTER the map is on screen so
      // the reasons the client already has never wait on Google, and returns
      // immediately without calling Google at all when the client has no
      // destination or every pair is already cached against the current one.
      mergeCommuteRows(id, active)
      // And run Quick Match, ONCE, for a client whose credit, rental history or criminal
      // background makes ordinary approval uncertain. Runs after the map is on screen for the
      // same reason: nothing the client already has waits on it.
      // …then, only if it wrote rows, ask the commute pass again. The two run in this order on
      // every open, so the first pass above could not have seen the pairs the draft was about to
      // create. Without this an anchored client's slot one stays the generated area line until
      // some later event, and the real drive time waits a visit for no reason.
      void runQuickMatchDraft(id, active).then((wrote) => {
        if (wrote && active) mergeCommuteRows(id, active)
      })
    })()
    return () => { active = false }
  }, [selectedLeadId])

  /**
   * QUICK MATCH — draft up to six curated properties into THIS client's Recommended Properties.
   *
   * Fires on opening a client, and the route decides whether anything happens:
   *   • a client with no credit, rental-history or criminal-background signal is not eligible,
   *     and nothing is written or stamped — so if their situation is recorded later, this runs
   *     then;
   *   • a client already stamped with `quick_match_at` is skipped outright. THAT IS WHAT STOPS A
   *     PROPERTY THE AGENT DELIBERATELY REMOVED FROM COMING BACK the next time they open the
   *     client. After the first pass, only an explicit refresh re-drafts;
   *   • before the prepared migrations are applied the route answers `readPathMissing` /
   *     `writePathMissing` and writes nothing, so this is inert on today's database rather than
   *     an error in the console.
   *
   * It never deletes a row the agent picked or kept — the scope is enforced server-side in
   * lib/quickMatch/persist.ts — and it sends nothing to anybody. On a successful insert this
   * re-reads the client's rows through the SAME loader the page uses, so the new cards appear
   * with their rating, website and specials already resolved instead of after a reload.
   */
  const runQuickMatchDraft = useCallback(async (leadId: number | string, active = true): Promise<boolean> => {
    if (isDemoLeadId(leadId)) return false
    let body: {
      inserted?: number
      highlights?: { canonical_property_key: string; reasons: string[] }[]
    } | null = null
    try {
      const res = await fetch(`/api/admin/quick-match/${leadId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "initial" }),
      })
      if (!res.ok) return false
      body = await res.json()
    } catch {
      // Offline, or the route is not deployed. Quick Match is additive; the section is correct
      // without it, so a failure here is silent rather than a broken workspace.
      return false
    }
    if (!active || !body || !body.inserted) return false
    // "Why I chose this for you" for the pairs the draft just created, merged exactly as
    // mergeCommuteRows merges a drive time — so the lines are on screen with no refetch.
    const written = body.highlights ?? []
    if (written.length > 0) {
      setReasonsByKey((prev) => {
        const next = new Map(prev)
        for (const h of written) next.set(String(h.canonical_property_key), h.reasons ?? [])
        return next
      })
    }
    const { data, error } = await supabase
      .from("lead_recommendations")
      .select("*")
      .eq("lead_id", leadId)
      .order("sort_order", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
    // Rows WERE inserted server-side even when this local refetch fails, so the commute pass
    // still has new pairs to cover — hence true on both of these paths, not just the happy one.
    if (error || !data || !active) return true
    const enriched = await attachCatalogRatings(data, supabase)
    if (!active) return true
    // Replace THIS client's rows only. Every other client's rows in the shared array are left
    // exactly as they were.
    const others = localRecommendationsRef.current.filter(
      (r: any) => String(r.lead_id) !== String(leadId),
    )
    const next = [...others, ...enriched]
    localRecommendationsRef.current = next
    setLocalRecommendations(next)
    return true
  }, [])

  /**
   * BACKFILL HIGHLIGHTS — the missing "Why I chose this for you" lines on Quick Match rows this
   * client ALREADY HAS.
   *
   * For clients whose draft ran before the highlights shipped. It is NOT the refresh path: it
   * sends `mode: "backfill"`, which returns from the route before persistQuickMatch is reached,
   * so no recommendation is deleted, added or re-ranked and `quick_match_at` is not re-stamped.
   *
   * Which is why this merges the returned lines and DOES NOT refetch lead_recommendations the way
   * runQuickMatchDraft does: there is nothing new to read. The cards keep their ids, their order
   * and their arrangement because the rows themselves were never written.
   *
   * Scoped server-side to `origin = 'quick_match'`, so a property the locator picked themselves
   * is never given generated wording.
   */
  const handleBackfillHighlights = useCallback(async (leadId: number | string) => {
    if (isDemoLeadId(leadId)) return null
    try {
      const res = await fetch(`/api/admin/quick-match/${leadId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "backfill" }),
      })
      if (!res.ok) return null
      const body = await res.json() as {
        highlights?: { canonical_property_key: string; reasons: string[] }[]
        corrected?: { canonical_property_key: string; reasons: string[]; after: string | null }[]
        considered?: number
        skipped?: { canonical_property_key: string; reason: string }[]
      }
      const written = body.highlights ?? []
      // Rows whose EXISTING location line was rewritten or removed. Merged from the same
      // response for the same reason the written ones are: the section shows the new wording
      // without a refetch, and still without touching localRecommendations — no row moved.
      const corrected = body.corrected ?? []
      if (written.length > 0 || corrected.length > 0) {
        setReasonsByKey((prev) => {
          const next = new Map(prev)
          for (const h of written) next.set(String(h.canonical_property_key), h.reasons ?? [])
          for (const c of corrected) next.set(String(c.canonical_property_key), c.reasons ?? [])
          return next
        })
      }
      return {
        written: written.length,
        corrected: corrected.filter((c) => c.after !== null).length,
        // A removed line is reported apart from a replaced one: the slot is now the locator's
        // to fill, and that is a different thing to tell them.
        cleared: corrected.filter((c) => c.after === null).length,
        considered: body.considered ?? 0,
        skipped: body.skipped ?? [],
      }
    } catch {
      // Offline, or the route is not deployed. The section is correct without the highlights,
      // so this reports nothing rather than breaking the workspace.
      return null
    }
  }, [])

  // Shared by the three EVENTS that can leave a drive time missing or stale: opening
  // a client, saving their Commute / Destination, and adding a property to either
  // collection. Merging the returned rows means the new "12 min to Fort Sam" appears
  // without a refetch or a reload.
  const mergeCommuteRows = useCallback(async (leadId: number | string, active = true) => {
    const rows = await ensureCommuteReasons(leadId)
    if (!active || rows.length === 0) return
    setReasonsByKey((prev) => {
      const next = new Map(prev)
      for (const r of rows) next.set(String(r.canonical_property_key), r.reasons ?? [])
      return next
    })
  }, [])

  // ONE save path for both sections. Keyed by the PAIR, so an edit made in Favorites
  // is the same row Recommendations shows, and neither is destroyed by a move.
  const handleSaveReasons = async (canonicalPropertyKey: string, next: string[]) => {
    if (!selectedLeadId) return false
    const okSaved = await saveCanonicalReasons(selectedLeadId, canonicalPropertyKey, next)
    if (!okSaved) return false
    setReasonsByKey((prev) => new Map(prev).set(String(canonicalPropertyKey), next))
    return true
  }

  /**
   * Persist the client-facing washer/dryer status for ONE client-property pair.
   *
   * The SAME canonical row the reasons live on, written through its own column, so saving one
   * never disturbs the other or the commute cache. Nothing is inferred from Property
   * Intelligence: a status reaches a client's card only because the locator chose it here.
   * Changing it sends nothing — it only means the next list generated freezes the new value.
   */
  const handleSaveWasherDryer = async (canonicalPropertyKey: string, next: WasherDryerStatus | null) => {
    if (!selectedLeadId) return false
    if (isDemoLeadId(selectedLeadId)) {
      setWasherDryerByKey((prev) => new Map(prev).set(String(canonicalPropertyKey), next))
      return true
    }
    const okSaved = await saveWasherDryer(selectedLeadId, canonicalPropertyKey, next)
    if (!okSaved) return false
    setWasherDryerByKey((prev) => new Map(prev).set(String(canonicalPropertyKey), next))
    // saveWasherDryer also promotes a confirmed status to the PROPERTY record, so the map's
    // Edit Property panel shows it. Mirror that locally, or the card beside this one would go
    // on reading the pre-save property value until the next load. A cleared status promotes
    // nothing — taking a pill off one client's card says nothing about the building — so the
    // property value is left exactly as it was.
    if (next) {
      setCatalogWasherDryerByKey((prev) => {
        const key = String(canonicalPropertyKey)
        const cur = prev.get(key)
        if (!cur && !key.startsWith("pid:")) return prev
        return new Map(prev).set(key, {
          status: next,
          included: cur?.included ?? null,
          connections: cur?.connections ?? null,
        })
      })
    }
    return true
  }

  /**
   * THE AGENT'S "My Top Pick for You" — set, move, or clear it for the selected client.
   *
   * ONE VALUE ON THE LEAD, so "at most one per client" is structural rather than a rule this
   * function has to enforce: moving the pick is a single update, and nothing has to be cleared
   * off the previous row first. `null` clears it.
   *
   * IT NEVER TOUCHES leads.top_pick_favorite_id. That column is the CLIENT'S own Top Pick,
   * owned by the Tour Follow-Up and application workflows, and a client who favorites something
   * the agent did not pick must keep that choice intact. Two columns, two owners, no derivation
   * between them — the only thing they share is the word "pick".
   *
   * Nothing else moves either: no recommendation is created, removed or reordered, and no
   * favorite is written.
   */
  const handleSetAgentTopPick = async (recommendationId: number | string | null) => {
    if (!selectedLeadId) return false
    // IT MUST BE THIS CLIENT'S OWN RECOMMENDATION. The id comes from a card rendered for the
    // selected lead, so in practice it always is — but the column's foreign key only promises
    // the row EXISTS, not that it belongs here, and a lead pointing at another lead's
    // recommendation would be nonsense stored permanently. Clearing (null) is always allowed.
    //
    // This is a correctness guard, not the authorization boundary: that is RLS on `leads`,
    // which decides whether this agent may write this row at all, exactly as it does for the
    // other lead-column writes on this page. The database trigger
    // leads_agent_top_pick_belongs_to_lead enforces the same invariant server-side.
    if (recommendationId !== null) {
      const ownsIt = localRecommendationsRef.current.some(
        (r: any) => String(r.id) === String(recommendationId) && String(r.lead_id) === String(selectedLeadId),
      )
      if (!ownsIt) {
        console.error("[agent-top-pick] refusing: recommendation does not belong to this lead")
        return false
      }
    }
    const updates = { agent_top_pick_recommendation_id: recommendationId === null ? null : Number(recommendationId) }
    // Optimistic, then persisted — the same shape every other lead-column write here uses, so a
    // star responds immediately and survives the refresh because the row itself changed.
    const previous = (selectedLead as any)?.agent_top_pick_recommendation_id ?? null
    setLocalLeads((prev) => prev.map((l: any) => (String(l.id) === String(selectedLeadId) ? { ...l, ...updates } : l)))
    if (isDemoLeadId(selectedLeadId)) return true
    const { error } = await supabase.from("leads").update(updates).eq("id", selectedLeadId)
    if (error) {
      console.error("[agent-top-pick] save failed:", error.message)
      // Put the previous value back rather than leaving a star the database does not agree with.
      setLocalLeads((prev) => prev.map((l: any) => (String(l.id) === String(selectedLeadId)
        ? { ...l, agent_top_pick_recommendation_id: previous }
        : l)))
      return false
    }
    return true
  }

  /**
   * Persist the four CONFIRMED average-rent figures and the display decision for ONE pair.
   *
   * Its own columns on the row the reasons already live on, so it cannot disturb them, the
   * washer/dryer status or the commute cache. It writes no catalog price: the quoted rent
   * describes one unit for one client and must never stand in for the property's general
   * starting rent. Saving creates and sends nothing — it only means the next list generated
   * freezes these figures.
   */
  const handleSaveAverageRent = async (canonicalPropertyKey: string, next: AverageRentInputs) => {
    if (!selectedLeadId) return false
    if (isDemoLeadId(selectedLeadId)) {
      setAverageRentByKey((prev) => new Map(prev).set(String(canonicalPropertyKey), next))
      return true
    }
    const okSaved = await saveAverageRent(selectedLeadId, canonicalPropertyKey, next)
    if (!okSaved) return false
    setAverageRentByKey((prev) => new Map(prev).set(String(canonicalPropertyKey), next))
    return true
  }

  /**
   * Persist the locator's arrangement of Recommended Properties.
   *
   * Writes ONE column — lead_recommendations.sort_order — and nothing else. Not reasons, not
   * pricing, not commission, not favorites, not a workflow action, and no share: arranging a
   * list is not sending one, so no link is generated and no existing snapshot is touched. An
   * already-frozen snapshot keeps its own sort_order for ever; the new order reaches a client
   * only when the locator next sends a list.
   *
   * Every visible row is given an explicit 1..N rather than only the one that moved, so a list
   * is either wholly arranged or wholly unarranged — never a mix whose order depends on which
   * rows happen to still be NULL.
   *
   * The local array is reordered FIRST so the card lands where it was dropped with no wait, then
   * the writes go out. A failed write is reported and the server order wins on the next load;
   * nothing is left half-applied, because sort_order is the only thing being written.
   */
  // FAVORITES REORDER — the same shape as recommendations below, against lead_favorites.
  //
  // Deliberately a separate handler and a separate column: the two lists are independent, and a
  // property can sit first in Favorites while sitting fourth in Recommended. Sharing a position
  // between them would couple two orders that mean different things.
  //
  // THE TOP PICK IS NOT TOUCHED. It is leads.top_pick_favorite_id — a pointer to one favorite,
  // not a position — so this writes sort_order and nothing else. Dragging the Top Pick to the
  // bottom leaves it the Top Pick, which is the intended behaviour.
  const handleReorderFavorites = async (orderedIds: (number | string)[]) => {
    const leadId = selectedLeadIdRef.current
    if (!leadId || orderedIds.length === 0) return
    const positions = new Map(orderedIds.map((id, i) => [String(id), i + 1]))
    // Optimistic: stamp the new positions on the rows this lead owns, leaving every other lead's
    // rows untouched, and re-sort by the SAME canonical rule the loader uses.
    setLocalFavorites((prev: any[]) =>
      sortFavorites(
        (prev || []).map((f: any) =>
          positions.has(String(f.id)) ? { ...f, sort_order: positions.get(String(f.id)) } : f,
        ),
      ),
    )
    if (isDemoLeadId(leadId)) return // demo workspace: local only, never a DB write
    const results = await Promise.all(
      [...positions.entries()].map(([id, sort_order]) =>
        supabase.from("lead_favorites").update({ sort_order }).eq("id", id),
      ),
    )
    const failed = results.find((r) => r.error)
    if (failed?.error) console.error("[favorites] reorder failed:", failed.error.message)
  }

  const handleReorderRecommendations = async (orderedIds: (number | string)[]) => {
    const leadId = selectedLeadIdRef.current
    if (!leadId || orderedIds.length === 0) return
    const positions = new Map(orderedIds.map((id, i) => [String(id), i + 1]))
    // Optimistic: stamp the new positions on the rows this lead owns, leaving every other
    // lead's rows untouched, and re-sort by the SAME canonical rule the loader uses.
    setLocalRecommendations((prev: any[]) =>
      sortRecommendations(
        (prev || []).map((r: any) =>
          positions.has(String(r.id)) ? { ...r, sort_order: positions.get(String(r.id)) } : r,
        ),
      ),
    )
    if (isDemoLeadId(leadId)) return // demo workspace: local only, never a DB write
    const results = await Promise.all(
      [...positions.entries()].map(([id, sort_order]) =>
        supabase.from("lead_recommendations").update({ sort_order }).eq("id", id),
      ),
    )
    const failed = results.find((r) => r.error)
    if (failed?.error) console.error("[recommendations] reorder failed:", failed.error.message)
  }

  const localRecommendationsRef = useRef(localRecommendations)
  useEffect(() => { localRecommendationsRef.current = localRecommendations }, [localRecommendations])
  const localFavoritesRef = useRef(localFavorites)
  const localToursRef = useRef(localTours)
  const selectedLeadIdRef = useRef(selectedLeadId)
  useEffect(() => { localLeadsRef.current = localLeads }, [localLeads])
  useEffect(() => { localNextActionsRef.current = localNextActions }, [localNextActions])
  useEffect(() => { localFavoritesRef.current = localFavorites }, [localFavorites])
  useEffect(() => { localToursRef.current = localTours }, [localTours])
  useEffect(() => { selectedLeadIdRef.current = selectedLeadId }, [selectedLeadId])

  // The lead Beast Companion is CURRENTLY SHOWING — distinct from selectedLeadId.
  // closeWorkspace() clears the selection (setSelectedLeadId(null)) to return to
  // the Kanban board, but the Companion keeps showing the last client (the CRM
  // never posts a clear). So a post-write refresh must target the SHOWN lead, not
  // the (now-null) selection — otherwise No Answer / Text Sent update local state
  // but never re-broadcast until the card is re-selected. Updated on every
  // broadcast below; set directly when a pending outreach acts on a lead.
  const companionLeadIdRef = useRef<string | number | null>(null)

  // Push an active-client payload for a SPECIFIC lead (used right after a
  // Companion verb runs, so the panel reflects the new stage / Next Action /
  // Last Action immediately, independent of the selectedLead broadcast above).
  //
  // GUARD: only refresh the client the panel is CURRENTLY SHOWING (companionLeadIdRef,
  // NOT the CRM selection — the two diverge when the workspace is closed but the
  // Companion still shows the last client). A verb can resolve against a lead the
  // locator has since navigated away from (e.g. call Priya, then select Hannah, then
  // answer): selecting Hannah moves companionLeadIdRef to Hannah, so re-posting Priya
  // is still blocked — no yank. Its Kanban/Agenda changes still flow through localLeads.
  function postCompanionActiveClient(lead: any, nextActionsForLead: any[]) {
    if (typeof window === "undefined" || !lead) return
    if (String(lead.id) !== String(companionLeadIdRef.current)) return
    try {
      const payload = buildActiveClientPayload(lead, nextActionsForLead, agent?.name, outreachFor(lead.id), timeZone, localFavoritesRef.current, localToursRef.current, localRecommendationsRef.current, insightsFor(lead.id), companionOwner, signature?.photoUrl ?? null, localFollowUpTemplates, toCompanionLocator(signature, agent?.name), { authorized: automatedTextingAuthorized, enrolled: !!(lead as any).followup_opt_in })
      window.postMessage(
        { source: COMPANION_MSG_SOURCE, type: "active-client", payload },
        window.location.origin
      )
    } catch {
      /* best-effort */
    }
  }

  // ── On Hold lifecycle ──────────────────────────────────────────────────────
  // The ONE place hold state is mutated, so the board, Agenda and Companion all
  // update together. Each does an optimistic local update + best-effort Supabase
  // write + append-only timeline, and re-posts the Companion payload when the held
  // lead is the active client. Deliberately never touches crm_status,
  // next_action_date, or any lead_next_actions row — the workflow stays dormant
  // and returns intact on Resume (the canonical suppression is in rankLeadActions).
  async function handlePutOnHold(leadId: string | number, followUpDate: string) {
    const target = localLeadsRef.current.find((l: any) => String(l.id) === String(leadId))
    const updates = buildHoldUpdate(followUpDate)
    setLocalLeads((prev) => prev.map((l: any) => (String(l.id) === String(leadId) ? { ...l, ...updates } : l)))
    recordTimelineEvent({ leadId, type: "on_hold", metadata: { hold_follow_up_at: followUpDate, from_stage: target?.crm_status ?? null } })
    if (!isDemoLeadId(String(leadId))) {
      const { error } = await supabase.from("leads").update(updates).eq("id", leadId)
      if (error) console.error("[hold] put on hold failed:", error.message)
    }
    if (target) postCompanionActiveClient({ ...target, ...updates }, localNextActionsRef.current)
  }

  async function handleResumeLead(leadId: string | number) {
    const target = localLeadsRef.current.find((l: any) => String(l.id) === String(leadId))
    const updates = buildResumeUpdate()
    setLocalLeads((prev) => prev.map((l: any) => (String(l.id) === String(leadId) ? { ...l, ...updates } : l)))
    recordTimelineEvent({ leadId, type: "resumed", metadata: { to_stage: target?.crm_status ?? null } })
    if (!isDemoLeadId(String(leadId))) {
      const { error } = await supabase.from("leads").update(updates).eq("id", leadId)
      if (error) console.error("[hold] resume failed:", error.message)
    }
    if (target) postCompanionActiveClient({ ...target, ...updates }, localNextActionsRef.current)
  }

  /**
   * OUT OF OFFICE — the locator has returned and deliberately picked this lead.
   *
   * The server has already created the new_lead/t1 run and stamped
   * ooo_released_at by the time this runs; all that is left is to reflect it so
   * the button disappears. Deliberately NOT optimistic: OooFollowUpControls only
   * calls back after the API confirms, so a failed request leaves the action
   * available rather than silently losing a lead.
   *
   * Separate from handleResumeLead on purpose — that one clears hold columns and
   * sends nothing; this one has already caused a client to be texted.
   */
  function handleStartOooFollowUp(leadId: string | number) {
    const releasedAt = new Date().toISOString()
    setLocalLeads((prev) =>
      prev.map((l: any) => (String(l.id) === String(leadId) ? { ...l, ooo_released_at: releasedAt } : l)),
    )
  }

  async function handleRescheduleHold(leadId: string | number, followUpDate: string) {
    const target = localLeadsRef.current.find((l: any) => String(l.id) === String(leadId))
    const updates = buildRescheduleHoldUpdate(followUpDate)
    setLocalLeads((prev) => prev.map((l: any) => (String(l.id) === String(leadId) ? { ...l, ...updates } : l)))
    if (!isDemoLeadId(String(leadId))) {
      const { error } = await supabase.from("leads").update(updates).eq("id", leadId)
      if (error) console.error("[hold] reschedule failed:", error.message)
    }
    if (target) postCompanionActiveClient({ ...target, ...updates }, localNextActionsRef.current)
  }

  // ── Beast Companion: replay handshake (answer REQUEST_CURRENT_STATE) ─────────
  // On open, the panel asks the CRM (via background → content script → this page) to
  // re-publish its current synchronized state — the fix for "Locator Beast opened
  // first, Companion opened later" needing a refresh. We re-post the SAME payloads
  // through the SAME bridge, reusing the existing publish path + DTO builder:
  //   • the active client, IF one is selected (recommendations/favorites are nested
  //     in the DTO, so they replay with it);
  //   • the Current Property, IF one exists — the exact payload we last sent (tracked
  //     in lastCurrentPropertyRef via onSelectProperty), never fabricated.
  // Absence of either replays nothing for it — it never clears state.
  const lastCurrentPropertyRef = useRef<ReturnType<typeof toCompanionProperty> | null>(null)
  const publishCurrentStateRef = useRef<() => void>(() => {})
  publishCurrentStateRef.current = () => {
    if (typeof window === "undefined") return
    if (selectedLead) {
      try {
        const payload = buildActiveClientPayload(selectedLead, localNextActions, agent?.name, outreachFor(selectedLead.id), timeZone, localFavorites, localTours, localRecommendations, insightsFor(selectedLead.id), companionOwner, signature?.photoUrl ?? null, localFollowUpTemplates, toCompanionLocator(signature, agent?.name), { authorized: automatedTextingAuthorized, enrolled: !!(selectedLead as any).followup_opt_in })
        companionLeadIdRef.current = selectedLead.id
        window.postMessage({ source: COMPANION_MSG_SOURCE, type: "active-client", payload }, window.location.origin)
      } catch {
        /* best-effort */
      }
    }
    if (lastCurrentPropertyRef.current) {
      try {
        window.postMessage(
          { source: COMPANION_MSG_SOURCE, type: "current-property", payload: lastCurrentPropertyRef.current },
          window.location.origin,
        )
      } catch {
        /* best-effort */
      }
    }
  }
  useEffect(() => {
    function onReplayRequest(e: MessageEvent) {
      if (e.source !== window || e.origin !== window.location.origin) return
      const d: any = e.data
      if (!d || d.source !== COMPANION_MSG_SOURCE || d.type !== "request-current-state") return
      publishCurrentStateRef.current()
    }
    window.addEventListener("message", onReplayRequest)
    return () => window.removeEventListener("message", onReplayRequest)
  }, [])

  // ── the external site Current Property enrichment (Companion → CRM → Companion) ────────────
  // A external-site-detected Current Property has a name + address but no Google Place ID, so
  // the Companion can't enrich it. It relays {nonce, name, address} here; we resolve
  // the place_id with the ALREADY-loaded browser Google Places library and look up
  // OUR property_catalog, returning ONLY catalog-derived fields (never the live
  // Google result). No confident name match, or no catalog row → nulls (unknown
  // stays unknown). Google is used solely to resolve identity.
  useEffect(() => {
    async function onEnrichRequest(e: MessageEvent) {
      if (e.source !== window || e.origin !== window.location.origin) return
      const d: any = e.data
      if (!d || d.source !== COMPANION_MSG_SOURCE || d.type !== "enrich-property-request") return
      const payload = d.payload || {}
      const nonce = typeof payload.nonce === "string" ? payload.nonce : ""
      const name = typeof payload.name === "string" ? payload.name : ""
      const address = typeof payload.address === "string" ? payload.address : null
      if (!nonce || !name) return
      // Default: nothing resolved. Explicit nulls (never undefined) so the panel-side
      // schema check accepts the envelope.
      let result: {
        nonce: string
        placeId: string | null
        googleRating: number | null
        propertyImageUrl: string | null
        propertyImageUrlBackup: string | null
        websiteUrl: string | null
        currentSpecial: string | null
        sendCommission: string | null
        escortCommission: string | null
        bonusFlat: string | null
        verifiedAt: string | null
      } = {
        nonce, placeId: null, googleRating: null, propertyImageUrl: null,
        propertyImageUrlBackup: null, websiteUrl: null, currentSpecial: null,
        sendCommission: null, escortCommission: null, bonusFlat: null, verifiedAt: null,
      }
      try {
        const enrichment = await resolveExternalCatalog(name, address, supabase)
        if (enrichment) {
          result = {
            nonce,
            placeId: enrichment.placeId,
            googleRating: enrichment.googleRating,
            propertyImageUrl: enrichment.propertyImageUrl,
            propertyImageUrlBackup: enrichment.propertyImageUrlBackup,
            websiteUrl: enrichment.websiteUrl,
            currentSpecial: enrichment.currentSpecial,
            sendCommission: enrichment.sendCommission,
            escortCommission: enrichment.escortCommission,
            bonusFlat: enrichment.bonusFlat,
            verifiedAt: enrichment.verifiedAt,
          }
        }
      } catch (err) {
        if (process.env.NODE_ENV !== "production") console.error("[external-enrich] resolve failed:", err)
      }
      window.postMessage(
        { source: COMPANION_MSG_SOURCE, type: "enrich-property-result", payload: result },
        window.location.origin,
      )
    }
    window.addEventListener("message", onEnrichRequest)
    return () => window.removeEventListener("message", onEnrichRequest)
  }, [])

  // ── Send List share link (Companion → CRM → Companion) ───────────────────────
  // The Companion side panel cannot call the authenticated /api/admin/client-shares
  // (it has no locatorbeast.com session), so it relays {nonce, leadId} here; this
  // page — which DOES carry the agent's session cookie — reuse-or-mints the immutable
  // snapshot for this Send List cycle and resolves its stable /r/<token> URL through
  // the encrypted-token retrieval path, then posts the answer back. This performs
  // ONLY what the authenticated agent can already do; it never marks the list sent
  // (that is the explicit "Yes, List Sent" step, which stamps sent_at separately).
  useEffect(() => {
    async function onShareRequest(e: MessageEvent) {
      if (e.source !== window || e.origin !== window.location.origin) return
      const d: any = e.data
      if (!d || d.source !== COMPANION_MSG_SOURCE || d.type !== "share-link-request") return
      const payload = d.payload || {}
      const nonce = typeof payload.nonce === "string" ? payload.nonce : ""
      const leadId = payload.leadId
      if (!nonce || (typeof leadId !== "string" && typeof leadId !== "number")) return

      let result: {
        nonce: string
        leadId: string | number
        shareId: string | null
        url: string | null
        listNumber: number | null
        reused: boolean
        error: string | null
      } = { nonce, leadId, shareId: null, url: null, listNumber: null, reused: false, error: "share_failed" }
      try {
        const res = await fetch("/api/admin/client-shares", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ leadId: Number(leadId) }),
        })
        const json: any = await res.json().catch(() => ({}))
        if (res.ok && typeof json?.url === "string") {
          result = {
            nonce,
            leadId,
            shareId: typeof json.shareId === "string" ? json.shareId : null,
            url: json.url,
            listNumber: typeof json.listNumber === "number" ? json.listNumber : null,
            reused: json.reused === true,
            error: null,
          }
        } else {
          result.error = typeof json?.error === "string" ? json.error : `http_${res.status}`
        }
      } catch (err) {
        if (process.env.NODE_ENV !== "production") console.error("[share-link] request failed:", err)
      }
      window.postMessage(
        { source: COMPANION_MSG_SOURCE, type: "share-link-result", payload: result },
        window.location.origin,
      )
    }
    window.addEventListener("message", onShareRequest)
    return () => window.removeEventListener("message", onShareRequest)
  }, [])

  // ── OUT OF OFFICE (Companion hamburger) ────────────────────────────────────
  // Same shape as the share-link round trip above, and for the same reason: the
  // Companion side panel has no locatorbeast.com session, so it cannot call
  // /api/admin/workspace/out-of-office itself. It posts {nonce, op} here; this
  // page carries the agent's cookie, performs the call, and posts the STORED
  // state back. The workspace is derived server-side from that session — the
  // Companion never names a workspace, a username or a slug.
  //
  // Deliberately a SEPARATE listener from the workflow-verb handler. Every verb
  // there is per-lead (it looks a lead up and returns when it can't), and this is
  // workspace-level with no lead at all. It also needs a RESULT, which the verb
  // channel is one-way and cannot carry.
  //
  // Nothing here reads or writes a lead, a run, an intent, a share or a next
  // action. Turning Out of Office on changes what happens to leads created
  // AFTERWARDS and nothing that already exists.
  useEffect(() => {
    async function onOooRequest(e: MessageEvent) {
      if (e.source !== window || e.origin !== window.location.origin) return
      const d: any = e.data
      if (!d || d.source !== COMPANION_MSG_SOURCE || d.type !== "out-of-office-request") return
      const payload = d.payload || {}
      const nonce = typeof payload.nonce === "string" ? payload.nonce : ""
      const op = payload.op === "write" ? "write" : payload.op === "read" ? "read" : null
      if (!nonce || !op) return

      let result: {
        nonce: string
        enabled: boolean
        until: string | null
        slug: string | null
        previewUrl: string | null
        publicUrl: string | null
        error: string | null
      } = { nonce, enabled: false, until: null, slug: null, previewUrl: null, publicUrl: null, error: "ooo_failed" }
      try {
        // A read is a GET with no body; a write sends only the fields the panel
        // actually changed, so an On/Off flip that omits `until` preserves the
        // stored return date (the route treats a missing key and an explicit null
        // as different things).
        const res =
          op === "read"
            ? await fetch("/api/admin/workspace/out-of-office", { method: "GET" })
            : await fetch("/api/admin/workspace/out-of-office", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  enabled: payload.enabled === true,
                  ...("until" in payload ? { until: payload.until } : {}),
                }),
              })
        const json: any = await res.json().catch(() => ({}))
        if (res.ok && typeof json?.enabled === "boolean") {
          result = {
            nonce,
            enabled: json.enabled,
            until: typeof json.until === "string" ? json.until : null,
            slug: typeof json.slug === "string" ? json.slug : null,
            previewUrl: typeof json.previewUrl === "string" ? json.previewUrl : null,
            publicUrl: typeof json.publicUrl === "string" ? json.publicUrl : null,
            error: null,
          }
        } else {
          result.error = typeof json?.error === "string" ? json.error : `http_${res.status}`
        }
      } catch (err) {
        if (process.env.NODE_ENV !== "production") console.error("[out-of-office] request failed:", err)
      }
      window.postMessage(
        { source: COMPANION_MSG_SOURCE, type: "out-of-office-result", payload: result },
        window.location.origin,
      )
    }
    window.addEventListener("message", onOooRequest)
    return () => window.removeEventListener("message", onOooRequest)
  }, [])

  // ── Canonical tour edit/cancel (Workspace Favorite → Edit / Cancel Tour) ────
  // Both route through the SAME rescheduleTour / cancelTour helpers as any future
  // Companion edit would, and reconcile the SAME optimistic state (localTours +
  // localNextActions + localLeads) + re-post to Companion, so the Next Action
  // stays consistent across surfaces without a refresh.
  // Property-scoped: with per-property Tour Follow-Ups, always pass the property
  // so reschedule/cancel touch ONLY that property's follow-up (never another's).
  function findOpenTourFollowUp(leadId: any, propertyId?: any) {
    return localNextActionsRef.current.find(
      (a: any) =>
        String(a.lead_id) === String(leadId) &&
        !a.completed &&
        isTourFollowUpRow(a) &&
        (propertyId == null || String(a.property_id ?? "") === String(propertyId))
    )
  }
  function findCompletedSetupTour(leadId: any) {
    return localNextActionsRef.current.find(
      (a: any) =>
        String(a.lead_id) === String(leadId) &&
        (a.completed === true || a.status === "completed") &&
        (String(a.action_key ?? "") === "setup_tour" || String(a.title ?? "").trim().toLowerCase() === "setup tour")
    )
  }

  async function handleRescheduleTour(lead: any, args: { tourId: number | string; propertyId: string; tourDate: string; tourTime: string }) {
    const now = new Date().toISOString()
    const tourDate = String(args.tourDate ?? "").trim()
    const tourTime = String(args.tourTime ?? "").trim()
    const rawProperty = String(args.propertyId ?? "").trim()
    if (!tourDate || !tourTime || !rawProperty) return
    // Only a numeric Favorite id links the tour; "__other__"/"__none__" → null.
    const favProp: string | null = /^\d+$/.test(rawProperty) ? rawProperty : null
    const favId = favProp == null ? null : Number(favProp)
    const scheduledAt = localTourToUtc(tourDate, tourTime, timeZone ?? undefined)
    // Only THIS property's follow-up recalculates (property-scoped).
    const followRow = findOpenTourFollowUp(lead.id, favId)

    await rescheduleTour({
      lead,
      tourId: args.tourId,
      scheduledAt,
      propertyId: favProp,
      followUpActionRow: followRow ? { id: followRow.id } : null,
      now,
      onOptimistic: (updated, due) => {
        setLocalLeads((prev) => prev.map((l) => (String(l.id) === String(updated.id) ? { ...l, ...updated } : l)))
        setLocalTours((prev) =>
          prev.map((t) => (String(t.id) === String(args.tourId) ? { ...t, scheduled_at: scheduledAt, property_id: favId } : t))
        )
        const merged = localNextActionsRef.current.map((a: any) =>
          followRow && String(a.id) === String(followRow.id) ? { ...a, due_at: due } : a
        )
        setLocalNextActions(merged)
        postCompanionActiveClient({ ...lead, ...updated }, merged)
      },
    })
  }

  // Schedule Tour (Slice A) — the agent opened the property's real tour/contact page,
  // came back and confirmed "Yes" + a date/time. Creates the tour through the EXISTING
  // completeSetupTour workflow (lead_tours status='scheduled', property_id = Favorite id;
  // + tour follow-up + prepared, unsent Send Guest Card). No stage change, no auto-send.
  async function handleScheduleTour(lead: any, args: { favoriteId: number | string; propertyName?: string | null; tourDate: string; tourTime: string }) {
    const now = new Date().toISOString()
    const tourDate = String(args.tourDate ?? "").trim()
    const tourTime = String(args.tourTime ?? "").trim()
    if (!tourDate || !tourTime || args.favoriteId == null) return
    const favId = Number(args.favoriteId)
    const scheduledAt = localTourToUtc(tourDate, tourTime, timeZone ?? undefined)
    // Optimistic-FIRST: surface the scheduled tour instantly with a STABLE local id,
    // BEFORE the DB round-trip — so the Favorite flips to "Tour Scheduled" the moment
    // the locator confirms, never waiting on (or silently swallowed by) the insert.
    // The canonical completeSetupTour then persists and RECONCILES the real
    // lead_tours id into THIS same row (Reschedule/Cancel key on the tour id, so a
    // stable id is what makes those edits target the real appointment — a null id
    // would strand them). This is the fix for "Yes + date → nothing happens": the
    // append no longer depends on the async insert resolving without error.
    const localTourId = `local-tour-${lead.id}-${favId}-${Date.now()}`
    setLocalTours((prev) => [
      ...prev,
      { id: localTourId, lead_id: lead.id, property_id: favId, scheduled_at: scheduledAt, status: "scheduled" },
    ])
    try {
      await completeSetupTour({
        lead,
        actionRow: null, // no open setup_tour action — this is a fresh Workspace schedule
        scheduledAt,
        propertyId: favId,
        propertyName: args.propertyName ?? null,
        now,
        // Reconcile the real DB id into the optimistic row (never append a duplicate).
        onTourScheduled: (t) =>
          setLocalTours((prev) =>
            prev.map((row) => (String(row.id) === localTourId ? { ...row, id: t.id ?? row.id } : row)),
          ),
        onWorkflowAction: (a) => setLocalNextActions((prev) => [...prev, a]),
        onGuestCardCreated: (a) => setLocalNextActions((prev) => [...prev, a]),
        onOptimistic: (updated) => {
          setLocalLeads((prev) => prev.map((l) => (String(l.id) === String(updated.id) ? { ...l, ...updated } : l)))
          postCompanionActiveClient({ ...lead, ...updated }, localNextActionsRef.current)
        },
      })
    } catch (err) {
      // The optimistic row stays so the locator still sees the tour; surface the
      // persistence failure instead of silently reverting.
      console.error("[schedule-tour] failed to persist tour:", err)
    }
  }

  async function handleCancelTour(lead: any, args: { tourId: number | string; propertyId?: number | string | null }) {
    const now = new Date().toISOString()
    // Only the canceled property's follow-up reconciles (property-scoped).
    const followRow = findOpenTourFollowUp(lead.id, args.propertyId)
    const setupRow = findCompletedSetupTour(lead.id)
    // This property's UNSENT guest card (if any) — removed on cancel so it stops
    // gating Tour Follow-Up. A SENT (completed) card is left as history.
    const gcRow = args.propertyId == null ? null : localNextActionsRef.current.find(
      (a: any) =>
        String(a.lead_id) === String(lead.id) &&
        !a.completed &&
        String(a.property_id ?? "") === String(args.propertyId) &&
        (String(a.action_key ?? "") === "email_guest_card" || isGuestCardTitle(a.title))
    )

    await cancelTour({
      lead,
      tourId: args.tourId,
      setupTourRow: setupRow ? { id: setupRow.id } : null,
      followUpActionRow: followRow ? { id: followRow.id } : null,
      guestCardActionRow: gcRow ? { id: gcRow.id } : null,
      now,
      onOptimistic: (updated, remainingDue) => {
        setLocalLeads((prev) => prev.map((l) => (String(l.id) === String(updated.id) ? { ...l, ...updated } : l)))
        // Mark this tour canceled locally → it drops off the Favorite display.
        setLocalTours((prev) => prev.map((t) => (String(t.id) === String(args.tourId) ? { ...t, status: "canceled" } : t)))
        // Drop this property's unsent guest card from local state too.
        const withoutGc = (rows: any[]) => (gcRow ? rows.filter((a: any) => String(a.id) !== String(gcRow.id)) : rows)
        let merged: any[]
        if (remainingDue) {
          // Other tours remain → retime the SAME follow-up; stay tour-scheduled.
          merged = withoutGc(localNextActionsRef.current).map((a: any) =>
            followRow && String(a.id) === String(followRow.id) ? { ...a, due_at: remainingDue } : a
          )
        } else {
          // Fully canceled → drop the follow-up + reopen Schedule Tour (immediate).
          merged = withoutGc(localNextActionsRef.current)
            .filter((a: any) => !(followRow && String(a.id) === String(followRow.id)))
            .map((a: any) =>
              setupRow && String(a.id) === String(setupRow.id)
                ? { ...a, completed: false, completed_at: null, status: "open", due_at: now }
                : a
            )
        }
        setLocalNextActions(merged)
        postCompanionActiveClient({ ...lead, ...updated }, merged)
      },
    })
  }

  // ── Send Guest Card (Schedule Tour → Send Guest Card → Tour Follow-Up) ───────
  // Open the reused GuestCardModal for a scheduled property. `fav` is the linked
  // Favorite; `tour` supplies the confirmed date/time for the composer. The
  // action id is the property's email_guest_card row we complete on send.
  function openGuestCardComposer(lead: any, fav: any, tour: any, actionId: number | string | null) {
    if (!lead || !fav) return
    setGuestCard({
      lead,
      property: { ...fav, tourAt: tour?.scheduled_at ?? null, timeZone },
      actionId,
    })
  }
  // From the Workspace Favorite (has the fav + tour + the open guest-card action).
  async function handleSendGuestCard(lead: any, args: { favorite: any; tour: any; actionId: number | string | null }) {
    // Property-scoped to THIS exact Favorite. Ensure its email_guest_card exists
    // (reuse/dedup — never a duplicate on repeated clicks), so it persists as
    // "Send Guest Card · {Property}" if the composer is cancelled and completion stays
    // idempotent. An un-toured Favorite has no action yet → create one on demand.
    let actionId = args.actionId
    if (actionId == null) {
      const existing = localNextActionsRef.current.find(
        (a: any) =>
          String(a.lead_id) === String(lead.id) &&
          String(a.property_id ?? "") === String(args.favorite?.id) &&
          String(a.action_key ?? "") === "email_guest_card" &&
          a.completed !== true && String(a.status ?? "") !== "completed",
      )
      actionId = existing?.id ?? null
      if (actionId == null && !isDemoLeadId(lead.id) && args.favorite?.id != null) {
        const created = await createGuestCardForProperty(supabase, lead.id, args.favorite)
        if (created) {
          setLocalNextActions((prev) => [...prev, created])
          actionId = created.id
        }
      }
    }
    openGuestCardComposer(lead, args.favorite, args.tour, actionId)
  }

  // The lead's outstanding genuine-Favorite Guest Cards as bulk items (each carries its
  // own favorite row for the canonical composer). Application-only identity rows and
  // non-Favorite/stale guest cards are excluded by outstandingFavoriteGuestCards.
  function buildFavoriteGuestCardItems(lead: any): BulkGuestCardItem[] {
    return outstandingFavoriteGuestCards(lead.id, localNextActionsRef.current, localFavoritesRef.current).map((it) => ({
      ...it,
      property: localFavoritesRef.current.find((f: any) => String(f.id) === String(it.propertyId)) ?? { id: it.propertyId, property_name: it.propertyName },
    }))
  }

  // Canonical Guest Card OBJECTIVE dispatch. 2+ outstanding genuine-Favorite Guest
  // Cards → the sequential bulk modal; exactly 1 → that property's single composer.
  // Used by every "Send Guest Card(s)" aggregate entry (Companion verb, Next Action).
  function dispatchGuestCardObjective(lead: any) {
    const items = buildFavoriteGuestCardItems(lead)
    if (items.length === 0) return
    if (items.length === 1) {
      openGuestCardComposer(lead, items[0].property, null, items[0].actionId)
      return
    }
    setGuestCardBulk({ lead, items })
  }
  // "Continue to Email" fired inside the modal → mark THIS property's guest card
  // complete (Last Action "Guest Card Sent"). No Setup Tour successor (that was the
  // old List-Sent flow); the tour_follow_up already exists and now surfaces once no
  // guest card is open. Re-posts so the Companion advances to the next card / follow-up.
  async function handleGuestCardSent() {
    const gc = guestCard
    setGuestCard(null)
    if (!gc) return
    // CANONICAL completion for EVERY composer send (Favorite / Next Action / Applied →
    // No): completes the exact property-scoped email_guest_card AND records the
    // guest_card timeline once — the same completion the Applied → Yes path uses (fixes
    // the prior asymmetry where the composer completed the action but wrote no history).
    const favId = gc.property?.id ?? null
    if (favId != null) {
      const favName = (gc.property?.property_name || "").toString().trim() || guestCardPropertyName(favId)
      await completeGuestCardSent(gc.lead, favId, favName, { actionId: gc.actionId, source: "guest_card_composer" })
    }
    // Applied-flow "No" path: the guest card is now handled, so run the deferred
    // continuation (record the applied property, then move to Applied). Undefined for
    // the normal (non-guard) composer use.
    gc.onSent?.()
  }

  // ── Tour Follow-Up (property/tour-scoped) ───────────────────────────────────
  // Open the "How did the tour go?" modal for ONE tour/property. `favorite`
  // supplies property_name; `actionId` is that property's open tour_follow_up row.
  function openTourFollowUp(lead: any, tour: any, favorite: any, actionId: number | string | null, fromConfirmedSend = false) {
    if (!lead || !tour) return
    // Resolve the rung from the row itself (by id — the caller already matched it),
    // so the modal asks that rung's question and offers a date only when a further
    // rung exists. A row with no recognisable key or title is rung 1, the shape
    // every tour follow-up had before action_key existed.
    const row = actionId != null
      ? localNextActionsRef.current.find((a: any) => String(a.id) === String(actionId)) ?? null
      : null
    setTourFollowUp({ lead, tour, favorite, actionId, fromConfirmedSend, ...tourRungState(row) })
  }
  function handleTourFollowUp(lead: any, args: { tour: any; favorite: any; actionId: number | string | null }) {
    openTourFollowUp(lead, args.tour, args.favorite, args.actionId)
  }
  // The modal's outcome submit → the ONE canonical completion. Applies every local
  // change in a single next-actions update (complete THIS follow-up, add the next
  // canonical action, reopen setup_tour), plus tour status/outcome + lead patch.
  async function handleTourFollowUpOutcome(status: TourFollowUpStatus, extras: { followUpDueAt?: string | null; note?: string | null }) {
    const tf = tourFollowUp
    setTourFollowUp(null)
    if (!tf) return
    // Waiting for Reply is NOT one of the six outcomes: no client decision was
    // made, so no outcome is sent and lead_tours is left alone at every rung.
    const awaitingReply = isAwaitingReply(status)
    const outcome: TourOutcome | null = awaitingReply ? null : (status as TourOutcome)
    const now = new Date().toISOString()
    const setupRow = findCompletedSetupTour(tf.lead.id)
    const propertyId = tf.tour.property_id ?? tf.favorite?.id ?? null
    let leadPatch: any = {}
    let nextActions = localNextActionsRef.current
    await completeTourFollowUp({
      lead: tf.lead,
      tour: { id: tf.tour.id, property_id: propertyId, scheduled_at: tf.tour.scheduled_at },
      favorite: { id: propertyId, property_name: tf.favorite?.property_name ?? tf.tour.property_name ?? null },
      outcome,
      awaitingReply,
      followUpActionRow: tf.actionId != null
        ? { id: tf.actionId, action_key: tf.rung, title: null }
        : null,
      setupTourRow: setupRow ? { id: setupRow.id } : null,
      followUpDueAt: extras.followUpDueAt ?? null,
      note: extras.note ?? null,
      now,
      onOptimistic: (patch) => {
        leadPatch = patch.leadPatch
        // Rungs 2-3 do not write lead_tours, so they must not patch it locally
        // either — otherwise the card would show the original tour outcome
        // overwritten by a change the database never made.
        if (patch.recordsTourOutcome) {
          setLocalTours((prev) =>
            prev.map((t) => (String(t.id) === String(patch.tourId) ? { ...t, status: patch.tourStatus, outcome: patch.tourOutcome } : t)),
          )
        }
        nextActions = nextActions.map((a: any) => {
          if (patch.completedActionId != null && String(a.id) === String(patch.completedActionId)) return { ...a, completed: true, completed_at: now, status: "completed" }
          if (patch.reopenedSetupTourId != null && String(a.id) === String(patch.reopenedSetupTourId)) return { ...a, completed: false, completed_at: null, status: "open", due_at: now }
          return a
        })
      },
      onActionCreated: (action) => {
        nextActions = [...nextActions, action]
      },
      // Same visible-failure channel the other CRM writes use (window.alert), so a
      // failed rung is never a console line the locator will not see.
      onError: (message) => window.alert(message),
    })
    setLocalNextActions(nextActions)
    const updatedLead = { ...tf.lead, ...leadPatch }
    setLocalLeads((prev) => prev.map((l) => (String(l.id) === String(tf.lead.id) ? { ...l, ...leadPatch } : l)))
    postCompanionActiveClient(updatedLead, nextActions)
  }

  // ── Apply (start_application → applied) ─────────────────────────────────────
  // Open the confirmation. Reaching 'applied' requires the agent to confirm the
  // client actually submitted — Ready to Apply alone never sets 'applied'.
  function handleStartApplication(lead: any, action: any) {
    if (!lead || !action) return
    setConfirmApply({ lead, action })
  }
  // The agent confirmed the client submitted. Before the Applied transition,
  // run the SAME shared Guest Card guard every other path uses (drag / Voice) —
  // so a lead can never reach Applied without the property-specific check,
  // regardless of how Applied is reached. The existing application behavior is
  // otherwise unchanged; the guard only gates the continuation.
  async function confirmApplicationSubmitted() {
    const ca = confirmApply
    setConfirmApply(null)
    if (!ca) return
    runGuestCardGuard(ca.lead.id, "applied", () => {
      void applyApplicationSubmitted(ca)
    })
  }
  // The existing Apply advance, unchanged — extracted verbatim so the shared
  // guard can gate it (identical to the drag/Voice `proceed`).
  async function applyApplicationSubmitted(ca: { lead: any; action: any }) {
    const { lead, action } = ca
    const now = new Date().toISOString()
    const demo = isDemoLeadId(lead.id)
    // 1) Complete the start_application row.
    if (!demo && action.id != null) {
      const { error } = await supabase.from("lead_next_actions").update({ completed: true, completed_at: now, status: "completed" }).eq("id", action.id)
      if (error) console.error("[apply] complete start_application failed:", error)
    }
    // 2) Advance to 'applied' + create the canonical Check Application action.
    let checkApp: any = null
    if (!demo) {
      // THE one stage-write implementation. This used to be a direct
      // `supabase.from("leads").update({ crm_status: "applied" })`, which skipped
      // everything the route owns — Google contact sync, contact-chase retirement,
      // the closed/reopen rules — so clicking Apply and dragging to Applied left
      // the database in different states.
      //
      // skipWorkflowAction, because the successor here must be PROPERTY-SCOPED:
      // getStageWorkflowAction("applied") produces a bare "Check App" with no
      // property, and this row carries the Top Pick through from start_application.
      const res = await fetch("/api/admin/leads/update-stage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leadId: lead.id, crm_status: "applied", skipWorkflowAction: true }),
      })
      if (!res.ok) {
        console.error("[apply] advance to applied failed:", res.status)
        setStageError("Couldn't move that lead to Applied — nothing was changed.")
        return
      }
      checkApp = await createWorkflowActionIfNeeded(supabase, lead.id, {
        title: "Check App",
        dueAt: autoDueInDays(3, timeZone, workHours),
        actionKey: "check_application",
        // D5 — stamp the Top Pick property so the Check Application row is
        // property-scoped identically for real and demo (start_application carries
        // the Top Pick property_id/name). top_pick_favorite_id stays the durable
        // source of the LIVE Top Pick.
        propertyId: action.property_id ?? null,
        propertyName: action.property_name ?? null,
      })
    } else {
      checkApp = {
        id: `demo-act-checkapp-${Date.now()}`,
        lead_id: lead.id,
        title: "Check App",
        action_key: "check_application",
        property_id: action.property_id ?? null,
        property_name: action.property_name ?? null,
        due_at: autoDueInDays(3, timeZone, workHours),
        priority: "medium",
        completed: false,
        status: "open",
      }
    }
    let merged = localNextActionsRef.current.map((a: any) =>
      action.id != null && String(a.id) === String(action.id) ? { ...a, completed: true, completed_at: now, status: "completed" } : a,
    )
    if (checkApp) merged = [...merged, checkApp]
    setLocalNextActions(merged)
    const updatedLead = { ...lead, crm_status: "applied" }
    setLocalLeads((prev) => prev.map((l) => (String(l.id) === String(lead.id) ? { ...l, crm_status: "applied", _justDropped: true } : { ...l, _justDropped: false })))
    postCompanionActiveClient(updatedLead, merged)
  }

  // ── Check Application (property-scoped to the Top Pick) ──────────────────────
  // Open the "What's the application status?" modal for the Top Pick's open
  // check_application. `action` is that check_application row; the property is
  // resolved from its stamped property_id (Top Pick).
  function openCheckApplication(lead: any, action: any) {
    if (!lead || !action) return
    const property =
      localFavoritesRef.current.find((f: any) => String(f.id) === String(action.property_id)) ??
      (action.property_name ? { id: action.property_id ?? null, property_name: action.property_name } : null)
    setCheckApplication({ lead, action, property })
  }
  function handleCheckApplication(lead: any, args: { action: any }) {
    openCheckApplication(lead, args.action)
  }
  // The modal's status submit → the ONE canonical completion. Applies every local
  // change in a single next-actions update (complete/re-date check_application, add
  // the next canonical action, reopen setup_tour), plus the lead application_status
  // + Top Pick patch. Never advances the lead to 'closed'.
  async function handleCheckApplicationOutcome(status: ApplicationStatus, extras: { followUpDueAt?: string | null; note?: string | null }) {
    const ca = checkApplication
    setCheckApplication(null)
    if (!ca) return
    const now = new Date().toISOString()
    const setupRow = findCompletedSetupTour(ca.lead.id)
    const propId = ca.action.property_id ?? ca.property?.id ?? null
    let leadPatch: any = {}
    let nextActions = localNextActionsRef.current
    await completeApplicationOutcome({
      lead: ca.lead,
      checkAction: { id: ca.action.id, property_id: propId, property_name: ca.property?.property_name ?? ca.action.property_name ?? null },
      status,
      setupTourRow: setupRow ? { id: setupRow.id } : null,
      followUpDueAt: extras.followUpDueAt ?? null,
      note: extras.note ?? null,
      now,
      onOptimistic: (patch) => {
        leadPatch = patch.leadPatch
        nextActions = nextActions.map((a: any) => {
          if (patch.completedCheckId != null && String(a.id) === String(patch.completedCheckId)) return { ...a, completed: true, completed_at: now, status: "completed" }
          if (patch.recheckedCheckId != null && String(a.id) === String(patch.recheckedCheckId)) return { ...a, due_at: patch.recheckedDueAt ?? a.due_at }
          if (patch.reopenedSetupTourId != null && String(a.id) === String(patch.reopenedSetupTourId)) return { ...a, completed: false, completed_at: null, status: "open", due_at: now }
          return a
        })
      },
      onActionCreated: (action) => {
        nextActions = [...nextActions, action]
      },
    })
    setLocalNextActions(nextActions)
    const updatedLead = { ...ca.lead, ...leadPatch }
    setLocalLeads((prev) => prev.map((l) => (String(l.id) === String(ca.lead.id) ? { ...l, ...leadPatch } : l)))
    postCompanionActiveClient(updatedLead, nextActions)
  }

  // ── Guest Card guard orchestration ──────────────────────────────────────────
  // The ONE canonical guard both the Lead Board drag (via moveLeadToStage) and
  // Beast Voice funnel through. Resolves the applied/leased property, checks
  // whether the guest card was handled FOR THAT property, and only then continues
  // the caller's move. Never fabricates history.
  function guestCardPropertyName(propertyId: number | string | null): string {
    if (propertyId == null) return "this property"
    const fav = localFavoritesRef.current.find((f: any) => String(f.id) === String(propertyId))
    return (fav?.property_name || fav?.property_address || "this property").toString()
  }
  // The property's already-resolved address for display (from the loaded favorite
  // row). Read-only reuse of existing data — no new lookup. Null when unavailable so
  // the modal can simply omit the line rather than fabricate an address.
  function guestCardPropertyAddress(propertyId: number | string | null): string | null {
    if (propertyId == null) return null
    const fav = localFavoritesRef.current.find((f: any) => String(f.id) === String(propertyId))
    const addr = (fav?.property_address ?? "").toString().trim()
    return addr || null
  }
  async function hasConfirmedGuestCardTimeline(leadId: number | string, propertyId: number | string): Promise<boolean> {
    // Demo leads never write timeline (string ids); rely on the session set only.
    if (isDemoLeadId(leadId)) return false
    try {
      const { data } = await supabase
        .from("lead_timeline")
        .select("id")
        .eq("lead_id", leadId)
        .eq("type", "guest_card")
        .eq("metadata->>property_id", String(propertyId))
        .limit(1)
      return Array.isArray(data) && data.length > 0
    } catch {
      return false
    }
  }
  // NOTE: the Applied guard no longer manufactures Top Pick ("Top Pick does NOT imply
  // Applied"). The applied property is recorded on the property-scoped application
  // action instead (ensureAppliedPropertyAction). Top Pick remains owned by the
  // favorite-based flows (e.g. tourFollowUpWorkflow "Ready to Apply").

  // Find (by property_url) or create the lead_favorites row that anchors a chosen
  // Applied property. A NEW row is stamped origin='application' (a property-identity
  // anchor, hidden from Favorite Properties — NOT a client favorite). A dedupe hit is
  // returned UNCHANGED: if the client already favorited this property, applying to it
  // must not demote that genuine favorite. Returns { id, name }.
  async function ensureFavoriteForProperty(
    leadId: number | string,
    property: { propertyUrl: string; propertyName: string; propertyAddress?: string | null },
  ): Promise<{ id: number | string; name: string } | null> {
    const url = property.propertyUrl.trim()
    const name = (property.propertyName || "").trim() || "Property"
    const existing = localFavoritesRef.current.find(
      (f: any) => String(f.lead_id) === String(leadId) && url && String(f.property_url ?? "") === url,
    )
    if (existing) return { id: existing.id, name: existing.property_name || name }
    if (isDemoLeadId(leadId)) {
      const demo = { id: `demo-fav-${leadId}-${Date.now()}`, lead_id: leadId, property_name: name, property_url: url || null, property_address: property.propertyAddress ?? null, origin: FAVORITE_ORIGIN.application }
      setLocalFavorites((prev: any) => [...prev, demo])
      localFavoritesRef.current = [...localFavoritesRef.current, demo]
      return { id: demo.id, name }
    }
    const { data, error } = await supabase
      .from("lead_favorites")
      .insert({ lead_id: leadId, property_name: name, property_url: url || null, property_address: property.propertyAddress ?? null, property_image_url: null, origin: FAVORITE_ORIGIN.application })
      .select("*")
      .single()
    if (error || !data) {
      console.error("[applied-guard] favorite create failed:", error?.message)
      return null
    }
    setLocalFavorites((prev: any) => [...prev, data])
    localFavoritesRef.current = [...localFavoritesRef.current, data]
    return { id: data.id, name: data.property_name || name }
  }

  // Advance the guard to Step 2 (guest card) for a PROVISIONAL Step-1 selection.
  // Writes NOTHING here — no favorite row, no Top Pick, no guest-card record — so a
  // property the agent selects then changes away from (via "Change property") never
  // becomes recorded state. The selection is finalized only on completion. An
  // existing favorite whose guest card is already handled short-circuits to proceed
  // (that IS a completion, so the canonical application association is recorded then —
  // via the property-scoped action, NOT Top Pick).
  type GuardPending = NonNullable<NonNullable<typeof guestCardGuard>["pending"]>
  function guardAdvanceToGuestCard(pending: GuardPending) {
    const g = guestCardGuard
    if (!g) return
    if (pending.kind === "favorite") {
      const sessionConfirmed = [...confirmedGuestCardsRef.current]
        .filter((k) => k.startsWith(`${g.lead.id}:`))
        .map((k) => k.slice(String(g.lead.id).length + 1))
      if (isGuestCardHandled(pending.favId, localNextActionsRef.current, sessionConfirmed)) {
        setGuestCardGuard(null)
        void (async () => {
          await ensureAppliedPropertyAction(g.lead, pending.favId, pending.name, g.targetStage)
          g.proceed()
        })()
        return
      }
    }
    // Use the already-resolved address from the provisional selection (searched/added
    // carry it; an existing favorite has it on its loaded row). No new lookup.
    const pendingAddress =
      pending.kind === "property"
        ? (pending.address ?? "").toString().trim() || null
        : guestCardPropertyAddress(pending.favId)
    setGuestCardGuard({
      ...g,
      favId: null,
      pending,
      view: { step: "guest-card", clientName: g.view.clientName, propertyName: pending.name, propertyAddress: pendingAddress },
    })
  }

  // Resolve the guard's chosen property into a real favorite id + the MINIMAL
  // property identity its guest card needs (the lead_favorites row that
  // email_guest_card.property_id references — created origin='application' for a
  // searched/added property). It does NOT write any application-specific state:
  // the Check App association is deferred to SUCCESSFUL Guest Card completion
  // (guardRecordAppliedProperty), so cancelling the composer never leaves an
  // out-of-stage check_application behind. For the "known property" path (no
  // pending) it returns the already-resolved favId.
  async function guardResolveSelection(g: NonNullable<typeof guestCardGuard>): Promise<
    { favId: number | string; favName: string; fav: any } | null
  > {
    let favId: number | string
    let favName = ""
    if (g.pending) {
      if (g.pending.kind === "favorite") {
        favId = g.pending.favId
        favName = g.pending.name
      } else {
        const created = await ensureFavoriteForProperty(g.lead.id, {
          propertyUrl: g.pending.propertyUrl,
          propertyName: g.pending.name,
          propertyAddress: g.pending.address ?? undefined,
        })
        if (!created) return null
        favId = created.id
        favName = created.name
      }
    } else {
      if (g.favId == null) return null
      favId = g.favId
      favName = guestCardPropertyName(g.favId)
    }
    const fav = localFavoritesRef.current.find((f: any) => String(f.id) === String(favId)) ?? null
    return { favId, favName, fav }
  }

  // Record the applied property on the canonical property-scoped application action.
  // Called ONLY on successful completion (Guest Card sent / already-sent), never
  // before the composer — so a cancelled composer leaves no check_application.
  async function guardRecordAppliedProperty(g: NonNullable<typeof guestCardGuard>, favId: number | string, favName: string) {
    await ensureAppliedPropertyAction(g.lead, favId, favName, g.targetStage)
  }

  // Record the chosen property on the canonical property-scoped application action —
  // the relationship the rest of the app already uses (resolveGuardPropertyId reads
  // it; applicationOutcomeWorkflow / confirmLease read it). Idempotent, and keyed off
  // which open action exists so it never double-creates:
  //   • an open start_application  → stamp its property_id/name (applyApplicationSubmitted
  //                                  then propagates it to check_application);
  //   • else an open check_application → stamp it;
  //   • else (drag/Voice → Applied, which creates no action) → create an open Check App
  //     stamped with the property. For 'closed' we only stamp an existing open action
  //     (the lease flow owns confirm_lease creation) and never fabricate one.
  async function ensureAppliedPropertyAction(
    lead: any,
    favId: number | string,
    favName: string,
    targetStage: "applied" | "closed",
  ) {
    const isOpenRow = (a: any) => a?.completed !== true && String(a?.status ?? "") !== "completed" && String(a?.status ?? "") !== "canceled"
    const findOpen = (key: string) =>
      localNextActionsRef.current.find(
        (a: any) => String(a.lead_id) === String(lead.id) && String(a.action_key ?? "") === key && isOpenRow(a),
      )
    const stamp = (row: any) => {
      if (row.property_id != null && String(row.property_id) === String(favId)) return // already correct
      const patch = { property_id: favId, property_name: favName || row.property_name || null }
      setLocalNextActions((prev: any) => prev.map((a: any) => (String(a.id) === String(row.id) ? { ...a, ...patch } : a)))
      localNextActionsRef.current = localNextActionsRef.current.map((a: any) => (String(a.id) === String(row.id) ? { ...a, ...patch } : a))
      if (!isDemoLeadId(lead.id) && !String(row.id).startsWith("demo-")) {
        // Not a completion (no `completed`), so the status/completed CHECK does
        // not apply and a failure is cosmetic — the property label on an existing
        // open row. Logged rather than thrown, but no longer invisible.
        void supabase
          .from("lead_next_actions")
          .update(patch)
          .eq("id", row.id)
          .then(({ error }) => {
            if (error) console.error("[applied-property] stamping property on action failed:", error.message)
          })
      }
    }

    const openApply = findOpen("start_application")
    if (openApply) return stamp(openApply)
    const openCheck = findOpen("check_application")
    if (openCheck) return stamp(openCheck)
    if (targetStage === "closed") return // lease flow owns confirm_lease; nothing to create here

    // Drag/Voice → Applied created no property-scoped action — create the canonical
    // Check App now, stamped with the chosen property (mirrors applyApplicationSubmitted).
    if (isDemoLeadId(lead.id)) {
      const demo = {
        id: `demo-act-checkapp-${Date.now()}`, lead_id: lead.id, title: "Check App", action_key: "check_application",
        property_id: favId, property_name: favName || null, due_at: autoDueInDays(3, timeZone, workHours),
        priority: "medium", completed: false, status: "open",
      }
      setLocalNextActions((prev: any) => [...prev, demo])
      localNextActionsRef.current = [...localNextActionsRef.current, demo]
      return
    }
    const created = await createWorkflowActionIfNeeded(supabase, lead.id, {
      title: "Check App",
      dueAt: autoDueInDays(3, timeZone, workHours),
      actionKey: "check_application",
      propertyId: favId,
      propertyName: favName || null,
    })
    if (created) {
      setLocalNextActions((prev: any) => [...prev, created])
      localNextActionsRef.current = [...localNextActionsRef.current, created]
    }
  }

  // CANONICAL Guest Card completion — the ONE idempotent path every "guest card sent"
  // entry point uses (Applied → Yes already-sent, the composer's Continue, and
  // Applied → No on send). It:
  //   • completes the exact property-scoped email_guest_card (by the caller's actionId
  //     when known, else planned by property; creates one first if none exists);
  //   • records the canonical guest_card timeline event for that property EXACTLY ONCE
  //     (so Last Action reads "Guest Card Sent" and the Closed/guest-card guard won't
  //     ask again); and
  //   • never duplicates completion or history when invoked twice (already-completed →
  //     no-op: no re-complete, no second timeline row).
  // Callers run their continuation (proceed / application writes) AFTER this resolves.
  async function completeGuestCardSent(
    lead: any,
    favId: number | string,
    favName: string,
    opts?: { actionId?: number | string | null; source?: string },
  ) {
    const now = new Date().toISOString()
    const sessionKey = `${lead.id}:${favId}`
    const alreadyRecorded = confirmedGuestCardsRef.current.has(sessionKey)
    // DB FIRST, THEN STATE. This previously patched React state with the correct
    // three-field shape and sent a TWO-field shape to Postgres in the same
    // function, via bare `void` with no error channel — and the live CHECK
    // `(status='completed') = (completed=true)` rejects that with 23514. So every
    // guest-card completion was discarded while the UI marked it sent AND an
    // immutable lead_timeline event was written on the strength of it.
    //
    // Returns false when the write did not land, so the caller can refuse to
    // advance rather than record history that the action row contradicts.
    const markCompleted = async (id: number | string): Promise<boolean> => {
      if (!isDemoLeadId(lead.id) && !String(id).startsWith("demo-")) {
        if (!(await completeAction(supabase, id, now))) return false
      }
      const patch = completedPatch(now)
      setLocalNextActions((prev: any) => prev.map((a: any) => (String(a.id) === String(id) ? { ...a, ...patch } : a)))
      localNextActionsRef.current = localNextActionsRef.current.map((a: any) => (String(a.id) === String(id) ? { ...a, ...patch } : a))
      return true
    }

    // 1) Complete the exact property-scoped email_guest_card.
    let didComplete = false
    if (opts?.actionId != null) {
      const row = localNextActionsRef.current.find((a: any) => String(a.id) === String(opts.actionId))
      const isDone = !!row && (row.completed === true || String(row.status ?? "") === "completed")
      if (!isDone) { didComplete = await markCompleted(opts.actionId) }
    } else {
      const plan = planGuestCardSent(favId, localNextActionsRef.current)
      if (plan.action === "complete") { didComplete = await markCompleted(plan.actionId) }
      else if (plan.action === "create-complete") {
        const fav = localFavoritesRef.current.find((f: any) => String(f.id) === String(favId))
        if (fav) {
          if (isDemoLeadId(lead.id)) {
            const demo = {
              id: `demo-act-gc-${Date.now()}`, lead_id: lead.id, title: "Email Guest Card", action_key: "email_guest_card",
              property_id: favId, property_name: favName || null, due_at: now, priority: "high",
              completed: true, completed_at: now, status: "completed",
            }
            setLocalNextActions((prev: any) => [...prev, demo])
            localNextActionsRef.current = [...localNextActionsRef.current, demo]
            didComplete = true
          } else {
            const created = await createGuestCardForProperty(supabase, lead.id, fav)
            if (created) {
              // Complete in the DB BEFORE claiming it locally — same reason as
              // markCompleted above.
              if (await completeAction(supabase, created.id, now)) {
                const done = { ...created, ...completedPatch(now) }
                setLocalNextActions((prev: any) => [...prev, done])
                localNextActionsRef.current = [...localNextActionsRef.current, done]
                didComplete = true
              } else {
                console.error("[guest-card] completing the new row failed; not recording it as sent")
              }
            }
          }
        }
      }
      // plan.action === "noop" → already completed → didComplete stays false
    }

    // 2) Record the canonical guest_card timeline ONCE — skip if this session already
    //    recorded it, or if nothing was newly completed (already handled → no dup).
    if (!alreadyRecorded && didComplete) {
      confirmedGuestCardsRef.current.add(sessionKey)
      recordTimelineEvent({
        leadId: lead.id,
        type: "guest_card",
        metadata: { source: opts?.source ?? "guest_card_sent", property_id: favId, property_name: favName || guestCardPropertyName(favId) },
      })
    }

    // Durable "Guest Card Sent" marker for the Favorite card — applied on EVERY
    // completion path (composer, bulk, agent-confirmed) so the state is consistent
    // in-session and (via the server load) across refreshes. Dedup keeps it flat.
    setLocalSentGuestCards((prev) =>
      prev.some((s) => String(s.lead_id) === String(lead.id) && String(s.property_id ?? "") === String(favId))
        ? prev
        : [...prev, { lead_id: lead.id, property_id: favId }],
    )

    postCompanionActiveClient({ ...lead }, localNextActionsRef.current)
  }

  // Convert a genuine Favorite into an application-only identity row (origin=
  // 'application'): it leaves Favorite Properties but the row — and every property_id
  // FK / guest-card timeline reference pointing at it — is PRESERVED. Used when the
  // agent removes a Favorite that is still (or was) serving a property-scoped
  // workflow, so removal strips Favorite status without destroying identity/history.
  function convertFavoriteToApplication(fav: any, forLead: any) {
    const next = localFavoritesRef.current.map((f: any) =>
      String(f.id) === String(fav.id) ? { ...f, origin: FAVORITE_ORIGIN.application } : f,
    )
    localFavoritesRef.current = next
    setLocalFavorites(next)
    postCompanionActiveClient({ ...forLead }, localNextActionsRef.current)
    if (!isDemoLeadId(forLead.id) && !String(fav.id).startsWith("demo-")) {
      void supabase.from("lead_favorites").update({ origin: FAVORITE_ORIGIN.application }).eq("id", fav.id)
    }
  }

  // Authoritative "is this favorite referenced by a property-scoped workflow?" check
  // for safe removal. The client loads only OPEN next actions, so COMPLETED/historical
  // references (a finished guest card / check app / lease) and guest-card timeline
  // references are invisible locally — this queries them directly. Tours are checked
  // too (lead_tours.property_id is ON DELETE SET NULL). Fails safe (preserve) on error.
  async function favoriteHasHistoricalReference(leadId: number | string, favId: number | string): Promise<boolean> {
    if (localToursRef.current.some((t: any) => String(t.property_id ?? "") === String(favId))) return true
    if (isDemoLeadId(leadId) || String(favId).startsWith("demo-")) {
      return localNextActionsRef.current.some((a: any) => String(a.property_id ?? "") === String(favId))
    }
    try {
      const [actions, timeline] = await Promise.all([
        supabase.from("lead_next_actions").select("id", { count: "exact", head: true }).eq("lead_id", leadId).eq("property_id", favId),
        supabase.from("lead_timeline").select("id", { count: "exact", head: true }).eq("lead_id", leadId).eq("type", "guest_card").eq("metadata->>property_id", String(favId)),
      ])
      return (actions.count ?? 0) > 0 || (timeline.count ?? 0) > 0
    } catch {
      return true // uncertain → never destroy identity
    }
  }

  // Shared guard entry (drag / Voice / canonical Apply / Confirm Lease). Skips the
  // modal when the property is known AND its guest card is already handled;
  // otherwise opens the guided modal (Step 1 property search when no property yet,
  // else Step 2 guest card). The stage transition happens ONLY via `proceed`.
  function runGuestCardGuard(leadId: string | number, targetStage: "applied" | "closed", proceed: () => void) {
    const lead = localLeadsRef.current.find((l: any) => String(l.id) === String(leadId))
    if (!lead) return
    const clientName = formatPersonName(lead.first_name) || "this client"
    const propertyId = resolveGuardPropertyId(lead, localNextActionsRef.current, targetStage)

    const openStep1 = () => {
      // Quick-pick chips show only GENUINE Client Favorites (never application-only
      // identity rows). The agent can still search for any property.
      const favorites = localFavoritesRef.current.filter((f: any) => String(f.lead_id) === String(lead.id) && isClientFavorite(f))
      setGuestCardGuard({ lead, targetStage, favId: null, proceed, view: { step: "property", clientName, favorites } })
    }

    if (propertyId == null) {
      // No applied/leased property yet → Step 1 (search / favorites / add).
      openStep1()
      return
    }

    // Property known — already handled? proceed silently.
    const sessionConfirmed = [...confirmedGuestCardsRef.current]
      .filter((k) => k.startsWith(`${lead.id}:`))
      .map((k) => k.slice(String(lead.id).length + 1))
    if (isGuestCardHandled(propertyId, localNextActionsRef.current, sessionConfirmed)) {
      proceed()
      return
    }
    void hasConfirmedGuestCardTimeline(lead.id, propertyId).then((confirmed) => {
      if (confirmed) {
        proceed()
        return
      }
      // Known property, not handled → Step 2 (guest card Yes/No).
      setGuestCardGuard({
        lead,
        targetStage,
        favId: propertyId,
        proceed,
        view: { step: "guest-card", clientName, propertyName: guestCardPropertyName(propertyId), propertyAddress: guestCardPropertyAddress(propertyId) },
      })
    })
  }

  // Step 1 — agent picked an EXISTING favorite as the applied property (provisional).
  function guardSelectFavorite(favorite: { id: number | string; property_name?: string | null; property_address?: string | null }) {
    guardAdvanceToGuestCard({
      kind: "favorite",
      favId: favorite.id,
      name: (favorite.property_name || favorite.property_address || "this property").toString(),
    })
  }

  // Step 1 — agent picked a SEARCHED (canonical Places) property (provisional). No
  // favorite row is created yet; the canonical identity is materialized at completion.
  function guardSelectSearched(match: { placeId: string; name: string; address: string | null }) {
    guardAdvanceToGuestCard({ kind: "property", propertyUrl: placeUrl(match.placeId), name: match.name, address: match.address })
  }

  // Step 1 — the Map search's failed-search "+ Add New Property": open the EXISTING
  // Add Property form (seeded with the typed text); on save it hands back name/url.
  function guardOpenAddProperty(typed: string) {
    setGuardAddProperty({ seed: typed })
  }
  function guardAddPropertySaved(p: { propertyName: string; propertyUrl: string }) {
    setGuardAddProperty(null)
    guardAdvanceToGuestCard({ kind: "property", propertyUrl: p.propertyUrl, name: p.propertyName })
  }

  // Step 2 — "Change property": return to the approved Step 1 search WITHOUT closing
  // the workflow or moving the client. The prior selection is provisional (nothing
  // was written), so this simply reopens Step 1; picking a new property overwrites
  // the pending selection. Client Favorites are rebuilt from live state.
  function guardBackToProperty() {
    const g = guestCardGuard
    if (!g) return
    const favorites = localFavoritesRef.current.filter((f: any) => String(f.lead_id) === String(g.lead.id) && isClientFavorite(f))
    // Seed Step 1 with the property being changed from (the current Step-2 name), so
    // the agent sees what they're changing before picking a different property.
    const seedQuery = g.view.step === "guest-card" ? g.view.propertyName : undefined
    setGuestCardGuard({
      ...g,
      favId: null,
      pending: undefined,
      view: { step: "property", clientName: g.view.clientName, favorites, seedQuery },
    })
  }

  // Step 2 — "Yes": finalize the chosen property (create favorite/Top Pick now, at
  // completion), record the guest card as sent (truthful agent-confirmed guest_card
  // timeline event — never a fabricated system send), then proceed.
  function guardGuestSent() {
    const g = guestCardGuard
    setGuestCardGuard(null)
    if (!g) return
    void (async () => {
      const resolved = await guardResolveSelection(g)
      if (!resolved) return
      const { favId, favName } = resolved
      // Canonical Guest Card completion (completes the property-scoped email_guest_card
      // AND records the guest_card timeline once — Last Action "Guest Card Sent",
      // Closed guard satisfied). "Yes" = the agent confirms it was already sent.
      await completeGuestCardSent(g.lead, favId, favName, { source: "agent_confirmed_external" })
      // Only NOW, after successful completion, record the applied property (Check App).
      await guardRecordAppliedProperty(g, favId, favName)
      g.proceed()
    })()
  }

  // Step 2 — "No": resolve the chosen property and its per-property email_guest_card,
  // then open the EXISTING Guest Card composer. Application-specific writes are
  // DEFERRED: the Check App association and the move to Applied happen only when the
  // guest card is actually SENT (handleGuestCardSent → completeGuestCardSent → onSent).
  // Cancelling the composer therefore leaves the lead NOT applied, no check_application,
  // and only the open property-scoped email_guest_card (so "Send Guest Card · {Property}"
  // remains/reappears as the Next Action) plus the minimal favorite identity it needs.
  function guardGuestSendNow() {
    const g = guestCardGuard
    setGuestCardGuard(null)
    if (!g) return
    const proceed = g.proceed
    void (async () => {
      const resolved = await guardResolveSelection(g)
      if (!resolved) return
      const { favId, favName, fav } = resolved
      if (!fav) return
      // Ensure the per-property email_guest_card action exists (dedup inside), so the
      // composer can complete it and it can surface as Next Action if the composer is
      // cancelled. This is NOT an application write — it's the guest-card action itself.
      let actionId: number | string | null =
        localNextActionsRef.current.find(
          (a: any) => String(a.lead_id) === String(g.lead.id) && String(a.action_key ?? "") === "email_guest_card" && String(a.property_id ?? "") === String(favId),
        )?.id ?? null
      if (actionId == null && !isDemoLeadId(g.lead.id)) {
        const created = await createGuestCardForProperty(supabase, g.lead.id, fav)
        if (created) {
          setLocalNextActions((prev) => [...prev, created])
          actionId = created.id
        }
      }
      openGuestCardComposer(g.lead, fav, null, actionId)
      // On SEND (not cancel): record the applied property (Check App), THEN continue
      // the deferred move to Applied. handleGuestCardSent completes the guest card +
      // records history first, then invokes this.
      setGuestCard((prev) =>
        prev
          ? {
              ...prev,
              onSent: () => {
                void (async () => {
                  await guardRecordAppliedProperty(g, favId, favName)
                  proceed()
                })()
              },
            }
          : prev,
      )
    })()
  }

  // ── Confirm Lease (Approved → Lease Signed → Closed) ────────────────────────
  // Open the "Did the client sign their lease?" confirmation. Reaching 'closed'
  // requires the explicit "Yes, Lease Signed" — approval alone never closes. The
  // Guest Card backstop runs FIRST (before the modal opens), so a lease can never
  // be confirmed for a property whose guest card was never handled.
  function handleConfirmLease(lead: any, args: { action: any }) {
    if (!lead || !args.action) return
    runGuestCardGuard(lead.id, "closed", () => setConfirmLease({ lead, action: args.action }))
  }
  async function confirmLeaseSigned() {
    const cl = confirmLease
    setConfirmLease(null)
    if (!cl) return
    const now = new Date().toISOString()
    const { lead, action } = cl
    let leadPatch: any = {}
    let merged = localNextActionsRef.current
    await completeConfirmLease({
      lead,
      confirmAction: { id: action.id, property_id: action.property_id ?? null, property_name: action.property_name ?? null },
      now,
      method: projectionMethod,
      avgCommission,
      onOptimistic: (patch) => {
        leadPatch = patch.leadPatch
        merged = merged.map((a: any) =>
          patch.completedConfirmLeaseId != null && String(a.id) === String(patch.completedConfirmLeaseId)
            ? { ...a, completed: true, completed_at: now, status: "completed" }
            : a,
        )
      },
      onActionCreated: (invoiceAction) => {
        merged = [...merged, invoiceAction]
      },
    })
    setLocalNextActions(merged)
    // _justDropped pins the card as it lands in Closed (same treatment as Applied).
    const updatedLead = { ...lead, ...leadPatch }
    setLocalLeads((prev) =>
      prev.map((l) => (String(l.id) === String(lead.id) ? { ...l, ...leadPatch, _justDropped: true } : { ...l, _justDropped: false })),
    )
    postCompanionActiveClient(updatedLead, merged)
  }

  // ── Get Invoice Details (Closed → collect lease/commission info) ────────────
  // Open the compact intake modal for the Closed lead's Top Pick. `action` is the
  // open get_invoice_details row; the property is resolved from the Top Pick.
  function openGetInvoiceDetails(lead: any, action: any) {
    if (!lead) return
    const property =
      localFavoritesRef.current.find((f: any) => String(f.id) === String(lead.top_pick_favorite_id)) ??
      localFavoritesRef.current.find((f: any) => String(f.id) === String(action?.property_id)) ??
      (action?.property_name ? { property_name: action.property_name } : null)
    setGetInvoice({ lead, action, property })
  }
  function handleGetInvoiceDetails(lead: any, args: { action: any }) {
    openGetInvoiceDetails(lead, args.action)
  }
  // Save Invoice Details → persist the canonical invoice_* fields (one update),
  // update the section immediately (localLeads), and COMPLETE the get_invoice_details
  // action (Save is the completion trigger — decoupled from invoice_submitted). The
  // lead stays Closed and the Top Pick/property association is untouched. No stage
  // change, no duplicate action.
  async function saveInvoiceDetails(patch: Record<string, unknown>) {
    const gi = getInvoice
    setGetInvoice(null)
    if (!gi) return
    const { lead } = gi
    const now = new Date().toISOString()
    const demo = isDemoLeadId(lead.id)
    // 1) Persist the invoice_* fields to the lead. [real only]
    if (!demo) {
      const { error } = await supabase.from("leads").update(patch).eq("id", lead.id)
      if (error) console.error("[invoice] save invoice details failed:", error.message)
    }
    // 2) Update the section immediately (same canonical lead object).
    const updatedLead = { ...lead, ...patch }
    setLocalLeads((prev) => prev.map((l) => (String(l.id) === String(lead.id) ? { ...l, ...patch } : l)))
    // 3) Complete the get_invoice_details action (the terminal closing action).
    const inv =
      (gi.action && !gi.action.completed ? gi.action : null) ??
      localNextActionsRef.current.find(
        (a: any) =>
          String(a.lead_id) === String(lead.id) &&
          !a.completed &&
          (String(a.action_key ?? "") === "get_invoice_details" || String(a.title ?? "").trim().toLowerCase() === "get invoice details"),
      )
    let merged = localNextActionsRef.current
    if (inv) {
      if (!demo) {
        const { error } = await supabase
          .from("lead_next_actions")
          .update({ completed: true, completed_at: now, status: "completed" })
          .eq("id", inv.id)
        if (error) console.error("[invoice] complete get_invoice_details failed:", error)
      }
      merged = merged.map((a: any) =>
        String(a.id) === String(inv.id) ? { ...a, completed: true, completed_at: now, status: "completed" } : a,
      )
    }
    // 4) Create the next canonical closing action: Send Invoice, property-scoped to
    //    the Top Pick. Deduped on action_key → re-saving never doubles it.
    const propertyId = inv?.property_id ?? lead.top_pick_favorite_id ?? gi.property?.id ?? null
    const propFav = localFavoritesRef.current.find((f: any) => String(f.id) === String(propertyId))
    const propertyName = inv?.property_name ?? propFav?.property_name ?? gi.property?.property_name ?? null
    const alreadyOpen = merged.some(
      (a: any) => String(a.lead_id) === String(lead.id) && !a.completed && String(a.action_key ?? "") === "send_invoice",
    )
    let sendAction: any = null
    if (!alreadyOpen) {
      if (demo) {
        sendAction = {
          id: `demo-act-send-invoice-${now}`, lead_id: lead.id, title: "Send Invoice", due_at: now, priority: "medium",
          property_id: propertyId, property_name: propertyName, action_key: "send_invoice", action_type: "workflow", origin: "workflow", completed: false, status: "open",
        }
      } else {
        sendAction = await createWorkflowActionIfNeeded(supabase, lead.id, { title: "Send Invoice", dueAt: now, actionKey: "send_invoice", propertyId, propertyName })
      }
      if (sendAction) merged = [...merged, sendAction]
    }
    setLocalNextActions(merged)
    postCompanionActiveClient(updatedLead, merged)
  }

  // ── Send Invoice (Closed → email the invoice → confirm sent) ────────────────
  // Open the composer for the Closed lead's Top Pick. `action` is the open
  // send_invoice row; the property is resolved from the Top Pick.
  function openSendInvoice(lead: any, action: any) {
    if (!lead) return
    const property =
      localFavoritesRef.current.find((f: any) => String(f.id) === String(lead.top_pick_favorite_id)) ??
      localFavoritesRef.current.find((f: any) => String(f.id) === String(action?.property_id)) ??
      (action?.property_name ? { property_name: action.property_name } : null)
    setSendInvoice({ lead, action, property })
  }
  function handleSendInvoice(lead: any, args: { action: any }) {
    openSendInvoice(lead, args.action)
  }
  // Open Email fired → the invoice email opened, but that does NOT prove it was
  // sent. Close the composer and ask for explicit confirmation.
  function handleInvoiceEmailOpened() {
    const si = sendInvoice
    setSendInvoice(null)
    if (!si) return
    setConfirmInvoiceSent({ lead: si.lead, action: si.action })
  }
  // "Yes, Invoice Sent" → complete send_invoice, set the durable Invoice Sent state
  // (invoice_submitted), record the immutable timeline event. Lead stays Closed,
  // Top Pick unchanged. ("Not Yet" simply closes — send_invoice stays open.)
  async function confirmInvoiceSentYes() {
    const ci = confirmInvoiceSent
    setConfirmInvoiceSent(null)
    if (!ci) return
    const { lead, action } = ci
    const now = new Date().toISOString()
    const demo = isDemoLeadId(lead.id)
    if (!demo) {
      if (action?.id != null) {
        const { error } = await supabase.from("lead_next_actions").update({ completed: true, completed_at: now, status: "completed" }).eq("id", action.id)
        if (error) console.error("[send-invoice] complete send_invoice failed:", error)
      }
      const { error: leadErr } = await supabase.from("leads").update({ invoice_submitted: true }).eq("id", lead.id)
      if (leadErr) console.error("[send-invoice] set invoice_submitted failed:", leadErr.message)
    }
    recordTimelineEvent({
      leadId: lead.id,
      type: "invoice_sent",
      occurredAt: now,
      metadata: { send_action_id: action?.id ?? null, property_id: action?.property_id ?? null, property_name: action?.property_name ?? null },
    })
    let merged = localNextActionsRef.current.map((a: any) =>
      action?.id != null && String(a.id) === String(action.id) ? { ...a, completed: true, completed_at: now, status: "completed" } : a,
    )
    // Create the terminal closing action: Confirm Payment (commission_paid),
    // property-scoped to the Top Pick. Deduped on action_key → no duplicates.
    const propertyId = action?.property_id ?? lead.top_pick_favorite_id ?? null
    const propFav = localFavoritesRef.current.find((f: any) => String(f.id) === String(propertyId))
    const propertyName = action?.property_name ?? propFav?.property_name ?? null
    const cpOpen = merged.some((a: any) => String(a.lead_id) === String(lead.id) && !a.completed && String(a.action_key ?? "") === "commission_paid")
    let cpAction: any = null
    if (!cpOpen) {
      if (demo) {
        cpAction = {
          id: `demo-act-commission-paid-${now}`, lead_id: lead.id, title: "Confirm Payment", due_at: now, priority: "medium",
          property_id: propertyId, property_name: propertyName, action_key: "commission_paid", action_type: "workflow", origin: "workflow", completed: false, status: "open",
        }
      } else {
        cpAction = await createWorkflowActionIfNeeded(supabase, lead.id, { title: "Confirm Payment", dueAt: now, actionKey: "commission_paid", propertyId, propertyName })
      }
      if (cpAction) merged = [...merged, cpAction]
    }
    setLocalNextActions(merged)
    const updatedLead = { ...lead, invoice_submitted: true }
    setLocalLeads((prev) => prev.map((l) => (String(l.id) === String(lead.id) ? { ...l, invoice_submitted: true } : l)))
    postCompanionActiveClient(updatedLead, merged)
  }

  // ── Confirm Payment (Closed → commission received) ──────────────────────────
  // Open the "Did you receive the commission payment?" confirmation for the Closed
  // lead's Top Pick. `action` is the open commission_paid row.
  function handleConfirmPayment(lead: any, args: { action: any }) {
    if (!lead || !args.action) return
    setConfirmPayment({ lead, action: args.action })
  }
  // Create the Future Lease Follow-Up — the client-retention Next Action that closes
  // the loop once ALL closing obligations are done (No Incentive / Free Movers → at
  // Commission Paid; Cash Rebate → after Rebate Sent). Property-scoped to the leased
  // Top Pick, deduped on action_key (never two per lead). Due ~90 days before the
  // estimated lease end (Lease Start + Lease Term − 90d, 9 AM local). If the term is
  // legacy/unparseable the date can't be derived — we surface it NOW (due = now) so
  // the agent can set a real date, rather than inventing a lease expiration.
  async function addLeaseFollowUp(lead: any, action: any, merged: any[], demo: boolean): Promise<any[]> {
    const already = merged.some(
      (a: any) => String(a.lead_id) === String(lead.id) && String(a.action_key ?? "") === "lease_follow_up",
    )
    if (already) return merged
    const propertyId = action?.property_id ?? lead.top_pick_favorite_id ?? null
    const propFav = localFavoritesRef.current.find((f: any) => String(f.id) === String(propertyId))
    const propertyName = action?.property_name ?? propFav?.property_name ?? null
    const derived = leaseFollowUpDueAt(lead.invoice_lease_start_date, lead.invoice_lease_term, timeZone, workHours)
    const dueAt = derived ?? new Date().toISOString()
    let lfAction: any = null
    if (demo) {
      lfAction = {
        id: `demo-act-lease-follow-up-${dueAt}`, lead_id: lead.id, title: "Future Lease Follow-Up", due_at: dueAt, priority: "medium",
        property_id: propertyId, property_name: propertyName, action_key: "lease_follow_up", action_type: "workflow", origin: "workflow", completed: false, status: "open",
      }
    } else {
      lfAction = await createWorkflowActionIfNeeded(supabase, lead.id, { title: "Future Lease Follow-Up", dueAt, actionKey: "lease_follow_up", propertyId, propertyName })
    }
    return lfAction ? [...merged, lfAction] : merged
  }

  // "Yes, Commission Paid" → complete commission_paid, set the durable state
  // (invoice_commission_paid), record the immutable timeline event. Lead stays
  // Closed, Top Pick unchanged. ("Not Yet" simply closes — commission_paid stays open.)
  async function confirmPaymentYes() {
    const cp = confirmPayment
    setConfirmPayment(null)
    if (!cp) return
    const { lead, action } = cp
    const now = new Date().toISOString()
    const demo = isDemoLeadId(lead.id)
    if (!demo) {
      if (action?.id != null) {
        const { error } = await supabase.from("lead_next_actions").update({ completed: true, completed_at: now, status: "completed" }).eq("id", action.id)
        if (error) console.error("[commission-paid] complete commission_paid failed:", error)
      }
      const { error: leadErr } = await supabase.from("leads").update({ invoice_commission_paid: true }).eq("id", lead.id)
      if (leadErr) console.error("[commission-paid] set invoice_commission_paid failed:", leadErr.message)
    }
    recordTimelineEvent({
      leadId: lead.id,
      type: "commission_paid",
      occurredAt: now,
      metadata: { commission_action_id: action?.id ?? null, property_id: action?.property_id ?? null, property_name: action?.property_name ?? null },
    })
    let merged = localNextActionsRef.current.map((a: any) =>
      action?.id != null && String(a.id) === String(action.id) ? { ...a, completed: true, completed_at: now, status: "completed" } : a,
    )
    // Client Incentive branch. Cash Rebate → the client is owed money back, so create
    // the terminal Send Rebate action (property-scoped to the Top Pick, deduped on
    // action_key → no duplicates). Free Movers and No Client Incentive create nothing:
    // commission_paid ends the closing branch (the DTO no longer fabricates a stray
    // "Get Invoice Details"). Setup Movers is intentionally NOT handled here — it will
    // be scheduled earlier (post-lease, before move-in) in a separate pass.
    if (String(lead.invoice_rebate_type ?? "") === "Cash Rebate") {
      const propertyId = action?.property_id ?? lead.top_pick_favorite_id ?? null
      const propFav = localFavoritesRef.current.find((f: any) => String(f.id) === String(propertyId))
      const propertyName = action?.property_name ?? propFav?.property_name ?? null
      const rebateOpen = merged.some(
        (a: any) => String(a.lead_id) === String(lead.id) && !a.completed && String(a.action_key ?? "") === "send_rebate",
      )
      if (!rebateOpen) {
        let rebateAction: any = null
        if (demo) {
          rebateAction = {
            id: `demo-act-send-rebate-${now}`, lead_id: lead.id, title: "Send Rebate", due_at: now, priority: "medium",
            property_id: propertyId, property_name: propertyName, action_key: "send_rebate", action_type: "workflow", origin: "workflow", completed: false, status: "open",
          }
        } else {
          rebateAction = await createWorkflowActionIfNeeded(supabase, lead.id, { title: "Send Rebate", dueAt: now, actionKey: "send_rebate", propertyId, propertyName })
        }
        if (rebateAction) merged = [...merged, rebateAction]
      }
    } else {
      // No Client Incentive / Free Movers → Commission Paid is the last closing
      // obligation, so the Future Lease Follow-Up is created now. (Cash Rebate defers
      // it to Rebate Sent, since Send Rebate is still outstanding here.)
      merged = await addLeaseFollowUp(lead, action, merged, demo)
    }
    setLocalNextActions(merged)
    const updatedLead = { ...lead, invoice_commission_paid: true }
    setLocalLeads((prev) => prev.map((l) => (String(l.id) === String(lead.id) ? { ...l, invoice_commission_paid: true } : l)))
    postCompanionActiveClient(updatedLead, merged)
  }

  // ── Send Rebate (Cash Rebate → confirm the rebate was sent) ─────────────────
  // Open the "Send Rebate · {Property}" confirmation for the Closed lead's Top Pick.
  // `action` is the open send_rebate row. Locator Beast sends NO money — this is a
  // workflow confirmation that the agent sent the rebate via their own method.
  function handleSendRebate(lead: any, args: { action: any }) {
    if (!lead || !args.action) return
    setConfirmRebate({ lead, action: args.action })
  }
  // "Mark Rebate Sent" → complete exactly the open send_rebate, record the immutable
  // rebate_sent timeline event (no leads.* flag — the completed action IS the durable
  // state), keep the lead Closed, preserve Top Pick + all invoice info + Commission
  // Paid. Terminal for this pass (no Setup Movers / Archive / new action created).
  async function confirmRebateSent() {
    const cr = confirmRebate
    setConfirmRebate(null)
    if (!cr) return
    const { lead, action } = cr
    const now = new Date().toISOString()
    const demo = isDemoLeadId(lead.id)
    if (!demo && action?.id != null) {
      const { error } = await supabase.from("lead_next_actions").update({ completed: true, completed_at: now, status: "completed" }).eq("id", action.id)
      if (error) console.error("[send-rebate] complete send_rebate failed:", error)
    }
    recordTimelineEvent({
      leadId: lead.id,
      type: "rebate_sent",
      occurredAt: now,
      metadata: {
        rebate_action_id: action?.id ?? null,
        property_id: action?.property_id ?? null,
        property_name: action?.property_name ?? null,
        rebate_amount: lead.invoice_rebate_amount ?? null,
      },
    })
    let merged = localNextActionsRef.current.map((a: any) =>
      action?.id != null && String(a.id) === String(action.id) ? { ...a, completed: true, completed_at: now, status: "completed" } : a,
    )
    // Rebate Sent is the LAST closing obligation for a Cash Rebate lead → now create
    // the Future Lease Follow-Up (deduped, property-scoped, ~90d before lease end).
    const current = localLeadsRef.current.find((l: any) => String(l.id) === String(lead.id)) ?? lead
    merged = await addLeaseFollowUp(current, action, merged, demo)
    setLocalNextActions(merged)
    // No leads.* write — the completed send_rebate row is the durable Rebate Sent
    // state. Re-post so Companion/Workspace reflect the new Last Action + Next Action.
    postCompanionActiveClient(current, merged)
  }

  // ── Canonical contact appliers — the ONE implementation used by BOTH the
  // Companion verb path and the Kanban-drag centered CRM modal. No duplication:
  // both presentations call these. ──────────────────────────────────────────
  //
  // "Yes, Contacted": canonical first contact. Advances only a NEW lead (New →
  // Contacted), pins the card to the top of Contacted, and re-posts so Companion/
  // Kanban/Agenda/Lead Panel refresh — identical to the existing verb behavior.
  function applyFirstContact(lead: any, method: "call" | "text") {
    // Successful contact applies to a fresh New lead OR a Contacted lead still in
    // the pre-list Contact FU chase (reached-during-chase). A lead already past the
    // pre-list phase (Searching+, or Contacted with no open chase) is not
    // re-processed here — success there is not a first-contact milestone.
    const openContactFu = localNextActionsRef.current.filter(
      (a: any) =>
        String(a.lead_id) === String(lead.id) &&
        !a.completed &&
        String(a.status ?? "") !== "canceled" &&
        ["contact_follow_up_1", "contact_follow_up_2", "contact_follow_up_3"].includes(String(a.action_key ?? ""))
    )
    const reachedDuringChase = lead.crm_status === "contacted" && openContactFu.length > 0
    if (lead.crm_status !== "new" && !reachedDuringChase) return

    // Optimistically supersede the open Contact FU locally (recordFirstContact
    // cancels it in the DB) so the chase stops showing immediately; Build List
    // arrives via onWorkflowAction below.
    if (reachedDuringChase) {
      const ids = new Set(openContactFu.map((a: any) => String(a.id)))
      setLocalNextActions((prev) =>
        prev.map((a: any) => (ids.has(String(a.id)) ? { ...a, status: "canceled" } : a))
      )
    }

    recordFirstContact({
      lead,
      method,
      timeZone,
      workHours,
      onOptimistic: (updated) => {
        setLocalLeads((prev) =>
          prev.map((l) =>
            String(l.id) === String(updated.id)
              ? { ...l, ...updated, _justDropped: true }
              : { ...l, _justDropped: false }
          )
        )
        postCompanionActiveClient({ ...lead, ...updated }, localNextActionsRef.current)
      },
      onWorkflowAction: (a) => {
        setLocalNextActions((prev) => [...prev, a])
        const merged = [...localNextActionsRef.current, a]
        const updatedLead = localLeadsRef.current.find((l: any) => String(l.id) === String(lead.id)) ?? lead
        postCompanionActiveClient(updatedLead, merged)
      },
    })
  }

  // Pending outreach — a New lead was called (no answer) or texted (sent) but NOT
  // reached. The ONE implementation behind BOTH the No Answer and Text Sent
  // outcomes, for BOTH presentations (Companion verb + Kanban-drag modal). Routes
  // through the canonical recordPendingOutreach (timeline event + New → Contacted
  // advance with skipWorkflowAction + the +2-day Contact FU1 row). A completed
  // attempt now advances New → Contacted (Contacted = "≥1 attempt"), but its
  // successor is Contact FU1 — NEVER Build List (that stays the reached path) —
  // and it never writes first_text_sent_at (kept truthful for the reached anchor).
  function applyPendingOutreach(lead: any, method: "call" | "text", outcome: "no-answer" | "text-sent") {
    // This outreach is happening on the lead the user is looking at in the
    // Companion / drag modal right now — so it IS the lead the Companion is
    // showing. Record that so the refreshes below reach it even when the CRM
    // workspace has been closed (selectedLeadId === null) and the panel is
    // running purely on its last-broadcast client.
    companionLeadIdRef.current = lead.id
    setCompanionLeadId(lead.id)

    // Optimistic outreach → Companion shows the Last Action ("Called — No Answer"
    // / "Sent Text") and Status ("No Answer" / "Waiting for Reply") immediately,
    // before the async Follow Up row lands.
    const occurredAt = new Date().toISOString()
    const type = outcome === "text-sent" ? "text_sent" : "contact_attempt"
    const nextMap = { ...latestOutreachRef.current, [String(lead.id)]: { type, method, occurredAt } }
    latestOutreachRef.current = nextMap
    setLatestOutreach(nextMap)
    postCompanionActiveClient(lead, localNextActionsRef.current)

    void recordPendingOutreach({
      lead,
      method,
      outcome,
      timeZone,
      workHours,
      onOptimistic: (updated) => {
        // New → Contacted advance (only fires when the lead was New). Merge the
        // stage so the Kanban card moves to Contacted immediately, mirroring
        // applyFirstContact's optimistic update.
        setLocalLeads((prev) =>
          prev.map((l) =>
            String(l.id) === String(updated.id)
              ? { ...l, ...updated, _justDropped: true }
              : { ...l, _justDropped: false }
          )
        )
        postCompanionActiveClient({ ...lead, ...updated }, localNextActionsRef.current)
      },
      onFollowUpAction: (row) => {
        setLocalNextActions((prev) => [...prev, row])
        const merged = [...localNextActionsRef.current, row]
        // Re-post with the (now Contacted) lead from local state so the Companion
        // reflects both the advanced stage and the new Contact FU1 row.
        const updatedLead = localLeadsRef.current.find((l: any) => String(l.id) === String(lead.id)) ?? lead
        postCompanionActiveClient(updatedLead, merged)
      },
    })
  }
  // "No Answer" / "Text Sent" — thin canonical entry points onto the shared
  // applier above (kept as named handlers so the drag modal and verb bridge read
  // clearly and to preserve the "No Answer = call attempt" pairing).
  function applyContactAttempt(lead: any, method: "call" | "text") {
    applyPendingOutreach(lead, method, "no-answer")
  }
  function applyTextSent(lead: any, method: "call" | "text") {
    applyPendingOutreach(lead, method, "text-sent")
  }

  // ── Kanban-drag centered CRM modal handlers ────────────────────────────────
  // Step 1 (choose-method) → Step 2 (confirm-result), both bound to the captured
  // dragContact identity. Call/Text use the SAME communication mechanism (an
  // anchor click on the CRM page, within this gesture); Yes/No Answer feed the
  // SAME canonical appliers above.
  function dragChooseMethod(method: "call" | "text") {
    const dc = dragContact
    if (!dc) return
    // Prefill the ONE canonical intro SMS when texting a still-New lead (built from
    // the lead's existing fields + locator first name). NOT contact — Text → Yes,
    // Sent semantics are unchanged. Blank sms for call / non-New, exactly as before.
    const lead = localLeadsRef.current.find((l: any) => String(l.id) === String(dc.leadId))
    const body =
      method === "text" && lead && lead.crm_status === "new"
        ? buildIntroSmsBody({
            firstName: formatPersonName(lead.first_name) || "",
            locatorFirstName: (agent?.name ?? "").trim().split(/\s+/)[0] ?? "",
            propertyType: lead.property_type,
            beds: lead.beds,
            baths: lead.baths,
            moveDate: lead.move_date,
          }, localFollowUpTemplates)
        : undefined
    launchExternalProtocol(dialUrl(method, dc.phone, body)) // tel:/sms: from the CRM page
    setDragContact({ ...dc, method, phase: "confirm-result" })
  }
  function dragResolve(outcome: "yes" | "no-answer") {
    const dc = dragContact
    setDragContact(null)
    if (!dc || !dc.method) return
    const lead = localLeadsRef.current.find((l: any) => String(l.id) === String(dc.leadId))
    if (!lead) return
    if (outcome === "yes") applyFirstContact(lead, dc.method)
    else applyContactAttempt(lead, dc.method)
  }
  // Text path — "Did you text …?" → "Yes, Sent". Feeds the SAME canonical
  // pending-outreach applier (Follow Up + text_sent timeline event → Status
  // "Waiting for Reply"). A sent text is NOT "Yes, Contacted": no recordFirstContact,
  // no New → Contacted, no Build List — the lead stays New.
  function dragResolveTextSent() {
    const dc = dragContact
    setDragContact(null)
    if (!dc || !dc.method) return
    const lead = localLeadsRef.current.find((l: any) => String(l.id) === String(dc.leadId))
    if (!lead) return
    applyTextSent(lead, dc.method)
  }

  // The panel posts a verb request (panel → chrome.storage → content script →
  // window.postMessage). We run the SAME canonical cascade the Lead Panel uses
  // (lib/leads/contactWorkflow), update local CRM state (Kanban + Agenda re-render
  // from localLeads/localNextActions), and re-post the active client so Companion
  // reflects the result — no extra taps, no manual refresh. SECURITY: same-origin
  // + source-tag checked, and this only performs what the authenticated user can
  // already do from this page; it never grants new capability to page scripts.
  useEffect(() => {
    // The Tour Follow-Up outcome modal hand-off, resolved from the rung the Companion
    // captured. TWO entry points reach it and they must resolve identically, so it
    // lives here once rather than being copied: the CONFIRMED send ("Yes, Sent" →
    // complete-follow-up, below) and the explicit `open-tour-follow-up` verb, which
    // Beast Voice still posts. Falls back to the lead's open rung when no id came
    // through, exactly as the verb handler always did.
    // A Beast Companion button must never be a no-op. Every "open the modal" verb
    // targets a specific row id, and when that row cannot be resolved the handler
    // used to simply `return` — so the locator clicked and nothing happened, in the
    // CRM or the panel. That is the symptom the answered-application ranking bug
    // surfaced through (the panel's computed `computed-<leadId>` id has no row behind
    // it), and it is the same symptom a stale panel produces on its own when the row
    // was completed in another tab or on another device.
    //
    // Fixing the ranking removes the cause; this removes the silence. Say what
    // happened in the error toast the CRM already has, and re-push the active client
    // so the panel re-reads what the CRM actually holds — which is what makes the
    // dead click self-healing rather than merely explained.
    function companionStepUnavailable(lead: any, label: string, because?: string): void {
      const who = String(lead?.first_name ?? "").trim() || "this client"
      setStageError(
        `Couldn't open ${label} — ${because ?? `that step is no longer open for ${who}`}. Beast Companion has been refreshed.`,
      )
      postCompanionActiveClient({ ...lead }, localNextActionsRef.current)
    }

    function openTourFollowUpForAction(lead: any, actionId: unknown, fromConfirmedSend = false): void {
      const tf =
        localNextActionsRef.current.find((a: any) => actionId != null && String(a.id) === String(actionId)) ??
        localNextActionsRef.current.find(
          (a: any) => String(a.lead_id) === String(lead.id) && !a.completed && isTourFollowUpRow(a)
        )
      if (!tf) {
        companionStepUnavailable(lead, "Tour Follow-Up")
        return
      }
      const propId = (tf as any).property_id
      const fav =
        localFavoritesRef.current.find((f: any) => String(f.id) === String(propId)) ??
        { id: propId, property_name: (tf as any).property_name }
      // The tour this follow-up is about (this property's active/completed tour).
      const tour = localToursRef.current.find(
        (t: any) => String(t.lead_id) === String(lead.id) && String(t.property_id ?? "") === String(propId) && t.status !== "canceled"
      )
      if (!tour) {
        companionStepUnavailable(lead, "Tour Follow-Up", "there is no tour on record for that property")
        return
      }
      openTourFollowUp(lead, tour, fav, (tf as any).id, fromConfirmedSend)
    }

    function onVerb(e: MessageEvent) {
      if (e.source !== window || e.origin !== window.location.origin) return
      const d: any = e.data
      if (!d || d.source !== COMPANION_MSG_SOURCE || d.type !== "workflow-verb") return
      const payload = d.payload || {}
      if (
        payload.verb !== "contact" &&
        payload.verb !== "contact-attempt" &&
        payload.verb !== "text-sent" &&
        payload.verb !== "start-build-list" &&
        payload.verb !== "open-locator-beast" &&
        payload.verb !== "complete-build-list" &&
        payload.verb !== "complete-send-list" &&
        payload.verb !== "complete-follow-up" &&
        payload.verb !== "complete-setup-tour" &&
        payload.verb !== "add-task" &&
        payload.verb !== "edit-task" &&
        payload.verb !== "save-voicemail" &&
        payload.verb !== "reset-voicemail" &&
        payload.verb !== "open-guest-card" &&
        payload.verb !== "open-tour-follow-up" &&
        payload.verb !== "open-apply" &&
        payload.verb !== "open-check-application" &&
        payload.verb !== "open-confirm-lease" &&
        payload.verb !== "open-invoice-details" &&
        payload.verb !== "open-send-invoice" &&
        payload.verb !== "open-commission-paid" &&
        payload.verb !== "open-send-rebate" &&
        payload.verb !== "add-recommendation" &&
        payload.verb !== "add-favorite" &&
        payload.verb !== "move-to-recommendation" &&
        payload.verb !== "move-to-favorite" &&
        payload.verb !== "remove-recommendation" &&
        payload.verb !== "edit-client" &&
        payload.verb !== "edit-templates" &&
        // Was MISSING, which made the handler below (search "automated-texting")
        // unreachable: the Companion's Automated Texts toggle posted the verb,
        // this gate dropped it, and the switch silently did nothing. A handled
        // verb absent from this list is the one way to add dead code here, so
        // scripts/leads/companionVerbAllowList.test.ts now pins every handled
        // verb to this gate.
        payload.verb !== "automated-texting"
      )
        return

      // Edit Follow-up Templates (Companion launcher) — workspace-level, no lead.
      // Handle BEFORE the lead lookup and return; opens the CRM template editor.
      // Purely content: touches no workflow, Next Action, stage, or timing.
      if (payload.verb === "edit-templates") {
        setEditTemplatesOpen(true)
        return
      }

      const lead = localLeadsRef.current.find((l: any) => String(l.id) === String(payload.leadId))
      if (!lead) return

      // A verb ARRIVING for this lead proves Companion is showing it — the panel
      // only ever sends verbs for its own displayed client. Adopt that as the
      // shown-lead identity before any handler runs.
      //
      // Without this, the post-write re-broadcast below could not fire from the
      // the external property site path. companionLeadIdRef is otherwise set only when
      // the CRM ITSELF selects a lead, but Companion restores its last client
      // from chrome.storage and survives a CRM reload — so an agent working on a
      // the external site tab could hold a client the CRM page had never selected. The ref was
      // then null, postCompanionActiveClient's identity guard rejected the
      // refresh, and "+ Recommendation" wrote the row yet never became
      // "✓ Recommended" because Companion was never told.
      //
      // The Google/Property Explorer path is unaffected by construction: there
      // the agent is in the CRM with the lead selected, so the ref already equals
      // payload.leadId and this assignment writes the value it already holds.
      companionLeadIdRef.current = lead.id
      setCompanionLeadId(lead.id)

      // Automated Texts On/Off (Companion Client tab). The Companion is a launcher:
      // it posts the verb, the CRM performs the authoritative flip through the same
      // server enrollment route the Client Workspace uses (service-role write, dual
      // gate). Only reachable when the account is authorized (the Companion hides
      // the control otherwise). Updates local state so the CRM + Companion stay in
      // sync. Inert — enrollment only, never a send.
      if (payload.verb === "automated-texting") {
        const enabled = (payload as { enabled?: unknown }).enabled === true
        void (async () => {
          try {
            const res = await fetch(`/api/leads/${lead.id}/automated-texting`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ enabled }),
            })
            if (res.ok) {
              setLocalLeads((prev) => prev.map((l: any) => (String(l.id) === String(lead.id) ? { ...l, followup_opt_in: enabled } : l)))
            }
          } catch {
            /* leave prior state on failure */
          }
        })()
        return
      }

      // Edit Client (Companion hamburger). Open the shared LeadFormModal in edit
      // mode, pre-populated from THIS lead. The modal saves via a direct UPDATE by
      // lead.id — no insert, no duplicate — and its onLeadSaved (below) writes the
      // updated row back into localLeads and re-broadcasts the active-client DTO so
      // Companion and the next Unleash list pick up the new criteria. Companion
      // itself stays read-only; the CRM performs the write.
      if (payload.verb === "edit-client") {
        setEditLead(lead)
        return
      }

      // "Build List" START — the agent chose a tool in the panel's Build List
      // chooser; here we advance the workflow Contacted → Searching WITHOUT
      // creating Send List and WITHOUT completing build_list (it stays the open
      // action). Pin the card to the top of Searching and re-post so
      // Companion/Kanban/Agenda/Lead Panel refresh.
      //
      // Both tools share this exact stage advancement: "start-build-list" is the
      // the external property site choice, and "open-locator-beast" is the Locator Beast
      // choice — identical Build List action, only the surface differs. For the
      // Locator Beast choice we ALSO switch this CRM into the Map/property
      // workspace (property-name search / Map / Unleash Beast / recommendations)
      // and tell the Companion to move to Properties, reusing the existing
      // workspace-mode → lb-map-entered bridge. Nothing about the external site, matching, map,
      // Unleash Beast or recommendation/favorite logic changes.
      if (payload.verb === "start-build-list" || payload.verb === "open-locator-beast") {
        // Demo/virtual leads have no persisted build_list row, so once the stage
        // moves to Searching the Companion's Next Action would synthesize to
        // "Send List" and hide Mark List Built / Back to CRM. Synthesize a local
        // OPEN build_list row (the exact state a real lead already has) so the Next
        // Action stays "Build List" until Mark List Built completes it. Never
        // persisted; the complete-build-list handler finds and completes this row.
        const hasBuildRow = localNextActionsRef.current.some(
          (a: any) =>
            String(a.lead_id) === String(lead.id) &&
            !a.completed &&
            (String(a.action_key ?? "") === "build_list" ||
              String(a.title ?? "").trim().toLowerCase() === "build list")
        )
        const localBuildRow: any = !hasBuildRow
          ? {
              id: `local-build-${lead.id}-${Date.now()}`,
              lead_id: lead.id,
              title: "Build List",
              action_key: "build_list",
              // Backstop due — 9:00 AM next calendar day (mirrors the real Build
              // List row created by getStageWorkflowAction), so it reads Pending,
              // not instantly Overdue.
              due_at: autoDueInDays(1, timeZone, workHours),
              priority: "medium",
              completed: false,
              status: "open",
            }
          : null

        startBuildList({
          lead,
          onOptimistic: (updated) => {
            setLocalLeads((prev) =>
              prev.map((l) =>
                String(l.id) === String(updated.id)
                  ? { ...l, ...updated, _justDropped: true }
                  : { ...l, _justDropped: false }
              )
            )
            const merged = localBuildRow
              ? [...localNextActionsRef.current, localBuildRow]
              : localNextActionsRef.current
            if (localBuildRow) setLocalNextActions(merged)
            postCompanionActiveClient({ ...lead, ...updated }, merged)
          },
        })

        // Locator Beast choice: open the CRM's Map/property workspace so the agent
        // lands on property-name search / Map / Unleash Beast / recommendations,
        // and move the Companion to Properties. selectWorkspace("map") drives the
        // board→map transition (which the prevWorkspaceRef effect already
        // broadcasts as workspace-mode:map). We ALSO post it here unconditionally
        // so the Companion still reaches Properties when the CRM was ALREADY on
        // Map (no transition → the effect would not fire). Both resolve to
        // Properties, so the possible double-signal is harmless.
        if (payload.verb === "open-locator-beast") {
          selectWorkspace("map")
          window.postMessage(
            { source: COMPANION_MSG_SOURCE, type: "workspace-mode", mode: "map" },
            window.location.origin,
          )
        }
        return
      }

      // "✓ Mark List Built" — the explicit Build List completion. The lead is
      // already in Searching (moved by the Build List START), so this does NOT
      // change the stage: it completes the build_list row (kept in place + marked
      // done so Last Action derives "Built List"), creates Send List exactly once,
      // re-pins the card, and re-posts so Companion/Kanban/Agenda/Lead Panel refresh.
      if (payload.verb === "complete-build-list") {
        const now = new Date().toISOString()
        const buildRow = localNextActionsRef.current.find(
          (a: any) =>
            String(a.lead_id) === String(lead.id) &&
            !a.completed &&
            (String(a.action_key ?? "") === "build_list" ||
              String(a.title ?? "").trim().toLowerCase() === "build list")
        )

        // No persisted build_list row to mark (demo leads, or a virtual/
        // synthesized Build List): record the COMPLETED build_list activity
        // locally with the real completion timestamp so Last Action derives
        // "Built List" from genuine completed history — NOT from the stage.
        // DEMO ONLY. This fabricated a COMPLETED row in React state for any lead
        // whose row the client hadn't loaded — not just demo leads, despite the
        // comment — so Last Action read "Built List" with nothing in the database and
        // reverted on the next server read. Same pattern removed from the
        // follow-up path after the Ka'Leah Davis incident. Real leads now have
        // their row resolved and completed server-side, so no local stand-in is
        // needed or wanted.
        const completedBuildLocal = !buildRow && isDemoLeadId(lead.id)
          ? {
              id: `local-build-${lead.id}-${Date.now()}`,
              lead_id: lead.id,
              title: "Build List",
              action_key: "build_list",
              completed: true,
              completed_at: now,
              status: "completed",
            }
          : null

        // Demo leads never hit the DB, so completeBuildList returns before it can
        // create the Send List successor — synthesize it locally so Next Action
        // becomes Send List. Real leads get their successor from completeBuildList.
        // Typed `any` (string "demo-" id) to match the existing demo-synthesis
        // pattern in LeadPanel — WorkflowActionToast skips the DB delete for these.
        const demoSendList: any = isDemoLeadId(lead.id)
          ? {
              id: `demo-act-send-${lead.id}-${Date.now()}`,
              lead_id: lead.id,
              title: "Send List",
              action_key: "send_list",
              // Backstop due — 9:00 AM next calendar day (mirrors the real Send List
              // row from getStageWorkflowAction), so it reads Pending, not Overdue.
              due_at: autoDueInDays(1, timeZone, workHours),
              priority: "medium",
              completed: false,
            }
          : null

        completeBuildList({
          lead,
          timeZone,
          buildRow: buildRow ? { id: buildRow.id } : null,
          onOptimistic: (updated) => {
            setLocalLeads((prev) =>
              prev.map((l) =>
                String(l.id) === String(updated.id)
                  ? { ...l, ...updated, _justDropped: true }
                  : { ...l, _justDropped: false }
              )
            )
            const marked = localNextActionsRef.current.map((a: any) =>
              buildRow && String(a.id) === String(buildRow.id)
                ? { ...a, completed: true, completed_at: now }
                : a
            )
            const merged = [
              ...marked,
              ...(completedBuildLocal ? [completedBuildLocal] : []),
              ...(demoSendList ? [demoSendList] : []),
            ]
            setLocalNextActions(merged)
            postCompanionActiveClient({ ...lead, ...updated }, merged)
            if (demoSendList) emitWorkflowActionCreated(demoSendList)
          },
          onWorkflowAction: (a) => {
            setLocalNextActions((prev) => [...prev, a])
            postCompanionActiveClient(
              { ...lead, crm_status: "searching" },
              [...localNextActionsRef.current, a]
            )
          },
        })
        return
      }

      // "Yes, Sent" (Send List confirmation) — the explicit Send List completion.
      // Completes the open send_list row (Last Action derives "Sent List"), moves
      // Searching → List Sent with follow_up_count reset to 0, and lets the
      // update-stage route create the single FU1 successor (real leads). Mirrors
      // the Mark List Built path; re-posts so Companion updates without a re-click.
      if (payload.verb === "complete-send-list") {
        // Wrapped so the sent_at write can be AWAITED before anything is
        // completed or advanced. onVerb itself stays synchronous.
        void (async () => {
        const now = new Date().toISOString()

        // Stamp the snapshot's sent_at for THIS send cycle, tying the immutable share
        // to the moment the agent confirmed the list was actually sent. Idempotent
        // server-side (only stamps while sent_at is null) and never alters a
        // previously sent snapshot.
        //
        // AWAITED AND VERIFIED. This was fire-and-forget on the theory that the
        // workflow completion is authoritative and must not block — but the result
        // was a lead that reads "List Sent" over a share whose sent_at is null, so
        // Sent Lists history and the client-facing sent state silently disagree with
        // the pipeline. "Sent" is the whole claim this confirmation makes; if it
        // cannot be recorded, the lead must not be advanced on the strength of it.
        if (typeof payload.shareId === "string" && payload.shareId) {
          let marked = false
          try {
            const markRes = await fetch(`/api/admin/client-shares/${encodeURIComponent(payload.shareId)}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ sent: true }),
            })
            marked = markRes.ok
            if (!markRes.ok) console.error("[share-link] mark-sent rejected:", markRes.status)
          } catch (err) {
            console.error("[share-link] mark-sent failed:", err)
          }
          if (!marked) {
            // Nothing has been completed or advanced yet — stop here, leaving
            // send_list open and the stage unchanged, exactly as "Not Yet" would.
            setStageError("Couldn't record that the list was sent — nothing was changed. Please try again.")
            return
          }
        }

        const sendRow = localNextActionsRef.current.find(
          (a: any) =>
            String(a.lead_id) === String(lead.id) &&
            !a.completed &&
            (String(a.action_key ?? "") === "send_list" ||
              String(a.title ?? "").trim().toLowerCase() === "send list")
        )

        // No persisted send_list row to mark (demo leads, or a virtual/synthesized
        // Send List): record the COMPLETED send_list activity locally with the real
        // completion timestamp so Last Action derives "Sent List" — NOT the stage.
        // DEMO ONLY. This fabricated a COMPLETED row in React state for any lead
        // whose row the client hadn't loaded — not just demo leads, despite the
        // comment — so Last Action read "Sent List" with nothing in the database and
        // reverted on the next server read. Same pattern removed from the
        // follow-up path after the Ka'Leah Davis incident. Real leads now have
        // their row resolved and completed server-side, so no local stand-in is
        // needed or wanted.
        const completedSendLocal = !sendRow && isDemoLeadId(lead.id)
          ? {
              id: `local-send-${lead.id}-${Date.now()}`,
              lead_id: lead.id,
              title: "Send List",
              action_key: "send_list",
              completed: true,
              completed_at: now,
              status: "completed",
            }
          : null

        // Demo leads never hit the DB, so completeSendList returns before the
        // update-stage route can create FU1 — synthesize the ONE FU1 locally with
        // the existing due-date helper (next calendar day at 9:00 AM local). Real
        // leads get FU1 from the route (deduped on follow_up_1), never here.
        // Typed `any` (string "demo-" id) to match the existing demo-synthesis
        // pattern — WorkflowActionToast skips the DB delete for these.
        const demoFu1: any = isDemoLeadId(lead.id)
          ? {
              id: `demo-act-fu1-${lead.id}-${Date.now()}`,
              lead_id: lead.id,
              title: "FU1",
              action_key: "follow_up_1",
              due_at: autoDueInDays(1, timeZone, workHours),
              priority: "medium",
              completed: false,
              sequence: 1,
            }
          : null

        // CP3: build_list is completed by its own milestone (complete-build-list,
        // which also creates this send_list), so by the time we're here build_list
        // is already done — no cleanup needed. (The merged-workflow hack that
        // completed a lingering build_list here was removed with the two-milestone
        // restore.)
        completeSendList({
          lead,
          sendRow: sendRow ? { id: sendRow.id } : null,
          timeZone,
          workHours,
          onOptimistic: (updated) => {
            setLocalLeads((prev) =>
              prev.map((l) =>
                String(l.id) === String(updated.id)
                  ? { ...l, ...updated, _justDropped: true }
                  : { ...l, _justDropped: false }
              )
            )
            const marked = localNextActionsRef.current.map((a: any) =>
              sendRow && String(a.id) === String(sendRow.id)
                ? { ...a, completed: true, completed_at: now }
                : a
            )
            const merged = [
              ...marked,
              ...(completedSendLocal ? [completedSendLocal] : []),
              ...(demoFu1 ? [demoFu1] : []),
            ]
            setLocalNextActions(merged)
            postCompanionActiveClient({ ...lead, ...updated }, merged)
            if (demoFu1) emitWorkflowActionCreated(demoFu1)
          },
          onWorkflowAction: (a) => {
            setLocalNextActions((prev) => [...prev, a])
            postCompanionActiveClient(
              { ...lead, crm_status: "list_sent", follow_up_count: 0 },
              [...localNextActionsRef.current, a]
            )
          },
        })
        return
      })()
        return
      }

      // "Yes, Sent" (Follow-Up confirmation) — completes the exact captured
      // follow-up, keeps the lead in List Sent, creates ONE successor via the
      // existing sequence engine with the move-date cadence due date, and records
      // the text_sent signal so the successor shows "Waiting for Reply". Mirrors
      // the Send List path; re-posts so Companion updates without a re-click.
      if (payload.verb === "complete-follow-up") {
        const now = new Date().toISOString()
        // Resolve the EXACT captured row (by id first — survives an active-client
        // switch — then by action_key as a fallback for synthesized rows).
        const followRow = localNextActionsRef.current.find(
          (a: any) =>
            String(a.lead_id) === String(lead.id) &&
            !a.completed &&
            (String(a.id) === String(payload.actionId) ||
              (payload.actionKey && String(a.action_key ?? "") === String(payload.actionKey)))
        )
        const completedTitle = String(followRow?.title ?? payload.title ?? "").trim()
        if (!completedTitle) {
          setStageError("Couldn't tell which follow-up that was — nothing was changed. Please run it from the Agenda.")
          postCompanionActiveClient({ ...lead }, localNextActionsRef.current)
          return
        }

        // ── PRE-LIST Contact FU branch ────────────────────────────────────────
        // A Contact FU1/FU2/FU3 completion runs the SEPARATE pre-list chase handler
        // (contactFollowUpWorkflow) — never the post-List-Sent completeFollowUp. It
        // creates the next Contact FU only while the lead is still New (supersession),
        // stops after FU3, and never archives / never touches follow_up_count.
        const contactKey = String(followRow?.action_key ?? "")
        if (isContactFollowUpAction(contactKey) || isContactFollowUpAction(completedTitle)) {
          void completeContactFollowUp({
            lead,
            followRow: followRow ? { id: followRow.id } : null,
            completedTitle,
            now,
            timeZone,
            onOptimistic: (updated) => {
              setLocalLeads((prev) =>
                prev.map((l) =>
                  String(l.id) === String(updated.id)
                    ? { ...l, ...updated, _justDropped: true }
                    : { ...l, _justDropped: false }
                )
              )
              // Mark the completed contact FU in place (retain it so Last Action can
              // derive it) — no synthesized post-list rows here.
              const marked = localNextActionsRef.current.map((a: any) =>
                followRow && String(a.id) === String(followRow.id)
                  ? { ...a, completed: true, completed_at: now, status: "completed" }
                  : a
              )
              setLocalNextActions(marked)
              // Same text_sent → Waiting-for-Reply signal used elsewhere (the contact
              // FU is a text). Successor Contact FU then resolves "Waiting for Reply".
              const nextMap = {
                ...latestOutreachRef.current,
                [String(lead.id)]: { type: "text_sent" as const, method: "text" as const, occurredAt: now },
              }
              latestOutreachRef.current = nextMap
              setLatestOutreach(nextMap)
              postCompanionActiveClient({ ...lead, ...updated }, marked)
            },
            onWorkflowAction: (a) => {
              setLocalNextActions((prev) => [...prev, a])
              postCompanionActiveClient({ ...lead }, [...localNextActionsRef.current, a])
            },
          })
          return
        }

        // ── TOUR LADDER branch (any rung) ─────────────────────────────────────
        // Same send/confirm path as the contact and post-list ladders — the agent
        // confirmed the text went out, so RECORD THE OUTREACH: a text_sent timeline
        // event and Last Action, exactly the two mechanisms those ladders use.
        //
        // It stops there. The rung stays OPEN because the client has not answered
        // yet, and what they say — plus the date of the next attempt — belongs to
        // the CRM's outcome modal. A send is not a response.
        //
        // It must also never reach completeFollowUp below, which belongs to the
        // post-List-Sent ladder and would create an FU successor, advance
        // follow_up_count and archive the lead as "ghosted" on a Final — none of
        // which has anything to do with a tour.
        //
        // ATTRIBUTION USES THE ID THE COMPANION CAPTURED, not the title. followRow
        // above only matches OPEN rows, so if the agent answers the CRM outcome
        // modal before tapping "Yes, Sent" the rung is already completed and
        // followRow is undefined — the send would then be recorded against a title
        // with no action_id. The id was captured when the composer opened and
        // identifies the rung whose text actually went out, whatever its status is
        // now. Looked up here rather than in the shared resolver above so the
        // Contact FU and post-list paths keep the exact rows they resolve today.
        const sentRow =
          localNextActionsRef.current.find((a: any) => payload.actionId != null && String(a.id) === String(payload.actionId)) ??
          followRow ??
          null
        if (isTourFollowUpRow({ action_key: sentRow?.action_key ?? null, title: completedTitle ?? null })) {
          // Which ATTEMPT was sent, so history says "the 2nd Tour Follow-Up text
          // went out" rather than just "a text went out".
          recordTimelineEvent({
            leadId: lead.id,
            type: "text_sent",
            method: "text",
            sequence: null,
            occurredAt: now,
            metadata: {
              action_id: payload.actionId ?? sentRow?.id ?? null,
              action_key: sentRow?.action_key ?? null,
              action_title: sentRow?.title ?? completedTitle,
              property_id: sentRow?.property_id ?? null,
            },
          })
          const nextMap = {
            ...latestOutreachRef.current,
            [String(lead.id)]: { type: "text_sent" as const, method: "text" as const, occurredAt: now },
          }
          latestOutreachRef.current = nextMap
          setLatestOutreach(nextMap)
          postCompanionActiveClient(lead, localNextActionsRef.current)
          // ONLY NOW the outcome modal. The send is recorded above, so the modal
          // opens on a CONFIRMED send and never before one: Cancel in the Companion
          // sheet posts no verb at all, so nothing in this branch runs — no
          // text_sent, no modal, and the rung stays open for another attempt. The
          // rung is still open here, so the hand-off resolves the same row whose
          // text just went out.
          openTourFollowUpForAction(lead, payload.actionId ?? sentRow?.id ?? null, true)
          return
        }
        // The synthetic client-only completed row that used to live here is GONE.
        // It fabricated `{ id: "local-fu-…", completed: true, status: "completed" }`
        // purely in React state when `followRow` wasn't found, so Last Action read
        // correctly until the state was rebuilt from the server and then reverted
        // to the "Lead Created" fallback — the two different Companion states.
        // completeFollowUp now resolves and completes the real row server-side, so
        // nothing enters Last Action that isn't in the database.

        // Demo successor (real leads get theirs from completeFollowUp) — identity
        // from the engine, due date from the approved move-date cadence.
        const succSpec = getNextFollowUpAction(completedTitle, timeZone, workHours)
        const demoSuccessor: any =
          isDemoLeadId(lead.id) && succSpec
            ? {
                id: `demo-act-${succSpec.actionKey}-${lead.id}-${Date.now()}`,
                lead_id: lead.id,
                title: succSpec.title,
                action_key: succSpec.actionKey,
                due_at: followUpSuccessorDueAt(completedTitle, lead, succSpec.dueAt, timeZone, workHours),
                priority: "medium",
                completed: false,
                sequence: succSpec.sequence ?? null,
              }
            : null

        completeFollowUp({
          lead,
          followRow: followRow ? { id: followRow.id } : null,
          completedTitle,
          now,
          timeZone,
          onOptimistic: (updated) => {
            setLocalLeads((prev) =>
              prev.map((l) =>
                String(l.id) === String(updated.id)
                  ? { ...l, ...updated, _justDropped: true }
                  : { ...l, _justDropped: false }
              )
            )
            // Retain the completed follow-up (mark in place — do NOT drop it, so
            // Last Action can derive it) and add any synthesized rows.
            const marked = localNextActionsRef.current.map((a: any) =>
              followRow && String(a.id) === String(followRow.id)
                ? { ...a, completed: true, completed_at: now }
                : a
            )
            const merged = [
              ...marked,
              ...(demoSuccessor ? [demoSuccessor] : []),
            ]
            setLocalNextActions(merged)
            // Waiting-for-Reply signal (same text_sent → latestOutreach mechanism
            // the New-lead flow uses). Same `now` as the completion so the derived
            // status resolves. Persisted for real leads via completeFollowUp.
            const nextMap = {
              ...latestOutreachRef.current,
              [String(lead.id)]: { type: "text_sent" as const, method: "text" as const, occurredAt: now },
            }
            latestOutreachRef.current = nextMap
            setLatestOutreach(nextMap)
            postCompanionActiveClient({ ...lead, ...updated }, merged)
            if (demoSuccessor) emitWorkflowActionCreated(demoSuccessor)
          },
          onWorkflowAction: (a) => {
            setLocalNextActions((prev) => [...prev, a])
            postCompanionActiveClient({ ...lead }, [...localNextActionsRef.current, a])
          },
        })
        return
      }

      // "Yes, Scheduled" (Schedule Tour confirmation) — inserts the canonical
      // lead_tours appointment, completes the captured setup_tour row, KEEPS the
      // lead in Ready to Tour (scheduling ≠ touring), and creates exactly ONE Tour
      // Follow-Up due = last active scheduled tour + 2h (never Done Touring, never
      // a second Schedule Tour). Canonical path is completeSetupTour; re-posts so
      // Companion updates without a re-click.
      if (payload.verb === "complete-setup-tour") {
        const now = new Date().toISOString()
        // The tour's local wall-clock (from the Companion) → the canonical UTC
        // instant, using the locator's resolved zone. Bail if it's missing.
        const tourDate = String(payload.tourDate ?? "").trim()
        const tourTime = String(payload.tourTime ?? "").trim()
        // A property CHOICE is required (a Favorite, "Other Property", or "Schedule
        // Without Property"), but only a numeric Favorite id links the tour —
        // the "__other__"/"__none__" sentinels leave property_id null (nullable).
        const rawProperty = String(payload.propertyId ?? "").trim()
        if (!tourDate || !tourTime || !rawProperty) return
        const propertyId: string | null = /^\d+$/.test(rawProperty) ? rawProperty : null
        const scheduledAt = localTourToUtc(tourDate, tourTime, timeZone ?? undefined)
        // The scheduled Favorite's name → snapshot on the guest card so the
        // Workspace/Companion can label "Send Guest Card — {property}".
        const favName: string | null =
          propertyId == null
            ? null
            : (localFavoritesRef.current.find((f: any) => String(f.id) === String(propertyId))?.property_name ?? null)

        const tourRow = localNextActionsRef.current.find(
          (a: any) =>
            String(a.lead_id) === String(lead.id) &&
            !a.completed &&
            (String(a.action_key ?? "") === "setup_tour" ||
              String(a.title ?? "").trim().toLowerCase() === "setup tour")
        )

        // No persisted setup_tour row to mark (demo leads, or a synthesized Setup
        // Tour): record the COMPLETED setup_tour locally so Last Action derives
        // "Tour Scheduled" — NOT the stage.
        // DEMO ONLY. This fabricated a COMPLETED row in React state for any lead
        // whose row the client hadn't loaded — not just demo leads, despite the
        // comment — so Last Action read "Tour Scheduled" with nothing in the database and
        // reverted on the next server read. Same pattern removed from the
        // follow-up path after the Ka'Leah Davis incident. Real leads now have
        // their row resolved and completed server-side, so no local stand-in is
        // needed or wanted.
        const completedTourLocal = !tourRow && isDemoLeadId(lead.id)
          ? {
              id: `local-tour-${lead.id}-${Date.now()}`,
              lead_id: lead.id,
              title: "Setup Tour",
              action_key: "setup_tour",
              // Snapshot the scheduled property so Last Action reads
              // "Tour Scheduled · {property}" (matches the persisted row).
              property_name: favName,
              completed: true,
              completed_at: now,
              status: "completed",
            }
          : null

        completeSetupTour({
          lead,
          actionRow: tourRow ? { id: tourRow.id } : null,
          scheduledAt,
          propertyId,
          propertyName: favName,
          now,
          onOptimistic: (updated, tourFollowUpDue) => {
            setLocalLeads((prev) =>
              prev.map((l) =>
                String(l.id) === String(updated.id)
                  ? { ...l, ...updated, _justDropped: true }
                  : { ...l, _justDropped: false }
              )
            )
            const marked = localNextActionsRef.current.map((a: any) =>
              tourRow && String(a.id) === String(tourRow.id)
                ? { ...a, completed: true, completed_at: now, property_name: favName }
                : a
            )
            // Demo leads never hit the DB, so completeSetupTour returns before it
            // creates the tour_follow_up — synthesize this property's Tour Follow-Up
            // locally (real leads get it from onWorkflowAction below). PER-PROPERTY:
            // carries property_id, due = THIS tour + 2h (tourFollowUpDue is this
            // single scheduled tour's follow-up), only for a linked Favorite.
            const demoTourFollowUp: any = isDemoLeadId(lead.id) && propertyId != null
              ? {
                  id: `demo-act-tourfu-${lead.id}-${Date.now()}`,
                  lead_id: lead.id,
                  // Rung 1 by construction: a demo lead's tour is always its first for
                  // that property (demo state is rebuilt, never accumulated).
                  title: "Tour Follow-Up",
                  action_key: "tour_follow_up",
                  property_id: Number(propertyId),
                  property_name: favName,
                  due_at: tourFollowUpDue,
                  priority: "medium",
                  completed: false,
                  status: "open",
                }
              : null
            // Demo: synthesize the per-property Send Guest Card locally too (real
            // leads get it from onGuestCardCreated). Only for a linked Favorite.
            const demoGuestCard: any = isDemoLeadId(lead.id) && propertyId != null
              ? {
                  id: `demo-act-gc-${lead.id}-${Date.now()}`,
                  lead_id: lead.id,
                  title: "Email Guest Card",
                  action_key: "email_guest_card",
                  property_id: Number(propertyId),
                  property_name: favName,
                  due_at: now,
                  priority: "high",
                  completed: false,
                  status: "open",
                }
              : null
            const merged = [
              ...marked,
              ...(completedTourLocal ? [completedTourLocal] : []),
              ...(demoTourFollowUp ? [demoTourFollowUp] : []),
              ...(demoGuestCard ? [demoGuestCard] : []),
            ]
            setLocalNextActions(merged)
            postCompanionActiveClient({ ...lead, ...updated }, merged)
            if (demoTourFollowUp) emitWorkflowActionCreated(demoTourFollowUp)
          },
          onWorkflowAction: (a) => {
            setLocalNextActions((prev) => [...prev, a])
            postCompanionActiveClient({ ...lead }, [...localNextActionsRef.current, a])
          },
          onTourScheduled: (t) => {
            // Surface the appointment under its Favorite in the Workspace right
            // away (read-only). Use the REAL inserted lead_tours id so a later
            // Reschedule targets the correct DB row; demo has no DB id, so fall
            // back to a synthetic id (its reschedules only reconcile locally).
            setLocalTours((prev) => [...prev, { ...t, id: t.id ?? `local-tour-row-${lead.id}-${Date.now()}` }])
          },
          onGuestCardCreated: (gc) => {
            // Real leads: the per-property Send Guest Card just created becomes the
            // primary Next Action (due now); surface it + re-post to Companion.
            setLocalNextActions((prev) => [...prev, gc])
            postCompanionActiveClient({ ...lead }, [...localNextActionsRef.current, gc])
          },
        })
        return
      }

      // Beast Companion "Add Task" — a custom manual task for the active client.
      // Same canonical create as the CRM Add Task (createManualTask →
      // lead_next_actions, action_type manual / origin custom / status open), with
      // the tour-style local wall-clock → UTC conversion (locator zone). The new
      // row is appended to localNextActions so the existing ranking reconciles it
      // as the Next Action, and re-posted so the Companion reflects it.
      if (payload.verb === "add-task") {
        const title = String(payload.title ?? "").trim()
        const taskDate = String(payload.taskDate ?? "").trim()
        const taskTime = String(payload.taskTime ?? "").trim()
        if (!title || !taskDate || !taskTime) return
        const now = new Date().toISOString()
        const dueAt = localTourToUtc(taskDate, taskTime, timeZone ?? undefined)
        // Optional — the sheet's Notes field. Absent/blank stays null, exactly as before.
        const taskNotes = String(payload.notes ?? "").trim() || null
        createManualTask({ lead, title, dueAt, notes: taskNotes, now }).then((created) => {
          if (!created) return
          setLocalNextActions((prev) => [...prev, created])
          postCompanionActiveClient({ ...lead }, [...localNextActionsRef.current, created])
        })
        return
      }

      // Beast Companion "Edit Task" — change an EXISTING action rather than adding another.
      //
      // Routed through /api/admin/leads/task, which re-reads the row under the caller's session,
      // re-checks the workspace and applies lib/leads/taskEditPolicy. The rename refusal for a
      // workflow action is decided THERE, not here: this panel and the Companion sheet both only
      // disable an input, and neither is a place a rule can be enforced.
      //
      // NOT optimistic. A task edit is a correction, and a correction that silently failed would
      // leave the locator believing a date had moved — so local state changes only once the server
      // has confirmed the new row, and a failure surfaces as an error.
      if (payload.verb === "edit-task") {
        const taskId = payload.taskId
        if (taskId === undefined || taskId === null || taskId === "") return
        const taskDate = String(payload.taskDate ?? "").trim()
        const taskTime = String(payload.taskTime ?? "").trim()
        const body: Record<string, unknown> = { taskId }
        // Only fields the sheet actually submitted are sent; an absent key means "leave it alone",
        // so moving a date can never blank a title or wipe notes written elsewhere.
        if (taskDate && taskTime) body.dueAt = localTourToUtc(taskDate, taskTime, timeZone ?? undefined)
        if (payload.title !== undefined) body.title = String(payload.title ?? "").trim()
        if (payload.notes !== undefined) body.notes = String(payload.notes ?? "")
        void (async () => {
          try {
            const res = await fetch("/api/admin/leads/task", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            })
            const json = await res.json().catch(() => null)
            if (!res.ok || !json?.task) {
              console.error("[edit-task] refused:", json?.reason ?? res.status, json?.error ?? "")
              window.alert(json?.error ?? "That change could not be saved.")
              return
            }
            const saved = json.task
            setLocalNextActions((prev) =>
              prev.map((a: any) => (String(a.id) === String(saved.id) ? { ...a, ...saved } : a))
            )
            postCompanionActiveClient(
              { ...lead },
              localNextActionsRef.current.map((a: any) =>
                String(a.id) === String(saved.id) ? { ...a, ...saved } : a
              )
            )
          } catch (err) {
            console.error("[edit-task] failed:", err)
            window.alert("That change could not be saved.")
          }
        })()
        return
      }

      // VOICEMAIL SCRIPT — the locator's own reading aid for this lead, saved or cleared.
      //
      // Routed through the workspace-scoped RPCs, which re-derive editedAt/editedBy server-side
      // and enforce ownership in their WHERE clause, so a leadId from the message bus can never
      // reach another tenant's row. Validation (allowed template key, non-empty body, length cap)
      // is the database's, not this handler's.
      //
      // This writes ONE jsonb column. It sends nothing to the client, enrols no one, and touches
      // no action, stage, tour or texting state.
      if (payload.verb === "save-voicemail" || payload.verb === "reset-voicemail") {
        const reset = payload.verb === "reset-voicemail"
        void (async () => {
          try {
            const { error } = reset
              ? await supabase.rpc("clear_lead_voicemail_script", { p_lead_id: lead.id })
              : await supabase.rpc("save_lead_voicemail_script", {
                  p_lead_id: lead.id,
                  p_template_key: String(payload.templateKey ?? ""),
                  p_body: String(payload.body ?? ""),
                  p_specials_enabled: payload.specialsEnabled === true,
                })
            if (error) {
              console.error("[voicemail] save failed:", error.message)
              window.alert("That voicemail script could not be saved.")
              return
            }
            // Reflect it locally so reopening the panel shows what was stored, without a refetch.
            const next = reset
              ? null
              : {
                  templateKey: String(payload.templateKey ?? ""),
                  body: String(payload.body ?? ""),
                  specialsEnabled: payload.specialsEnabled === true,
                }
            setLocalLeads((prev) =>
              prev.map((l: any) => (String(l.id) === String(lead.id) ? { ...l, voicemail_script: next } : l))
            )
            postCompanionActiveClient({ ...lead, voicemail_script: next }, localNextActionsRef.current)
          } catch (err) {
            console.error("[voicemail] threw:", err)
            window.alert("That voicemail script could not be saved.")
          }
        })()
        return
      }

      // Remove the row a moved property came FROM. Only ever called after the
      // destination row is confirmed (see applyLocal), so a failed insert leaves the
      // source intact. `isFav` describes the DESTINATION, so the source is the opposite
      // collection. Demo rows are local-only and skip the server delete.
      const removeSourceRow = (row: any, destIsFav: boolean, forLead: any) => {
        if (destIsFav) {
          const next = localRecommendationsRef.current.filter((r: any) => String(r.id) !== String(row.id))
          localRecommendationsRef.current = next
          setLocalRecommendations(next)
        } else {
          const next = localFavoritesRef.current.filter((f: any) => String(f.id) !== String(row.id))
          localFavoritesRef.current = next
          setLocalFavorites(next)
        }
        postCompanionActiveClient({ ...forLead }, localNextActionsRef.current)
        if (isDemoLeadId(forLead.id)) return
        supabase
          .from(destIsFav ? "lead_recommendations" : "lead_favorites")
          .delete()
          .eq("id", row.id)
          .then(({ error }: { error: any }) => {
            if (error) console.error(`[${destIsFav ? "recommendation" : "favorite"}] source delete failed:`, error.message)
          })
      }

      // Beast Companion "+ Recommendation" / "♡ Favorite" — add the Companion's
      // detected Current Property to the ACTIVE client's canonical collection
      // (lead_recommendations / lead_favorites). Same write the Workspace uses; the
      // property comes from the payload (already detected — never re-scraped here).
      // Deduped on (lead_id, property_url) — the the external site ViewProperty URL embeds the
      // stable propertyID, so a repeat click is a no-op. Re-posts the active client
      // so both the Companion and the Workspace reflect it with no refresh.
      if (
        payload.verb === "add-recommendation" ||
        payload.verb === "add-favorite" ||
        payload.verb === "move-to-recommendation" ||
        payload.verb === "move-to-favorite"
      ) {
        const p = payload.property as
          | { propertyName?: string; propertyAddress?: string | null; propertyUrl?: string; propertyImageUrl?: string | null; placeId?: string | null }
          | undefined
        // A resolved the external site property (or any Map property) carries a Google placeId → use
        // the canonical ?q=place_id:<id> identity carrier so read-side enrichment works
        // immediately and no background resolve is needed. Otherwise keep the raw URL
        // (the external site ViewProperty link); backfillExternalIdentity upgrades it later if it resolves.
        const propertyUrl = p?.placeId
          ? placeUrl(String(p.placeId))
          : String(p?.propertyUrl ?? "").trim()
        if (!propertyUrl) return // primary identity required
        const isFav = payload.verb === "add-favorite" || payload.verb === "move-to-favorite"
        const currentList = isFav ? localFavoritesRef.current : localRecommendationsRef.current
        const sourceList = isFav ? localRecommendationsRef.current : localFavoritesRef.current
        // The SAME property in the opposite collection — Recommendation and Favorite are
        // two states of one progression, so this row is MOVED, never duplicated.
        const sourceRow = sourceList.find(
          (r: any) => String(r.lead_id) === String(lead.id) && String(r.property_url ?? "") === propertyUrl
        )
        // A MOVE from a saved row (the ♡/＋ on a Recommendation/Favorite) posts only the
        // property URL — its name/address live on the SOURCE row. An ADD from Current
        // Property carries them in the payload. Take the name from whichever exists; a
        // move with no resolvable name (should not happen) is ignored rather than saved
        // nameless.
        const propertyName = String(p?.propertyName ?? sourceRow?.property_name ?? "").trim()
        if (!propertyName) return

        // Removing a Favorite (× → move-to-recommendation) must never destroy a
        // property identity a workflow depends on. If the Favorite is referenced by a
        // property-scoped workflow — a LIVE dependency (Top Pick / scheduled tour /
        // open action, via favoriteMoveBlock) OR a HISTORICAL one (completed action /
        // guest-card timeline, checked async because only OPEN actions load client-
        // side) — CONVERT it in place to an application-only identity row instead:
        // it leaves Favorites, every FK/history is preserved, and NO Recommendation is
        // created. Only a genuinely unreferenced Favorite falls through to the normal
        // Favorite → Recommendation move below.
        if (!isFav && sourceRow) {
          const src = sourceRow
          const liveRef = !!favoriteMoveBlock({
            favorite: src,
            lead,
            tours: localToursRef.current,
            nextActions: localNextActionsRef.current,
          }).reason
          if (liveRef) {
            convertFavoriteToApplication(src, lead)
            return
          }
          if (!(payload as any).__refChecked) {
            void (async () => {
              if (await favoriteHasHistoricalReference(lead.id, src.id)) {
                convertFavoriteToApplication(src, lead)
              } else {
                // No dependency → re-dispatch the SAME move, flagged so this 2nd pass
                // skips the async check and runs the normal move logic unchanged.
                onVerb(
                  new MessageEvent("message", {
                    source: window,
                    origin: window.location.origin,
                    data: { source: COMPANION_MSG_SOURCE, type: "workflow-verb", payload: { ...payload, __refChecked: true } },
                  }),
                )
              }
            })()
            return
          }
          // __refChecked → unreferenced; fall through to the normal move.
        }

        // Duplicate guard: same client + same property URL already in the destination.
        const destDup = currentList.find(
          (r: any) => String(r.lead_id) === String(lead.id) && String(r.property_url ?? "") === propertyUrl,
        )
        if (destDup) {
          // PROMOTION: favoriting a property that already exists as an application-only
          // identity row must reuse that SAME row (preserving its id + every FK), not
          // create a duplicate. Flip it to a genuine favorite in place so it appears in
          // Favorite Properties. (Recommendation dest is never application-origin.)
          if (isFav && isApplicationIdentity(destDup)) {
            const promoted = localFavoritesRef.current.map((f: any) =>
              String(f.id) === String(destDup.id)
                ? { ...f, origin: FAVORITE_ORIGIN.favorite, property_name: destDup.property_name || propertyName || f.property_name }
                : f,
            )
            localFavoritesRef.current = promoted
            setLocalFavorites(promoted)
            if (!isDemoLeadId(lead.id) && !String(destDup.id).startsWith("demo-")) {
              void supabase.from("lead_favorites").update({ origin: FAVORITE_ORIGIN.favorite }).eq("id", destDup.id)
            }
          }
          // Already at the destination. If a legacy duplicate still sits in the source
          // collection, this deliberate action resolves it through the normal path.
          if (sourceRow) removeSourceRow(sourceRow, isFav, lead)
          else postCompanionActiveClient({ ...lead }, localNextActionsRef.current) // re-sync control state
          return
        }
        const rowBase = {
          lead_id: lead.id,
          property_name: propertyName || null,
          property_url: propertyUrl || null,
          // Address/image also fall back to the source row on a move.
          property_address: (p?.propertyAddress ?? sourceRow?.property_address ?? null) || null,
          property_image_url: (p?.propertyImageUrl ?? sourceRow?.property_image_url) ?? null,
        }

        // Phase 2A — capture grounded price / special / reasons AT ADD TIME from the
        // data the Companion (the external site CurrentProperty) or Explorer/Map (ExplorerProperty)
        // already provide, using the EXISTING evaluators (no new scoring, no LLM, never
        // fabricated). Recommendations only; only when the payload actually carries
        // property data (a bare move leaves them null). lb_create_client_share (Phase 1)
        // freezes these into the immutable share snapshot at send time. These fields are
        // added ONLY to the recommendation upsert below — lead_favorites has no such
        // columns, so rowBase itself stays untouched.
        let recRentMin: number | null = null
        let recRentMax: number | null = null
        let recSpecial: string | null = null
        let recReasons: string[] = []
        // The verb payload is dynamically shaped (a rich the external site CurrentProperty or a Map
        // ExplorerProperty), so read it untyped here.
        const pp: any = p
        const hasExternalData = !!(pp && (pp.propertyRent || pp.propertyAmenities || pp.propertySpecials || pp.propertyManagement))
        const hasMapData = !!(pp && (pp.neighborhood || pp.location || pp.currentSpecial || pp.locationKeywords))
        if (!isFav && (hasExternalData || hasMapData)) {
          const ctx = resolveClientContext({
            city: lead?.city ?? null,
            budgetText: lead?.desired_rent ?? null,
            desiredAreas: composeDesiredAreas(lead?.neighborhoods, lead?.submarkets) || null,
            clientNotes: lead?.notes ?? null,
            locatorNotes: lead?.locator_notes ?? null,
            mustHaveAmenities: String(lead?.must_have_amenities ?? "").split(",").map((s: string) => s.trim()).filter(Boolean),
          })
          if (hasExternalData) {
            const location = evaluateLocationFit(ctx, pp)
            const budget = evaluateBudget(ctx, pp.propertyRent, pp.propertySpecials)
            const approval = evaluateApproval(pp)
            const amenities = evaluateAmenities(ctx, pp.propertyAmenities)
            const specials = pp.propertySpecials != null ? evaluateSpecials({ lines: pp.propertySpecials }) : null
            recRentMin = typeof pp.propertyRent?.min === "number" ? pp.propertyRent.min : null
            recRentMax = typeof pp.propertyRent?.max === "number" ? pp.propertyRent.max : null
            // The concession display, only when a real rent concession was parsed;
            // fall back to an explicit currentSpecial string if the payload carries one.
            recSpecial = specials?.hasRentConcession
              ? specials.special
              : (typeof pp.currentSpecial === "string" ? pp.currentSpecial.trim() || null : null)
            // recSpecial still populates the card's own special field below — it is
            // deliberately NOT a reason. See recommendationReasons.ts.
            recReasons = collectRecommendationReasons({
              amenities,
              locationMatch: location?.verdict === "good",
              locationArea: (location as { match?: string | null } | null)?.match ?? null,
              budget,
              approvalReason: approval?.reason ?? null,
            })
          } else {
            // Map/Explorer: Google data only — a grounded location reason + a real
            // special when present, and NO numeric rent (Google supplies none → NULL).
            const loc = assessLocationFit(pp, { city: lead?.city ?? null, desiredAreas: composeDesiredAreas(lead?.neighborhoods, lead?.submarkets) || null })
            recSpecial = typeof pp.currentSpecial === "string" ? pp.currentSpecial.trim() || null : null
            // Map/Explorer has only Google data. With specials no longer a reason,
            // a property whose area does not match the client yields ZERO reasons —
            // the correct outcome, and what the manual editor is for.
            recReasons = collectRecommendationReasons({
              locationMatch: loc?.tone === "match",
              // The client's own area wording, so the card names the evidence rather than
              // alluding to it. Still the ONLY family the Map path can ground: Google
              // supplies no rent, amenities, approval or drive time, and a reason for any
              // of those would be invented.
              locationArea: loc?.match ?? null,
            })
          }
        }
        // ── THE IMAGE IS NOT COPIED FOR A CATALOG-RESOLVED PROPERTY ─────────────────────────
        // property_catalog owns the image for anything with a Google place id, and
        // attachCatalogRatings already resolves it read-side for every row whose own copy is
        // null. Storing a second copy here froze whatever the catalog happened to hold at ADD
        // time: an approved replacement would then never reach the card, because the resolver
        // prefers a row's own image over the catalog's (ownImage ?? rec.imageUrl). That is how
        // The Jade kept showing an arcade-room photo hours after its catalog image was replaced.
        //
        // A property with NO place id — pasted by hand, or detected on an external site — keeps
        // its own image, because nothing else knows what it looks like. That is the case the
        // resolver's row-first rule exists for, and it is unchanged here and in Favorites, which
        // still insert rowBase as it stands.
        //
        // CONSEQUENCE, STATED: a place id whose property is not yet in the catalog (or is in it
        // with no image) now shows PropertyThumb's building icon instead of a copied thumbnail.
        // That is the honest state — we hold no verified image — and Property Intelligence
        // registration is how it gets one.
        const recRow = {
          ...rowBase,
          property_image_url: placeIdFromPropertyUrl(rowBase.property_url) ? null : rowBase.property_image_url,
          rent_min: recRentMin, rent_max: recRentMax, special: recSpecial, reasons: recReasons,
        }
        const applyLocal = (row: any) => {
          if (isFav) {
            const next = [...localFavoritesRef.current, row]
            localFavoritesRef.current = next
            setLocalFavorites(next)
          } else {
            const next = [...localRecommendationsRef.current, row]
            localRecommendationsRef.current = next
            setLocalRecommendations(next)
          }
          // DESTINATION FIRST: the source is only removed once the destination row
          // exists. If the insert failed we never get here, so the source is untouched
          // and the property is never lost between the two collections.
          if (sourceRow) removeSourceRow(sourceRow, isFav, lead)
          else postCompanionActiveClient({ ...lead }, localNextActionsRef.current)
        }
        // the external site (or any non-place_id) row → resolve its Google place_id in the
        // BACKGROUND (the optimistic add already applied). If a confident match
        // resolves, rewrite the stored identity to the canonical ?q=place_id:<id>
        // carrier — exactly what Map recs use — so the EXISTING read-side
        // attachCatalogRatings populates rating / website / image everywhere with no
        // schema change. No place_id → the original the external site URL stays, unenriched. Never
        // invents data. A row already carrying a place_id (a Map property) is skipped.
        const backfillExternalIdentity = (savedRow: any) => {
          const url = String(savedRow?.property_url ?? "")
          const name = String(savedRow?.property_name ?? "")
          if (!name || placeIdFromPropertyUrl(url)) return
          void (async () => {
            let placeId: string | null = null
            try {
              const r = await resolveExternalCatalog(name, savedRow.property_address ?? null, supabase)
              placeId = r?.placeId ?? null
            } catch {
              /* resolution failed — keep the the external site URL, unenriched */
            }
            if (!placeId) return
            const newUrl = placeUrl(placeId)
            if (!isDemoLeadId(lead.id)) {
              const { error } = await supabase
                .from(isFav ? "lead_favorites" : "lead_recommendations")
                .update({ property_url: newUrl })
                .eq("id", savedRow.id)
              if (error) {
                // 23505: rewriting to the canonical place_id identity collided with a
                // row this lead already has — the the external site row resolved onto an already-saved
                // property (the "same property via two URL representations" case).
                // Collapse into the canonical row: drop this now-redundant row and
                // reconcile local state so it shows exactly once. Recommendations are
                // guarded by lead_recommendations_lead_canonical_uidx; favorites by
                // lead_favorites_lead_canonical_uidx (same rule on both tables).
                if ((error as { code?: string }).code === "23505") {
                  await supabase.from(isFav ? "lead_favorites" : "lead_recommendations").delete().eq("id", savedRow.id)
                  const listRef = isFav ? localFavoritesRef : localRecommendationsRef
                  const setList = isFav ? setLocalFavorites : setLocalRecommendations
                  const deduped = listRef.current.filter(
                    (row: any) => String(row.id) !== String(savedRow.id),
                  )
                  listRef.current = deduped
                  setList(deduped)
                  postCompanionActiveClient({ ...lead }, localNextActionsRef.current)
                  return
                }
                console.error(`[external-enrich] ${isFav ? "favorite" : "recommendation"} identity rewrite failed:`, error.message)
                return
              }
            }
            const [reEnriched] = await attachCatalogRatings([{ ...savedRow, property_url: newUrl }], supabase)
            const listRef = isFav ? localFavoritesRef : localRecommendationsRef
            const setList = isFav ? setLocalFavorites : setLocalRecommendations
            const next = listRef.current.map((row: any) => (String(row.id) === String(savedRow.id) ? reEnriched : row))
            listRef.current = next
            setList(next)
            postCompanionActiveClient({ ...lead }, localNextActionsRef.current)
          })()
        }
        if (isDemoLeadId(lead.id)) {
          // Demo rows are local-only (never persisted), but the catalog rating is
          // still resolved the SAME read-side way as a real add — property_catalog is
          // reference data the signed-in agent reads even in the Demo Workspace (the
          // map/Current Property already show it there). The demo row carries the real
          // map placeUrl, so its rating/stars match Current Property on all four
          // surfaces. A demo property with no catalogued place_id stays unrated, as before.
          const demoRow = { id: `demo-${isFav ? "fav" : "rec"}-${Date.now()}`, ...rowBase }
          void attachCatalogRatings([demoRow], supabase).then(([enriched]) => {
            applyLocal(enriched)
            backfillExternalIdentity(enriched)
          })
          return
        }
        // Recommendations are protected by a DB unique index on
        // (lead_id, canonical_property_key) — the authoritative dedupe guard shared by
        // the CRM, the Companion, and any future writer. Use an idempotent upsert with
        // ON CONFLICT DO NOTHING so a rapid double-dispatch (or the same property added
        // twice) cannot create a second row; on a conflict the insert returns no row, so
        // we reconcile to the EXISTING row and leave its metadata untouched (the first
        // row stays canonical). Favorites keep the plain insert — that table has no such
        // constraint yet (tracked separately; out of scope here).
        const settleAdd = async ({ data, error }: { data: any; error: any }) => {
          if (error) {
            console.error(`[${isFav ? "favorite" : "recommendation"}] add failed:`, error.message)
            return
          }
          let row = data
          if (!row && !isFav) {
            // ON CONFLICT DO NOTHING returned nothing → the row already exists. Reconcile
            // the optimistic add to the authoritative existing row instead of duplicating.
            const { data: existing } = await supabase
              .from("lead_recommendations")
              .select("*")
              .eq("lead_id", lead.id)
              .eq("property_url", rowBase.property_url)
              .order("id", { ascending: true })
              .limit(1)
              .maybeSingle()
            row = existing ?? null
          }
          if (!row) return
          // Resolve the catalog google_rating for the just-added row (one batched
          // query, same read-side path as the server load) so its rating/stars render
          // immediately without a page reload. property_catalog stays the single
          // source of truth — nothing rating-related is stored on the row.
          const [enriched] = await attachCatalogRatings([row], supabase)
          applyLocal(enriched)
          backfillExternalIdentity(enriched)
          // A newly added property has no cached drive time. Fill it now so the
          // commute reason is there the first time the locator looks, rather than
          // appearing only after the next client switch. No-op when this client has
          // no destination saved.
          if (!isDemoLeadId(lead.id)) void mergeCommuteRows(lead.id)
        }
        if (isFav) {
          supabase.from("lead_favorites").insert([rowBase]).select("*").maybeSingle().then(settleAdd)
        } else {
          supabase
            .from("lead_recommendations")
            .upsert([recRow], { onConflict: "lead_id,canonical_property_key", ignoreDuplicates: true })
            .select("*")
            .maybeSingle()
            .then(settleAdd)
        }
        return
      }

      // Remove a Recommendation entirely (the compact ✕ on a Recommendation row,
      // from either surface). This is the ONLY full-removal path: a Favorite is
      // never deleted outright — its ✕ moves it BACK to Recommendations (see
      // move-to-recommendation), so the workflow is Recommendation → Favorite →
      // Recommendation, and only a Recommendation ✕ drops the property. Deletes the
      // lead_recommendations row, then re-broadcasts so both surfaces update.
      if (payload.verb === "remove-recommendation") {
        const propertyUrl = String((payload.property as { propertyUrl?: string } | undefined)?.propertyUrl ?? "").trim()
        if (!propertyUrl) return
        const row = localRecommendationsRef.current.find(
          (r: any) => String(r.lead_id) === String(lead.id) && String(r.property_url ?? "") === propertyUrl
        )
        // removeSourceRow(row, destIsFav=true) removes from recommendations. Already
        // gone → just re-sync control state.
        if (row) removeSourceRow(row, true, lead)
        else postCompanionActiveClient({ ...lead }, localNextActionsRef.current)
        return
      }

      // Beast Companion "Send Guest Card" → open the reused composer in the CRM
      // tab for the property's open guest card (the Companion has focused this tab).
      if (payload.verb === "open-guest-card") {
        // A specific property was targeted (Favorite card / a specific action) → open
        // that single composer. Otherwise this is the aggregate objective click →
        // dispatch (bulk when 2+ outstanding genuine-Favorite Guest Cards, else single).
        const specific =
          payload.actionId != null
            ? localNextActionsRef.current.find((a: any) => String(a.id) === String(payload.actionId))
            : null
        if (!specific) {
          dispatchGuestCardObjective(lead)
          return
        }
        const gc = specific
        const fav =
          localFavoritesRef.current.find((f: any) => String(f.id) === String((gc as any).property_id)) ??
          { property_name: (gc as any).property_name }
        const tour = localToursRef.current.find(
          (t: any) => String(t.lead_id) === String(lead.id) && String(t.property_id ?? "") === String((gc as any).property_id) && t.status === "scheduled"
        )
        openGuestCardComposer(lead, fav, tour, (gc as any).id)
        return
      }

      // Beast Companion "Tour Follow-Up" → open the outcome modal in the CRM tab
      // for the SURFACED property's open tour_follow_up (same canonical workflow).
      if (payload.verb === "open-tour-follow-up") {
        openTourFollowUpForAction(lead, payload.actionId)
        return
      }

      // Beast Companion "Apply" → open the application-submitted confirmation.
      if (payload.verb === "open-apply") {
        const action =
          localNextActionsRef.current.find((a: any) => payload.actionId != null && String(a.id) === String(payload.actionId)) ??
          localNextActionsRef.current.find(
            (a: any) =>
              String(a.lead_id) === String(lead.id) &&
              !a.completed &&
              (String(a.action_key ?? "") === "start_application" || String(a.title ?? "").trim().toLowerCase() === "apply")
          )
        if (!action) {
          companionStepUnavailable(lead, "Apply")
          return
        }
        handleStartApplication(lead, action)
        return
      }

      // Beast Companion "Check Application" → open the outcome modal in the CRM tab
      // for the Top Pick's open check_application (same canonical workflow).
      if (payload.verb === "open-check-application") {
        const action =
          localNextActionsRef.current.find((a: any) => payload.actionId != null && String(a.id) === String(payload.actionId)) ??
          localNextActionsRef.current.find(
            (a: any) =>
              String(a.lead_id) === String(lead.id) &&
              !a.completed &&
              (String(a.action_key ?? "") === "check_application" || String(a.title ?? "").trim().toLowerCase() === "check app" || String(a.title ?? "").trim().toLowerCase() === "check application")
          )
        if (!action) {
          companionStepUnavailable(lead, "Check Application")
          return
        }
        handleCheckApplication(lead, { action })
        return
      }

      // Beast Companion "Confirm Lease" → open the "did the client sign?" confirm
      // in the CRM tab for the Top Pick's open confirm_lease (same canonical path).
      if (payload.verb === "open-confirm-lease") {
        const action =
          localNextActionsRef.current.find((a: any) => payload.actionId != null && String(a.id) === String(payload.actionId)) ??
          localNextActionsRef.current.find(
            (a: any) =>
              String(a.lead_id) === String(lead.id) &&
              !a.completed &&
              (String(a.action_key ?? "") === "confirm_lease" || String(a.title ?? "").trim().toLowerCase() === "confirm lease")
          )
        if (!action) {
          companionStepUnavailable(lead, "Confirm Lease")
          return
        }
        handleConfirmLease(lead, { action })
        return
      }

      // Beast Companion "Get Invoice Details" → open the compact intake modal in the
      // CRM tab for the Closed lead's Top Pick (same canonical fields + completion).
      if (payload.verb === "open-invoice-details") {
        const action =
          localNextActionsRef.current.find((a: any) => payload.actionId != null && String(a.id) === String(payload.actionId)) ??
          localNextActionsRef.current.find(
            (a: any) =>
              String(a.lead_id) === String(lead.id) &&
              !a.completed &&
              (String(a.action_key ?? "") === "get_invoice_details" || String(a.title ?? "").trim().toLowerCase() === "get invoice details")
          )
        if (!action) {
          companionStepUnavailable(lead, "Get Invoice Details")
          return
        }
        handleGetInvoiceDetails(lead, { action })
        return
      }

      // Beast Companion "Send Invoice" → open the invoice email composer in the CRM
      // tab for the Closed lead's Top Pick (same canonical composer + confirmation).
      if (payload.verb === "open-send-invoice") {
        const action =
          localNextActionsRef.current.find((a: any) => payload.actionId != null && String(a.id) === String(payload.actionId)) ??
          localNextActionsRef.current.find(
            (a: any) =>
              String(a.lead_id) === String(lead.id) &&
              !a.completed &&
              (String(a.action_key ?? "") === "send_invoice" || String(a.title ?? "").trim().toLowerCase() === "send invoice")
          )
        if (!action) {
          companionStepUnavailable(lead, "Send Invoice")
          return
        }
        handleSendInvoice(lead, { action })
        return
      }

      // Beast Companion "Confirm Payment" → open the "did you receive the payment?"
      // confirmation in the CRM tab for the Top Pick's open commission_paid.
      if (payload.verb === "open-commission-paid") {
        const action =
          localNextActionsRef.current.find((a: any) => payload.actionId != null && String(a.id) === String(payload.actionId)) ??
          localNextActionsRef.current.find(
            (a: any) =>
              String(a.lead_id) === String(lead.id) &&
              !a.completed &&
              (String(a.action_key ?? "") === "commission_paid" || String(a.title ?? "").trim().toLowerCase() === "confirm payment")
          )
        if (!action) {
          companionStepUnavailable(lead, "Confirm Payment")
          return
        }
        handleConfirmPayment(lead, { action })
        return
      }

      // Beast Companion "Send Rebate" → open the "Send Rebate · {Property}" confirm
      // in the CRM tab for the Top Pick's open send_rebate (Cash Rebate only).
      if (payload.verb === "open-send-rebate") {
        const action =
          localNextActionsRef.current.find((a: any) => payload.actionId != null && String(a.id) === String(payload.actionId)) ??
          localNextActionsRef.current.find(
            (a: any) =>
              String(a.lead_id) === String(lead.id) &&
              !a.completed &&
              (String(a.action_key ?? "") === "send_rebate" || String(a.title ?? "").trim().toLowerCase() === "send rebate")
          )
        if (!action) {
          companionStepUnavailable(lead, "Send Rebate")
          return
        }
        handleSendRebate(lead, { action })
        return
      }

      const method: "call" | "text" = payload.method === "call" ? "call" : "text"

      if (payload.verb === "contact-attempt") {
        // "No Answer" — completed call attempt: advances New → Contacted + creates
        // Contact FU1 (Status "No Answer"). NOT a reached contact → no Build List.
        applyContactAttempt(lead, method)
        return
      }

      if (payload.verb === "text-sent") {
        // "Yes, Sent" — completed text attempt: advances New → Contacted + creates
        // Contact FU1 (Status "Waiting for Reply"). NOT reached → no Build List,
        // and no first_text_sent_at (that stays the reached-contact anchor).
        applyTextSent(lead, method)
        return
      }

      // "Yes, Contacted" — canonical first contact (only advances a NEW lead).
      applyFirstContact(lead, method)
    }
    window.addEventListener("message", onVerb)
    return () => window.removeEventListener("message", onVerb)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Workspace navigation ONLY. Closes the selected-client workspace and returns
  // the center to the Kanban. Makes NO change to the lead: no stage change, no
  // Next/Last Action change, no follow-up, no workflow automation, no client
  // data write — identical to the Lead Panel's existing onClose.
  //
  // Phase-2 note (state-lifecycle separation): `selectedLeadId` here is the
  // WORKSPACE selection (Kanban vs. client workspace). It is intentionally the
  // ONLY thing cleared. Beast Companion's persistent active-client state will be
  // a SEPARATE variable (e.g. companionActiveLeadId), set on selection and NOT
  // cleared by this control — so returning to the Kanban never blanks Companion.
  function closeWorkspace() {
    setSelectedLeadId(null)
    router.push("/admin/leads")
  }

  // Toolbar Board|Map navigation, used from BOTH the Lead Board and the client
  // workspace. When a client is open, first close it via the EXISTING
  // closeWorkspace() (clears selectedLeadId + returns to /admin/leads), then set
  // the requested workspace via the EXISTING selectWorkspace(). On the Lead Board
  // (no client open) it is just the normal workspace toggle. No new navigation.
  const handleWorkspaceNav = useCallback(
    (target: CrmWorkspace) => {
      if (selectedLeadIdRef.current != null) closeWorkspace()
      selectWorkspace(target)
    },
    [selectWorkspace],
  )

  // Return-to-context from Map/Unleash Beast when an ACTIVE CLIENT context exists.
  // The agent just searched/recommended for that client, so the natural next step
  // (review → Send Recommendations) lives in the client's OWN Workspace — returning
  // to the whole Kanban here would drop that context mid-sequence. Reuses the
  // EXISTING open-workspace mechanism: make the board the underlying surface
  // (selectWorkspace("board") — so closing the client later returns to the board,
  // and Companion switches to its Client tab via the map→board post), then open the
  // client with the same setSelectedLeadId + canonical /admin/leads?id= push every
  // other selection uses. No second navigation system, no duplicate client state.
  // Callers fall back to onWorkspaceChange("board") when there is NO active client.
  const handleReturnToClientWorkspace = useCallback(
    (id: string | number) => {
      selectWorkspace("board")
      setSelectedLeadId(id)
      router.push(`/admin/leads?id=${id}`)
    },
    [selectWorkspace, router],
  )

  // Return-to-context: when the Lead Board becomes the visible surface again (e.g.
  // switching back from Map/Properties) AND Beast Companion already has an active
  // client, bring that client's EXISTING card into view within its own stage column.
  // Pure scroll — no reorder, no stage change, no reselect: it reuses the
  // `.kb-card--active-client` highlight the board already renders for companionLeadId
  // (the persistent active-client state), so there's no new source of truth. block/
  // inline "nearest" moves the minimum needed and is a no-op when the card is already
  // fully visible (avoids jarring scroll). Runs only on the board itself (no client
  // workspace open) with an active client set; otherwise the board behaves as today.
  useEffect(() => {
    if (workspace !== "board" || selectedLeadId != null || companionLeadId == null) return
    let raf1 = 0
    let raf2 = 0
    let timer = 0
    let tries = 0
    const bringIntoView = () => {
      const el = document.querySelector<HTMLElement>(".kb-board .kb-card--active-client")
      if (!el) {
        // Returning from Map remounts the columns — the card may not exist yet.
        // Retry across a few frames before giving up so it never intermittently fails.
        if (tries++ < 6) timer = window.setTimeout(bringIntoView, 60)
        return
      }
      // HORIZONTAL only: reveal the card's stage column if it sits in an off-screen
      // stage. block:"nearest" keeps the vertical nudge minimal; the precise vertical
      // placement is done below (scrollIntoView can treat a partially-clipped card as
      // "visible", which is the clipping this fixes).
      el.scrollIntoView({ block: "nearest", inline: "nearest" })
      // VERTICAL: measure the card against its ACTUAL vertical scroll container
      // (.kb-col-body) and adjust that container's scrollTop only enough to show the
      // WHOLE card with ~14px breathing room from the visible top/bottom boundary.
      // A card already fully visible with that margin is left untouched.
      const body = el.closest<HTMLElement>(".kb-col-body")
      if (body) {
        const MARGIN = 14
        const cr = el.getBoundingClientRect()
        const br = body.getBoundingClientRect()
        let delta = 0
        if (cr.top < br.top + MARGIN) {
          delta = cr.top - (br.top + MARGIN) // clipped/flush at the top → scroll up
        } else if (cr.bottom > br.bottom - MARGIN) {
          delta = cr.bottom - (br.bottom - MARGIN) // clipped/flush at the bottom → scroll down
        }
        if (delta !== 0) {
          const max = body.scrollHeight - body.clientHeight
          // Clamp so a final card that lacks full bottom margin still reveals as much
          // as the column's existing bottom padding allows — never over-scrolls.
          body.scrollTop = Math.max(0, Math.min(max, body.scrollTop + delta))
        }
      }
    }
    // Wait for the board to paint its columns before measuring/scrolling.
    raf1 = requestAnimationFrame(() => { raf2 = requestAnimationFrame(bringIntoView) })
    return () => {
      cancelAnimationFrame(raf1)
      cancelAnimationFrame(raf2)
      if (timer) clearTimeout(timer)
    }
  }, [workspace, selectedLeadId, companionLeadId])

  // ── Focus ─────────────────────────────────────────────────────────────────
  // An APP-LEVEL layout mode, not browser fullscreen. It hides the top nav and
  // lifts this same shell to `fixed inset-0`, escaping the admin layout's
  // px-4/pb-4 inset so the Kanban fills the Locator Beast tab. The browser's
  // own chrome — tabs, address bar, the OS window — is never involved, so
  // there is no native fullscreen state to get stuck in.
  //
  // Independent of the board's density view: `view` lives in LeadBoard, this
  // flag lives here. Switching Detailed/Compact/Overview keeps Focus on, and
  // leaving Focus keeps whichever view was selected.
  //
  // Nothing unmounts when it flips: LeadBoard, the Agenda and the workspace all
  // keep their existing state (search text, density, scroll, selected lead), so
  // entering or leaving costs the locator nothing. Removing the feature means
  // deleting this block, the two props passed to LeadBoard, and `.kb-focus`.
  const [focusMode, setFocusMode] = useState(false)

  // Single entry point for changing Focus: updates state AND persists to sessionStorage, so the
  // mode survives a browser refresh (restored on mount) and clears on Exit Focus. Writing only on
  // explicit change (never via a state-mirroring effect) avoids clobbering the restored value on
  // first render.
  const setFocus = useCallback((on: boolean) => {
    setFocusMode(on)
    try {
      sessionStorage.setItem(FOCUS_KEY, on ? "1" : "0")
    } catch {
      /* ignore */
    }
  }, [])

  // Esc leaves Focus. Convenience only — deliberately not advertised in the UI,
  // and unrelated to the browser's own fullscreen Esc behavior.
  useEffect(() => {
    if (!focusMode) return
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setFocus(false)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [focusMode, setFocus])

  // Focus-mode Lead Detail: the board (and its EXACT toolbar — Dashboard/Map/Search/Detailed/
  // Compact/Overview/Exit Focus) stays visible; only the content underneath swaps to the lead.
  // We measure the board toolbar's height so the Lead Detail overlay/veil begin just below it
  // (no separate/alternate toolbar is created — the real board toolbar is reused as-is).
  const boardWrapRef = useRef<HTMLDivElement>(null)
  const [focusToolbarH, setFocusToolbarH] = useState(0)
  const [focusBoardPad, setFocusBoardPad] = useState(18) // .kb-board top padding — the board's own content breathing room
  useEffect(() => {
    // Measure whenever a client is open (Focus or not), so the persistent toolbar
    // offset applies in both states.
    if (selectedLeadId == null) { setFocusToolbarH(0); return }
    const bar = boardWrapRef.current?.querySelector<HTMLElement>(".kb-toolbar")
    if (!bar) return
    const measure = () => {
      setFocusToolbarH(bar.offsetHeight)
      const board = boardWrapRef.current?.querySelector<HTMLElement>(".kb-board")
      const pad = board ? parseFloat(getComputedStyle(board).paddingTop) : NaN
      if (Number.isFinite(pad)) setFocusBoardPad(pad)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(bar)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusMode, selectedLeadId])

  // ── Agenda orientation (pure mirror) ──────────────────────────────────────
  // Same components, same widths/margins/insets — only the SIDE flips. The BODY
  // flex reverses; the Agenda's OUTER margin moves to the opposite edge; and the
  // absolute veil/overlay insets swap left↔right (identical pixel values).
  const agendaOnRight = agendaSide === "right"
  const bodyFlexCls = agendaOnRight ? "flex-row-reverse" : "flex-row"
  const agendaMarginCls = agendaOnRight ? "mr-2" : "ml-2"
  const veilInsetCls = agendaOnRight
    ? followUpsOpen ? "left-0 right-[228px]" : "left-0 right-[48px]"
    : followUpsOpen ? "left-[228px] right-0" : "left-[48px] right-0"
  // Align the client-workspace overlay to the board's CONTENT box so it lines up
  // with the Lead Board shell: LEFT = the New column's left edge (agenda edge +
  // the 18px .kb-board padding → 246px open / 66px closed), RIGHT = the Focus
  // button / last-column edge (the 18px .kb-toolbar/.kb-board right padding). The
  // veil above stays full-width (agenda edge → app edge) so no columns peek out;
  // only the interactive content is inset to the shell box. Mirrors when the
  // Agenda is on the right.
  const overlayInsetCls = agendaOnRight
    ? followUpsOpen ? "left-[18px] right-[246px]" : "left-[18px] right-[66px]"
    : followUpsOpen ? "left-[246px] right-[18px]" : "left-[66px] right-[18px]"
  // In Focus Mode with a lead open, the board toolbar stays visible: the veil starts just below
  // it, and the Lead Detail content starts a further `focusBoardPad` (the board's own .kb-board
  // top padding) down — so the content begins at the SAME Y as the Kanban cards do (same
  // breathing room, no abrupt jump between Board and Lead Detail). Otherwise the normal top-2
  // (8px) inset applies.
  // The board toolbar now stays visible whenever a client is open (not just in
  // Focus), so the veil/detail overlay start just below the measured toolbar in
  // BOTH states — one offset, never doubled. Same geometry Focus already proved.
  const detailBelowToolbar = selectedLeadId != null && focusToolbarH > 0
  const detailVeilStyle = detailBelowToolbar ? { top: focusToolbarH } : undefined
  const detailOverlayStyle = detailBelowToolbar ? { top: focusToolbarH + focusBoardPad } : undefined

  return (
    <div
      className={`relative w-full flex flex-col bg-gradient-to-b from-zinc-100 to-zinc-200 dark:from-[var(--crm-workspace)] dark:to-[var(--crm-workspace)] ${
        focusMode ? "fixed inset-0 z-[60] h-full" : "h-screen"
      }`}
    >

      {/* ─── TOP NAVIGATION BAR ───
          z-50 (not z-30) so the header's own stacking context sits above
          the z-40 Lead Detail Overlay below — otherwise the profile
          dropdown, despite its own z-50, is bounded by the header's lower
          context and renders behind AI Insights/Property Matches/Lead
          Panel whenever a lead is selected (see UI Polish Pass point 2). */}
      {/* zClass z-50 (not z-30) so the header's stacking context sits above
          the z-40 Lead Detail Overlay — otherwise the profile dropdown renders
          behind the Lead Panel whenever a lead is selected. */}
      {/* Full-bleed the top header to the CRM shell edges — counteracts the admin
          layout's px-4 inset so the bar spans from the far-left of the app area to
          the web-viewport right edge (where the Chrome Companion begins). The
          body/Agenda below stay inset; only the header is full width. */}
      {!focusMode && (
      <AppHeader variant="dark" zClass="z-50" fullBleed>
        <Link href="/admin/analytics" className={CRM_SECONDARY_BUTTON}>
          <svg width="13" height="13" viewBox="0 0 14 14" fill="none">
            <rect x="1" y="8" width="3" height="5" rx="0.5" fill="currentColor"/>
            <rect x="5.5" y="4" width="3" height="9" rx="0.5" fill="currentColor"/>
            <rect x="10" y="1" width="3" height="12" rx="0.5" fill="currentColor"/>
          </svg>
          Analytics
        </Link>
        {/* Sent Lists removed from primary nav — the global /admin/sent-lists page
            remains available directly as a secondary utility. */}
        <button
          onClick={() => setShowLeadModal(true)}
          className={CRM_PRIMARY_BUTTON}
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
            <path d="M6 1v10M1 6h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
          </svg>
          Add Lead
        </button>
      </AppHeader>
      )}

      {/* ─── SAMPLE WORKSPACE WELCOME BANNER (demo mode, first entry) ─── */}
      {bannerVisible && (
        <div className="crm-fade-in relative z-20 flex-none mx-2 mt-2">
          <div className="flex flex-wrap items-center gap-4 rounded-xl border border-[var(--crm-border)] bg-[var(--crm-panel)] px-5 py-3 shadow-[0_1px_3px_rgba(var(--crm-shadow-color),0.08)]">
            <div className="text-2xl leading-none">🎉</div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-[var(--crm-text-primary)]">
                {firstName.trim()
                  ? `Welcome to Locator Beast, ${greetingName(firstName)}!`
                  : "Welcome to Locator Beast!"}
              </p>
              <p className="text-[12.5px] text-[var(--crm-text-secondary)]">
                We added sample leads so you can explore the CRM.
              </p>
            </div>
            <div className="flex flex-none items-center gap-2">
              <button onClick={exploreDemo} className={CRM_PRIMARY_BUTTON}>Explore Demo Workspace</button>
              <button onClick={startFresh} disabled={leavingDemo} className={CRM_SECONDARY_BUTTON}>
                {leavingDemo ? "Clearing…" : "Start Fresh"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── BODY ─── (Agenda side mirrors via bodyFlexCls)
          mt-2 (8px) gives the whole workspace row breathing room below the top
          nav. Applied to the row as a unit (not to Agenda/center/cards) so it
          holds for Agenda left/right, expanded/collapsed, Kanban, and the client
          workspace — and shifts the absolute veil down with it (no misalignment). */}
      <div className={`relative flex-1 flex ${bodyFlexCls} overflow-hidden mt-2`}>

        {/* Workspace background comes from the board's own themed surface
            (.kb-workspace) and the container gradient above. The old dark
            Texas-photo backdrop was retired with the design refresh so the
            workspace recedes and the lead cards become the focal point. */}

        {/* Workspace veil — when the Lead Detail Overlay is open, covers
            the dark board backdrop everywhere right of the Follow-Ups
            sidebar with the same light gray workspace gradient used
            elsewhere, so the Lead Panel floats on the workspace instead of
            the dark photo. Left untouched (and unrendered) behind the
            sidebar itself, so its frosted-glass look over the dark photo
            is fully preserved. */}
        {/* top-0/bottom-0, NOT top-2/bottom-2. The veil used to share the 8px inset the Lead
            Detail Overlay above it uses, but the board wrapper beside it is a flex item with no
            vertical inset — so an 8px band of the Lead Board was left uncovered at the top and
            the bottom, and `document.elementFromPoint` returned `.kb-board` there at every x
            across the workspace. That band is both the CRM showing through and a live scroll
            target behind an open workspace. The veil is a BACKGROUND, not the workspace, so
            stretching it to the container's full height changes no workspace geometry: the
            overlay at z-40 keeps its own top-2 bottom-2 and the panel inside it is untouched.
            The inline `top` from detailVeilStyle still wins when the board toolbar is measured,
            which is what keeps the toolbar visible above the veil. */}
        {selectedLead && (
          <div style={detailVeilStyle} className={`absolute top-0 bottom-0 ${veilInsetCls} z-30 bg-gradient-to-b from-zinc-100 to-zinc-200 dark:from-[var(--crm-workspace)] dark:to-[var(--crm-workspace)]`} />
        )}

        {/* LEFT SIDEBAR — Agenda (Follow-ups). Recessed column-like panel so
            its task cards (Kanban card surfaces) read as the focus. */}
        {followUpsOpen ? (
          <div className={`relative z-10 flex-none w-[220px] my-2 ${agendaMarginCls} rounded-xl overflow-hidden bg-[var(--kb-col)] border border-[var(--kb-bg)] shadow-[var(--kb-col-shadow)]`}>
            <FollowUpRow
              leads={localLeads}
              nextActions={localNextActions}
              favorites={localFavorites}
              selectedLeadId={selectedLeadId}
              // Same active-client id the Lead Board card highlights on
              // (kb-card--active-client), so the Agenda item stays in sync.
              activeLeadId={companionLeadId}
              onSelectLead={(id) => {
                // The Agenda is visible in BOTH board and map modes, so a selection
                // can arrive while the map workspace is mounted. Make the board the
                // underlying surface first (same as handleReturnToClientWorkspace) so
                // the map fully unmounts — otherwise the live map bleeds through the
                // top/bottom of the client-workspace veil. Then open the client.
                selectWorkspace("board")
                setSelectedLeadId(id)
                router.push(`/admin/leads?id=${id}`)
              }}
              onCollapse={toggleFollowUps}
              collapseToward={agendaSide}
              timeZone={timeZone}
              onResumeLead={handleResumeLead}
              onRescheduleHold={handleRescheduleHold}
            />
          </div>
        ) : (
          <div className={`relative z-10 flex-none w-10 my-2 ${agendaMarginCls} rounded-xl bg-[var(--kb-col)] border border-[var(--kb-bg)] shadow-[var(--kb-col-shadow)] flex items-start justify-center pt-3`}>
            <button
              onClick={toggleFollowUps}
              className="w-6 h-6 flex items-center justify-center rounded-lg text-[var(--kb-ink-muted)] hover:text-[var(--kb-ink)] transition-colors"
              aria-label="Expand Agenda"
              title="Expand Agenda"
            >
              <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                {/* Expand points INWARD (toward center): › when Agenda is on the
                    left, ‹ when on the right. */}
                <polyline points={agendaOnRight ? "15 18 9 12 15 6" : "9 18 15 12 9 6"} />
              </svg>
            </button>
          </div>
        )}

        {/* MAIN BOARD — stays mounted+visible whenever a client is open (in Focus
            AND normal), so its toolbar (Lead Board | Map | Search+mic | Focus)
            persists as the core control bar; the Lead Detail veil/overlay below the
            toolbar cover the columns. The view controls (Detailed/Compact/Overview)
            hide themselves in the client workspace (see LeadBoard, gated on
            selectedLeadId). */}
        <div
          ref={boardWrapRef}
          className={`relative z-10 flex-1 overflow-hidden block ${demoMode ? "crm-fade-in" : ""}`}
        >
          <LeadBoard
            // ONE canonical transition pathway: a drag into a destination owned by
            // a workflow action hands off to that action's existing confirmation
            // instead of writing a stage. Cancel therefore changes nothing.
            onRequestCanonical={requestCanonicalTransition}
            onStageError={(msg) => setStageError(msg)}
            onActionsCanceled={(ids) => {
              // Retired by the stage transition (pre-list contact chase). Mark them
              // canceled locally — rankLeadActions already treats 'canceled' as a
              // closed state, so the open panel drops them immediately.
              const retired = new Set(ids.map(String))
              setLocalNextActions((prev: any[]) =>
                prev.map((a) => (retired.has(String(a.id)) ? { ...a, status: "canceled" } : a)),
              )
            }}
            favorites={localFavorites}
            workspace={workspace}
            onWorkspaceChange={handleWorkspaceNav}
            onReturnToClientWorkspace={handleReturnToClientWorkspace}
            mapSlot={(query, hosts, onMatchCount, submittedName, onResolveName) => (
              <BeastPropertyExplorer
                query={query}
                searchName={submittedName}
                onResolveName={onResolveName}
                actionsHost={hosts.actions}
                marketHost={hosts.market}
                dropdownHost={hosts.search}
                onMatchCount={onMatchCount}
                primaryMarket={primaryMarket}
                licenseState={licenseState}
                // Presentation only — the same server-resolved platform-admin flag the
                // Recommended Properties pencil uses. The API re-checks on every call.
                onEditProperty={pricingEditorEnabled ? setMapEditorPlaceId : undefined}
                refreshCatalogToken={mapEditorRefresh}
                recommendedUrls={
                  // Same session client the map resolves its market from, NOT the
                  // CRM selection: the board (and therefore the map) is hidden
                  // whenever a lead is selected, so reading selectedLead here
                  // always produced [] and the pin could never show ✓ Recommended.
                  sessionClientLead
                    ? localRecommendations
                        .filter((r: any) => String(r.lead_id) === String(sessionClientLead.id))
                        .map((r: any) => String(r.property_url ?? ""))
                        .filter(Boolean)
                    : []
                }
                onSelectProperty={(property) => {
                  // Clicking a marker publishes the property as CURRENT PROPERTY
                  // context, on the same channel Companion already receives
                  // active-client on. It is page/selection context, not a saved
                  // record: nothing is written, and it is not tied to the lead.
                  //
                  // The full normalized property goes across — lat, lng, placeId,
                  // source and marketSlug included — so a consumer never has to
                  // ask Places for coordinates the map already loaded. Values are
                  // forwarded exactly as held: a null coordinate stays null.
                  //
                  // `null` is an explicit CLEAR (e.g. the map switched markets): it
                  // posts a null payload so the Companion drops its Current Property.
                  const cpPayload = property ? toCompanionProperty(property) : null
                  // Remember the last payload so the replay handshake can re-post the
                  // SAME Current Property (or nothing, after a clear) — never fabricated.
                  lastCurrentPropertyRef.current = cpPayload
                  window.postMessage(
                    {
                      source: COMPANION_MSG_SOURCE,
                      type: "current-property",
                      payload: cpPayload,
                    },
                    window.location.origin,
                  )
                }}
                onRecommend={(property) => {
                  // Resolve against the SESSION client, not the CRM selection.
                  // The board wrapper is `hidden` while a lead is selected, so the
                  // map is only ever visible when selectedLead is null — meaning
                  // this guard rejected every click the agent could actually make
                  // and the verb was never dispatched. Same root cause as the the external site
                  // recommendation bug: the map asked "who is selected?" when the
                  // question is "who is this session on?".
                  if (!sessionClientLead) return
                  // Dispatch the EXISTING add-recommendation verb — the same entry
                  // point Beast Companion uses. No Google-specific storage and no
                  // second recommendation path: dedupe, demo handling, the insert
                  // and the active-client re-broadcast all run unchanged.
                  window.postMessage(
                    {
                      source: COMPANION_MSG_SOURCE,
                      type: "workflow-verb",
                      payload: {
                        verb: "add-recommendation",
                        leadId: sessionClientLead.id,
                        property: {
                          propertyName: property.propertyName,
                          propertyUrl: property.propertyUrl,
                          propertyAddress: property.propertyAddress,
                          propertyImageUrl: null,
                          // Phase 2A — carry the Explorer/Google facts the add handler uses
                          // for grounded map-path enrichment (location reason + a real
                          // special). No numeric rent exists on the map path.
                          neighborhood: property.neighborhood ?? null,
                          location: property.location ?? null,
                          locationKeywords: property.locationKeywords ?? null,
                          currentSpecial: property.currentSpecial ?? null,
                        },
                      },
                    },
                    window.location.origin,
                  )
                }}
                serviceAreaSlugs={serviceAreaSlugs}
                activeClient={
                  sessionClientLead
                    ? {
                        id: sessionClientLead.id ?? null,
                        city: sessionClientLead.city ?? null,
                        // Preferred Neighborhoods AND Nearby Areas — `??` discarded the Nearby
                        // Areas whenever neighborhoods was a non-null empty string.
                        desiredAreas:
                          composeDesiredAreas(sessionClientLead.neighborhoods, sessionClientLead.submarkets) || null,
                        // COMMUTE MODE. Both must be present for the mode to engage;
                        // commute_max_minutes null (or the column absent before its
                        // migration is applied) leaves Area Mode completely unchanged.
                        commuteAnchorPlaceId: sessionClientLead.commute_anchor_place_id ?? null,
                        commuteAnchorLabel: sessionClientLead.commute_anchor_label ?? null,
                        commuteMaxMinutes:
                          sessionClientLead.commute_max_minutes == null
                            ? null
                            : Number(sessionClientLead.commute_max_minutes),
                      }
                    : null
                }
              />
            )}
            leads={localLeads}
            setLeads={setLocalLeads}
            nextActions={localNextActions}
            selectedLeadId={selectedLeadId}
            // The lead the Beast Companion is currently showing — the board
            // highlights its card as the active client context. companionLeadId
            // tracks the Companion's active client independently of CRM
            // selection (the board is hidden whenever a lead is selected), so
            // this is the signal that stays valid on the visible Kanban.
            activeCompanionLeadId={companionLeadId}
            onSelectLead={(id) => {
              setSelectedLeadId(id)
              router.push(`/admin/leads?id=${id}`)
            }}
            onWorkflowAction={handleWorkflowAction}
            onPutOnHold={handlePutOnHold}
            onResumeLead={handleResumeLead}
            onRescheduleHold={handleRescheduleHold}
            onStartOooFollowUp={handleStartOooFollowUp}
            onInitiateContact={(lead) => {
              // Drag New→Contacted: select the lead (so Companion loads it via the
              // Phase 2 active-client bridge) and open the CENTERED CRM MODAL where
              // the drag originated. No Companion chooser handoff. No stage change —
              // applyFirstContact only runs on "Yes, Contacted". One pending at a
              // time: ignore a new drag while a contact modal is unresolved.
              //
              // OWNERSHIP: contact_outcome is a Companion-owned traveling confirmation.
              // The CRM may only confirm it as the sanctioned CRM-INITIATED exception —
              // this manual drag. crmMayConfirm enforces that (and would block any
              // future attempt to open this prompt spontaneously, non-drag). See
              // lib/workflow/promptOwnership. Companion-initiated contact never reaches
              // here (its verbs run the appliers directly, opening no CRM prompt).
              if (!crmMayConfirm("contact_outcome", /* initiatedInCrm */ true)) return
              if (dragContact) return
              setSelectedLeadId(lead.id)
              router.push(`/admin/leads?id=${lead.id}`)
              setDragContact({
                leadId: lead.id,
                name: formatPersonName(lead.first_name) || "this client",
                phone: lead.phone ?? null,
                method: null,
                phase: "choose-method",
              })
            }}
            timeZone={timeZone}
            workHours={workHours}
            focus={focusMode}
            onToggleFocus={() => setFocus(!focusMode)}
            voiceEnabled={voiceEnabled}
            // ── Beast Voice V1 — each forward is an EXISTING setter/handler, so
            //    Voice invokes the identical behavior of the manual control. ──
            onVoiceSelectClient={(lead) => {
              // Match the Agenda select path: force the board underneath so a
              // still-mounted map workspace can't bleed through the client veil.
              selectWorkspace("board")
              setSelectedLeadId(lead.id)
              router.push(`/admin/leads?id=${lead.id}`)
            }}
            onVoiceFocus={(on) => setFocus(on)}
            onVoiceAgenda={(op) => {
              if (op === "left" || op === "right") setAgendaSide(op)
              else setFollowUpsOpen(op === "open" || op === "expand")
            }}
            onVoiceAddLead={() => setShowLeadModal(true)}
            // The mic is only visible while no lead is selected (the board is
            // hidden behind the detail overlay otherwise), so "this client" is the
            // session/Companion active client — the SAME lead the map's own
            // recommend/favorite controls resolve against.
            getVoiceSelectedLead={() => sessionClientLead ?? null}
            getVoiceCurrentProperty={() => lastCurrentPropertyRef.current}
            // Voice contact for a NEW lead opens the SAME Contact Gate as the drag,
            // but resolves identity ONLY — no setSelectedLeadId / router.push, so it
            // never opens the client detail workspace (a spoken "Move/Text/Call
            // <New>" stays on the Lead Board). Same guards + same dragContact
            // payload as onInitiateContact; the gate modal renders on `dragContact`
            // alone and the appliers act on dragContact.leadId, so no selection is
            // needed. Only an explicit "Open <name>" opens the workspace.
            onVoiceContactGate={(lead) => {
              if (!crmMayConfirm("contact_outcome", /* initiatedInCrm */ true)) return
              if (dragContact) return
              setDragContact({
                leadId: lead.id,
                name: formatPersonName(lead.first_name) || "this client",
                phone: lead.phone ?? null,
                method: null,
                phase: "choose-method",
              })
            }}
            // Shared property-specific Guest Card guard for →Applied / →Closed
            // (drag AND Voice funnel through moveLeadToStage → here).
            onGuestCardGuard={runGuestCardGuard}
          />
        </div>

        {/* LEAD DETAIL OVERLAY */}
        {selectedLead && (
          <div style={detailOverlayStyle} className={`absolute top-2 bottom-2 ${overlayInsetCls} z-40 flex pointer-events-none`}>
            <div className="flex gap-2 w-full h-full pointer-events-auto">

              {/* LEAD PANEL — hidden in the dev Phase-1 preview (see
                  SHOW_LEGACY_LEAD_PANEL); intact + rendered in production. */}
              {SHOW_LEGACY_LEAD_PANEL && (
              <div className="w-[420px] flex-none rounded-2xl bg-[var(--crm-panel)] overflow-hidden shadow-[0_1px_2px_rgba(var(--crm-shadow-color),0.06),0_4px_10px_rgba(var(--crm-shadow-color),0.14),0_10px_28px_rgba(var(--crm-shadow-color),0.28)]">
                <LeadPanel
                  lead={selectedLead}
                  topMatches={topMatches}
                  nextActions={localNextActions}
                  // The same outreach record and the same tour rows the Companion payload is
                  // built from, so the panel's Last Action and status pill derive from identical
                  // inputs — including the "Toured · Property" milestone, which needs the tours.
                  latestOutreach={outreachFor(selectedLead.id)}
                  tours={localTours}
                  setNextActions={setLocalNextActions}
                  favorites={localFavorites}
                  agent={agent}
                  signature={signature}
                  onClose={() => {
                    setSelectedLeadId(null)
                    router.push("/admin/leads")
                  }}
                  onUpdateLead={(updatedLead) => {
                    setLocalLeads((prev) => {
                      const prevLead = prev.find((l) => l.id === updatedLead.id)
                      // A workflow-driven stage change (New→Contacted, etc.)
                      // pins the lead to the TOP of its destination column via
                      // _justDropped — the same flag drag uses — so it's
                      // immediately visible where the user looks to confirm the
                      // move, never buried at the bottom. Non-stage updates
                      // (notes, follow-up count, dates) never reorder anything.
                      const stageChanged =
                        !!prevLead && prevLead.crm_status !== updatedLead.crm_status
                      return prev.map((l) => {
                        if (l.id === updatedLead.id) {
                          return stageChanged
                            ? { ...updatedLead, _justDropped: true }
                            : updatedLead
                        }
                        // Clear any prior pin so only the just-moved lead stays
                        // on top of its column.
                        return stageChanged && l._justDropped
                          ? { ...l, _justDropped: false }
                          : l
                      })
                    })
                  }}
                  pendingEditActionId={pendingEditActionId}
                  onPendingEditHandled={() => setPendingEditActionId(null)}
                  timeZone={timeZone}
                />
              </div>
              )}

              {/* INSIGHTS PANEL (Phase 1 center working canvas) */}
              {/* overscroll-contain: the workspace scrolls, and reaching either end stops there
                  instead of chaining the remaining delta outward to whatever is scrollable
                  behind it. Paired with the veil above — the veil removes the exposed board as a
                  wheel TARGET, this removes it as a chain DESTINATION. Nothing else changes:
                  overflow-y-auto, the padding and the flex sizing are as they were. */}
              <div className="beast-ai-clearance flex-1 bg-gradient-to-b from-zinc-100 to-zinc-200 dark:from-[var(--crm-workspace)] dark:to-[var(--crm-workspace)] py-6 overflow-y-auto overscroll-contain">
                {/* Desktop 50/50 workspace. LEFT column = Recommended Properties,
                    Favorite Properties, Client Tools (+ Invoice Details on Closed).
                    RIGHT column = AI Insights (rendered by LeadInsights, includes
                    Last Conversation) + Locator Notes. Layout only — every section
                    card, header, and collapsible behavior is unchanged. The
                    workspace-close X still lives inside the AI Insights header;
                    shown only when the legacy Lead Panel isn't rendered. */}
                <LeadInsights
                  lead={selectedLead}
                  onMatchesChange={setTopMatches}
                  onCloseWorkspace={SHOW_LEGACY_LEAD_PANEL ? undefined : closeWorkspace}
                  leftColumn={<>
                  <BestMatches
                    lead={selectedLead}
                    reasonsByKey={reasonsByKey}
                    onSaveReasons={handleSaveReasons}
                    canEditPricing={pricingEditorEnabled}
                    // A saved price lives on property_catalog, not on any lead row, so a
                    // server refresh is what re-reads it — nothing local to invalidate.
                    onPricingSaved={() => router.refresh()}
                    // Favorites wins for a legacy duplicate — the same rule the
                    // Companion payload applies, so both surfaces agree. Presentation
                    // only; the stray row is removed by the next deliberate move.
                    recommendations={visibleRecommendations(localRecommendations, localFavorites, selectedLead?.id)}
                    // ✕ / ♡ dispatch the SAME workflow-verbs the Companion uses, so the
                    // shared handler updates state and re-broadcasts — both surfaces sync.
                    onRemoveRecommendation={(propertyUrl?: string | null) => {
                      if (!selectedLead) return
                      window.postMessage(
                        { source: COMPANION_MSG_SOURCE, type: "workflow-verb", payload: { leadId: selectedLead.id, verb: "remove-recommendation", property: { propertyUrl } } },
                        window.location.origin,
                      )
                    }}
                    onMoveToFavorite={(propertyUrl?: string | null) => {
                      if (!selectedLead) return
                      window.postMessage(
                        { source: COMPANION_MSG_SOURCE, type: "workflow-verb", payload: { leadId: selectedLead.id, verb: "move-to-favorite", property: { propertyUrl } } },
                        window.location.origin,
                      )
                    }}
                    onSendRecommendations={() => selectedLead && handleSendRecommendations(selectedLead)}
                    onOpenSentHistory={() => selectedLead && setSentHistory({ leadId: selectedLead.id, clientName: shareClientName(selectedLead) })}
                    // Drag to arrange. Writes only lead_recommendations.sort_order; the client
                    // sees this order on the NEXT list sent, never on one already frozen.
                    onReorder={handleReorderRecommendations}
                    washerDryerByKey={washerDryerByKey}
                    quickMatchCriteriaByKey={quickMatchCriteriaByKey}
                    catalogWasherDryerByKey={catalogWasherDryerByKey}
                    onSaveWasherDryer={handleSaveWasherDryer}
                    agentTopPickId={(selectedLead as any)?.agent_top_pick_recommendation_id ?? null}
                    onSetAgentTopPick={handleSetAgentTopPick}
                    averageRentByKey={averageRentByKey}
                    onSaveAverageRent={handleSaveAverageRent}
                    // Offered to Recommended Properties only, and BestMatches shows the control
                    // only while a Quick Match row of this client's is actually missing its
                    // lines — so a client with none, or one already backfilled, never sees it.
                    onBackfillHighlights={handleBackfillHighlights}
                  />
                  {/* The engagement summary now lives INSIDE the action row (see BestMatches),
                      beside the Sent List History button it describes. It used to render here as
                      well, so the same numbers appeared twice — once on the row and once as a
                      stray line beneath it. One render site, no second line, no extra height. */}
                  <LeadFavorites
                    onReorder={handleReorderFavorites}
                    reasonsByKey={reasonsByKey}
                    onSaveReasons={handleSaveReasons}
                    lead={selectedLead}
                    favorites={localFavorites}
                    setFavorites={setLocalFavorites}
                    nextActions={localNextActions}
                    setNextActions={setLocalNextActions}
                    sentGuestCards={localSentGuestCards}
                    tours={localTours}
                    timeZone={timeZone}
                    onRescheduleTour={handleRescheduleTour}
                    onScheduleTour={handleScheduleTour}
                    onEnterTourMode={(args) => {
                      // Tell an open Beast Companion to enter Tour Mode for this
                      // favorite. Mirrors the workspace-mode signal; the nonce
                      // guarantees re-fire even for the same favorite twice.
                      if (!selectedLead) return
                      window.postMessage(
                        {
                          source: COMPANION_MSG_SOURCE,
                          type: "tour-mode",
                          leadId: selectedLead.id,
                          favoriteId: args.favoriteId,
                          propertyName: args.propertyName,
                          // Exact scheduler URL opened for this tour — lets the Companion
                          // bind Autofill to the property tab/origin (not the active tab).
                          url: args.url,
                          nonce: `${Date.now()}-${Math.random()}`,
                        },
                        window.location.origin,
                      )
                    }}
                    onCancelTour={handleCancelTour}
                    onSendGuestCard={handleSendGuestCard}
                    onTourFollowUp={handleTourFollowUp}
                    onStartApplication={handleStartApplication}
                    onCheckApplication={handleCheckApplication}
                    onConfirmLease={handleConfirmLease}
                    onGetInvoiceDetails={handleGetInvoiceDetails}
                    onSendInvoice={handleSendInvoice}
                    onConfirmPayment={handleConfirmPayment}
                    onSendRebate={handleSendRebate}
                    // Compact ✕ — move the Favorite BACK to Recommendations (never a
                    // full delete), via the synced move-to-recommendation verb. The
                    // handler re-checks favoriteMoveBlock and refuses if a tour/Top
                    // Pick still depends on it.
                    onMoveToRecommendation={(propertyUrl?: string | null) => {
                      if (!selectedLead) return
                      window.postMessage(
                        { source: COMPANION_MSG_SOURCE, type: "workflow-verb", payload: { leadId: selectedLead.id, verb: "move-to-recommendation", property: { propertyUrl } } },
                        window.location.origin,
                      )
                    }}
                  />
                  {/* Client Tools (Text Top 3 / AI/Voicemail Script) removed from the
                      workspace — the vertical room returns to the property workflow.
                      The features are PRESERVED (ClientWorkspaceTools, AiVoiceScriptModal,
                      buildTextTop3Body) and their agent-level ON/OFF preferences now live
                      in the Beast Companion hamburger. Relocation, not deletion. */}
                  {/* Invoice Details — the Closed-lead commission/invoice record
                      (leads.invoice_*). Surfaced in the workspace (the legacy Lead
                      Panel that used to host it is off) so the Closed workflow can
                      actually collect it; marking Invoice Submitted completes the
                      canonical Get Invoice Details action. Shown for Closed leads only. */}
                  {String(selectedLead.crm_status) === "closed" && (
                    <InvoiceDetailsSection
                      lead={selectedLead}
                      onUpdateLead={(updatedLead) =>
                        setLocalLeads((prev) => prev.map((l) => (l.id === updatedLead.id ? updatedLead : l)))
                      }
                    />
                  )}
                  {/* NO Automated Texts card here — by product decision, the
                      per-client automation control lives in BEAST COMPANION, not the
                      Client Workspace.

                      It was briefly mounted here and has been removed again. Nothing
                      was deleted: components/crm/AutomatedTextsToggle.tsx and the
                      authoritative route POST /api/leads/[id]/automated-texting both
                      remain, and the Companion hamburger toggle still drives that
                      exact route via the "automated-texting" verb handled above.
                      Backend behaviour of leads.followup_opt_in is unchanged.

                      If a web-side control is ever wanted again, mount this same
                      component rather than writing a second one — and key it per
                      lead, because it seeds state with useState(initialEnrolled),
                      which does not re-read on prop change. */}
                  </>}
                  rightColumn={<>
                  <LeadNotes
                    lead={selectedLead}
                    showClientNotes={false}
                    onUpdateLead={(updatedLead) =>
                      setLocalLeads((prev) => prev.map((l) => (l.id === updatedLead.id ? updatedLead : l)))
                    }
                  />
                  </>}
                />
              </div>

            </div>
          </div>
        )}

      </div>

      <LeadFormModal
        open={showLeadModal}
        onClose={() => setShowLeadModal(false)}
        timeZone={timeZone}
        onLeadCreated={(newLead) => {
          setLocalLeads((prev) => [{ ...newLead, _isNew: true }, ...prev])
        }}
      />

      {/* Edit Client — the SAME LeadFormModal in edit mode, opened by the Companion
          "edit-client" verb. Pre-populated from `editLead`; saves via UPDATE by
          lead.id. onLeadSaved merges the returned row into localLeads BY ID (the ID
          is never changed) and re-broadcasts the active-client DTO for that lead, so
          Beast Companion and the next Unleash list reflect the new criteria at once. */}
      <LeadFormModal
        open={editLead !== null}
        mode="edit"
        lead={editLead}
        onClose={() => setEditLead(null)}
        timeZone={timeZone}
        onLeadCreated={() => {}}
        onLeadSaved={(updated) => {
          if (!updated?.id) return
          setLocalLeads((prev) =>
            prev.map((l) => (String(l.id) === String(updated.id) ? { ...l, ...updated } : l))
          )
          // Re-publish the active-client DTO for this lead so Companion updates in
          // place (guarded internally to the lead the panel is showing). The next
          // Unleash list recomputes from the same updated localLeads row.
          postCompanionActiveClient({ ...editLead, ...updated }, localNextActionsRef.current)
          // The edit may have set or changed the Commute / Destination. The reasons
          // effect is keyed on selectedLeadId and so would NOT refire for the client
          // already open, which is exactly the client being edited — recompute here
          // instead. A no-op when the anchor didn't change.
          void mergeCommuteRows(updated.id)
        }}
      />

      {/* Edit Follow-up Templates — opened by the Companion "edit-templates"
          launcher. Same slideover shell as Add Lead / Edit Client. Content only:
          on save, the workspace overrides update locally so sends use the new
          wording at once, and the active-client re-broadcast (deps) pushes them
          to Companion. No workflow/Next Action/timing/stage is touched. */}
      <FollowUpTemplatesModal
        open={editTemplatesOpen}
        onClose={() => setEditTemplatesOpen(false)}
        initialOverrides={localFollowUpTemplates}
        onSaved={(overrides) => setLocalFollowUpTemplates(overrides)}
      />

      {/* B3: per-agent Follow-Up Calendar sync on FU create/advance (best-effort). */}
      <FollowUpCalendarSync />

      <WorkflowActionToast
        onUndo={(actionId) => {
          setLocalNextActions((prev) => prev.filter((a) => a.id !== actionId))
        }}
        onEdit={(action) => {
          // The action toast is global (visible in map mode too); force the board
          // underneath so the map can't bleed behind the client workspace.
          selectWorkspace("board")
          setSelectedLeadId(action.lead_id)
          router.push(`/admin/leads?id=${action.lead_id}`)
          setPendingEditActionId(action.id)
        }}
      />

      <BeastMilestoneToast />

      {/* Send Guest Card composer (Schedule Tour → Send Guest Card → Tour
          Follow-Up). Reuses GuestCardModal (PDF + mailto + privacy + signature +
          IABS); completing it marks the property's guest card sent. */}
      <GuestCardModal
        open={guestCard !== null}
        onClose={() => setGuestCard(null)}
        lead={guestCard?.lead ?? null}
        property={guestCard?.property ?? null}
        agent={agent ?? {}}
        signature={signature}
        onSent={handleGuestCardSent}
      />

      {/* Bulk Guest Cards — sequential orchestration over 2+ outstanding genuine-
          Favorite Guest Cards. Each property is completed canonically as its own
          composer is sent; exiting midway leaves the rest open (aggregate recalculates). */}
      {guestCardBulk && (
        <GuestCardBulkModal
          open
          lead={guestCardBulk.lead}
          items={guestCardBulk.items}
          agent={agent ?? {}}
          signature={signature}
          onSentItem={(item) =>
            void completeGuestCardSent(guestCardBulk.lead, item.propertyId, item.propertyName, {
              actionId: item.actionId,
              source: "guest_card_bulk",
            })
          }
          onClose={() => setGuestCardBulk(null)}
        />
      )}

      {/* Tour Follow-Up outcome modal ("How did the tour go?") — property/tour
          scoped; the ONE canonical completion drives the next action per outcome. */}
      <TourFollowUpModal
        open={tourFollowUp !== null}
        onClose={() => setTourFollowUp(null)}
        propertyName={tourFollowUp?.favorite?.property_name ?? tourFollowUp?.tour?.property_name ?? null}
        scheduledAt={tourFollowUp?.tour?.scheduled_at ?? null}
        timeZone={timeZone}
        workHours={workHours}
        rung={tourFollowUp?.rung ?? "tour_follow_up"}
        canScheduleNext={tourFollowUp?.canScheduleNext ?? true}
        defaultWaitingForReply={tourFollowUp?.fromConfirmedSend === true}
        onSubmit={handleTourFollowUpOutcome}
      />

      {/* Check Application outcome modal ("What's the application status?") —
          property-scoped to the Top Pick; the ONE canonical completion drives the
          next action per outcome (Confirm Lease / Schedule Tour / re-check / note). */}
      <CheckApplicationModal
        open={checkApplication !== null}
        onClose={() => setCheckApplication(null)}
        propertyName={checkApplication?.property?.property_name ?? checkApplication?.action?.property_name ?? null}
        timeZone={timeZone}
        workHours={workHours}
        onSubmit={handleCheckApplicationOutcome}
      />

      {/* Send Recommendations — the canonical client-share flow. On open it prepares/
          reuses the immutable snapshot and opens ONLY this modal (Preview is the sole
          action that opens the /r/<token> page). A 2×2
          grid (Text List / Email List / Copy Link / Preview) shares the same compact
          outlined treatment. Text List / Email List launch the client's composer and
          THEN reveal the canonical "Did you send {name}'s list?" confirmation; only
          "Yes, List Sent" runs the complete-send-list verb (sent_at + Searching → List
          Sent + FU1). Copy Link / Preview never touch sent state. No raw URL shown. */}
      {/* A rejected/failed direct stage move. The card is already back where it
          was; this is the part the locator could previously never see. */}
      {stageError && (
        <div className="fixed bottom-6 left-1/2 z-[10001] -translate-x-1/2 rounded-xl border border-[#eaa9a5] bg-[#fdeaea] px-4 py-2.5 shadow-lg">
          <div className="flex items-center gap-3">
            <span className="text-[12.5px] font-medium text-[#b42318]">{stageError}</span>
            <button
              type="button"
              onClick={() => setStageError(null)}
              className="text-[11px] font-semibold text-[#b42318] underline underline-offset-2"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {sendSheet && (
        <div className="fixed inset-0 z-[10000] bg-black/40 backdrop-blur-sm flex items-center justify-center px-4" onClick={closeSendSheet}>
          <div className="w-full max-w-md rounded-2xl border border-[var(--crm-border)] bg-[var(--crm-panel)] p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <h3 className="min-w-0 text-[16px] font-bold text-[var(--crm-text-primary)]">Send List to {sendSheet.fullName}</h3>
              <button type="button" aria-label="Close" onClick={closeSendSheet} className="flex h-7 w-7 flex-none items-center justify-center rounded-lg text-[13px] text-[var(--crm-text-muted)] hover:bg-[var(--crm-card)] hover:text-[var(--crm-text-primary)]">✕</button>
            </div>
            {sendSheet.error ? (
              <p className="mt-4 text-[13px] text-red-500">{sendSheet.error}</p>
            ) : sendBusy && !sendSheet.url ? (
              <p className="mt-4 text-[13px] text-[var(--crm-text-secondary)]">Preparing the list…</p>
            ) : (
              <>
                {/* 2×2 grid — matching compact outlined buttons. */}
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <button type="button" onClick={textList} disabled={!sendSheet.phone} title={sendSheet.phone ? undefined : "No phone on file"} className="inline-flex w-full items-center justify-center rounded-lg bg-[var(--crm-accent)] px-3 py-2 text-[12px] font-semibold text-white transition-[filter,opacity] hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:brightness-100">Text List</button>
                  <button type="button" onClick={emailList} disabled={!sendSheet.email} title={sendSheet.email ? undefined : "No email on file"} className="inline-flex w-full items-center justify-center rounded-lg bg-[var(--crm-accent)] px-3 py-2 text-[12px] font-semibold text-white transition-[filter,opacity] hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:brightness-100">Email List</button>
                  <button type="button" onClick={copySendSheetUrl} className="inline-flex w-full items-center justify-center rounded-lg border border-[var(--crm-border)] px-3 py-2 text-[12px] font-semibold text-[var(--crm-text-secondary)] transition-colors hover:bg-[var(--crm-card)] hover:border-[var(--crm-text-muted)] hover:text-[var(--crm-text-primary)]">{sendCopied ? "Link copied ✓" : "Copy Link"}</button>
                  <button type="button" onClick={() => sendSheet.url && window.open(sendSheet.url, "_blank", "noopener,noreferrer")} className="inline-flex w-full items-center justify-center rounded-lg border border-[var(--crm-border)] px-3 py-2 text-[12px] font-semibold text-[var(--crm-text-secondary)] transition-colors hover:bg-[var(--crm-card)] hover:border-[var(--crm-text-muted)] hover:text-[var(--crm-text-primary)]">Preview</button>
                </div>

              </>
            )}
          </div>
        </div>
      )}

      {/* Sent confirmation — the established CRM ConfirmDialog, NOT an inline block.
          Revealed only after Text List / Email List launched a composer (sendConfirm).
          "Yes, List Sent" runs the canonical complete-send-list verb (via recordListSent,
          which also closes the sheet); "Not yet" just dismisses the confirmation. Copy
          Link / Preview never set sendConfirm, so they can never reach this. */}
      <ConfirmDialog
        open={!!sendSheet && sendConfirm}
        compact
        title={`Did you send ${sendSheet?.firstName || "the client"}’s list?`}
        confirmLabel="Yes, List Sent"
        cancelLabel="Not yet"
        onConfirm={() => sendSheet && recordListSent(sendSheet.leadId, sendSheet.shareId)}
        onCancel={() => setSendConfirm(false)}
      />

      {/* Sent List History — the existing SentListsPanel, scoped to THIS client's lead
          (workspace-wide /admin/sent-lists is unchanged). Preview / Copy / Disable /
          Activate all reuse the canonical client-shares APIs. */}
      {sentHistory && (
        <div className="fixed inset-0 z-[10000] bg-black/40 backdrop-blur-sm flex items-start justify-center overflow-y-auto p-4 sm:p-8" onClick={() => setSentHistory(null)}>
          <div className="w-full max-w-5xl rounded-2xl border border-[var(--crm-border)] bg-[var(--crm-panel)] p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-1 flex justify-end">
              <button type="button" aria-label="Close" onClick={() => setSentHistory(null)} className="flex h-7 w-7 items-center justify-center rounded-lg text-[13px] text-[var(--crm-text-muted)] hover:bg-[var(--crm-card)] hover:text-[var(--crm-text-primary)]">✕</button>
            </div>
            <SentListsPanel timeZone={timeZone} leadId={sentHistory.leadId} clientName={sentHistory.clientName} />
          </div>
        </div>
      )}

      {/* Apply → Applied confirmation. 'applied' is reached ONLY here, on explicit
          confirmation the client submitted (Ready to Apply never sets it). */}
      <ConfirmDialog
        open={confirmApply !== null}
        title={`Did the client submit their application${confirmApply?.action?.property_name ? ` for ${confirmApply.action.property_name}` : ""}?`}
        message="Only confirm once the application has been submitted."
        confirmLabel="Yes, Submitted"
        cancelLabel="Not Yet"
        onConfirm={confirmApplicationSubmitted}
        onCancel={() => setConfirmApply(null)}
      />

      {/* Get Invoice Details — compact batch intake for the Closed lead's Top Pick.
          Writes the canonical invoice_* fields, updates the persistent Invoice
          Details section, and completes get_invoice_details. Blank lease fields are
          allowed (agent can save contact + notes when a property refused to share). */}
      <GetInvoiceDetailsModal
        open={getInvoice !== null}
        onClose={() => setGetInvoice(null)}
        lead={getInvoice?.lead ?? null}
        propertyName={getInvoice?.property?.property_name ?? getInvoice?.action?.property_name ?? null}
        clientName={getInvoice?.lead ? (((getInvoice.lead.preferred_name || getInvoice.lead.first_name || "") + " " + (getInvoice.lead.last_name || "")).trim() || null) : null}
        autoPropertyName={getInvoice?.lead ? autoInvoicePropertyName(getInvoice.lead, localFavoritesRef.current) : null}
        onSave={saveInvoiceDetails}
      />

      {/* Send Invoice — the invoice email composer (same pattern as Email Guest
          Card). Prefilled from the canonical invoice_* fields (property-facing
          only); Open Email launches the agent's mail client and then asks for
          explicit confirmation before marking Invoice Sent. */}
      <SendInvoiceModal
        open={sendInvoice !== null}
        onClose={() => setSendInvoice(null)}
        lead={sendInvoice?.lead ?? null}
        propertyName={sendInvoice?.property?.property_name ?? sendInvoice?.action?.property_name ?? null}
        clientName={sendInvoice?.lead ? (((sendInvoice.lead.preferred_name || sendInvoice.lead.first_name || "") + " " + (sendInvoice.lead.last_name || "")).trim() || null) : null}
        signature={signature}
        onOpened={handleInvoiceEmailOpened}
      />

      {/* "Did you send the invoice?" — opening the email never proves it was sent.
          Yes completes send_invoice + sets the durable Invoice Sent state; Not Yet
          keeps Send Invoice open. Lead stays Closed either way. */}
      <ConfirmDialog
        open={confirmInvoiceSent !== null}
        title={`Did you send the invoice${confirmInvoiceSent?.action?.property_name ? ` for ${confirmInvoiceSent.action.property_name}` : ""}?`}
        message="Only confirm once you've actually sent the invoice email to the property."
        confirmLabel="Yes, Invoice Sent"
        cancelLabel="Not Yet"
        onConfirm={confirmInvoiceSentYes}
        onCancel={() => setConfirmInvoiceSent(null)}
      />

      {/* "Did you receive the commission payment?" — the terminal closing
          confirmation. Yes completes commission_paid + sets the durable
          invoice_commission_paid; Not Yet keeps Confirm Payment open. Closed either way. */}
      <ConfirmDialog
        open={confirmPayment !== null}
        title={`Did you receive the commission payment${confirmPayment?.action?.property_name ? ` for ${confirmPayment.action.property_name}` : ""}?`}
        message="Only confirm once the commission payment has actually been received."
        confirmLabel="Yes, Commission Paid"
        cancelLabel="Not Yet"
        onConfirm={confirmPaymentYes}
        onCancel={() => setConfirmPayment(null)}
      />

      {/* "Send Rebate · {Property}" — Cash Rebate only. Locator Beast sends NO money;
          this just confirms the agent sent the rebate via their own method and
          completes the send_rebate action (durable Rebate Sent state). Missing amount
          is shown honestly, and Cancel changes nothing (agent can fix Invoice Details). */}
      <ConfirmDialog
        open={confirmRebate !== null}
        title={`Send Rebate${confirmRebate?.action?.property_name ? ` · ${confirmRebate.action.property_name}` : ""}`}
        message={
          <span className="block space-y-2.5">
            <span className="block">
              <span className="block text-[11px] font-semibold uppercase tracking-wide text-[var(--crm-text-muted)]">Client</span>
              <span className="block text-[var(--crm-text-primary)]">
                {((confirmRebate?.lead?.preferred_name || confirmRebate?.lead?.first_name || "") + " " + (confirmRebate?.lead?.last_name || "")).trim() || "this client"}
              </span>
            </span>
            <span className="block">
              <span className="block text-[11px] font-semibold uppercase tracking-wide text-[var(--crm-text-muted)]">Property</span>
              <span className="block text-[var(--crm-text-primary)]">{confirmRebate?.action?.property_name || "—"}</span>
            </span>
            <span className="block">
              <span className="block text-[11px] font-semibold uppercase tracking-wide text-[var(--crm-text-muted)]">Client Rebate</span>
              <span className="block text-[var(--crm-text-primary)]">
                {(() => {
                  const raw = confirmRebate?.lead?.invoice_rebate_amount
                  const n = Number(raw)
                  const has = raw !== null && raw !== undefined && String(raw).trim() !== "" && !Number.isNaN(n)
                  return has ? formatInvoiceCurrency(n) : "Rebate amount not entered"
                })()}
              </span>
            </span>
            <span className="block pt-1 text-[var(--crm-text-secondary)]">
              Locator Beast isn’t sending money — confirm only once you’ve sent the rebate to the client yourself.
            </span>
          </span>
        }
        confirmLabel="Mark Rebate Sent"
        cancelLabel="Cancel"
        onConfirm={confirmRebateSent}
        onCancel={() => setConfirmRebate(null)}
      />

      {/* Confirm Lease → Closed confirmation. 'closed' is reached ONLY here, on the
          explicit "Yes, Lease Signed" (approval alone never closes). Not Yet keeps
          Confirm Lease open and preserves Approved + Top Pick. */}
      <ConfirmDialog
        open={confirmLease !== null}
        title={`Did the client sign their lease${confirmLease?.action?.property_name ? ` for ${confirmLease.action.property_name}` : ""}?`}
        message="Only confirm once the lease has been signed. This closes the lead."
        confirmLabel="Yes, Lease Signed"
        cancelLabel="Not Yet"
        onConfirm={confirmLeaseSigned}
        onCancel={() => setConfirmLease(null)}
      />

      {demoMode && <FirstRunChecklist googleConnected={googleConnected} userId={userId} />}

      {/* Agenda-side switch — available in every environment. Lets the agent flip
          the Agenda between left and right to complement whichever side their
          Chrome Beast Companion sits on. Side selection persists via localStorage
          (see toggleAgendaSide); default is the approved "left". No DB/schema.
          The label is just the arrow and the word, and the arrow sits on the side
          it will move TOWARD — "Agenda ›" to send it right, "‹ Agenda" to bring it
          back left. Position carries the meaning, so no explanatory text is needed.
          Sized to read clearly while staying visibly secondary to Ask Beast AI. */}
      <button
        type="button"
        onClick={toggleAgendaSide}
        aria-label="Switch which side the Agenda is on"
        className="fixed bottom-3 left-3 z-[60] inline-flex items-center gap-1.5 rounded-full border border-[var(--crm-border)] bg-[var(--crm-panel)] px-3.5 py-2 text-[12.5px] font-semibold text-[var(--crm-text-secondary)] shadow-[0_4px_10px_rgba(15,23,42,0.18)] hover:text-[var(--crm-text-primary)] transition-colors"
      >
        {agendaOnRight && <span aria-hidden>‹</span>}
        Agenda
        {!agendaOnRight && <span aria-hidden>›</span>}
      </button>

      {/* Centered CRM contact modal — the Kanban-drag presentation of the SAME
          canonical contact flow (Companion uses its bottom sheet). Compact, no
          explanatory paragraph; same wording as Companion. */}
      {/* Property-specific Guest Card guard modal (shared by drag + Voice). */}
      <GuestCardGuardModal
        view={guestCardGuard?.view ?? null}
        onSelectFavorite={guardSelectFavorite}
        onSelectSearched={guardSelectSearched}
        onAddProperty={guardOpenAddProperty}
        onGuestSent={guardGuestSent}
        onGuestSendNow={guardGuestSendNow}
        onChangeProperty={guardBackToProperty}
        onCancel={() => setGuestCardGuard(null)}
      />
      {/* Applied-flow "+ Add Property" — reuses the existing Add Property form; its
          onSaved persists a favorite (canonical identity) and resumes the guard. */}
      {guardAddProperty && (
        <AddPropertyModal
          initialName={guardAddProperty.seed}
          onClose={() => setGuardAddProperty(null)}
          onSaved={guardAddPropertySaved}
        />
      )}

      {dragContact && (
        <div className="fixed inset-0 z-[10000] bg-black/40 backdrop-blur-sm flex items-center justify-center px-4">
          <div className="w-full max-w-xs bg-[var(--crm-panel)] rounded-2xl shadow-2xl p-5">
            {dragContact.phase === "choose-method" ? (
              <>
                <h3 className="text-base font-bold text-[var(--crm-text-primary)] mb-4 text-center">
                  Contact {dragContact.name}?
                </h3>
                <div className="flex flex-col gap-2">
                  <button
                    onClick={() => dragChooseMethod("call")}
                    className="w-full px-4 py-2.5 rounded-xl text-sm font-semibold crm-cta transition-colors"
                  >
                    Call
                  </button>
                  <button
                    onClick={() => dragChooseMethod("text")}
                    className="w-full px-4 py-2.5 rounded-xl border border-[var(--crm-border)] text-sm font-semibold text-[var(--crm-text-secondary)] hover:bg-[var(--crm-card)] transition-colors"
                  >
                    Text
                  </button>
                  <button
                    onClick={() => setDragContact(null)}
                    className="w-full px-4 py-2 rounded-xl text-sm font-medium text-[var(--crm-text-muted)] hover:bg-[var(--crm-card)] transition-colors"
                  >
                    Cancel
                  </button>
                </div>
              </>
            ) : dragContact.method === "text" ? (
              <>
                <h3 className="text-base font-bold text-[var(--crm-text-primary)] mb-4 text-center">
                  Did you text {dragContact.name}?
                </h3>
                <div className="flex flex-col gap-2">
                  <button
                    onClick={() => dragResolveTextSent()}
                    className="w-full px-4 py-2.5 rounded-xl text-sm font-semibold crm-cta transition-colors"
                  >
                    Yes, Sent
                  </button>
                  <button
                    onClick={() => setDragContact(null)}
                    className="w-full px-4 py-2 rounded-xl text-sm font-medium text-[var(--crm-text-muted)] hover:bg-[var(--crm-card)] transition-colors"
                  >
                    Cancel
                  </button>
                </div>
              </>
            ) : (
              <>
                <h3 className="text-base font-bold text-[var(--crm-text-primary)] mb-4 text-center">
                  Did you call {dragContact.name}?
                </h3>
                <div className="flex flex-col gap-2">
                  <button
                    onClick={() => dragResolve("yes")}
                    className="w-full px-4 py-2.5 rounded-xl text-sm font-semibold crm-cta transition-colors"
                  >
                    Yes, Contacted
                  </button>
                  <button
                    onClick={() => dragResolve("no-answer")}
                    className="w-full px-4 py-2.5 rounded-xl border border-[var(--crm-border)] text-sm font-semibold text-[var(--crm-text-secondary)] hover:bg-[var(--crm-card)] transition-colors"
                  >
                    No Answer
                  </button>
                  <button
                    onClick={() => setDragContact(null)}
                    className="w-full px-4 py-2 rounded-xl text-sm font-medium text-[var(--crm-text-muted)] hover:bg-[var(--crm-card)] transition-colors"
                  >
                    Cancel
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* MAP PROPERTY EDITOR — a right-side panel, rendered at the dashboard root so it is not
          clipped by the map container and the map stays visible and usable behind it. It portals
          to document.body itself; this only decides WHEN it exists and WHAT it points at.

          onSaved bumps a nonce the explorer watches, which re-reads that one property's catalog
          row — the card updates in place, with the pin still selected and the map where it was. */}
      {mapEditorPlaceId && (
        <MapPropertyEditor
          placeId={mapEditorPlaceId}
          open
          onClose={() => setMapEditorPlaceId(null)}
          onSaved={() => setMapEditorRefresh((prev) => ({
            placeId: mapEditorPlaceId,
            nonce: (prev?.nonce ?? 0) + 1,
          }))}
        />
      )}
    </div>
  )
}
