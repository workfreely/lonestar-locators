"use client"

import { useState } from "react"
import { SectionCard } from "./LeadPanelSections"
import ReasonsControl from "./ReasonsControl"
import PropertyPricingEditor from "./PropertyPricingEditor"
import PropertyThumb from "./PropertyThumb"
import PromoBadges from "./PromoBadges"
import CommissionBadge from "./CommissionBadge"
import { QuickMatchChip, QuickMatchDetail, readScreening } from "./QuickMatchBadge"
import { screeningCriteriaRows } from "@/lib/propertyIntel/approvalCriteria"
import type { QuickMatchProperty } from "@/lib/quickMatch/types"
import { MAX_REASONS } from "@bc/companion-shared"
import { displayReasons } from "@/lib/leads/bedroomPricing"
import { placeIdFromPropertyUrl } from "@/lib/propertyExplorer/types"
import { displayAddress, formatRating, evaluateLocatorCommission, resolvePromoBadges } from "@bc/companion-shared"
import { StarRating } from "./StarRating"
import RecommendationEngagement from "./RecommendationEngagement"
import { propertyWebsiteHref } from "@/lib/propertyExplorer/types"
import { DndContext, PointerSensor, KeyboardSensor, useSensor, useSensors, closestCenter, type DragEndEvent } from "@dnd-kit/core"
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable"
import SortableRow from "./SortableRow"
import { CSS } from "@dnd-kit/utilities"
import { moveItem } from "@/lib/leads/recommendationOrder"
import type { WasherDryerStatus } from "@/lib/leads/washerDryer"
import { washerDryerCardLine, type CatalogWasherDryer } from "@/lib/propertyIntel/washerDryerCatalog"
import { bedroomLineRentOverride, type AverageRentInputs } from "@/lib/leads/averageRent"

// Recommended Properties — the canonical per-client Recommendations collection
// (lead_recommendations). Conceptually distinct from Favorite Properties:
//   • Recommended Properties = properties Locator Beast RECOMMENDS for this client.
//   • Favorite Properties    = properties the locator INTENTIONALLY saved.
//
// Reads the SAME canonical collection the Beast Companion shows (one dataset, two
// interfaces), filtered to the active client. Real clients render their rows
// (empty → "No recommendations yet."); demo clients render DEMO_RECOMMENDATIONS
// fed through the same recommendations state/payload path. Read-only here — the
// section is unchanged; only its data source moved from a static sample to the
// canonical model. The `property_image_url` (nullable) drives the shared thumbnail.

/** Six dots — the conventional vertical grip. Decorative; the button carries the label. */
export default function BestMatches({
  lead,
  recommendations = [],
  onRemoveRecommendation,
  onMoveToFavorite,
  onSendRecommendations,
  onOpenSentHistory,
  reasonsByKey,
  onSaveReasons,
  canEditPricing = false,
  onPricingSaved,
  onReorder,
  washerDryerByKey,
  onSaveWasherDryer,
  quickMatchCriteriaByKey,
  catalogWasherDryerByKey,
  agentTopPickId,
  onSetAgentTopPick,
  averageRentByKey,
  onSaveAverageRent,
  onBackfillHighlights,
}: {
  lead: any
  recommendations?: any[]
  /** Compact ✕ — remove the recommendation association entirely. */
  onRemoveRecommendation?: (propertyUrl?: string | null) => void
  /** Heart — move the property from Recommendations → Favorites. */
  onMoveToFavorite?: (propertyUrl?: string | null) => void
  /** Primary action — prepare/send the current Recommendations as a client share list. */
  onSendRecommendations?: () => void
  /** Secondary action — open this client's Sent List history (scoped to their lead). */
  onOpenSentHistory?: () => void
  /** Canonical reasons for this client, keyed by canonical_property_key. The SAME
   *  map Favorites reads, so both sections show one live value. */
  reasonsByKey?: Map<string, string[]>
  /** Persist reasons for ONE client-property PAIR. Keyed by the property, never by
   *  the recommendation row id — the row is deleted when the property moves to
   *  Favorites, and the reasons must outlive it. */
  onSaveReasons?: (canonicalPropertyKey: string, reasons: string[]) => Promise<boolean>
  /**
   * Platform-owner only: show the pricing pencil. PRESENTATION ONLY — the authorization
   * boundary is requirePlatformAdmin() inside /api/admin/owner/property-pricing, which
   * re-checks on every call. Hiding this never has to be relied on.
   */
  canEditPricing?: boolean
  /** Bumped after a pricing save so the derived reason re-renders with the new value. */
  onPricingSaved?: () => void
  /**
   * Persist a new arrangement. Receives THIS lead's visible recommendation ids in the order the
   * locator left them; the caller writes 1..N to lead_recommendations.sort_order. Absent → no
   * grips are rendered and the list behaves exactly as before.
   */
  onReorder?: (orderedIds: (number | string)[]) => void
  /** Client-facing washer/dryer status per canonical_property_key, for THIS client. */
  washerDryerByKey?: Map<string, WasherDryerStatus | null>
  /** Persist the status for ONE client-property pair. Absent → no dropdown is offered. */
  onSaveWasherDryer?: (canonicalPropertyKey: string, next: WasherDryerStatus | null) => Promise<boolean>
  /**
   * The curated collection's recorded screening criteria, by canonical_property_key — READ ONLY,
   * loaded once for the workspace from the same lb_quick_match_candidates read path the engine
   * uses. Absent, or missing a key, means nothing is known here and the chip offers no
   * disclosure; it never means "no requirements".
   */
  quickMatchCriteriaByKey?: Map<string, QuickMatchProperty>
  /**
   * PROPERTY-level washer/dryer, by canonical_property_key — read-only, one ID-scoped batch
   * per client through lb_property_washer_dryer_by_ids. It is the FALLBACK: a status confirmed
   * for this client and this property outranks it, and neither reaches the renter's page,
   * which still renders only from a confirmation.
   */
  catalogWasherDryerByKey?: Map<string, CatalogWasherDryer>
  /** THE AGENT'S "My Top Pick for You" — the recommendation id, or null. At most one per
   *  client by construction: it is a single value, not a flag per row. Deliberately NOT the
   *  client's own Top Pick, which lives on leads.top_pick_favorite_id and is never read here. */
  agentTopPickId?: number | string | null
  /** Set or clear it. `null` clears. Absent → the star is not offered at all. */
  onSetAgentTopPick?: (recommendationId: number | string | null) => Promise<boolean>
  /** The confirmed average-rent figures per canonical_property_key, for THIS client. */
  averageRentByKey?: Map<string, AverageRentInputs>
  /** Persist all five figures for ONE pair. Absent → no average-rent control is offered. */
  onSaveAverageRent?: (canonicalPropertyKey: string, next: AverageRentInputs) => Promise<boolean>
  /**
   * Populate the missing automatic highlights on this client's EXISTING Quick Match rows, for a
   * client whose draft ran before those highlights existed.
   *
   * Writes only lead_property_reasons.reasons, only where it is blank, and only for
   * `origin = 'quick_match'` rows — it adds, removes, reorders and re-ranks nothing, which is
   * why the control below sits apart from Send List rather than among the row actions. Absent →
   * no control is offered and this section behaves exactly as it did.
   */
  onBackfillHighlights?: (leadId: number | string) => Promise<{
    written: number
    corrected: number
    cleared: number
    considered: number
    skipped: { canonical_property_key: string; reason: string }[]
  } | null>
}) {
  const leadRecommendations = (recommendations || []).filter(
    (r) => String(r.lead_id) === String(lead?.id),
  )

  // ── ARRANGING ──────────────────────────────────────────────────────────────────────────────
  // The incoming array is ALREADY in canonical order — the loader applies sort_order ASC NULLS
  // LAST, created_at, id, the same rule the share fingerprint and the snapshot's row_number()
  // use. This section renders it as given and never re-sorts; a drag reports the ids in their
  // new order and the caller persists 1..N, so there is no second source of truth here.
  // ── WHICH ROWS A BACKFILL WOULD HAVE ANYTHING TO DO ────────────────────────────────────────
  // Derived from props this section already holds, so offering the action needs no extra read.
  //
  // `origin === "quick_match"` is the whole scope: a hand-picked row (origin NULL from before
  // the feature, or 'agent') is excluded HERE as well as server-side, so the control is never
  // even offered for a list the locator assembled themselves.
  //
  // Blankness is tested against the SAME rule the writer uses — an all-blank array counts as
  // empty — so what this counts and what the server would write cannot disagree. A row holding
  // words a locator wrote is not counted, which is what makes the control self-clearing: once
  // the lines are in, the count is zero and the button is gone. That is idempotence made
  // visible, on top of the server's own guard.
  //
  // A SECOND REASON TO OFFER IT: a RETIRED WORDING. "Next to Medical Center" and "Near Medical
  // Center" were generated from straight-line distance to a neighbourhood centroid and are no
  // longer written at all — slot one now carries either proven membership or a measured drive
  // time. A row still showing one has something to correct even though it is not blank, so it is
  // counted here too, and the count still clears once every line has been replaced.
  //
  // Known blind spot, stated rather than hidden: an unverified "Located in …" also needs
  // correcting and cannot be told from a verified one without the property's ZIP and the curated
  // table, neither of which this component holds. The server is the authority and corrects it on
  // any run; this count is therefore "at least this many", never "exactly".
  const quickMatchKeys = leadRecommendations
    .filter((r) => String(r.origin ?? "") === "quick_match")
    .map((r) => String(r.canonical_property_key ?? ""))
    .filter((key) => key !== "")
  const backfillableKeys = quickMatchKeys.filter((key) => {
    const reasons = (reasonsByKey?.get(key) ?? []).map((t) => String(t ?? ""))
    if (!reasons.some((t) => t.trim() !== "")) return true
    return reasons.some((t) => /^\s*(?:Next to|Near)\s+\S/.test(t))
  })
  const [backfilling, setBackfilling] = useState(false)
  const [backfillNote, setBackfillNote] = useState<string | null>(null)

  const canReorder = typeof onReorder === "function" && leadRecommendations.length > 1
  const rowIds = leadRecommendations.map((r) => String(r.id))
  // WHICH ROWS HAVE THEIR QUICK MATCH DETAIL OPEN. The state moved out of the badge only
  // because the chip and the detail it opens no longer sit next to each other in the tree —
  // the chip is in the name row, the detail is below the card's top block. A SET, not a single
  // id, so each row opens and closes on its own exactly as it did when the badge owned its own
  // `open`: opening one row has never closed another, and it still does not.
  const [openScreening, setOpenScreening] = useState<ReadonlySet<string>>(() => new Set())
  const toggleScreening = (id: string) =>
    setOpenScreening((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })

  // A 5px threshold: a press that never travels is a CLICK and must still reach the control it
  // landed on. Keyboard sorting comes free with dnd-kit's own coordinate getter.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  function handleDragEnd(e: DragEndEvent) {
    const { active, over } = e
    if (!over || active.id === over.id) return
    const from = rowIds.indexOf(String(active.id))
    const to = rowIds.indexOf(String(over.id))
    if (from < 0 || to < 0) return
    onReorder?.(moveItem(leadRecommendations, from, to).map((r) => r.id))
  }

  return (
    <SectionCard title="Recommended Properties" collapsible defaultOpen storageKey="best-matches">
      {leadRecommendations.length === 0 ? (
        <p className="text-[11px] text-[var(--crm-text-muted)]">No recommendations yet.</p>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={rowIds} strategy={verticalListSortingStrategy}>
        <div className="space-y-1.5">
          {leadRecommendations.map((r) => {
            // Locator-facing status — Special (blue, compact, beside the name) +
            // Commission (green/red/neutral, on the bottom-right operational row).
            // What the badge row will actually render — the SAME resolver the pills use, so the
            // row's guard and its contents can never disagree.
            const promo = resolvePromoBadges({
              currentSpecial: r.current_special,
              giftCardStatus: r.gift_card_status,
              giftCardAmount: r.gift_card_amount,
            })
            const commission = evaluateLocatorCommission({
              sendCommission: r.send_commission,
              escortCommission: r.escort_commission,
              bonusFlat: r.bonus_flat,
            })
            // Genuine Match % (same 0–100 scale as Map / Beast Companion) — rendered ONLY
            // when a real score is present (> 0). These list rows do not carry a score yet,
            // so `matchScore` is null and nothing renders — never a placeholder, default,
            // or 0%. Wiring the real source later populates this without a card redesign.
            const matchScore = typeof (r as { match_score?: unknown }).match_score === "number" ? (r as { match_score: number }).match_score : null
            const showMatch = matchScore !== null && Number.isFinite(matchScore) && matchScore > 0

            // The catalog identity for THIS row, resolved from its Google Maps property_url
            // exactly as the rating/image enrichment does. Null when the URL yields no place
            // id — the pencil is then not offered, because an editor with no confident
            // property to write against could only guess.
            const pricingPlaceId = placeIdFromPropertyUrl(r.property_url)
            // THE AGENT'S OWN PICK. Derived by comparing this row's id against the single
            // value on the lead — never stored per row, so two rows cannot both claim it and
            // nothing has to be cleared when the pick moves.
            const isAgentTopPick = agentTopPickId != null && String(agentTopPickId) === String(r.id)
            const canPickTop = typeof onSetAgentTopPick === "function"

            // QUICK MATCH — the agent-only screening record on a GENERATED row. A row the
            // agent added by hand has no `screening` value and renders no chip, so the section
            // looks exactly as it does today for every manually chosen property. The column is
            // one neither share function names, so this never reaches the client-facing page.
            const screening = readScreening((r as { screening?: unknown }).screening)
            // The five criteria the chip discloses, derived from the property's OWN recorded
            // Approval Criteria — never from the screening verdict stored on this row.
            // The standard-detail washer/dryer line. Confirmed-for-this-client first, then the
            // property record; null from both renders nothing at all.
            const wdLine = washerDryerCardLine(
              washerDryerByKey?.get(String(r.canonical_property_key)) ?? null,
              catalogWasherDryerByKey?.get(String(r.canonical_property_key)) ?? null,
            )
            const qmProperty = quickMatchCriteriaByKey?.get(String(r.canonical_property_key))
            const criteria = qmProperty ? screeningCriteriaRows(qmProperty) : null

            // The SAVED reasons (canonical, locator-owned) and the DISPLAY list (those plus
            // the derived bedroom price). They are deliberately separate values: the editor
            // writes `savedReasons`, the row renders `shownReasons`, and the price therefore
            // never becomes stored text that a later correction would leave stale.
            const savedReasons = reasonsByKey?.get(String(r.canonical_property_key)) ?? []
            // When a confirmed quote is being shown, the preview quotes that unit too, so the
            // workspace shows the locator exactly the line the client will read.
            const quoteOverride = bedroomLineRentOverride(averageRentByKey?.get(String(r.canonical_property_key)))
            const shownReasons = displayReasons(
              savedReasons,
              {
                onebrStartingRent: (r as { onebr_starting_rent?: number | null }).onebr_starting_rent ?? null,
                twobrStartingRent: (r as { twobr_starting_rent?: number | null }).twobr_starting_rent ?? null,
                threebrStartingRent: (r as { threebr_starting_rent?: number | null }).threebr_starting_rent ?? null,
              },
              lead?.beds,
              MAX_REASONS,
              quoteOverride,
            )
            return (
            <SortableRow key={r.id} id={String(r.id)} enabled={canReorder}>
            <div
              className="rounded-lg border border-[var(--crm-border)] bg-[var(--crm-inset)] px-3 py-2"
            >
              <div className="flex items-start gap-2.5">
              <PropertyThumb src={r.property_image_url} alt={r.property_name} />
              {(() => {
                // The name links ONLY to the real property website (resolved read-side
                // from property_catalog.website_url), never the property_url (Google Maps).
                const recHref = propertyWebsiteHref((r as { website_url?: string | null }).website_url)
                return (
                  <div className="min-w-0 flex-1">
                    {/* Name row — property name (typography unchanged) + top-right controls.
                        THE QUICK MATCH CHIP SITS WITH THE NAME, in the same slot and by the
                        same pattern Favorites gives its Top Pick badge: name and chip share an
                        inner `min-w-0 flex items-center gap-1.5` group on the left, the
                        controls stay the right-hand item of the justify-between row. A long
                        name truncates and the flex-none chip holds its place, rather than the
                        chip being pushed off the card.

WRAP, measured rather than assumed. On a 390px phone this row is
                        192px wide and the "Quick Match · Verify" chip is 142 of them, which
                        left a long name rendering as two characters and an ellipsis. So the
                        group wraps: wherever the name and the chip both fit they share a line,
                        which is every desktop width and every ordinary property name on a
                        phone, and where they do not the chip drops onto its own line directly
                        beneath the name — where it sits in production today — with the name
                        shown in full. Neither is ever clipped to illegibility, and the group
                        takes the row's spare width (flex-1) so the controls keep their corner. */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1 flex flex-wrap items-center gap-1.5">
                        {recHref ? (
                          <a href={recHref} target="_blank" rel="noopener noreferrer" className="min-w-0 truncate text-[12.5px] font-semibold text-[var(--crm-accent)] hover:underline">{r.property_name}</a>
                        ) : (
                          <p className="min-w-0 truncate text-[12.5px] font-semibold text-[var(--crm-text-primary)]">{r.property_name}</p>
                        )}
                        {/* Colour, wording, type size and padding are the chip's own, unchanged;
                            only where it sits has moved. The detail it opens keeps the full card
                            width below — a disclosure squeezed into a name-row column would be a
                            change to the dropdown, which this is not. */}
                        {screening && (
                          <QuickMatchChip
                            className="flex-none"
                            screening={screening}
                            criteria={criteria}
                            open={openScreening.has(String(r.id))}
                            onToggle={() => toggleScreening(String(r.id))}
                          />
                        )}
                        {/* AMBER, NOT GREEN. The green ★ badge in Favorites is the CLIENT'S Top
                            Pick; this is the agent's own recommendation, and the two appear in
                            the same workspace minutes apart. Different colour, different wording
                            and different section are what stop them reading as the same fact.

                            It sits INSIDE the name row's wrapper, which the Quick Match chip
                            release added — so the badge wraps with the chip rather than forcing
                            the icon row off the end of a long property name. */}
                        {isAgentTopPick && (
                          <span
                            className="flex-none inline-flex items-center gap-[3px] rounded border border-amber-500/40 bg-amber-500/12 px-1.5 py-[1px] text-[10px] font-semibold text-amber-500"
                            title="Your top pick for this client — shown on their recommendation page"
                          >
                            <span aria-hidden>★</span>My Top Pick for You
                          </span>
                        )}
                      </div>
                      {(onRemoveRecommendation || onMoveToFavorite || (canEditPricing && pricingPlaceId) || canPickTop) && (
                        <div className="flex flex-none items-center gap-1.5">
                          {/* MY TOP PICK — first in the row, immediately left of the ✕, in the
                              same 22×22 footprint as the controls it joins, so the row and the
                              card height are unchanged.

                              Clicking an unselected star sets this row as the pick; clicking
                              the selected one clears it. Selecting a different row needs no
                              clearing step, because the designation is ONE value on the lead
                              rather than a flag on each row — moving it is a single write. */}
                          {canPickTop && (
                            <button
                              type="button"
                              aria-pressed={isAgentTopPick}
                              aria-label={isAgentTopPick ? `Remove ${r.property_name} as your top pick` : `Set ${r.property_name} as your top pick`}
                              title={isAgentTopPick ? "Your top pick — click to remove" : "Set as top pick"}
                              onClick={() => onSetAgentTopPick!(isAgentTopPick ? null : r.id)}
                              className={`inline-flex h-[22px] w-[22px] items-center justify-center rounded-md transition-colors duration-[120ms] ${
                                isAgentTopPick
                                  ? "text-[#f5a524]"
                                  : "text-[var(--crm-text-muted)] hover:text-[#f5a524]"
                              }`}
                            >
                              <svg viewBox="0 0 24 24" width="14" height="14" fill={isAgentTopPick ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
                                <path d="M12 2.8l2.83 5.73 6.32.92-4.57 4.46 1.08 6.29L12 17.23l-5.66 2.97 1.08-6.29L2.85 9.45l6.32-.92z" />
                              </svg>
                            </button>
                          )}
                          {onRemoveRecommendation && (
                            <button
                              type="button"
                              aria-label="Remove recommendation"
                              title="Remove recommendation"
                              onClick={() => onRemoveRecommendation(r.property_url)}
                              className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-md text-[12px] leading-none text-[var(--crm-text-muted)] transition-colors duration-[120ms] hover:text-red-500"
                            >
                              ✕
                            </button>
                          )}
                          {/* Owner-only pricing pencil — IMMEDIATELY LEFT OF THE HEART, as
                              specified. The existing ✕ and ♡ keep their order, their
                              handlers and their styling; this is inserted between them and
                              matches their 22×22 footprint, so the controls row and the
                              card height are unchanged. Rendered only when the property
                              resolves to a catalog place_id — without one there is nothing
                              to write against, and offering an editor that could not save
                              (or worse, could be pointed at the wrong property) is not an
                              option. */}
                          {canEditPricing && pricingPlaceId && (
                            <PropertyPricingEditor
                              placeId={pricingPlaceId}
                              propertyName={r.property_name}
                              onSaved={onPricingSaved}
                            />
                          )}
                          {onMoveToFavorite && (
                            <button
                              type="button"
                              aria-label="Move to favorites"
                              title="Move to favorites"
                              onClick={() => onMoveToFavorite(r.property_url)}
                              className="crm-rec-heart"
                            >
                              ♡
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    {/* Address row — address left, Special (compact, current/verified only)
                        on the far right. mt-[7px] gives clear separation below the top-right
                        controls so the Special never reads as attached to Edit/♡. */}
                    {(r.property_address || promo.length > 0) && (
                      <div className="mt-[7px] flex items-center justify-between gap-2">
                        <p className="min-w-0 truncate text-[11px] text-[var(--crm-text-muted)]">{r.property_address ? displayAddress(r.property_address) : ""}</p>
                        <PromoBadges
                              size="compact"
                              className="min-w-0 max-w-[62%] shrink-0"
                              currentSpecial={r.current_special}
                              giftCardStatus={r.gift_card_status}
                              giftCardAmount={r.gift_card_amount}
                            />
                      </div>
                    )}
                    {/* Rating row — Google rating left, genuine Match % on the far right
                        (only when a real score exists). */}
                    {(typeof r.google_rating === "number" || showMatch) && (
                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          {typeof r.google_rating === "number" && (
                            <>
                              <span className="text-[11px] font-semibold tabular-nums text-[var(--crm-text-secondary)]">{formatRating(r.google_rating)}</span>
                              <StarRating value={r.google_rating} />
                              <span className="-ml-[3px] text-[11px] text-[var(--crm-text-muted)]">Google Rating</span>
                            </>
                          )}
                        </div>
                        {showMatch && (
                          <span className="flex-none rounded-md border border-[var(--crm-border)] px-1.5 py-[1px] text-[10px] font-semibold leading-none text-[var(--crm-text-secondary)]">{matchScore}% <span className="font-medium text-[var(--crm-text-muted)]">Match</span></span>
                        )}
                      </div>
                    )}
                    {/* WASHER / DRYER — a STANDARD PROPERTY DETAIL, with the address and the
                        rating, not one of the three "Why I chose this" highlights. Those are
                        the locator's reasons for this client; this is a fact about the unit,
                        and the same line renders on a hand-picked row and a Quick Match row
                        because it is resolved below both. The tooltip, not a second colour,
                        carries where the value came from: one muted line, one treatment. */}
                    {wdLine && (
                      <p
                        className="mt-0.5 text-[11px] text-[var(--crm-text-muted)]"
                        title={wdLine.confirmed
                          ? "Confirmed for this client — this is what their recommendation page shows."
                          : "Recorded for the property in Property Intelligence. Confirm it for this client to send it."}
                      >
                        {wdLine.text}
                      </p>
                    )}
                  </div>
                )
              })()}
              </div>
              {/* QUICK MATCH DETAIL — what the chip in the name row opens: the agent-facing
                  reading (possible conflicts, open questions, approval costs) at the full width
                  of the card it belongs to, and still above the operational row, so Commission
                  keeps the bottom-right corner it has always had. */}
              {screening && openScreening.has(String(r.id)) && (
                <div className="mt-2">
                  <QuickMatchDetail criteria={criteria} />
                </div>
              )}
              {/* Operational row — Recommended has no Guest Card / Schedule Tour actions,
                  so Commission aligns to the bottom-right of the card. Present whenever
                  there is a commission state (always ≥ "Not Verified"). */}
              {/* The commission badge is flex-none + nowrap, and the reasons half is
                  flex-1 + min-w-0, so a long reason ellipses instead of squeezing,
                  wrapping or compressing the badge. */}
              <div className="mt-2 flex items-center justify-between gap-3">
                {/* "Why I chose this" — compact, secondary, anchored to the card's left
                    edge (the operational row spans the full card, so this aligns with
                    the property image above it). Expands an inline editor. The
                    client-facing page placement is NOT affected by this control. */}
                {onSaveReasons && r.canonical_property_key ? (
                  <ReasonsControl
                    // Editing always operates on the SAVED reasons…
                    reasons={savedReasons}
                    // …while the inline preview shows the derived list (location · price ·
                    // amenity). Nothing here can write the price back.
                    previewReasons={shownReasons}
                    onSave={(next) => onSaveReasons(String(r.canonical_property_key), next)}
                    // Washer/dryer rides on the SAME client-property pair as the reasons.
                    // Supplied only here, so Favorites keeps the editor it has always had.
                    washerDryer={washerDryerByKey?.get(String(r.canonical_property_key)) ?? null}
                    // What the PROPERTY record says, so a status verified in the map's Edit
                    // Property panel shows here instead of "Not verified". Seed only — the
                    // locator still presses Save to confirm it for this client.
                    washerDryerFromProperty={
                      catalogWasherDryerByKey?.get(String(r.canonical_property_key))?.status ?? null
                    }
                    onSaveWasherDryer={
                      onSaveWasherDryer
                        ? (next) => onSaveWasherDryer(String(r.canonical_property_key), next)
                        : undefined
                    }
                    averageRent={averageRentByKey?.get(String(r.canonical_property_key)) ?? null}
                    onSaveAverageRent={
                      onSaveAverageRent
                        ? (next) => onSaveAverageRent(String(r.canonical_property_key), next)
                        : undefined
                    }
                  />
                ) : <span />}
                <CommissionBadge status={commission} size="row" className="flex-none" />
              </div>
            </div>
            </SortableRow>
            )
          })}
        </div>
        </SortableContext>
        </DndContext>
      )}

      {/* BACKFILL HIGHLIGHTS — shown ONLY while a Quick Match row of this client's is actually
          missing its automatic lines. Its own row, above the share actions, because it does not
          belong among them: it sends nothing and changes no property. It disappears the moment
          there is nothing left to fill, so a second click is not something the locator has to
          decide against. */}
      {lead?.id != null && onBackfillHighlights && backfillableKeys.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-[var(--crm-border-soft)] pt-3">
          <button
            type="button"
            disabled={backfilling}
            onClick={async () => {
              setBackfilling(true)
              setBackfillNote(null)
              const summary = await onBackfillHighlights(lead.id)
              setBackfilling(false)
              if (!summary) {
                setBackfillNote("Could not reach the server — nothing was changed.")
                return
              }
              const kept = summary.skipped.filter((s) => s.reason === "has_saved_reasons").length
              const quiet = summary.skipped.filter((s) => s.reason === "nothing_supportable").length
              const unranked = summary.skipped.filter((s) => s.reason === "not_currently_ranked").length
              const yours = summary.skipped.filter((s) => s.reason === "no_generated_location_line").length
              const already = summary.skipped.filter((s) => s.reason === "already_correct").length
              const parts = [
                summary.written > 0
                  ? (summary.written === 1 ? "Added highlights to 1 property." : `Added highlights to ${summary.written} properties.`)
                  : "",
                summary.corrected > 0
                  ? (summary.corrected === 1 ? "Updated 1 location line." : `Updated ${summary.corrected} location lines.`)
                  : "",
                summary.cleared > 0 ? `${summary.cleared} had nothing verified, so the line is yours to write.` : "",
                kept > 0 ? `${kept} kept your saved wording.` : "",
                yours > 0 ? `${yours} left your own wording alone.` : "",
                already > 0 ? `${already} were already right.` : "",
                quiet > 0 ? `${quiet} had nothing verified to show.` : "",
                unranked > 0 ? `${unranked} are no longer in the curated collection.` : "",
              ]
              const note = parts.filter(Boolean).join(" ")
              setBackfillNote(note === "" ? "Nothing needed changing." : note)
            }}
            title={`Fill or correct the "Why I chose this for you" location line on ${backfillableKeys.length === 1 ? "1 Quick Match property" : `${backfillableKeys.length} Quick Match properties`}. Adds no property, removes no property, and leaves wording you have edited exactly as it is.`}
            className="inline-flex flex-none items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--crm-border)] px-3 py-2 text-[12px] font-semibold text-[var(--crm-text-secondary)] transition-colors hover:bg-[var(--crm-card)] hover:border-[var(--crm-text-muted)] hover:text-[var(--crm-text-primary)] disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {backfilling ? "Backfilling…" : `Backfill Highlights (${backfillableKeys.length})`}
          </button>
          {backfillNote && (
            <span className="min-w-0 text-[11px] text-[var(--crm-text-muted)]">{backfillNote}</span>
          )}
        </div>
      )}

      {/* Recommendation actions — BELOW the cards, inside Recommended Properties (never
          Favorites). Order: Sent List History (left, secondary/bordered) then Send
          Recommendations (right, stronger filled-accent action, and the wider button).
          Both operate on the canonical client-share flow; neither touches Favorites. */}
      {lead?.id != null && (onSendRecommendations || onOpenSentHistory) && (
        <div className="mt-3 flex items-center gap-2 border-t border-[var(--crm-border-soft)] pt-3">
          {onOpenSentHistory && (
            <button
              type="button"
              onClick={onOpenSentHistory}
              className="inline-flex flex-none items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--crm-border)] px-3 py-2 text-[12px] font-semibold text-[var(--crm-text-secondary)] transition-colors hover:bg-[var(--crm-card)] hover:border-[var(--crm-text-muted)] hover:text-[var(--crm-text-primary)]"
            >
              Sent List History
            </button>
          )}
          {/* ENGAGEMENT, INLINE — the history button and what that history amounts to belong on
              one line: they answer the same question. min-w-0 lets it truncate at narrow widths
              instead of pushing Send List off the row, and it renders NOTHING when no list has
              been sent, so the row collapses back to two buttons rather than leaving a gap. */}
          {lead?.id != null && (
            <RecommendationEngagement leadId={lead.id} variant="inline" />
          )}
          {onSendRecommendations && (
            <>
              {/* The divider separates "what already happened" from "do it again". Hidden when
                  there is no history to separate. The primary action earns its emphasis from
                  horizontal padding only — px-5 against the outlined button's px-3 — so the row
                  keeps its height and the button stays content-sized rather than full-width. */}
              {onOpenSentHistory && (
                <span aria-hidden className="ml-auto h-5 w-px flex-none bg-[var(--crm-border-soft)]" />
              )}
              <button
                type="button"
                onClick={onSendRecommendations}
                disabled={leadRecommendations.length === 0}
                title={leadRecommendations.length === 0 ? "Add recommendations first" : "Send these recommendations to the client"}
                className={`inline-flex flex-none items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--crm-accent)] px-5 py-2 text-[12px] font-semibold text-white transition-[filter,opacity] hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:brightness-100${onOpenSentHistory ? "" : " ml-auto"}`}
              >
                Send List
              </button>
            </>
          )}
        </div>
      )}
    </SectionCard>
  )
}
