"use client"

// NOTE: "use client" MUST be the first statement in the file. An import placed above it
// silently demotes this to a Server Component — tsc passes, the dev server tolerates it, and only
// the production build fails.
import { DEFAULT_DAILY_TIMES } from "@/lib/social/recurrence"

import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { supabase } from "@/lib/supabase/client"
import { POST_STATUS_LABEL, type PostStatus } from "@/lib/social/postStatus"
import { previewAspectClass } from "@/lib/social/postTypes"
import { formatSocialEditableDate, parseSocialEditableDate } from "@/lib/social/displayName"
import { SiInstagram, SiTiktok, SiYoutube } from "react-icons/si"
import type { IconType } from "react-icons"
import { normalizeHashtag, hashtagLimitFor, hashtagsForPost, MAX_HASHTAGS } from "@/lib/social/hashtags"
import { voiceClipsFit } from "@/lib/social/voiceFit"
import { useVoicePreview } from "@/components/crm/social/useVoicePreview"
import { PRICE_LABEL_MODES, priceLabelMode as narrowPriceLabelMode, type PriceLabelMode, buildCaption, specialDisplay, buildTemplateHeadline, buildTemplateDetail, OVERLAY_TEMPLATES, OVERLAY_TEMPLATE_ORDER, OVERLAY_TEMPLATE_LABEL, DEFAULT_OVERLAY_TEMPLATE, type OverlayTemplate, isOverlayPreviewStale, type OverlayPreviewBaseline, type SourceMeta } from "@/lib/social/composePost"
import SpecialSelect from "@/components/crm/social/SpecialSelect"
import { DESTINATIONS, isSocialDestination, destinationFromLegacyPlatform, providerForPost } from "@/lib/social/destinations"
import { computeOverlayLayout } from "@/lib/social/overlaySpec"
import ReelCoverControl from "@/components/crm/social/ReelCoverControl"
import SafeAreaOverlay from "@/components/crm/social/SafeAreaOverlay"
import PreviewOverlay from "@/components/crm/social/PreviewOverlay"
import VideoLightbox from "@/components/crm/social/VideoLightbox"
import PropertyResearch from "@/components/crm/social/PropertyResearch"
import TikTokPostConfirm from "@/components/crm/social/TikTokPostConfirm"
import AmenitySelect from "@/components/crm/social/AmenitySelect"
import AreaSelect from "@/components/crm/social/AreaSelect"
import VoiceClipsControl from "@/components/crm/social/VoiceClipsControl"
import AiPresenterControl, { type PresenterValue } from "@/components/crm/social/AiPresenterControl"
import PresenterPreviewBox from "@/components/crm/social/PresenterPreviewBox"
import { parseAmenities, serializeAmenities } from "@/lib/social/amenities"
import { SOCIAL_MARKETS } from "@/lib/social/markets"
import { PROPERTY_TYPES } from "@/lib/social/propertyTypes"
import { BUILDING_TYPES } from "@/lib/social/buildingTypes"
import { marketAfterMatch } from "@/lib/social/filenameInference"
import PropertySearchField from "@/components/crm/social/PropertySearchField"
import { resolveLoadedCopy } from "@/lib/social/loadedCopy"
import ScheduleWorkspace from "@/components/crm/social/ScheduleWorkspace"

// Social Autopilot — the ONE user-facing editor. Composes a social_posts variation (post type,
// overlay, caption, hashtags, audio, schedule) AND edits the useful public-safe SOURCE facts
// (social_content: property + place_id, type, market, and — under More Details — special/price/
// amenities), so there is no separate source-metadata form. The two tables stay separate
// internally; the operator sees one screen. Preview stays on the LEFT (the right-side workspace
// is Beast Companion). Overlay text + audio drive the FFmpeg render; caption/hashtags are the IG
// caption (assembled at publish). NO Instagram publish here.

type Source = {
  displayName: string | null
  propertyName: string | null
  propertyType: string | null
  placeId: string | null
  address: string | null
  market: string | null
  /** INTERNAL. Captured at upload, stored on social_content, and editable here — but deliberately
   *  NOT part of SourceMeta, so it can never reach a caption or an on-video overlay. */
  areaNeighborhood: string | null
  /** INTERNAL. The SPECIFIC district, the finest geographic layer — stored BESIDE
   *  areaNeighborhood, never instead of it, so "Downtown Dallas" and "Arts District" can both be
   *  true. Same rule as its sibling: absent from SourceMeta, so it cannot reach public copy. */
  district: string | null
  special: string | null
  budgetRange: string | null
  priceLabelMode: string | null
  amenities: string | null
  originalFilename: string | null
  kind: string | null
}
type Post = {
  id: string
  // AI Presenter — null/absent means off, the state of every post predating the feature.
  presenterId?: string | null
  presenterIntroSeconds?: number | null
  presenterSide?: string | null
  presenterWidthPx?: number | null
  /** The CTA window's Look. Null ⇒ the intro Look. */
  presenterCtaId?: string | null
  needsReviewAt?: string | null
  needsReviewReason?: string | null
  platform: string
  /** The SURFACE this post is laid out for. Resolves the safe area, so it decides the geometry the
   *  preview must draw and the renderer must burn in. Absent on rows written before destinations
   *  existed — destinationFromLegacyPlatform covers those. */
  destination?: string | null
  postType: string
  postName: string | null
  caption: string | null
  socialSpecial: string | null
  overlayHeadline: string | null
  overlaySubheadline: string | null
  overlayMode: string
  overlayTemplate?: string | null
  hashtags: string[]
  audioChoice: string
  voiceHookId?: string | null
  voiceCtaId?: string | null
  renderStatus: string
  renderError: string | null
  /** Server-computed: render_status='ready' AND an artifact exists. The SAME predicate the library
   *  uses for the Rendered/Ready tab, so the editor and the tab can never disagree. */
  hasRender?: boolean
  /** Published posts are immutable creative: their footage is frozen by a DB trigger. */
  isPublished?: boolean
  publishedAt?: string | null
  externalPostUrl?: string | null
  /** The post's OWN footage, when it overrides the property's. Null = use the property's video. */
  sourceStoragePath?: string | null
  /** When a human marked this rendered post final. Null = still Working, even with a valid MP4. */
  approvedAt?: string | null
  /** Artifact AND approval — the Rendered/Ready predicate, computed server-side. */
  isRenderedReady?: boolean
  status: PostStatus
  scheduledAt: string | null
  sourceContentId: string | null
  source: Source | null
  previewUrl: string | null
  renderedPreviewUrl: string | null
  /** The library thumbnail for this post's SOURCE — a ~20KB JPEG, painted immediately while the
   *  video loads. Internal preview only; it is NOT the Instagram/TikTok cover. */
  thumbUrl?: string | null
  /** TRUE means the object exists and SIGNING failed — not that there is no video. The editor must
   *  offer Retry rather than claim the clip is missing, which is what it used to do. */
  previewUrlFailed?: boolean
  renderedPreviewUrlFailed?: boolean
  /** Increments on every successful render. Used as the player's React key — see the <video>. */
  renderVersion: number | null
  coverThumbOffsetMs: number | null
  coverStoragePath: string | null
  coverPreviewUrl: string | null
  coverMayHaveShifted?: boolean
}

/** One sentence, used on every disabled render-affecting control, so the reason is always the
 *  same wherever the operator hovers. */
const LOCK_HINT = "This video is already rendered — choose “Edit & re-render” to change what is burned into it."

// Generation count now comes from the SHARED canonical constant (5) — this file used to declare its
// own 7, a second source of truth that could drift from the generator.

// Publishing destinations shown in the editor's "Post to" selector (icon + name buttons). Instagram
// is the connected, publish-capable platform today; TikTok/YouTube are shown as real destinations to
// prepare the multi-platform workflow / TikTok review UI, but are NOT yet connected and make NO
// external API call when selected. Selection is modeled as a SET (multi-select, not a radio) so the
// eventual social_publications model (one execution record per selected platform) fits with no
// restructuring. This selector is UI-only here — it does not change post.platform, publishing,
// scheduling, or any persisted data.
const PLATFORM_OPTIONS: { id: string; label: string; Icon: IconType }[] = [
  { id: "instagram", label: "Instagram", Icon: SiInstagram },
  { id: "tiktok", label: "TikTok", Icon: SiTiktok },
  { id: "youtube", label: "YouTube", Icon: SiYoutube },
]

const AUDIO_OPTIONS: { key: string; label: string; disabled?: boolean; note?: string }[] = [
  { key: "original", label: "Original Audio" },
  { key: "none", label: "No Music" },
  { key: "lb_track", label: "Locator Beast Music", disabled: true, note: "Coming soon" },
]

// Where the editor returns to, based on where the user entered from.
const BACK: Record<string, { path: string; label: string }> = {
  library: { path: "/admin/social-autopilot", label: "← Back to Video Library" },
  queue: { path: "/admin/social-autopilot/queue", label: "← Back to Queue" },
  calendar: { path: "/admin/social-autopilot/calendar", label: "← Back to Calendar" },
}

const pad2 = (n: number) => String(n).padStart(2, "0")
function isoToLocalInput(iso: string | null): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ""
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}
const scheduleToIso = (v: string): string | null => (v && !isNaN(new Date(v).getTime()) ? new Date(v).toISOString() : null)
function fmtSchedule(v: string): string {
  if (!v) return ""
  const d = new Date(v)
  if (isNaN(d.getTime())) return ""
  return `${d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })} at ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`
}
// Compact date for the Repeat summary ("Sep 28").
function fmtDateShort(iso: string): string {
  const d = new Date(iso)
  return isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric" })
}
// Friendly placement summary (slot key 'midday' shows as "Afternoons").
/** Selectable posting times for the Twice Daily cadence — every half hour, labelled in local
 *  12-hour form and VALUED in minutes from local midnight, which is exactly what the scheduler
 *  stores. Minutes rather than a timestamp is what keeps 9:00 AM at 9:00 AM across a DST change. */
const TIME_CHOICES: { min: number; label: string }[] = Array.from({ length: 48 }, (_, i) => {
  const min = i * 30
  const h24 = Math.floor(min / 60)
  const m = min % 60
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12
  return { min, label: `${h12}:${String(m).padStart(2, "0")} ${h24 < 12 ? "AM" : "PM"}` }
})

const PLACEMENT_SUMMARY: Record<string, string> = { any: "Social Beast chooses the time", morning: "Mornings", midday: "Afternoons", evening: "Evenings" }

// The route's own error codes, in the operator's words. Anything unlisted falls back to a generic
// message rather than printing a code the screen cannot explain.
const PUBLISH_NOW_ERRORS: Record<string, string> = {
  not_ready: "This post has no current render. Render it before publishing.",
  not_publishable: "This post cannot be published from here.",
  not_approved: "Approve this post before publishing.",
  no_destination: "This post has no publishing destination.",
  already_published: "This post has already been published.",
  not_claimable: "Another publish is already in progress for this post.",
  destination_unavailable: "The Instagram destination is paused, disconnected or its token expired.",
  destination_not_publishable: "This destination cannot be published to.",
  unsupported_platform: "Only Instagram posts can be published from here.",
  not_configured: "Instagram publishing is not configured.",
  container_failed: "Instagram refused the video.",
}

export default function PostEditor({ postId, from }: { postId: string; from?: string | null }) {
  const router = useRouter()
  const back = BACK[from ?? ""] ?? BACK.library // absent/invalid origin defaults to Library
  const [post, setPost] = useState<Post | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // social_posts (public post) fields
  const [postName, setPostName] = useState("") // INTERNAL — kept, not shown as a field
  const [postType, setPostType] = useState("reel")
  // Selected publishing destinations (multi-select set; Instagram default so existing Instagram
  // posts/workflow are unchanged). UI-only — not wired to publishing/persistence in this task.
  const [selectedPlatforms, setSelectedPlatforms] = useState<Set<string>>(() => new Set(["instagram"]))
  // THE SELECTOR NOW DRIVES THE RENDER, which it did not before: it was local state, reset to
  // Instagram on every mount and never written back, so selecting TikTok changed the hashtag cap
  // and nothing else. Every post stayed instagram_reel, every render used Instagram's safe area,
  // and the TikTok publisher uploaded that Instagram-geometry MP4.
  //
  // UNAMBIGUOUS SELECTIONS ONLY. A post carries one destination, so the surface is written only
  // when exactly one platform is chosen. With several selected the stored destination is left
  // alone rather than guessed at — and if that leaves it pointing somewhere other than TikTok, the
  // TikTok publish route refuses with a message naming the mismatch. Failing loudly there beats
  // silently picking a surface the operator did not choose.
  const togglePlatform = (id: string) => {
    // The next selection is computed OUTSIDE the state updater. A updater must be pure — React may
    // invoke it more than once for a single update (it does in development StrictMode), and the
    // save below is a side effect, so running it in there could PATCH the same change twice.
    const next = new Set(selectedPlatforms)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setSelectedPlatforms(next)

    const only = next.size === 1 ? [...next][0] : null
    const destination = only === "tiktok" ? "tiktok_video" : only === "instagram" ? "instagram_reel" : null
    // Changing the surface changes the geometry, so the server invalidates the render — which is
    // why this is a real save rather than local state. Published posts are refused server-side.
    if (destination && destination !== currentDestination) void patch({ destination }, null).then((ok) => { if (ok) void load() })
  }
  // Platform-aware editor cap: the strictest (smallest) limit among the selected destinations (any
  // selection including TikTok → 5; Instagram and/or YouTube alone → 7), falling back to the Instagram
  // baseline (MAX_HASHTAGS) when nothing is selected. Existing tags above this cap are kept, not
  // removed — they are flagged publish-invalid via the count/help text below.
  // EDITOR cap (how many tags may be KEPT) — platform-driven, Instagram baseline. Distinct from the
  // GENERATION cap (MAX_HASHTAGS = 5) used by the buildHashtags calls below, so a locator can still
  // keep manually added tags above the generated five.
  const hashtagLimit = hashtagLimitFor(selectedPlatforms)
  const [headline, setHeadline] = useState("")
  const [overlayMode, setOverlayMode] = useState<"generate" | "existing">("generate")
  const [overlayTemplate, setOverlayTemplate] = useState<OverlayTemplate>(DEFAULT_OVERLAY_TEMPLATE)
  // The source clip's intrinsic size, read from the VISIBLE preview's own loadedmetadata rather
  // than from a second hidden <video> on the same URL (which cost one extra request per open).
  // Null until the player reports it; SourceQualityBadge renders nothing until then, exactly as
  // it did when it loaded its own copy.
  const [sourceDims, setSourceDims] = useState<{ w: number; h: number } | null>(null)
  // Has the player painted real pixels yet? Until it has, the thumbnail stays on top, so the frame
  // is never an empty black box. Reset per post AND per source URL, so a re-signed URL or a
  // different clip starts from the thumbnail again rather than showing the previous video's state.
  const [videoReady, setVideoReady] = useState(false)
  // Bumped by Retry to force a genuine refetch of the post (and therefore a fresh signing attempt).
  const [retrying, setRetrying] = useState(false)
  const [caption, setCaption] = useState("")
  const [hashtags, setHashtags] = useState<string[]>([])
  // Manual-override flags: an AUTO-GENERATED field stays synced with metadata; once the user edits
  // it directly it is a manual override and is preserved. (Overlay Detail has no manual mode — it
  // is always derived from the template + metadata.)
  const [headlineDirty, setHeadlineDirty] = useState(false)
  const [captionDirty, setCaptionDirty] = useState(false)
  const [hashtagsDirty, setHashtagsDirty] = useState(false)
  const [tagInput, setTagInput] = useState("")
  const [audioChoice, setAudioChoice] = useState("original")
  const [voiceHookId, setVoiceHookId] = useState<string | null>(null)
  /** Raised by VoiceClipsControl when the SELECTED audio conflicts with verified property facts.
   *  A factual conflict — wrong market, an unsupported price, the wrong property type — is not a
   *  style note, so it stops the publish rather than warning beside it. */
  // ONE FLAG PER DROPDOWN. Each voice control reports only its own clip's hard conflicts; the
  // editor adds the one fact neither of them can know — whether the two together fit the video.
  const [hookBlocks, setHookBlocks] = useState(false)
  const [ctaBlocks, setCtaBlocks] = useState(false)
  // The SOURCE video's length, learned from the preview player's own metadata. The server has no
  // duration column to read, so the player that is already on screen is the only thing that knows.
  // Drives the timestamp on the preview AND the Hook/CTA fit warning — one number, both uses.
  const [sourceSeconds, setSourceSeconds] = useState<number | null>(null)
  // How long the CHOSEN clips are. Reported by VoiceClipsControl, which has the library loaded;
  // the editor never fetches it a second time.
  const [voiceSeconds, setVoiceSeconds] = useState<{
    hookSeconds: number | null; ctaSeconds: number | null; hookUrl: string | null; ctaUrl: string | null
  }>({ hookSeconds: null, ctaSeconds: null, hookUrl: null, ctaUrl: null })
  // THE PLAYER THE LIVE AUDIO PREVIEW FOLLOWS — whichever one is actually on screen.
  //
  // There are two, and that is what made the enlarged view silent: VideoLightbox mounts its own
  // <video> rather than scaling this one up, so the preview was still following a player nobody
  // was watching. `inlineVideo` remembers the small one; `player` points at the enlarged one while
  // it is open and back at the small one when it closes.
  const inlineVideo = useRef<HTMLVideoElement | null>(null)
  const [player, setPlayer] = useState<HTMLVideoElement | null>(null)
  const adoptInline = useCallback((el: HTMLVideoElement | null) => {
    previewVideoRef.current = el
    inlineVideo.current = el
    setPlayer(el)
  }, [])
  // THE PAIR. The hook runs from the start and the CTA to the end, so clips longer than the video
  // would play over each other. Same rule the renderer enforces from its probed duration — this
  // is the half that says so before anyone renders.
  const voiceOverlap = sourceSeconds !== null && voiceSeconds.hookSeconds !== null && voiceSeconds.ctaSeconds !== null
    && !voiceClipsFit(sourceSeconds, voiceSeconds.hookSeconds, voiceSeconds.ctaSeconds)
    ? { hook: voiceSeconds.hookSeconds, cta: voiceSeconds.ctaSeconds, video: sourceSeconds }
    : null
  const voiceBlocksPublish = hookBlocks || ctaBlocks || voiceOverlap !== null

  // LIVE AUDIO PREVIEW. No extra control: it follows the Play button already on the player, places
  // the clips with the renderer's own rules, and ducks the bed with the renderer's own curve. It
  // writes nothing anywhere.
  useVoicePreview({
    video: player,
    hookUrl: voiceSeconds.hookUrl, ctaUrl: voiceSeconds.ctaUrl,
    hookSeconds: voiceSeconds.hookSeconds, ctaSeconds: voiceSeconds.ctaSeconds,
    playBed: audioChoice !== "none",
    overlapping: voiceOverlap !== null,
  })
  // Swapping the source video must not leave the previous clip's timestamp on screen for the
  // moment before the new player reports its own metadata.
  useEffect(() => { setSourceSeconds(null) }, [post?.previewUrl, post?.renderedPreviewUrl])
  // AI PRESENTER — one object rather than five useStates, so "off" is a single assignment that
  // cannot leave a stray setting behind.
  const [presenter, setPresenter] = useState<PresenterValue>({ presenterId: null, introSeconds: null, side: null, widthPx: null, audioVoiceClipId: null, ctaPresenterId: null })
  // WILL AN AVATAR ACTUALLY APPEAR IN THE FINISHED VIDEO? Reported by the presenter control, which
  // is where the clip matching lives. The preview reads THIS rather than "a presenter is attached",
  // because since the lip-sync rule tightened those are no longer the same fact: a presenter with
  // no matching clip renders no avatar at all, and a preview that drew one — and shifted the
  // headline to clear it — would be showing a frame the export does not produce.
  const [avatarVisible, setAvatarVisible] = useState(false)
  const [voiceCtaId, setVoiceCtaId] = useState<string | null>(null)
  // EDIT & RE-RENDER. A finished post's creative controls are disabled but still VISIBLE, so the
  // operator can always see how the video was made. This opt-in unlocks them for a deliberate
  // change; it is reset by load(), so re-opening a post always starts locked again.
  const [unlocked, setUnlocked] = useState(false)
  // REPLACE VIDEO state. MUST live here with the other unconditional hooks: these were originally
  // declared beside the replaceVideo() helper further down, which sits BELOW the `if (!post)`
  // early return. On the first render post is null, so the two hooks never ran; once the post
  // loaded they did, changing the hook order between renders — React's
  // "change in the order of Hooks called by PostEditor" error. Hooks are positional, so every one
  // has to be reachable on every render, before any return.
  const videoRef = useRef<HTMLInputElement>(null)
  const [swapping, setSwapping] = useState(false)
  const [scheduleVal, setScheduleVal] = useState("") // local "YYYY-MM-DDTHH:mm"
  const [scheduling, setScheduling] = useState(false) // RIGHT column shows the Schedule workspace
  // Posting: Post Once (manual date/time) vs Repeat (recurring rule) — exposed inline in the editor.
  const [postingMode, setPostingMode] = useState<"once" | "repeat">("once")
  // TWICE DAILY is a distinct cadence, not an interval — the value "twice" cannot be expressed as
  // a number of days. Kept as its own piece of state so the existing interval options are
  // completely unaffected by it.
  const [cadence, setCadence] = useState<"interval" | "daily_times">("interval")
  // From the ONE cadence constant, not a second copy — the editor and the scheduler must start
  // from the same default or a new rule silently disagrees with the approved cadence.
  const [firstTimeMin, setFirstTimeMin] = useState(DEFAULT_DAILY_TIMES[0])   // 7:30 AM Central
  const [secondTimeMin, setSecondTimeMin] = useState(DEFAULT_DAILY_TIMES[1]) // 7:30 PM Central
  const [repeatEvery, setRepeatEvery] = useState(14) // 14 | 30 | 60 (approved)
  const [durationMode, setDurationMode] = useState<"days" | "date" | "until_stopped">("until_stopped")
  const [durationDays, setDurationDays] = useState(30) // 30 | 60 | 90
  const [repeatEndDate, setRepeatEndDate] = useState("")
  const [placement, setPlacement] = useState<"any" | "morning" | "midday" | "evening">("any")
  type Rule = { id: string; state: string; intervalDays: number; placementPref: string; endMode: string; endAt: string | null }
  const [rule, setRule] = useState<Rule | null>(null) // existing Repeat rule for this source
  const [ruleNextAt, setRuleNextAt] = useState<string | null>(null) // next scheduled occurrence date
  const [editingRule, setEditingRule] = useState(false) // "Edit Repeat" reopens the settings form
  const [ruleMenuOpen, setRuleMenuOpen] = useState(false) // ⋯ overflow (contains Stop Repeat)
  const [publishing, setPublishing] = useState(false) // Publish (hand-off to Social Beast scheduling) in progress
  const [previewing, setPreviewing] = useState(false) // Preview Video render in progress (blocks repeat clicks)
  const [publishingNow, setPublishingNow] = useState(false) // Publish Now → Instagram, in flight
  const [lightbox, setLightbox] = useState<string | null>(null) // enlarged 9:16 video preview (src or null)
  // Snapshot of the overlay-affecting fields (mode/template/headline) as of the last load() — lets
  // the preview tell "untouched since load" apart from "edited this session" without touching the
  // render pipeline. Set once per load(), read-only elsewhere.
  const overlayBaselineRef = useRef<OverlayPreviewBaseline | null>(null)
  const [ttConfirmOpen, setTtConfirmOpen] = useState(false) // TikTok Direct Post confirmation modal (Sandbox MVP)

  // social_content (source) public-safe fields — edited here, written back to the source row.
  // The ONE preview element. The Reel cover reads its live currentTime instead of mounting a
  // second player — the position has already been chosen by scrubbing this one.
  const previewVideoRef = useRef<HTMLVideoElement>(null)
  // Safe-area guide: off by default (it is a working aid, not the design), and it names the
  // platform rather than implying one universal set of zones.
  const [safeArea, setSafeArea] = useState<"off" | "instagram" | "tiktok">("off")
  const [sourceContentId, setSourceContentId] = useState<string | null>(null)
  const [propertyName, setPropertyName] = useState("")
  // VIDEO TITLE — social_content.display_name. The PROPERTY is place_id + property_name; this is
  // what this one video is called, and it is where a unit number, a penthouse label or a
  // "(Penthouses Showcase)" qualifier belongs. Keeping them apart is the whole point: a qualifier
  // typed into the property field used to clear the match, which disabled Building Type.
  //
  // loadedDisplayName is the value the server sent, in its STORED ISO form. patchSource sends
  // displayName ONLY when it differs, because the content PATCH sets name_customized = true for
  // ANY displayName it receives — sending it on every save would silently freeze every video's
  // auto-naming.
  //
  // THE FIELD SHOWS MM-DD-YYYY, THE COLUMN KEEPS ISO. `displayName` below holds the SHOWN value
  // (formatSocialEditableDate of what the server sent); loadedDisplayName keeps the stored one,
  // unformatted, so the two are never confused. The save path converts back with
  // parseSocialEditableDate before the PATCH, and decides "did the operator touch this?" by
  // comparing the shown value against the shown form of what was loaded — never by comparing a
  // shown value against a stored one, which would read as an edit on every open.
  const [displayName, setDisplayName] = useState("")
  const loadedDisplayName = useRef("")
  const [propertyType, setPropertyType] = useState("")
  const [market, setMarket] = useState("")
  const [areaNeighborhood, setAreaNeighborhood] = useState("")
  const [district, setDistrict] = useState("")
  // BUILDING TYPE — the PROPERTY's classification, not this video's. It lives in
  // social_property_research.stable.buildingType, keyed by (owner, place_id), so one write
  // describes every video of the building; 20 properties in this library have more than one.
  //
  // It is NOT part of the post's save payload and is NOT passed to syncGenerated: it belongs to a
  // different table on a different key, and research is deliberately absent from composePost's
  // SourceMeta, so it cannot reach a caption, headline, hashtag or overlay. Editing it saves on its
  // own request, which is also what keeps Save Draft's body exactly what it is today.
  const [buildingType, setBuildingType] = useState("")
  const [buildingTypeState, setBuildingTypeState] = useState<"idle" | "loading" | "saving" | "saved" | "error">("idle")
  /** Why the last save failed, in the operator's words. Null whenever the control is healthy. */
  const [buildingTypeError, setBuildingTypeError] = useState<string | null>(null)
  const [needsReview, setNeedsReview] = useState<{ at: string; reason: string | null } | null>(null)
  const [placeId, setPlaceId] = useState("")
  // Matched property's street address, READ from property_catalog by place_id —
  // social_content stores no address and none is added. Null when the place is
  // not in the catalog yet; the row then simply does not render.
  const [address, setAddress] = useState<string | null>(null)
  // Owned here, not inside PropertyResearch, so the collapsed trigger can stay in
  // the property cell while the expanded panel spans the full row below it.
  const [researchOpen, setResearchOpen] = useState(false)
  const [special, setSpecial] = useState("") // RAW Current Special (source metadata; preserved)
  const [socialSpecial, setSocialSpecial] = useState("") // per-post explicit Social Special
  const [priceRange, setPriceRange] = useState("")
  // Per-SOURCE: what the Starting At number means for this footage. Absent → "starting_at".
  const [priceMode, setPriceMode] = useState<PriceLabelMode>("starting_at")
  const [amenities, setAmenities] = useState("")

  // A different post means a different source clip, so the cached dimensions must not survive the
  // switch — otherwise the badge could describe the previous video for a moment. The component may
  // be reused across /posts/[id] navigations rather than remounted, so this is explicit.
  useEffect(() => { setSourceDims(null) }, [postId])
  useEffect(() => { setVideoReady(false) }, [postId])

  // BUILDING TYPE, read from the property's research whenever the matched property changes.
  //
  // A BLANK place_id FETCHES NOTHING. There is no research row to read without one, and guessing
  // would mean putting one building's classification on another building's video — the same rule
  // the research endpoint itself enforces. The control renders disabled in that state rather than
  // offering a value it could not save.
  useEffect(() => {
    setBuildingType("")
    if (!placeId) { setBuildingTypeState("idle"); return }
    let cancelled = false
    setBuildingTypeState("loading")
    void (async () => {
      try {
        const res = await fetch(`/api/admin/social-autopilot/property-research?placeId=${encodeURIComponent(placeId)}`)
        const json = (await res.json()) as { research?: { stable?: Record<string, unknown> } | null }
        if (cancelled) return
        const v = json.research?.stable?.buildingType
        setBuildingType(typeof v === "string" ? v : "")
        setBuildingTypeState("idle")
      } catch {
        if (!cancelled) setBuildingTypeState("error")
      }
    })()
    return () => { cancelled = true }
  }, [placeId])

  /**
   * Save Building Type on its own request, to the property's research row.
   *
   * OPTIMISTIC ONLY FOR THE SELECT'S OWN VALUE. On failure it reverts to what was there, so the
   * control can never show a classification the database does not hold. Nothing else in the editor
   * is touched either way: no post field, no source field, no caption, no overlay.
   */
  const saveBuildingType = useCallback(async (next: string) => {
    if (!placeId) return
    const previous = buildingType
    setBuildingType(next)
    setBuildingTypeState("saving")
    setBuildingTypeError(null)
    try {
      const res = await fetch("/api/admin/social-autopilot/property-research", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ placeId, buildingType: next || null }),
      })
      const json = (await res.json().catch(() => ({}))) as { buildingType?: string | null; error?: string }
      if (!res.ok) {
        // THE REASON, IN THE OPERATOR'S WORDS. Reverting on its own looked like the selection had
        // simply bounced back — which is exactly how the "no research row" 404 presented before
        // this endpoint learned to create one. A failed save now says why.
        setBuildingTypeError(
          json.error === "unknown_property" ? "This property isn’t in the catalog yet, so it can’t be classified."
            : json.error === "not_a_building_type" ? "That isn’t one of the approved building types."
            : res.status === 401 || res.status === 403 ? "You’re not authorized to change this property’s classification."
            : "Couldn’t save — the classification is unchanged. Try again.",
        )
        // Still reverts: the control must never show a classification the database does not hold.
        setBuildingType(previous)
        setBuildingTypeState("error")
        return
      }
      setBuildingType(typeof json.buildingType === "string" ? json.buildingType : "")
      setBuildingTypeState("saved")
    } catch {
      setBuildingTypeError("Couldn’t reach the server — the classification is unchanged.")
      setBuildingType(previous)
      setBuildingTypeState("error")
    }
  }, [placeId, buildingType])

  const load = useCallback(async () => {
    setError(null)
    try {
      const res = await fetch(`/api/admin/social-autopilot/posts/${encodeURIComponent(postId)}`, { headers: { Accept: "application/json" } })
      if (!res.ok) {
        setError(res.status === 404 ? "Post not found." : res.status === 403 ? "Not authorized." : "Couldn't load the post.")
        return
      }
      const p = (await res.json()) as Post
      setPost(p)
      // Re-lock on every load. A completed re-render returns a post that is rendered again, and
      // leaving it unlocked would quietly re-open the burned-in fields on a finished video.
      setUnlocked(false)
      setPostName(p.postName ?? "")
      setPostType(p.postType || "reel")
      // Seed from the DESTINATION, not the legacy platform column. Seeding from platform is what
      // made a TikTok-only selection snap back to Instagram after its own save — see
      // providerForPost. Legacy rows with no destination still resolve through platform.
      setSelectedPlatforms(new Set([providerForPost(p.destination, p.platform)]))
      setOverlayMode(p.overlayMode === "existing" ? "existing" : "generate")
      const tpl = (OVERLAY_TEMPLATES as readonly string[]).includes(p.overlayTemplate ?? "") ? (p.overlayTemplate as OverlayTemplate) : DEFAULT_OVERLAY_TEMPLATE
      setOverlayTemplate(tpl)
      setAudioChoice(p.audioChoice || "original")
      setVoiceHookId(p.voiceHookId ?? null)
      setVoiceCtaId(p.voiceCtaId ?? null)
      // AI Presenter. presenterId null ⇒ off, which is how every pre-existing post loads.
      setPresenter({
        presenterId: p.presenterId ?? null,
        introSeconds: p.presenterIntroSeconds ?? null,
        side: p.presenterSide ?? null,
        widthPx: p.presenterWidthPx ?? null,
        audioVoiceClipId: null,
        // Null ⇒ the intro Look stands in the CTA window too. Loaded like every other presenter
        // field so a saved choice of a second Look survives a reload.
        ctaPresenterId: p.presenterCtaId ?? null,
      })
      // SEEDED so loading a post with a presenter does not draw the unshifted lockup for a frame
      // and then jump. It is the same "assume visible until the lookup says otherwise" default the
      // control itself uses while its match request is in flight; the control corrects it within
      // the first response if no clip matches.
      setAvatarVisible(!!p.presenterId)
      setScheduleVal(isoToLocalInput(p.scheduledAt))
      setSourceContentId(p.sourceContentId ?? null)
      setPropertyName(p.source?.propertyName ?? "")
      setDisplayName(formatSocialEditableDate(p.source?.displayName ?? ""))
      loadedDisplayName.current = p.source?.displayName ?? ""
      setPropertyType(p.source?.propertyType ?? "")
      setMarket(p.source?.market ?? "")
      setAreaNeighborhood(p.source?.areaNeighborhood ?? "")
      setDistrict(p.source?.district ?? "")
      setNeedsReview(p.needsReviewAt ? { at: p.needsReviewAt, reason: p.needsReviewReason ?? null } : null)
      setPlaceId(p.source?.placeId ?? "")
      setAddress(p.source?.address ?? null)
      setSpecial(p.source?.special ?? "")
      setSocialSpecial(p.socialSpecial ?? "")
      setPriceRange(p.source?.budgetRange ?? "")
      setPriceMode(narrowPriceLabelMode(p.source?.priceLabelMode))
      setAmenities(p.source?.amenities ?? "")

      // Generated-vs-manual detection on load. A stored value that matches a generated form for
      // SOME market/type is AUTO-GENERATED and stays generator-OWNED, so a later Market/Type edit
      // re-syncs it. A value matching no generated form is a MANUAL override → flagged dirty so the
      // generator leaves it alone forever. Overlay Detail is always derived (never manual).
      //
      // ── WHAT LOADING DOES *NOT* DO ────────────────────────────────────────────────────────────
      // Ownership is all this decides. It does NOT decide what is displayed: every stored value is
      // loaded EXACTLY as stored, and generation runs only when there is nothing stored yet.
      //
      // This used to re-sync generator-owned copy to the current metadata on load, to repair drift.
      // The repair was invisible and the editor sends caption/headline/hashtags on EVERY save, so
      // opening a draft and saving an unrelated field — a District, a Neighborhood — silently
      // rewrote its caption. Measured on a live draft: the stored caption said "8 Weeks Free" and
      // "Submit the form to get your free custom apartment list", while the editor had already
      // replaced it on load with "Up to 8 weeks free!" and a "Comment LIST" CTA. Saving a geographic
      // field persisted that, and the original wording was gone with no history to restore it.
      //
      // Drift still gets repaired — just never silently. syncGenerated still fires on every
      // metadata edit, changeTemplate still moves the headline and caption with the template, and
      // the caption now has its own explicit Regenerate control beside the field (hashtags already
      // had "Suggest from market"). Deliberate acts regenerate; opening a draft does not.
      const meta: SourceMeta = {
        market: p.source?.market ?? null,
        propertyType: p.source?.propertyType ?? null,
        special: p.source?.special ?? null,
        socialSpecial: p.socialSpecial ?? null,
        budgetRange: p.source?.budgetRange ?? null,
        priceLabelMode: narrowPriceLabelMode(p.source?.priceLabelMode),
        amenities: p.source?.amenities ?? null,
      }
      const seed = p.sourceContentId ?? undefined
      const storedHead = p.overlayHeadline ?? ""
      const genHead = buildTemplateHeadline(tpl, meta)
      // ONE pure rule, in lib/social/loadedCopy.ts, for all three generated fields — so "stored
      // wins" cannot drift apart between caption, headline and hashtags inside this component.
      const storedTags = Array.isArray(p.hashtags) ? p.hashtags : []
      const loaded = resolveLoadedCopy({
        storedCaption: p.caption,
        storedHeadline: storedHead,
        storedHashtags: storedTags,
        meta,
        seed,
        template: tpl,
        generatedHeadline: genHead,
        generatedHashtags: hashtagsForPost(tpl, meta.market, meta.propertyType),
      })
      setHeadlineDirty(loaded.headlineDirty)
      const loadedHeadline = loaded.headline
      setHeadline(loadedHeadline)
      // Baseline for the "has the user touched an overlay-affecting field this session?" check
      // below — exactly the values just set, so a fresh load never itself counts as edited.
      overlayBaselineRef.current = { mode: p.overlayMode === "existing" ? "existing" : "generate", template: tpl, headline: loadedHeadline }
      setCaptionDirty(loaded.captionDirty)
      setCaption(loaded.caption)
      setHashtagsDirty(loaded.hashtagsDirty)
      setHashtags(loaded.hashtags)

      // Detect an existing (active/paused) Repeat rule for this post's SOURCE so the editor can show
      // Pause/Resume/Stop instead of the setup form. Stopped rules are treated as none.
      try {
        const rr = await fetch("/api/admin/social-autopilot/recurring", { headers: { Accept: "application/json" } })
        if (rr.ok) {
          const jr = (await rr.json()) as { items?: { id: string; source_content_id: string; state: string; interval_days: number; placement_pref: string; end_mode: string; end_at: string | null }[] }
          const found = (jr.items ?? []).find((x) => x.source_content_id === p.sourceContentId && x.state !== "stopped")
          setRule(found ? { id: found.id, state: found.state, intervalDays: found.interval_days, placementPref: found.placement_pref, endMode: found.end_mode, endAt: found.end_at } : null)
          setPostingMode(found ? "repeat" : "once")
          setEditingRule(false)
          if (found) void refreshNextPost(found.id)
        }
      } catch { /* leave defaults on failure */ }
    } catch {
      setError("Couldn't load the post.")
    }
  }, [postId])
  useEffect(() => {
    void load()
  }, [load])

  // (Enlarged video preview Escape/backdrop/X close is owned by the shared VideoLightbox below.)

  const fieldsBody = useCallback(
    () => ({
      postName, postType, caption, socialSpecial: socialSpecial || null,
      overlayHeadline: headline,
      overlaySubheadline: overlayMode === "generate" ? buildTemplateDetail(overlayTemplate, { market, propertyType, special: special || null, socialSpecial: socialSpecial || null, budgetRange: priceRange || null, priceLabelMode: priceMode, amenities: amenities || null }) : "",
      overlayMode, overlayTemplate, hashtags, audioChoice, voiceHookId, voiceCtaId,
      // AI Presenter. Sent on every save so turning it OFF persists as nulls rather than being
      // omitted and leaving the previous configuration in place.
      presenterId: presenter.presenterId,
      presenterIntroSeconds: presenter.presenterId ? presenter.introSeconds : null,
      presenterSide: presenter.presenterId ? presenter.side : null,
      presenterWidthPx: presenter.presenterId ? presenter.widthPx : null,
      presenterVoiceClipId: presenter.presenterId ? presenter.audioVoiceClipId : null,
      presenterCtaId: presenter.presenterId ? presenter.ctaPresenterId : null,
    }),
    [postName, postType, caption, socialSpecial, headline, overlayMode, overlayTemplate, market, propertyType, special, priceRange, priceMode, amenities, hashtags, audioChoice, voiceHookId, voiceCtaId, presenter],
  )

  // Persist the public-safe SOURCE facts to social_content (reuses the canonical content PATCH,
  // which also keeps place_id + auto-display-name behavior). Internal fields are never touched.
  const patchSource = useCallback(async (): Promise<boolean> => {
    if (!sourceContentId) return true
    const res = await fetch(`/api/admin/social-autopilot/content/${encodeURIComponent(sourceContentId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        propertyName, propertyType, market, areaNeighborhood, district, placeId, special,
        budgetRange: priceRange, priceLabelMode: priceMode, amenities,
        // Only when the operator actually changed it — see loadedDisplayName. The comparison is
        // shown-vs-shown and the value sent is the canonical ISO one, so reopening and saving a
        // title nobody edited sends nothing and cannot set name_customized.
        ...(displayName !== formatSocialEditableDate(loadedDisplayName.current)
          ? { displayName: parseSocialEditableDate(displayName) }
          : {}),
      }),
    })
    if (res.ok) loadedDisplayName.current = parseSocialEditableDate(displayName)
    return res.ok
  }, [sourceContentId, propertyName, displayName, propertyType, market, areaNeighborhood, district, placeId, special, priceRange, priceMode, amenities])

  const patch = useCallback(
    async (extra: Record<string, unknown>, successMsg: string | null) => {
      setBusy(true)
      setError(null)
      setNotice(null)
      try {
        const okSource = await patchSource()
        if (!okSource) { setError("Couldn't save."); return false }
        const res = await fetch(`/api/admin/social-autopilot/posts/${encodeURIComponent(postId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...fieldsBody(), ...extra }),
        })
        if (!res.ok) {
          const j = (await res.json().catch(() => ({}))) as { error?: string; detail?: string }
          // SAY WHICH SAVE FAILED, AND WHY. A bare "Couldn't save." is what made the 409 on this
          // path cost an hour to find: the route had already explained itself and the explanation
          // was dropped on the floor. Known refusals get a sentence an operator can act on;
          // anything else shows the route's own `detail` rather than nothing. PUBLISH_NOW_ERRORS is
          // deliberately not reused: `not_approved` from the publish route means "approve before
          // publishing", while on a save it means a scheduled time cannot be moved yet.
          setError(
            j.error === "valid scheduledAt required"
              ? "Pick a date and time to schedule."
              : j.error === "not_approved"
                ? "Approve this video before moving its scheduled time. Your other edits were not saved."
                : j.detail?.trim()
                  ? j.detail.trim()
                  : "Couldn't save.",
          )
          return false
        }
        if (successMsg) setNotice(successMsg)
        return true
      } finally {
        setBusy(false)
      }
    },
    [postId, fieldsBody, patchSource],
  )

  const saveDraft = async () => {
    // intent 'save_draft' is what stamps draft_saved_at → the green DRAFT badge in the library.
    // It marks "the operator entered the information and saved it", which no existing column could
    // express: status='draft' is auto-assigned at creation and updated_at is bumped by renders,
    // publishes and background jobs.
    if (await patch({ intent: "save_draft", scheduledAt: scheduleToIso(scheduleVal) ?? "" }, "Draft saved.")) await load()
  }
  // Confirm scheduling from the Schedule workspace with an explicit local "YYYY-MM-DDTHH:mm".
  // No render is triggered here — scheduling only writes scheduled_at (background render later).
  const scheduleAt = async (localValue: string) => {
    const iso = scheduleToIso(localValue)
    if (!iso) return setError("Set a date and time to schedule.")
    if (await patch({ intent: "schedule", scheduledAt: iso }, "Scheduled.")) router.push(back.path)
  }
  const backToDraft = async () => {
    if (await patch({ intent: "unschedule" }, "Moved back to Draft.")) await load()
  }

  // Post Once AUTO-PLACEMENT: persist edits, then let Social Beast pick the next open approved slot.
  const autoSchedule = async () => {
    setBusy(true); setError(null); setNotice(null)
    try {
      const okSource = await patchSource()
      if (okSource) await fetch(`/api/admin/social-autopilot/posts/${encodeURIComponent(postId)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(fieldsBody()) })
      const res = await fetch(`/api/admin/social-autopilot/posts/${encodeURIComponent(postId)}/autoschedule`, { method: "POST" })
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string }
        setError(j.error === "no_slot" ? "Social Beast couldn't find an open posting slot in the next few weeks. Free up a slot in the Calendar and try again." : "Couldn't schedule.")
        return
      }
      const j = (await res.json()) as { scheduledAt: string }
      setNotice(`Scheduled — ${fmtSchedule(isoToLocalInput(j.scheduledAt))}`)
      await load()
    } catch {
      setError("Couldn't schedule.")
    } finally {
      setBusy(false)
    }
  }

  // Repeat: create a recurring RULE from this post's source and auto-place the first rolling horizon
  // of occurrences into available posting windows (manual posts always keep priority). Each
  // occurrence is its own scheduled social_posts row visible in Queue + Calendar. No publishing.
  // Reuses the EXISTING recurrence backend (POST /recurring). Builds the config from the inline form.
  const durationBody = () => (durationMode === "days" ? { mode: "days", days: durationDays } : durationMode === "date" ? { mode: "date", endDate: repeatEndDate } : { mode: "until_stopped" })

  // Load the next upcoming occurrence date for a rule (for the "Next post" summary line).
  const refreshNextPost = async (ruleId: string) => {
    try {
      const res = await fetch("/api/admin/social-autopilot/posts?scope=scheduled", { headers: { Accept: "application/json" } })
      if (!res.ok) return
      const j = (await res.json()) as { items?: { scheduledAt: string | null; recurringRuleId?: string | null }[] }
      const now = Date.now()
      const next = (j.items ?? [])
        .filter((x) => x.recurringRuleId === ruleId && x.scheduledAt && new Date(x.scheduledAt).getTime() > now)
        .map((x) => x.scheduledAt as string)
        .sort()[0]
      setRuleNextAt(next ?? null)
    } catch { /* ignore */ }
  }

  // Start Repeat (create the rule). After success the section collapses to the active summary.
  const startRepeat = async () => {
    if (!sourceContentId) { setError("This post has no source video to repeat."); return }
    setBusy(true); setError(null); setNotice(null)
    try {
      await patchSource() // persist latest metadata so generated occurrences use it
      const res = await fetch("/api/admin/social-autopilot/recurring", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceContentId,
          // A Twice Daily rule runs EVERY day at the two configured times; the interval selector
          // does not apply to it, so it is pinned to 1 rather than carrying a stale 14/30/60.
          intervalDays: cadence === "daily_times" ? 1 : repeatEvery,
          placementPref: placement,
          duration: durationBody(),
          cadence,
          ...(cadence === "daily_times" ? { dailyTimes: [firstTimeMin, secondTimeMin] } : {}),
        }),
      })
      if (!res.ok) { setError("Couldn't start Repeat."); return }
      const j = (await res.json()) as { id: string; created: number; horizonDays: number }
      setRule({ id: j.id, state: "active", intervalDays: repeatEvery, placementPref: placement, endMode: durationMode === "until_stopped" ? "until_stopped" : durationMode === "date" ? "on_date" : "after_days", endAt: null })
      setEditingRule(false)
      setNotice(`Recurring started — ${j.created} post${j.created === 1 ? "" : "s"} scheduled. See the Calendar.`)
      void refreshNextPost(j.id)
    } catch {
      setError("Couldn't start Repeat.")
    } finally {
      setBusy(false)
    }
  }

  // Save edits to an existing rule (Edit Repeat) via PATCH /recurring/[id] — same backend.
  const saveRuleEdit = async () => {
    if (!rule) return
    setBusy(true); setError(null); setNotice(null)
    try {
      const res = await fetch(`/api/admin/social-autopilot/recurring/${encodeURIComponent(rule.id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ intervalDays: repeatEvery, placementPref: placement, duration: durationBody() }),
      })
      if (!res.ok) { setError("Couldn't update Repeat."); return }
      setRule({ ...rule, intervalDays: repeatEvery, placementPref: placement })
      setEditingRule(false)
      setNotice("Recurring updated.")
      void refreshNextPost(rule.id)
    } catch {
      setError("Couldn't update Repeat.")
    } finally {
      setBusy(false)
    }
  }

  // Open the settings form pre-filled from the current rule.
  const openEditRepeat = () => {
    if (!rule) return
    setRepeatEvery(rule.intervalDays)
    setPlacement((["any", "morning", "midday", "evening"].includes(rule.placementPref) ? rule.placementPref : "any") as "any" | "morning" | "midday" | "evening")
    setDurationMode(rule.endMode === "after_days" ? "days" : rule.endMode === "on_date" ? "date" : "until_stopped")
    setRuleMenuOpen(false)
    setEditingRule(true)
  }

  // Pause / Resume / Stop (existing PATCH /recurring/[id]). None delete scheduled occurrences or
  // published history. Stop requires a confirmation and returns the section to Post Once | Repeat.
  const setRuleState = async (state: "active" | "paused" | "stopped") => {
    if (!rule) return
    if (state === "stopped" && !window.confirm("Stop this recurring schedule? No new posts will be created. Already-scheduled and published posts are kept.")) return
    setRuleMenuOpen(false)
    setBusy(true); setError(null); setNotice(null)
    try {
      const res = await fetch(`/api/admin/social-autopilot/recurring/${encodeURIComponent(rule.id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ state }),
      })
      if (!res.ok) { setError("Couldn't update the Repeat schedule."); return }
      if (state === "stopped") { setRule(null); setRuleNextAt(null); setEditingRule(false); setPostingMode("once"); setNotice("Recurring stopped. Already-scheduled posts are kept — nothing was deleted.") }
      else { setRule({ ...rule, state }); setNotice(state === "paused" ? "Recurring paused — no new posts will be created." : "Recurring resumed.") }
    } catch {
      setError("Couldn't update the Repeat schedule.")
    } finally {
      setBusy(false)
    }
  }

  // Clone: persist current edits, then duplicate into a NEW draft (same source, new id, no publish/
  // recurrence identity) and open it. The original is untouched.
  const clonePost = async () => {
    setBusy(true); setError(null); setNotice(null)
    try {
      const okSource = await patchSource()
      if (okSource) {
        await fetch(`/api/admin/social-autopilot/posts/${encodeURIComponent(postId)}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(fieldsBody()),
        })
      }
      const res = await fetch(`/api/admin/social-autopilot/posts/${encodeURIComponent(postId)}/duplicate`, { method: "POST" })
      if (!res.ok) { setError("Couldn't clone the post."); return }
      const j = (await res.json()) as { id: string }
      router.push(`/admin/social-autopilot/posts/${j.id}?from=${from ?? "library"}`)
    } catch {
      setError("Couldn't clone the post.")
    } finally {
      setBusy(false)
    }
  }

  // Publish — the ONE primary action. This does NOT publish to Instagram. "Publish" means: hand
  // this post to Social Beast for automatic placement. Actual Instagram publishing (/media,
  // /media_publish) happens later at the scheduled slot, only once the publishing worker is
  // approved/enabled — NEVER from this button.
  //   • Post Once  → schedule ONE occurrence into the next open approved slot (autoSchedule).
  //   • Recurring  → activate the recurring rule + auto-populate open slots (startRepeat); when the
  //                  Edit form is open it saves the edits to the existing rule instead.
  const publish = async () => {
    if (busy || publishing) return
    // Publish/autoschedule is the INSTAGRAM scheduler. If TikTok is selected there is no TikTok
    // scheduler — publishing would silently schedule an Instagram post. Block it (the button is
    // also disabled); TikTok's action is "Post to TikTok (Sandbox)".
    if (selectedPlatforms.has("tiktok")) {
      setError("TikTok is selected. Use “Post to TikTok (Sandbox)” to post to TikTok, or deselect TikTok to schedule Instagram.")
      return
    }
    setPublishing(true)
    try {
      if (editingRule && rule) { await saveRuleEdit(); return }
      if (postingMode === "repeat") {
        if (rule) { setError(null); setNotice("This post is already recurring."); return }
        await startRepeat(); return
      }
      await autoSchedule() // Post Once → next open slot
    } finally {
      setPublishing(false)
    }
  }

  // PUBLISH NOW — the ONE action that actually sends this post to Instagram, as opposed to the
  // green Publish above, which hands it to Social Beast's scheduler. Both exist because they are
  // different intentions and always were; until now only the scheduling one had a control, so a
  // post that needed to go out immediately had no supported route at all.
  //
  // It calls the EXISTING authenticated endpoints and adds no publishing logic of its own:
  //   POST /publish          → every guard, then the atomic claim, then createReelContainer
  //   POST /publish/status   → polls the container, then media_publish via the shared finalizer
  // Both are platform-admin only (requirePlatformAdmin) and both resolve the destination token
  // server-side, so nothing sensitive passes through the browser.
  //
  // DOUBLE-CLICK CANNOT DOUBLE-PUBLISH, and not because of the disabled prop. The claim is an
  // UPDATE whose WHERE clause includes the status it is moving out of: the second request matches
  // zero rows and returns 409 not_claimable. The button state is a courtesy; the database is the
  // guarantee. media_publish is separately single-flighted inside finalizeInstagramPublish.
  //
  // It deliberately does NOT save, patch or render first. Saving could invalidate the render
  // (render_status → 'none') and a re-render would replace the very artifact being published —
  // which for a post whose video was prepared deliberately is the one thing that must not happen.
  // RESUME ON OPEN. A post found at status='publishing' has a publish already in flight that only
  // /publish/status can finish, so opening it picks that up where it was left. Reopening the post
  // is therefore the recovery, and no new control is needed for it.
  //
  // Guarded by a ref rather than state so React 18's double-invoked effects in development cannot
  // start two loops; and the loop is harmless even if one slipped through, because the status
  // endpoint is idempotent and media_publish is single-flighted server-side.
  //
  // It does NOT call /publish, so no second container can be created, and it changes no media.
  const resumedRef = useRef(false)
  useEffect(() => {
    if (post?.status !== "publishing" || resumedRef.current || publishingNow) return
    resumedRef.current = true
    setPublishingNow(true)
    void drivePublishToCompletion(false).finally(() => setPublishingNow(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post?.status])

  // Eligibility mirrors the route's pre-claim checks. `selectedPlatforms` is NOT consulted: this
  // publishes the SAVED post, and an unsaved platform toggle has not changed it.
  const canPublishNow =
    post?.platform === "instagram" &&
    (post?.status === "ready" || post?.status === "scheduled") &&
    post?.renderStatus === "ready" &&
    !!post?.approvedAt &&
    !post?.externalPostUrl

  // DRIVE AN IN-FLIGHT PUBLISH TO COMPLETION.
  //
  // Creating the container and PUBLISHING it are two calls. /publish does the first; /publish/status
  // does the second, via the shared finaliser. Nothing else in the product calls the second one —
  // the cron would, but it is held behind two deliberate kill switches — so whoever started a
  // publish is the only thing that can finish it.
  //
  // That made the first version of this feature leave a hole: if the tab closed, the operator
  // navigated away, or this loop simply ran out, a post could sit at status='publishing' with a
  // container Meta had already finished, one call from live, and NOTHING in the UI could make that
  // call. The post was not failed and not published; it was stranded.
  //
  // Split out so BOTH entry points use it: a fresh publish below, and resumeIfPublishing on mount.
  // It creates no container and touches no media — it only asks the status endpoint to finish what
  // already exists, and that endpoint is idempotent (it returns the published url unchanged if the
  // post is already live, and finalizeInstagramPublish single-flights media_publish).
  const drivePublishToCompletion = async (announce: boolean): Promise<void> => {
    if (announce) setNotice("Sent to Instagram — waiting for Meta to finish processing…")
    // Meta's container processing is seconds to a couple of minutes for a Reel of this length.
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 5000))
      // POST, NOT GET. This endpoint exports only POST — it FINALISES (it calls media_publish), so
      // it is not a safe/idempotent read and is not modelled as one. A bare fetch() defaults to GET,
      // which Next.js answers with 405, and the loop below treated that as "still processing" and
      // silently waited out its whole budget. That is how a post reached status='publishing' with a
      // FINISHED container and never published: the container call succeeded and every poll 405'd.
      const sres = await fetch(`/api/admin/social-autopilot/posts/${encodeURIComponent(postId)}/publish/status`, { method: "POST" })
      const sj = (await sres.json().catch(() => ({}))) as { status?: string; url?: string; error?: string }
      if (sj.status === "published") { setNotice(`Published to Instagram${sj.url ? ` — ${sj.url}` : ""}`); await load(); return }
      if (sj.status === "failed" || sj.error) { setError("Instagram rejected the post. See the post's error for details."); await load(); return }
      // ONLY "publishing" means keep waiting. An unexpected status — or an HTTP error, which is how
      // the 405 above presented — is reported rather than waited out. Silence was the actual defect
      // here: the loop could not distinguish "Meta is still working" from "this call never landed".
      if (!sres.ok || (sj.status && sj.status !== "publishing")) {
        setError(`Couldn't finish publishing (${sres.status}${sj.status ? ` · ${sj.status}` : ""}). The post is still in flight; reopen it to retry.`)
        await load()
        return
      }
    }
    setNotice("Still processing at Instagram. Reopen this post shortly to see the result.")
    await load()
  }

  const publishNow = async () => {
    if (busy || publishing || publishingNow || previewing) return
    if (!window.confirm("Publish this post to Instagram now? This is immediate and public.")) return
    setPublishingNow(true); setError(null); setNotice(null)
    try {
      const res = await fetch(`/api/admin/social-autopilot/posts/${encodeURIComponent(postId)}/publish`, { method: "POST" })
      const j = (await res.json().catch(() => ({}))) as { status?: string; error?: string; detail?: string; containerId?: string }
      if (!res.ok) {
        // not_claimable means the claim found no row to move — which is what a post ALREADY at
        // status='publishing' looks like. That is not a failure to report; it is the post this
        // code exists to finish. Anything else is a real refusal and is shown.
        if (j.error === "not_claimable") { await drivePublishToCompletion(false); return }
        setError(j.detail ?? PUBLISH_NOW_ERRORS[j.error ?? ""] ?? "Couldn't publish.")
        await load()
        return
      }
      await drivePublishToCompletion(true)
    } catch {
      setError("Couldn't publish.")
      await load()
    } finally {
      setPublishingNow(false)
    }
  }
  // PREVIEW VIDEO — produce (or reuse) the REAL rendered MP4 so the locator can hear the finished
  // mix (overlays + music choice + Hook + CTA + ducking) BEFORE publishing. It runs the SAME
  // /render route and renderReel path Publish uses, so what plays here is the artifact Publish would
  // send if nothing changes afterwards. It never publishes, schedules, or touches recurrence.
  //
  // Reuse: persistence happens first, and the PATCH route already sets render_status back to 'none'
  // whenever a render-affecting field changed. So a freshly re-read post that still says 'ready'
  // proves the existing derivative is current and is simply replayed — no second cache is invented.
  const previewVideo = async () => {
    setPreviewing(true); setError(null); setNotice(null)
    try {
      const okSource = await patchSource()
      if (!okSource) { setError("Couldn't save before rendering."); return }
      const saved = await fetch(`/api/admin/social-autopilot/posts/${encodeURIComponent(postId)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(fieldsBody()),
      })
      if (!saved.ok) { setError("Couldn't save before rendering."); return }
      // Re-read to see whether that save invalidated the previous render.
      const fresh = await fetch(`/api/admin/social-autopilot/posts/${encodeURIComponent(postId)}`, { headers: { Accept: "application/json" } })
      const freshPost = fresh.ok ? ((await fresh.json()) as Post) : null
      const stillValid = freshPost?.renderStatus === "ready" && !!freshPost?.renderedPreviewUrl
      if (!stillValid) {
        const res = await fetch(`/api/admin/social-autopilot/posts/${encodeURIComponent(postId)}/render`, { method: "POST" })
        if (!res.ok) {
          const j = (await res.json().catch(() => ({}))) as { error?: string }
          // The render route surfaces Voice Clip problems verbatim — show them rather than a generic
          // failure, and leave every editor field untouched so nothing is lost.
          setError(j.error && j.error !== "render_failed" ? `Couldn't render: ${j.error}` : "Couldn't render this post. Please try again.")
          return
        }
      }
      await load() // refreshes renderStatus + renderedPreviewUrl, which flips the left player over
      setNotice(stillValid ? "Preview is up to date — press play to hear the final mix." : "Preview ready — press play to hear the final mix.")
    } catch {
      setError("Couldn't render this post. Please try again.")
    } finally {
      setPreviewing(false)
    }
  }

  // NOTE: the /duplicate route and Create Variation are intentionally KEPT — variation is simply no
  // longer one of the three primary editor-completion actions, because hearing the real render
  // before publishing matters more at launch. It now sits as a small secondary link beside the post
  // meta (see below), which is its ONLY entry point in the app today.

  const addTag = (raw: string) => {
    const t = normalizeHashtag(raw)
    if (!t) return
    setHashtags((prev) => (prev.length >= hashtagLimit || prev.some((x) => x.toLowerCase() === t.toLowerCase()) ? prev : [...prev, t]))
    setHashtagsDirty(true) // manual edit
    setTagInput("")
  }
  const removeTag = (idx: number) => { setHashtags((prev) => prev.filter((_, i) => i !== idx)); setHashtagsDirty(true) }
  // Suggest from the approved bank, capped at the Instagram limit — this RE-SYNCS hashtags to the
  // current market/type, so it clears the manual-override flag.
  // Routed through the same resolver, so Suggest cannot overwrite a template's own five with
  // the market bank's ranked set.
  const suggestTags = () => { setHashtags(hashtagsForPost(overlayTemplate, market || post?.source?.market, propertyType || post?.source?.propertyType)); setHashtagsDirty(false) }

  // ── Synchronization engine ─────────────────────────────────────────────────────────────────
  // The overlay headline, the Instagram caption, and the hashtags are AUTO-GENERATED from metadata;
  // the Overlay DETAIL is always derived from the template + metadata. When any metadata field
  // changes we re-resolve every NON-manual generated value from the CURRENT metadata (the overlay
  // and the caption are independent systems consuming the same metadata; hashtags follow the market;
  // the caption keeps its deterministic hook and only re-resolves its variables). A field the user
  // has manually overridden (dirty) is left untouched.
  const metaOf = (over: Partial<SourceMeta> = {}): SourceMeta => ({
    market, propertyType, special: special || null, socialSpecial: socialSpecial || null, budgetRange: priceRange || null, priceLabelMode: priceMode, amenities: amenities || null, ...over,
  })
  const syncGenerated = (meta: SourceMeta, tpl: OverlayTemplate = overlayTemplate) => {
    if (!headlineDirty) setHeadline(buildTemplateHeadline(tpl, meta))
    // `tpl`, not the overlayTemplate STATE: changeTemplate calls this before the state has settled,
    // and the caption's opener is now template-aware.
    if (!captionDirty) setCaption(buildCaption(meta, sourceContentId ?? undefined, tpl))
    // `tpl`, not the overlayTemplate STATE — changeTemplate calls this before the state has
    // settled, which is what makes selecting T34 populate its five immediately, and what
    // makes a market change re-resolve the two city tags without touching the three fixed ones.
    if (!hashtagsDirty) setHashtags(hashtagsForPost(tpl, meta.market, meta.propertyType))
    // Overlay Detail is derived from the template + metadata — no state to set here.
  }
  /**
   * EXPLICIT caption regeneration — the deliberate replacement for the silent one that used to
   * happen on load.
   *
   * Rebuilds the caption from the CURRENT metadata and template, and clears the dirty flag so the
   * caption re-joins the generator afterwards. That second part is the point: it is also how a
   * hand-edited caption is handed back, which the load-time resync could never do.
   *
   * It is the caption's counterpart to "Suggest from market" on the hashtag field. It only ever
   * runs from a click, so nothing here can fire while a draft is merely being opened or saved.
   */
  const regenerateCaption = () => {
    setCaption(buildCaption(metaOf(), sourceContentId ?? undefined, overlayTemplate))
    setCaptionDirty(false)
  }

  // Change the overlay template: regenerate the (non-manual) headline AND caption from the new
  // template — the caption's first line is template-aware, so it must move with the selection.
  const changeTemplate = (tpl: OverlayTemplate) => {
    setOverlayTemplate(tpl)
    // syncGenerated, NOT a second copy of its body.
    //
    // This used to inline the headline and caption updates and say nothing about hashtags, so a
    // template that dictates its own tags changed the caption and left the hashtag field showing
    // the market bank's. Every generated field is resolved in ONE place now, which is also what
    // stops the next generated field from being forgotten here.
    //
    // `tpl` is passed explicitly because setOverlayTemplate has not settled yet.
    syncGenerated(metaOf(), tpl)
  }
  // Overlay DETAIL — derived from the selected template + metadata (never manual).
  const overlayDetail = overlayMode === "generate" ? buildTemplateDetail(overlayTemplate, metaOf()) : ""

  const control = "w-full text-[13px] rounded-lg border border-[var(--crm-border)] bg-[var(--crm-card)] text-[var(--crm-text-primary)] px-2.5 py-1.5"
  // Compact select for the three inline Recurring controls (tighter font/padding) so all three fit
  // one desktop row AND the full "Social Beast chooses" value shows without truncation.
  const controlCompact = "w-full text-[12px] rounded-lg border border-[var(--crm-border)] bg-[var(--crm-card)] text-[var(--crm-text-primary)] px-2 py-1.5"
  const fieldLabel = "text-[11px] uppercase tracking-wide text-[var(--crm-text-muted)]"
  const btn = "text-[12.5px] font-semibold px-3 py-1.5 rounded-lg border border-[var(--crm-border)] text-[var(--crm-text-secondary)] hover:bg-[var(--crm-card)] transition-colors disabled:opacity-50"
  // The three footer actions share ONE physical size (height/padding/radius/font/line-height/min
  // footprint) via actionBase; only color/hierarchy differs. Every variant carries a border (visible
  // on Save Draft, transparent on the others) so heights match exactly.
  const actionBase = "text-[12.5px] leading-5 font-semibold px-4 py-2.5 rounded-lg border min-w-[120px] text-center transition-colors disabled:opacity-50"
  // Save Draft: filled SECONDARY surface (not primary) so it carries the same visual weight and the
  // same physical footprint (height/padding/min-width) as the filled Schedule/Publish buttons.
  const actionSecondary = `${actionBase} border-[var(--crm-border)] bg-[var(--crm-card)] text-[var(--crm-text-secondary)] hover:bg-[var(--crm-inset)]` // Save Draft (secondary/dark)
  const actionLight = `${actionBase} border-transparent bg-[var(--crm-text-primary)] text-[var(--crm-panel)]` // Schedule (light)
  const actionGreen = `${actionBase} border-transparent bg-emerald-600 text-white` // Publish (green primary — schedules via Social Beast, no IG publish)

  if (error && !post) {
    return (
      <div>
        <button type="button" className={btn} onClick={() => router.push(back.path)}>{back.label}</button>
        <div className="mt-3 rounded-2xl border border-[var(--crm-border)] bg-[var(--crm-panel)] px-6 py-12 text-center text-[13px] text-[var(--crm-text-secondary)]">{error}</div>
      </div>
    )
  }
  if (!post) return <div className="text-[13px] text-[var(--crm-text-secondary)] py-10 text-center">Loading…</div>

  // Instagram publishing stays Reel-based: postType defaults to 'reel' and drives the preview
  // aspect + publish behavior internally. The visible Reel/Story format selector was removed from
  // this editor per the platform-selector redesign; the underlying postType logic is unchanged.
  const aspect = previewAspectClass(post.platform, postType)
  // Has the user changed an overlay-affecting field (mode/template/headline) since this post was
  // loaded? If so the previously rendered MP4 no longer represents the current configuration, so
  // the "faithful" preview below falls back to the live CSS approximation instead of misleadingly
  // showing stale burned-in text. This never touches the render pipeline or the stored asset —
  // load() resets the baseline (and picks up any newly rendered asset) on every reload.
  const overlayEdited = isOverlayPreviewStale(overlayBaselineRef.current, { mode: overlayMode, template: overlayTemplate, headline })
  // APPROVE / UNAPPROVE — the human sign-off that moves a post into Rendered/Ready. Rendering
  // deliberately does NOT do this: a successful render says the video was produced, not that
  // anyone checked the pricing, specials, amenities or caption behind it.
  // REPLACE VIDEO — new footage for the SAME property.
  //
  // Writes social_posts.source_storage_path (the post's own override). The property record
  // (pricing, specials, amenities, keywords, notes, market, neighborhood, type) is never touched
  // and never copied, so nothing has to be re-entered. The file lands under the SAME content
  // folder the property already owns, so storage stays organised by property.
  //
  // A published post is refused: its footage is historical. The database enforces that with a
  // trigger and the PATCH route answers 409; this just keeps the control out of reach and says why.
  const replaceVideo = async (file: File) => {
    if (!post.sourceContentId) { setError("This post has no source record."); return }
    setSwapping(true); setError(null); setNotice(null)
    try {
      const { data: auth } = await supabase.auth.getUser()
      const ownerId = auth.user?.id
      if (!ownerId) { setError("Not signed in."); return }
      const ext = (file.name.split(".").pop() || "mp4").toLowerCase().replace(/[^a-z0-9]/g, "") || "mp4"
      // Unique per upload so a replacement never overwrites footage an earlier RENDER was made
      // from — previously published videos must stay byte-for-byte retrievable.
      const path = `${ownerId}/${post.sourceContentId}/takes/${Date.now()}.${ext}`
      const up = await supabase.storage.from("social-media").upload(path, file, { contentType: file.type || "video/mp4", upsert: false })
      if (up.error) { setError(`Upload failed: ${up.error.message}`); return }
      if (await patch({ sourceStoragePath: path }, "New footage attached — re-render to use it.")) await load()
    } finally {
      setSwapping(false)
      if (videoRef.current) videoRef.current.value = ""
    }
  }

  const setApproved = async (approved: boolean) => {
    if (await patch({ approved }, approved ? "Marked ready." : "Moved back to Working.")) await load()
  }

  const rendered = post.renderStatus === "ready" && !!post.renderedPreviewUrl && !overlayEdited
  // ── RENDER-AFFECTING CONTROLS ARE READ-ONLY ON A FINISHED POST ──────────────────────────────
  // Visible, never hidden: how the video was made is exactly what you want to see when deciding
  // whether to reuse it. `locked` only disables. Non-pixel fields (caption, hashtags, cover,
  // schedule, destination, post name) are deliberately NOT gated by this — they change nothing in
  // the MP4, and the PATCH route now agrees (lib/social/renderInvalidation).
  const hasRender = post.hasRender ?? (post.renderStatus === "ready" && !!post.renderedPreviewUrl)
  // The post's surface and the safe area it implies — one resolution, shared by the preview above
  // and the destination writes in togglePlatform.
  const currentDestination = isSocialDestination(post.destination) ? post.destination : destinationFromLegacyPlatform(post.platform)
  const previewSafeAreaId = DESTINATIONS[currentDestination].safeAreaId
  const locked = hasRender && !unlocked
  const previewSrc = rendered ? post.renderedPreviewUrl : post.previewUrl // source for the enlarge modal
  // The chosen template's layout drives the preview (Hero / Center Hook / Center Hook + Detail),
  // shared with the FFmpeg render. 'existing' mode draws no overlay.
  //
  // PLATFORM PARITY: pass post.platform — the SAME field the render route selects and hands to
  // renderReel. The safe box is per platform now, so omitting it here would silently fit the
  // preview to Instagram's 860px while a TikTok render fitted to 764px, reintroducing exactly the
  // preview/burn-in divergence this one-geometry-path architecture exists to prevent.
  //
  // Deliberately NOT `selectedPlatforms`: that selector is UI-only preparation for the eventual
  // multi-platform workflow and does not change post.platform or what gets rendered.
  // PREVIEW GEOMETRY RESOLVES EXACTLY AS THE RENDERER DOES: destination -> safeAreaId.
  //
  // It used to pass post.platform straight in. That agreed with the render only because every post
  // was instagram_reel and both happened to land on Instagram; the two were reading different
  // columns through different functions. A destination id is NOT a safe-area id — safeAreaFor()
  // falls back to Instagram for an unknown key, silently — so resolving it through DESTINATIONS is
  // what keeps the preview honest rather than accidentally right.
  // PRESENTER MODE. `!!presenter.presenterId` is the editor's own "is a presenter attached" state —
  // the same value that decides whether a presenter is sent to the renderer — so the preview moves
  // the lockup at exactly the moment the export would. Selecting or clearing a presenter re-lays the
  // preview immediately, with no save required.
  const overlayLayout = overlayMode === "existing" ? null : computeOverlayLayout(overlayTemplate, headline, overlayDetail, previewSafeAreaId, avatarVisible)

  // Posting mode toggle (Post Once / Recurring) — reused as-is in two positions: above the Repeat
  // settings form, and inline in the compact Posting|Scheduled row. Same handler/state either way.
  const postingToggle = (
    <div className="inline-flex rounded-lg border border-[var(--crm-border)] p-0.5">
      {([["once", "Post Once"], ["repeat", "Recurring"]] as const).map(([val, label]) => (
        <button key={val} type="button" onClick={() => setPostingMode(val)} aria-pressed={postingMode === val}
          className={"text-[12px] font-semibold px-3 py-1 rounded-md transition-colors " + (postingMode === val ? "bg-[var(--crm-text-primary)] text-[var(--crm-panel)]" : "text-[var(--crm-text-secondary)] hover:bg-[var(--crm-card)]")}>
          {label}
        </button>
      ))}
    </div>
  )

  return (
    <div>
      {/* Upper row: navigation + status. The platform selector moved beneath the video player (see
          the "Post to" buttons in the left column). "Move back to Draft" lives here, next to the
          status it acts on — it's post-status management, not one of the editor's three primary
          completion actions (Preview Video / Save Draft / Publish) at the bottom. Same
          backToDraft() handler as before; only its position moved. */}
      <div className="mb-3 flex items-center gap-2.5 flex-wrap">
        <button type="button" className={btn} onClick={() => router.push(back.path)}>{back.label}</button>
        <span className="text-[11.5px] font-semibold px-2.5 py-1 rounded-full bg-[var(--crm-card)] text-[var(--crm-text-secondary)]">{POST_STATUS_LABEL[post.status] ?? post.status}</span>
        {post.status === "scheduled" && <button type="button" className={btn} disabled={busy || publishing} onClick={() => void backToDraft()}>Move back to Draft</button>}
        {/* Create Variation lives here now rather than in the primary action row — it is a
            post-management action, not an editor-completion one, and Preview Video took its slot.
            This is currently the ONLY entry point to the /duplicate route in the app, so it must
            stay reachable; the natural longer-term home is a Library post-card action. */}
        <button type="button" className={`${btn} ml-auto`} disabled={busy || publishing || previewing} onClick={() => void clonePost()}>Create Variation</button>
      </div>

      {/* ── THIS POST IS ALREADY RENDERED ────────────────────────────────────────────────────
          Says what state the post is in and what that means for editing, then offers the one
          action that changes it. The creative controls below stay VISIBLE while locked, so the
          operator can always read how the video was made — only editing them is gated.

          For a PUBLISHED post the lock is not just a convention: its footage is frozen by a
          database trigger, and the PATCH route answers 409. New footage there means a new
          variation on the same property, which is why that path is named here rather than left
          for the operator to discover from an error. */}
      {hasRender && (
        <div className={`mb-3 rounded-xl border px-3 py-2.5 flex items-center gap-3 flex-wrap ${unlocked ? "border-amber-500/40 bg-amber-500/10" : "border-[var(--crm-border)] bg-[var(--crm-card)]"}`}>
          <div className="text-[12px] text-[var(--crm-text-secondary)] min-w-0">
            {unlocked ? (
              <>
                <span className="font-semibold text-[var(--crm-text-primary)]">Re-render required.</span>{" "}
                The creative fields are unlocked. The current video <span className="font-semibold">v{post.renderVersion ?? 1}</span> stays in place until you render a new one.
              </>
            ) : (
              <>
                <span className="font-semibold text-[var(--crm-text-primary)]">
                  Rendered video v{post.renderVersion ?? 1}
                  {post.approvedAt || post.isPublished ? " · Ready" : " · not approved"}.
                </span>{" "}
                {post.approvedAt || post.isPublished
                  ? "Caption, hashtags, cover, schedule and destination are editable. Fields burned into the video are locked."
                  : "A video exists, but the content behind it hasn't been signed off — this post stays in Working until you mark it ready."}
                {post.isPublished ? " This post is published — its footage can't be swapped; use Create Variation for new footage." : ""}
              </>
            )}
          </div>
          <div className="ml-auto shrink-0 flex items-center gap-2">
            {/* MARK READY is the only thing that moves a post into Rendered/Ready. Never inferred
                from a render succeeding — that is what wrongly promoted test renders. */}
            {!unlocked && !post.isPublished && (
              post.approvedAt ? (
                <button type="button" className={btn} disabled={busy} onClick={() => void setApproved(false)}>Move to Working</button>
              ) : (
                // THE GATE IS HERE, not beside the Post buttons. "Mark ready" is the single door a
                // post goes through to become publishable, so blocking it blocks every downstream
                // destination at once — scheduling included, which is the path nobody is watching.
                <button type="button" className={btn} disabled={busy || voiceBlocksPublish}
                  title={voiceBlocksPublish ? "The selected hook or CTA conflicts with this video — a factual detail, or the two clips not fitting without overlapping. Change the audio or clear it before marking this ready." : undefined}
                  onClick={() => void setApproved(true)}>Mark ready</button>
              )
            )}
            {!unlocked && (
              <button type="button" className={btn} onClick={() => setUnlocked(true)}>Edit &amp; re-render</button>
            )}
          </div>
        </div>
      )}

      {/* ── REPLACE VIDEO — new footage, same property ───────────────────────────────────────
          Shown while the creative is editable (an unrendered post, or one unlocked for
          re-render). The property record is reused wholesale: pricing, specials, amenities,
          keywords, notes, market, neighborhood and type are never re-entered and never copied. */}
      {(unlocked || !hasRender) && !post.isPublished && (
        <div className="mb-3 rounded-xl border border-[var(--crm-border)] bg-[var(--crm-card)] px-3 py-2.5 flex items-center gap-3 flex-wrap">
          <div className="text-[12px] text-[var(--crm-text-secondary)] min-w-0">
            <span className="font-semibold text-[var(--crm-text-primary)]">Source video.</span>{" "}
            {post.sourceStoragePath
              ? "This post uses its own footage. The property details below are unchanged and shared."
              : "Using the property's original upload. Swapping it here affects only this post."}
          </div>
          <div className="ml-auto shrink-0 flex items-center gap-2">
            {post.sourceStoragePath && (
              <button type="button" className={btn} disabled={busy || swapping}
                onClick={() => void (async () => { if (await patch({ sourceStoragePath: null }, "Reverted to the property's original video.")) await load() })()}>
                Use original
              </button>
            )}
            <button type="button" className={btn} disabled={busy || swapping} onClick={() => videoRef.current?.click()}>
              {swapping ? "Uploading…" : "Replace video"}
            </button>
          </div>
          <input
            ref={videoRef}
            type="file"
            accept="video/*"
            className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void replaceVideo(f) }}
          />
        </div>
      )}

      {(error || notice) && (
        <div className={`mb-3 rounded-lg border px-4 py-2.5 text-[13px] ${error ? "border-[var(--crm-border)] bg-[var(--crm-panel)] text-[var(--crm-text-secondary)]" : "border-[var(--crm-border)] bg-[var(--crm-card)] text-[var(--crm-text-primary)]"}`}>
          {error || notice}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-[300px_1fr] gap-5">
        {/* Preview column — LEFT (right side is the Beast Companion workspace). */}
        <div>
          <div className={`relative ${aspect} rounded-2xl overflow-hidden border border-[var(--crm-border)] bg-black`}
            data-source-dimensions={sourceDims ? `${sourceDims.w}x${sourceDims.h}` : undefined}
            data-source-seconds={sourceSeconds !== null ? sourceSeconds.toFixed(3) : undefined}>
            {rendered ? (
              // FAITHFUL FINAL PREVIEW — the real rendered derivative (overlay burned in + audio).
              // Only shown when nothing overlay-affecting has changed since load (see
              // overlayEdited) — otherwise this MP4 would misleadingly look current when it isn't.
              // `key` is the fix for a stale player after a re-render. Changing a media element's
              // `src` does NOT make it load the new resource — per the HTML spec the element keeps
              // the media it already loaded until load() is called or the element is replaced. React
              // reconciles same-type/same-position elements by PATCHING the src attribute, so after
              // a v2 -> v3 render the DOM node kept showing v2 even though state, the refetch and
              // the signed URL were all correct. Keying on renderVersion forces a genuine remount,
              // so a v2 element cannot survive once v3 exists.
              //
              // renderVersion, not the URL: the URL is re-signed on every load() and would remount
              // (and reset playback) on each poll, where the version only changes when the artifact
              // actually does.
              <video key={post.renderVersion ?? 0} ref={adoptInline} src={post.renderedPreviewUrl!} controls controlsList="nofullscreen" disablePictureInPicture playsInline preload="metadata"
                onLoadedMetadata={(e) => { const v = e.currentTarget; if (Number.isFinite(v.duration) && v.duration > 0) setSourceSeconds(v.duration) }}
                className="w-full h-full object-cover" />
            ) : post.previewUrl ? (
              <>
                {/* muted / controls / preload are DELIBERATELY unchanged: muted by default with
                    native controls, so audio can be unmuted by hand, and nothing autoplays.
                    onLoadedMetadata hands the badge the dimensions the player already loaded;
                    onLoadedData is what retires the thumbnail — the player has real pixels by then. */}
                <video
                  key={post.previewUrl}
                  ref={adoptInline}
                  src={post.previewUrl}
                  controls
                  controlsList="nofullscreen"
                  disablePictureInPicture
                  muted
                  playsInline
                  preload="metadata"
                  onLoadedMetadata={(e) => {
                    const v = e.currentTarget
                    if (v.videoWidth > 0 && v.videoHeight > 0) setSourceDims({ w: v.videoWidth, h: v.videoHeight })
                    if (Number.isFinite(v.duration) && v.duration > 0) setSourceSeconds(v.duration)
                  }}
                  onLoadedData={() => setVideoReady(true)}
                  className="w-full h-full object-cover"
                />
                {/* THE IMMEDIATE PICTURE. A ~20KB JPEG that is already in storage, shown the moment
                    the editor renders and removed as soon as the player has its first frame. It sits
                    ON TOP of the video and is pointer-events-none, so the native controls underneath
                    stay clickable the whole time — nothing about playback, muting or autoplay
                    changes, the frame simply is not black while the source loads. */}
                {post.thumbUrl && !videoReady && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={post.thumbUrl}
                    alt=""
                    aria-hidden
                    decoding="async"
                    className="pointer-events-none absolute inset-0 w-full h-full object-cover"
                  />
                )}
                {/* Pre-render APPROXIMATION overlay (CSS) — SHARED with the enlarged lightbox so
                    both previews render the exact same overlay. Live: reflects Template/Headline
                    edits immediately; null (renders nothing) in 'Already has text' mode. Also the
                    fallback once overlayEdited is true, even for an already-rendered post. */}
                <PreviewOverlay layout={overlayLayout} />
                {avatarVisible && (
                  <PresenterPreviewBox side={presenter.side} widthPx={presenter.widthPx} />
                )}
                {/* THE RESOLUTION READOUT IS GONE FROM THE PICTURE, not from the editor. It never
                    blocked a render and it is not something a locator acts on, so it was chrome
                    over the footage. sourceDims is still captured from the player and still
                    published on the preview container below as data-source-dimensions, where a
                    diagnostic can read it without a viewer ever seeing it. */}
              </>
            ) : post.previewUrlFailed || post.renderedPreviewUrlFailed ? (
              // THE VIDEO IS THERE — only its signed URL could not be minted. This used to render
              // the same "No preview" as a post with no footage at all, which is a dead end and a
              // lie. The thumbnail (when there is one) stays visible behind the message, so the
              // operator still sees WHICH clip this is rather than a black rectangle.
              <>
                {post.thumbUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={post.thumbUrl} alt="" aria-hidden className="absolute inset-0 w-full h-full object-cover opacity-60" />
                )}
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/40">
                  <p className="text-[12px] text-white/90">Couldn&apos;t load video</p>
                  <button
                    type="button"
                    disabled={retrying}
                    onClick={async () => { setRetrying(true); try { await load() } finally { setRetrying(false) } }}
                    className="rounded-lg border border-white/40 px-3 py-1 text-[12px] font-semibold text-white hover:bg-white/10 disabled:opacity-50"
                  >
                    {retrying ? "Retrying…" : "Retry"}
                  </button>
                </div>
              </>
            ) : (
              <div className="w-full h-full flex items-center justify-center text-[12px] text-[var(--crm-text-muted)]">No preview</div>
            )}
            {/* Enlarge control — opens a 9:16 contain lightbox (replaces native fullscreen, which
                zoomed/cropped the vertical video). Native fullscreen is disabled via controlsList. */}
            {previewSrc && (
              <button
                type="button"
                aria-label="Enlarge video"
                onClick={() => setLightbox(previewSrc)}
                className="absolute top-2 right-2 z-10 rounded-lg bg-black/55 hover:bg-black/75 text-white p-1.5 backdrop-blur-sm transition-colors"
              >
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
                </svg>
              </button>
            )}
            {/* THE VIDEO'S LENGTH, where every video player puts it. EDITOR ONLY — this is a DOM
                element over the preview, nowhere near renderVideo's draw plan, so it cannot reach
                a rendered file, TikTok or Instagram. pointer-events-none so it sits above the
                native controls without taking a click from them. */}
            {sourceSeconds !== null && (
              <div className="pointer-events-none absolute bottom-2 right-2 z-10 rounded-md bg-black/60 px-1.5 py-0.5 text-[11px] font-medium leading-none text-white tabular-nums backdrop-blur-sm">
                {sourceSeconds.toFixed(1)}s
              </div>
            )}
            <SafeAreaOverlay platform={safeArea === "off" ? "instagram" : safeArea} show={safeArea !== "off"} />
          </div>

          {/* ONE LINE OF TIMING, and only when there is audio to time. Hook-only, CTA-only or both;
              absent entirely when neither is selected. The VIDEO's length is deliberately not
              repeated here — it is already in the corner of the picture directly above, and the
              same number twice reads as two different numbers. */}
          {(voiceSeconds.hookSeconds !== null || voiceSeconds.ctaSeconds !== null) && (
            <p className="mt-1.5 text-[10.5px] tabular-nums text-[var(--crm-text-muted)]">
              {[
                voiceSeconds.hookSeconds !== null ? `Hook ${voiceSeconds.hookSeconds.toFixed(1)}s` : null,
                voiceSeconds.ctaSeconds !== null ? `CTA ${voiceSeconds.ctaSeconds.toFixed(1)}s` : null,
              ].filter(Boolean).join(" · ")}
            </p>
          )}

          {/* Safe-area toggle — shows what each app's UI will cover. Presentational: the headline
              fitter reads the same numbers from lib/social/platformSafeArea. */}
          <div className="mt-1.5 flex items-center gap-1">
            <span className="text-[10px] uppercase tracking-wide text-[var(--crm-text-muted)] mr-1">Safe area</span>
            {(["off", "instagram", "tiktok"] as const).map((k) => (
              <button key={k} type="button" onClick={() => setSafeArea(k)}
                className={`text-[10.5px] font-semibold px-2 py-0.5 rounded-full border ${safeArea === k
                  ? "border-[var(--crm-accent,#28a745)] text-[var(--crm-text-primary)] bg-[var(--crm-panel)]"
                  : "border-[var(--crm-border)] text-[var(--crm-text-secondary)] hover:text-[var(--crm-text-primary)]"}`}>
                {k === "off" ? "Off" : k === "instagram" ? "Instagram" : "TikTok"}
              </button>
            ))}
          </div>

          {/* REEL COVER — a compact strip under the preview above. No second player: it reads the
              live currentTime of the one already on screen, which is the rendered derivative
              whenever `rendered` is true — the exact file Instagram receives, and therefore what a
              thumb_offset indexes. */}
          {sourceContentId && (
            <ReelCoverControl
              postId={postId}
              contentId={sourceContentId}
              renderReady={rendered}
              getCurrentMs={() => {
                const v = previewVideoRef.current
                return v && Number.isFinite(v.currentTime) ? Math.round(v.currentTime * 1000) : null
              }}
              offsetMs={post.coverThumbOffsetMs ?? null}
              coverPath={post.coverStoragePath ?? null}
              coverUrl={post.coverPreviewUrl ?? null}
              mayHaveShifted={post.coverMayHaveShifted}
              onSaved={() => void load()}
            />
          )}

          {/* ── POST TO — publishing destinations. Three platform buttons on ONE row (icon + name),
              multi-select by design (a Set) so Instagram + TikTok + YouTube can eventually be selected
              together. Instagram is the connected/publishing platform today; selecting TikTok/YouTube
              is UI-only preparation for the multi-platform workflow / TikTok review demo and makes NO
              external API call, connection, or publish. Instagram Reel publishing behavior + default
              are preserved internally (postType stays 'reel'); the format selector is intentionally
              not shown here. ── */}
          <div className="mt-3">
            <span className={fieldLabel}>Post to</span>
            <div className="mt-1 flex items-stretch gap-1 flex-nowrap">
              {PLATFORM_OPTIONS.map(({ id, label, Icon }) => {
                const on = selectedPlatforms.has(id)
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={on}
                    title={`Post to ${label}`}
                    onClick={() => togglePlatform(id)}
                    className={
                      "flex-1 min-w-0 inline-flex items-center justify-center gap-1 text-[11.5px] font-semibold px-1.5 py-2 rounded-lg border whitespace-nowrap transition-colors " +
                      (on
                        ? "border-[var(--crm-accent)] bg-[var(--crm-accent)] text-white"
                        : "border-[var(--crm-border)] bg-[var(--crm-card)] text-[var(--crm-text-secondary)] hover:border-[var(--crm-text-muted)] hover:text-[var(--crm-text-primary)]")
                    }
                  >
                    <Icon className="shrink-0" size={14} aria-hidden />
                    <span className="truncate">{label}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* TikTok Direct Post (Sandbox MVP) — appears when TikTok is selected in "Post to". Reuses
              the CURRENT rendered video + caption; enabled only when a current render exists. Opens a
              small confirmation (account, caption, Creator-Info-driven privacy/interactions) before
              any post. Does NOT touch Instagram/scheduling/rendering. */}
          {selectedPlatforms.has("tiktok") && (
            <div className="mt-3">
              {/* Always clickable so the click never silently no-ops. The confirmation modal's
                  dry-run authoritatively reports readiness (a post with no current render shows a
                  clear message and NO Post button), so a non-ready post still cannot be posted. */}
              <button
                type="button"
                onClick={() => setTtConfirmOpen(true)}
                className="w-full inline-flex items-center justify-center gap-1.5 text-[12px] font-semibold px-3 py-2 rounded-lg border border-[var(--crm-border)] bg-[var(--crm-card)] text-[var(--crm-text-primary)] hover:border-[var(--crm-text-muted)] transition-colors"
              >
                <SiTiktok size={14} aria-hidden /> Post to TikTok (Sandbox)
              </button>
              <p className="text-[10.5px] text-[var(--crm-text-muted)] mt-1">
                {post.renderStatus === "ready"
                  ? "Direct Post the current render to TikTok. Sandbox posts are private (SELF_ONLY)."
                  // NOT "render first via Schedule/Publish": Publish is DISABLED whenever TikTok is
                  // selected (it is the Instagram scheduler), so that pointed at the one control
                  // the operator cannot use — and TikTok never needs Instagram scheduling anyway.
                  // The confirmation dialog renders the TikTok version itself.
                  : "No TikTok render yet — opening this will render it first. Sandbox posts are private (SELF_ONLY)."}
              </p>
              <TikTokPostConfirm postId={post.id} open={ttConfirmOpen} onClose={() => setTtConfirmOpen(false)} />
            </div>
          )}

          {/* Rendering happens internally as part of Publish/Schedule — no manual Prepare step. */}
        </div>

        {/* Fields column — compact paired rows. Swaps to the Schedule workspace on demand; the
            editor field values live in component state, so they survive the swap (Cancel returns
            with everything intact). */}
        <div className="flex flex-col gap-3">
          {/* REVIEW NOTICE. The price or special behind this post changed after it was scheduled,
              so the burned-in overlay and the caption may now state something untrue.
              INFORMATIONAL ONLY today — publishing is NOT blocked unless the publish-hold flag is
              on. Shown at the top of the field column because the whole point is that the change
              is visible rather than silent. */}
          {needsReview && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5">
              <div className="flex items-start gap-2">
                <span aria-hidden className="mt-px text-amber-400">⚠</span>
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] font-semibold text-amber-200">Needs review — source data changed after scheduling</div>
                  <div className="mt-0.5 text-[11px] leading-snug text-[var(--crm-text-secondary)]">
                    {needsReview.reason ? <span className="font-medium text-amber-200/90">{needsReview.reason}</span> : "The price or special behind this post changed."}
                    {" "}This post will still publish. Re-render to rebuild the overlay from current data, or clear the review if it is still accurate.
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => { void patch({ intent: "clear_review" }, "Review cleared").then(() => setNeedsReview(null)) }}
                    className="mt-2 rounded-md border border-amber-500/50 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/15 disabled:opacity-50"
                  >
                    Clear review
                  </button>
                </div>
              </div>
            </div>
          )}
          {scheduling ? (
            <ScheduleWorkspace
              initialValue={scheduleVal}
              currentPostId={post.id}
              busy={busy}
              onCancel={() => setScheduling(false)}
              onSchedule={(v) => { setScheduleVal(v); void scheduleAt(v) }}
            />
          ) : (
          <>
          {/* Row 1: Property / Building Name | Building Type | Unit Type | Market
              Row 2: Neighborhood / Area | District

              WHY TWO ROWS. Building Type is a fifth field, and the previous single row was already
              carrying four — the finest two geographic layers had been stacked inside the
              Neighborhood cell to avoid a fifth column. Splitting into two rows gives Building Type
              a real column and puts Neighborhood BESIDE District instead of above it, which is also
              how the two read together.

              Both rows use the SAME four-track grid, so their column edges line up: row 2 spans
              Neighborhood across the first two tracks and District across the last two. Neighborhood
              takes the wider pair because its values are the long ones ("East Downtown (EaDo)",
              "Universal City/Converse"). On a phone both collapse to grid-cols-1 and stack.

              TRACK WIDTHS ARE MEASURED, not guessed. At the 880px working width the first attempt
              (1.6fr_1fr_1fr_1fr) clipped the two new selects while Market sat on 60px of slack:
              "Rental Home Community" needed 201px and had 178, "Industrial-Style Penthouse" needed
              211 and had 178, while Market's longest value ("San Antonio") needs only 118. Moving
              that slack to the cells that need it clears all three at 880 and 1440, and cuts the
              shortfall at 768 from -48/-58 to -17/-19. No width overflows the page at any size.

              Property / Building Name still takes the widest track and is still the cell that
              absorbs the squeeze — it holds a text INPUT, which scrolls, rather than a select,
              which simply truncates. */}
          {/* VIDEO TITLE — its own full-width row ABOVE the four-track grid, so the measured
              track widths below are untouched. This is social_content.display_name: what THIS
              video is called in the Content Library, and the one place a unit number or a
              qualifier belongs. It is independent of the matched property, so editing it can
              never move place_id. */}
          <label className="block">
            <span className={fieldLabel}>Video Title</span>
            <input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. The Drakestone Apartments Unit #1905"
              className={`${control} mt-1`}
            />
            <span className="mt-1 block text-[10.5px] leading-snug text-[var(--crm-text-muted)]">
              Unit numbers and labels go here, not in the property name. Editing this title stops it
              updating automatically when the property or market changes.
            </span>
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-[1.4fr_1.2fr_1.25fr_0.75fr] gap-3">
            <label className="block">
              <span className={fieldLabel}>Matched Property</span>
              {/* MATCHED — the canonical property, read-only. Typing here used to clear place_id,
                  so appending "Unit #1905" silently unmatched the video and disabled Building
                  Type. The match now moves only by an explicit Change → reselect, and the unit
                  number goes in Video Title beside it. The street address is shown so it is
                  obvious WHICH building the shared research will be written to. */}
              {placeId ? (
                <div className="mt-1 space-y-1">
                  <div className="flex items-center gap-2">
                    <input
                      value={propertyName}
                      readOnly
                      aria-label="Matched property"
                      title="Matched property — press Change to pick a different one"
                      className={`${control} cursor-default`}
                    />
                    <button
                      type="button"
                      onClick={() => { setPlaceId(""); setAddress(null) }}
                      className="flex-none rounded-lg border border-[var(--crm-border)] px-2.5 py-1.5 text-[12px] font-semibold text-[var(--crm-text-secondary)] transition-colors hover:bg-[var(--crm-card)]"
                    >
                      Change
                    </button>
                  </div>
                  {address && (
                    <div className="text-[11px] leading-snug text-[var(--crm-text-muted)]">{address}</div>
                  )}
                </div>
              ) : (
                /* UNMATCHED — unchanged. Free text still works, so a building Google does not
                   know can still be named by hand, and selecting a suggestion matches it. */
                <PropertySearchField
                  value={propertyName}
                  matched={false}
                  inputClassName={`${control} mt-1`}
                  placeholder="Search existing property or type…"
                  onChange={(v) => { setPropertyName(v); setPlaceId(""); setAddress(null) }}
                  onMatch={(m) => { setPropertyName(m.name); setPlaceId(m.placeId); setMarket((mk) => marketAfterMatch({ current: mk, locked: !!mk, address: m.address })) }}
                  onClearMatch={() => { setPlaceId(""); setAddress(null) }}
                />
              )}
              {/* Property Research TRIGGER — one line, under the "Matched property"
                  indicator PropertySearchField renders. The expanded PANEL is
                  rendered full-width below this whole row (see after the grid):
                  inside this 2fr cell its inner grids overflowed and dragged the
                  page sideways. Shown only when matched — observations need a
                  property to belong to. */}
              {!!placeId && sourceContentId && (
                <button
                  type="button"
                  onClick={() => setResearchOpen((o) => !o)}
                  aria-expanded={researchOpen}
                  className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--crm-text-secondary)] hover:text-[var(--crm-text-primary)]"
                >
                  <span aria-hidden>{researchOpen ? "▾" : "▸"}</span> Property Research
                </button>
              )}
            </label>
            {/* BUILDING TYPE — the PROPERTY's classification. Six values, and blank is a valid
                state: a property whose classification cannot be reliably verified is left empty
                rather than defaulted.

                IT NEVER OVERRIDES UNIT TYPE beside it. A high-rise contains apartments, lofts and
                penthouses; an apartment community can offer townhome-style homes. A video of a
                penthouse inside an "Apartment Community" is correctly a Penthouse.

                SHARED, not per-video: it saves to the property's research row, so it describes
                every video of this building at once. Disabled until the video is matched to a
                property, because there is no research row to write to without a place_id. */}
            <label className="block">
              <span className={fieldLabel}>
                Building Type{" "}
                {/* The failure state is RED, not muted. It previously shared the muted tone with
                    "· shared", so a save that did not happen looked identical to one that did. */}
                <span className={`normal-case ${buildingTypeState === "error" ? "font-semibold text-red-500" : "text-[var(--crm-text-muted)]"}`}>
                  {buildingTypeState === "saving" ? "· saving…"
                    : buildingTypeState === "saved" ? "· saved"
                    : buildingTypeState === "error" ? "· NOT SAVED"
                    : "· shared"}
                </span>
              </span>
              <select
                className={`${control} mt-1`}
                value={buildingType}
                disabled={!placeId || buildingTypeState === "loading" || buildingTypeState === "saving"}
                title={placeId ? "Applies to every video of this property" : "Match this video to a property first"}
                onChange={(e) => { void saveBuildingType(e.target.value) }}
              >
                <option value="">{placeId ? "Not verified" : "Match a property first"}</option>
                {[...BUILDING_TYPES, ...(buildingType && !(BUILDING_TYPES as readonly string[]).includes(buildingType) ? [buildingType] : [])]
                  .map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              {buildingTypeState === "error" && buildingTypeError && (
                <span className="mt-1 block text-[10.5px] font-medium normal-case text-red-500">{buildingTypeError}</span>
              )}
            </label>
            {/* UNIT TYPE — renamed from "Property Type". The LABEL is all that changed: the state,
                the 14-value vocabulary, the propertyType API key and the social_content.property_type
                column are untouched, and it still feeds generated copy exactly as before. The old
                label was what made a Penthouse selection look like a claim about the building. */}
            <label className="block">
              <span className={fieldLabel}>
                Unit Type <span className="normal-case text-[var(--crm-text-muted)]">· this video</span>
              </span>
              <select className={`${control} mt-1`} value={propertyType} onChange={(e) => { const v = e.target.value; setPropertyType(v); syncGenerated(metaOf({ propertyType: v })) }}>
                <option value="">No type</option>
                {PROPERTY_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
            <label className="block">
              <span className={fieldLabel}>Market</span>
              <select className={`${control} mt-1`} value={market} onChange={(e) => { const v = e.target.value; setMarket(v); syncGenerated(metaOf({ market: v })) }}>
                <option value="">No market</option>
                {[...SOCIAL_MARKETS, ...(market && !SOCIAL_MARKETS.includes(market) ? [market] : [])].map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </label>
          </div>

          {/* Row 2 of the identity block — the two finest geographic layers, SIDE BY SIDE.
              They were stacked in one cell while the top row had four columns to fit; with the row
              split they each get a real column, which is how they are read and compared.

              Same four-track grid as row 1 so the column edges align: Neighborhood takes the first
              two tracks (the wider pair — its values are the long ones), District the last two.

              NEITHER IS PASSED TO syncGenerated. Both are internal-only and deliberately absent
              from composePost's SourceMeta, so editing either one cannot invalidate or regenerate a
              caption, headline or overlay. District SUPPLEMENTS the area, never replaces it:
              "Downtown Dallas" stays in Neighborhood while "Arts District" goes in District. */}
          <div className="grid grid-cols-1 sm:grid-cols-[1.4fr_1.2fr_1.25fr_0.75fr] gap-3">
            <label className="block sm:col-span-2 min-w-0">
              <span className={fieldLabel}>
                Neighborhood / Area <span className="normal-case text-[var(--crm-text-muted)]">· internal</span>
              </span>
              <AreaSelect
                market={market}
                value={areaNeighborhood}
                className={`${control} mt-1`}
                onChange={(v) => setAreaNeighborhood(v)}
              />
            </label>
            <label className="block sm:col-span-2 min-w-0">
              <span className={fieldLabel}>
                District <span className="normal-case text-[var(--crm-text-muted)]">· optional</span>
              </span>
              <AreaSelect
                layer="district"
                market={market}
                value={district}
                className={`${control} mt-1`}
                onChange={(v) => setDistrict(v)}
              />
            </label>
          </div>

          {/* Property Research PANEL — full editor width, beneath BOTH identity rows. Its trigger
              still lives in the Property / Building Name cell at the top of row 1; the panel is
              rendered here because inside that 1.6fr cell its inner grids overflowed sideways. */}
          {researchOpen && !!placeId && sourceContentId && (
            <PropertyResearch sourceContentId={sourceContentId} placeId={placeId} />
          )}

          {/* Row 3 — ONE horizontal row: Amenities (widest — chips stay one line) | Special (compact)
              | Starting At (most compact). The layout caps at max-w-[1200px]; at the MacBook Air
              target the fields column is ~880px, so 68% gives Amenities ~598px, fitting the 3 longest
              canonical chips (~563px) on one line. min-w-0 lets the narrow columns hold short values
              without forcing the amenities chips to wrap. */}
          <div className="grid grid-cols-1 sm:grid-cols-[68fr_19fr_13fr] gap-3">
            <div className="block min-w-0">
              <span className={fieldLabel}>Amenities / Features <span className="normal-case text-[var(--crm-text-muted)]">· choose up to 3</span></span>
              <AmenitySelect
                value={parseAmenities(amenities)}
                onChange={(next) => { const s = serializeAmenities(next); setAmenities(s); syncGenerated(metaOf({ amenities: s || null })) }}
              />
            </div>
            <div className="block min-w-0">
              <span className={fieldLabel}>Special</span>
              <SpecialSelect
                value={socialSpecial}
                fallbackHint={specialDisplay(special) || undefined}
                onChange={(v) => { setSocialSpecial(v); syncGenerated(metaOf({ socialSpecial: v || null })) }}
              />
            </div>
            {/* Starting At — the user enters ONLY the lowest monthly rent (no $, "Starting at", or
                /mo). The renderer/caption add "Starting at $…/mo". Stored in the same budget_range
                column (no migration). Entering a value derives the overlay subheadline live. */}
            <label className="block min-w-0">
              <span className={fieldLabel}>Starting At</span>
              <div className="relative mt-1">
                <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[13px] text-[var(--crm-text-muted)]">$</span>
                <input
                  inputMode="numeric"
                  className="w-full text-[13px] rounded-lg border border-[var(--crm-border)] bg-[var(--crm-card)] text-[var(--crm-text-primary)] py-1.5 pl-6 pr-11"
                  value={priceRange}
                  onChange={(e) => { const v = e.target.value; setPriceRange(v); syncGenerated(metaOf({ budgetRange: v || null })) }}
                  placeholder="1495"
                />
                <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[13px] text-[var(--crm-text-muted)]">/mo</span>
              </div>
              {/* What the number MEANS. Per-source (it describes the footage), so it
                  rides the same source PATCH as the price itself. Existing content
                  has no stored value and reads as "Starting at" — unchanged. */}
              <select
                className="mt-1.5 w-full text-[12px] rounded-lg border border-[var(--crm-border)] bg-[var(--crm-card)] text-[var(--crm-text-secondary)] py-1 px-2 cursor-pointer"
                value={priceMode}
                onChange={(e) => {
                  const v = narrowPriceLabelMode(e.target.value)
                  setPriceMode(v)
                  syncGenerated(metaOf({ priceLabelMode: v }))
                }}
                aria-label="Price label"
              >
                {PRICE_LABEL_MODES.map((m) => (
                  <option key={m} value={m}>{m === "exact_unit" ? "Exact unit shown" : "Starting at"}</option>
                ))}
              </select>
            </label>
          </div>

          {/* Text Overlay — the mode toggle now shares ONE row with Overlay Template/Headline on
              desktop (was its own full-width row above them), each with its label above its control.
              'Generate' shows the Template controls + generated preview/render; 'Already has text'
              hides them and leaves the uploaded video (with its own burned-in text) untouched.
              Overlay Detail's on-screen preview field is gone (it was a pure DERIVED read-only
              display — see overlayDetail below, computed from the template + metadata, never
              user-edited); generation/preview/persistence all still use it exactly as before, this
              only removes its redundant on-screen echo to shorten the editor. */}
          {overlayMode === "generate" ? (
            /* COMPACT one-row overlay controls on desktop: Text Overlay mode | Overlay Template |
               Overlay Headline. Proportions sized to actual content, not equal thirds: the toggle
               only ever shows "Generate"/"Already has text" — needs 25% so "Already has text"
               doesn't wrap; Overlay Template's longest option ("7. Your Apartment Standards") needs
               real room (34%, unchanged); Overlay Headline text is intentionally short (per
               product), so it gives up the 5% the toggle needed — still the widest since it's the
               one free-text field, just less dominant. Wraps to 2 rows on tablet (sm) and stacks on
               mobile — same fields/handlers/values as before, just regrouped/rebalanced. */
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[25fr_34fr_41fr] gap-3">
              <div className="block min-w-0">
                <span className={fieldLabel}>Text Overlay</span>
                <div className="mt-1 inline-flex rounded-lg border border-[var(--crm-border)] p-0.5">
                  {([["generate", "Generate"], ["existing", "Already has text"]] as const).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setOverlayMode(val)}
                      aria-pressed={overlayMode === val}
                      disabled={locked}
                      title={locked ? LOCK_HINT : undefined}
                      className={"text-[12px] font-semibold px-2.5 py-1 rounded-md transition-colors disabled:opacity-45 disabled:cursor-not-allowed " + (overlayMode === val ? "bg-[var(--crm-text-primary)] text-[var(--crm-panel)]" : "text-[var(--crm-text-secondary)] hover:bg-[var(--crm-card)]")}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <label className="block min-w-0">
                <span className={fieldLabel}>Overlay Template</span>
                <select className={`${control} mt-1 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed`} value={overlayTemplate} disabled={locked} title={locked ? LOCK_HINT : undefined} onChange={(e) => changeTemplate(e.target.value as OverlayTemplate)}>
                  {/* DISPLAY order, not registry order — see OVERLAY_TEMPLATE_ORDER. The registry never
                      reorders, so saved drafts keep their template; this list decides what the
                      operator sees and in what sequence. */}
                  {OVERLAY_TEMPLATE_ORDER.map((t, i) => <option key={t} value={t}>{i + 1}. {OVERLAY_TEMPLATE_LABEL[t]}</option>)}
                </select>
              </label>
              <label className="block min-w-0">
                <span className={fieldLabel}>Overlay Headline</span>
                <input className={`${control} mt-1 disabled:opacity-45 disabled:cursor-not-allowed`} value={headline} disabled={locked} title={locked ? LOCK_HINT : undefined} onChange={(e) => { setHeadline(e.target.value); setHeadlineDirty(true) }} placeholder="Burned into the video" />
              </label>
            </div>
          ) : (
            // 'Already has text' — just the mode toggle. No informational bar; the toggle label
            // itself ("Already has text") is self-explanatory. Behavior unchanged: overlayLayout
            // is null in this mode, so no overlay is generated or drawn anywhere.
            <div className="block min-w-0 max-w-[280px]">
              <span className={fieldLabel}>Text Overlay</span>
              <div className="mt-1 inline-flex rounded-lg border border-[var(--crm-border)] p-0.5">
                {([["generate", "Generate"], ["existing", "Already has text"]] as const).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setOverlayMode(val)}
                    aria-pressed={overlayMode === val}
                    className={"text-[12px] font-semibold px-2.5 py-1 rounded-md transition-colors " + (overlayMode === val ? "bg-[var(--crm-text-primary)] text-[var(--crm-panel)]" : "text-[var(--crm-text-secondary)] hover:bg-[var(--crm-card)]")}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Row 4: Caption (left) | Hashtags → Audio → Schedule → actions (right). Caption gets a
              taller DEFAULT so its bottom lands near the bottom of the right-column stack / preview
              — set via rows (initial height), NOT a large min-height, so it stays resizable DOWN to
              the 76px floor. resize-y keeps resizing vertical only (never breaks the column width). */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block">
              {/* Wrap the label in the SAME flex header row as Hashtags (right column) so the two
                  labels share identical vertical placement — the Caption label was a bare span and
                  sat a hair lower/higher than the Hashtags label inside its flex row. */}
              <div className="flex items-center justify-between">
                <span className={fieldLabel}>Instagram Caption</span>
                {/* The caption's own Regenerate, mirroring "Suggest from market" on the hashtag
                    field opposite. Opening a draft no longer rewrites the caption, so this is how
                    copy that has drifted from the metadata gets refreshed — by asking for it. */}
                <button
                  type="button"
                  className="text-[11px] font-semibold text-[var(--crm-text-secondary)] hover:text-[var(--crm-text-primary)]"
                  onClick={regenerateCaption}
                >
                  Regenerate
                </button>
              </div>
              <textarea className={`${control} mt-1 min-h-[76px] resize-y`} rows={14} value={caption} onChange={(e) => { setCaption(e.target.value); setCaptionDirty(true) }} placeholder="Public caption" />
            </label>
            <div className="block">
              <div className="flex items-center justify-between">
                <span className={fieldLabel}>Hashtags <span className={"normal-case " + (hashtags.length > hashtagLimit ? "text-amber-600 dark:text-amber-400" : "text-[var(--crm-text-muted)]")}>{hashtags.length > hashtagLimit ? `(${hashtags.length} · max ${hashtagLimit})` : `(${hashtags.length}/${hashtagLimit})`}</span></span>
                <button type="button" className="text-[11px] font-semibold text-[var(--crm-text-secondary)] hover:text-[var(--crm-text-primary)]" onClick={suggestTags}>Suggest from market</button>
              </div>
              <div className="mt-1 flex flex-wrap gap-1.5 rounded-lg border border-[var(--crm-border)] bg-[var(--crm-card)] p-2 min-h-[76px] content-start">
                {hashtags.map((t, i) => (
                  <span key={`${t}-${i}`} className="inline-flex items-center gap-1 h-fit text-[12px] font-semibold px-2 py-0.5 rounded-full bg-[var(--crm-panel)] border border-[var(--crm-border)] text-[var(--crm-text-primary)]">
                    {t}
                    <button type="button" aria-label={`Remove ${t}`} className="text-[var(--crm-text-muted)] hover:text-[var(--crm-text-primary)]" onClick={() => removeTag(i)}>×</button>
                  </span>
                ))}
                {hashtags.length < hashtagLimit && (
                  <input
                    className="flex-1 min-w-[110px] bg-transparent text-[12.5px] text-[var(--crm-text-primary)] outline-none"
                    value={tagInput}
                    onChange={(e) => setTagInput(e.target.value)}
                    onKeyDown={(e) => { if ((e.key === "Enter" || e.key === ",") && tagInput.trim()) { e.preventDefault(); addTag(tagInput) } }}
                    onBlur={() => tagInput.trim() && addTag(tagInput)}
                    placeholder="Add hashtag…"
                  />
                )}
              </div>
              <span className="text-[10.5px] text-[var(--crm-text-muted)]">{hashtags.length > hashtagLimit ? `Over the ${hashtagLimit}-tag limit for the selected platforms — remove ${hashtags.length - hashtagLimit} before publishing.` : hashtags.length === hashtagLimit ? `${hashtagLimit}-tag limit for the selected platforms reached — remove one to add another.` : "Added to the caption when published (kept separate here)."}</span>

              {/* MUSIC | HOOK | CTA — three plain fields on one row.
                  Music is the narrow one because it only ever reads "Original Audio" or "No Music";
                  Hook and CTA split what is left. The numbers are measured, not guessed: this
                  column is 395px wide on a 1200px screen and 433px on a wide one, so 120 + 8 +
                  124 + 8 + 124 = 384 keeps all three on one line in both, and the two voice
                  fields then grow to fill whatever is actually there. A 12px gap or a roomier
                  basis pushes CTA onto a second row at 1200px, which is an ordinary laptop.
                  flex-wrap rather than a fixed grid, so on a genuinely narrow column the fields
                  drop to the next line at their own basis instead of being squeezed unreadable.
                  Both voice fields are the SAME component in `slot` mode — one section each, and
                  every recommendation, preview, upload and delete-confirm unchanged. */}
              <div className="mt-3 flex flex-wrap items-start gap-x-2 gap-y-3">
                <label className="block basis-[120px] grow-0 shrink-0">
                  <span className={fieldLabel}>Music</span>
                  <select
                    aria-label="Music"
                    value={audioChoice}
                    onChange={(e) => e.target.value !== "lb_track" && setAudioChoice(e.target.value)}
                    disabled={locked}
                    title={locked ? LOCK_HINT : undefined}
                    className={`${control} mt-1 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed`}
                  >
                    {AUDIO_OPTIONS.map((a) => (
                      <option key={a.key} value={a.key} disabled={a.disabled}>{a.label}{a.note ? ` — ${a.note}` : ""}</option>
                    ))}
                  </select>
                </label>
                <div className="block basis-[124px] grow min-w-0">
                  <span className={fieldLabel}>Hook <span className="normal-case">· start</span></span>
                  <div className={`mt-1 ${locked ? "opacity-45 pointer-events-none" : ""}`} title={locked ? LOCK_HINT : undefined} aria-disabled={locked || undefined}>
                    <VoiceClipsControl
                      slot="hook"
                      triggerClassName={control}
                      postId={postId}
                      onBlocksPublishChange={setHookBlocks}
                      onSelectionDurationsChange={setVoiceSeconds}
                      hookId={voiceHookId}
                      ctaId={voiceCtaId}
                      onChange={({ hookId, ctaId }) => { setVoiceHookId(hookId); setVoiceCtaId(ctaId) }}
                    />
                  </div>
                </div>
                <div className="block basis-[124px] grow min-w-0">
                  <span className={fieldLabel}>CTA <span className="normal-case">· end</span></span>
                  <div className={`mt-1 ${locked ? "opacity-45 pointer-events-none" : ""}`} title={locked ? LOCK_HINT : undefined} aria-disabled={locked || undefined}>
                    <VoiceClipsControl
                      slot="cta"
                      triggerClassName={control}
                      postId={postId}
                      onBlocksPublishChange={setCtaBlocks}
                      onSelectionDurationsChange={setVoiceSeconds}
                      hookId={voiceHookId}
                      ctaId={voiceCtaId}
                      onChange={({ hookId, ctaId }) => { setVoiceHookId(hookId); setVoiceCtaId(ctaId) }}
                    />
                  </div>
                </div>
              </div>

              {/* ONE WARNING FOR THE PAIR, under the row rather than inside either dropdown — it is
                  not a fact about the hook or about the CTA, it is a fact about the two together,
                  and saying it twice would read as two problems. */}
              {voiceOverlap && (
                <p className="mt-2 rounded-md border border-red-500/40 bg-red-500/10 px-2 py-1.5 text-[11px] leading-snug text-red-600 dark:text-red-400">
                  <span className="font-semibold">Hook and CTA don&rsquo;t fit — publishing is blocked.</span>{" "}
                  {voiceOverlap.hook.toFixed(1)}s + {voiceOverlap.cta.toFixed(1)}s is longer than this {voiceOverlap.video.toFixed(1)}s
                  video, so they would play over each other. Choose a shorter clip or longer footage — nothing is trimmed to make them fit.
                </p>
              )}

              {/* AI PRESENTER — below the audio row, collapsed to one switch until enabled, with the
                  same lock treatment as every other render-affecting control on a published post. */}
              <div className={`mt-3 ${locked ? "opacity-45 pointer-events-none" : ""}`}>
                <AiPresenterControl
                  value={presenter}
                  onChange={setPresenter}
                  disabled={locked}
                  disabledHint={locked ? LOCK_HINT : undefined}
                  controlClassName={control}
                  // THE SELECTED CTA, not the Narration pick: the CTA presenter window is synced to
                  // the recording that actually plays at the end of the video.
                  voiceCtaId={voiceCtaId}
                  // THE SELECTED HOOK. When one is set it is what plays at the start, so it is what
                  // the intro avatar must be lip-synced to — the Narration dropdown only fills in
                  // when no Hook is chosen.
                  voiceHookId={voiceHookId}
                  propertyType={propertyType}
                  // A stable setState, so the report cannot re-fire the effect each render.
                  onAvatarVisible={setAvatarVisible}
                />
              </div>

              {/* Posting — Post Once (manual date/time) or Repeat (recurring), exposed INLINE (no need
                  to open the calendar first). Repeat reuses the existing recurrence backend. The
                  common case (Post Once, not mid-edit) compacts Posting + Scheduled into one desktop
                  row instead of a stacked toggle + a large standalone Scheduled card — same data
                  (fmtSchedule(scheduleVal)), just laid out side by side with the label above each
                  control; the "Social Beast selected the next open slot." sentence is dropped as
                  redundant. The Recurring summary card and the Repeat settings form are unchanged. */}
              <div className="block mt-3">
                {rule && !editingRule ? (
                  /* ── Active / Paused: collapsed summary (no toggle, no verbose copy) ── */
                  <>
                    <span className={`${fieldLabel} block mb-2`}>Posting</span>
                    <div className="rounded-lg border border-[var(--crm-border)] bg-[var(--crm-card)] p-3 flex flex-col gap-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] uppercase tracking-wide font-semibold text-[var(--crm-text-secondary)]">{rule.state === "paused" ? "Recurring Paused" : "Recurring"}</span>
                        <div className="relative">
                          <button type="button" aria-label="More Repeat options" className="text-[15px] leading-none text-[var(--crm-text-muted)] hover:text-[var(--crm-text-primary)] px-1.5" onClick={() => setRuleMenuOpen((o) => !o)}>⋯</button>
                          {ruleMenuOpen && (
                            <div className="absolute right-0 mt-1 z-20 rounded-lg border border-[var(--crm-border)] bg-[var(--crm-panel)] shadow-lg py-1 min-w-[130px]">
                              <button type="button" className="block w-full text-left text-[12.5px] px-3 py-1.5 text-red-600 dark:text-red-400 hover:bg-[var(--crm-card)]" disabled={busy} onClick={() => void setRuleState("stopped")}>Stop Recurring</button>
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="text-[13px] text-[var(--crm-text-primary)]">Every {rule.intervalDays} days · {PLACEMENT_SUMMARY[rule.placementPref] ?? PLACEMENT_SUMMARY.any}</div>
                      {ruleNextAt && <div className="text-[11.5px] text-[var(--crm-text-muted)]">Next post: {fmtDateShort(ruleNextAt)}</div>}
                      <div className="mt-1 flex items-center gap-2">
                        <button type="button" className={btn} disabled={busy} onClick={openEditRepeat}>Edit</button>
                        {rule.state === "paused"
                          ? <button type="button" className={btn} disabled={busy} onClick={() => void setRuleState("active")}>Resume</button>
                          : <button type="button" className={btn} disabled={busy} onClick={() => void setRuleState("paused")}>Pause</button>}
                      </div>
                    </div>
                  </>
                ) : editingRule || postingMode === "repeat" ? (
                  <>
                    <span className={`${fieldLabel} block mb-2`}>Posting</span>
                    {!editingRule && postingToggle}
                    {/* Recurring settings — ONE compact horizontal row on desktop (Repeat Post |
                        Duration | Posting time), stacking only on narrow screens. NO activation
                        button — the green Publish (below) activates recurrence. */}
                    <div className="mt-2 flex flex-col gap-2">
                      {/* Three settings on ONE desktop row (stacks on narrow screens). Explicit
                          proportional widths 30/29/41 — Posting time is the WIDEST (41%) so its
                          longest value "Social Beast chooses" shows in full (verified at the
                          1200px-capped desktop layout: ~132px text room vs ~120px text); Duration
                          (29%) is narrower than Repeat Post but still fits "Until stopped". NOT
                          max-content — that sized selects to their widest OPTION and starved
                          Posting time in production. */}
                      <div className="grid grid-cols-1 sm:grid-cols-[30fr_29fr_41fr] gap-2.5">
                        <label className="block min-w-0">
                          <span className="text-[11px] text-[var(--crm-text-muted)]">Repeat Post</span>
                          {/* The existing interval options are untouched; "Twice Daily" is an extra
                              entry that switches cadence rather than changing what the day values mean. */}
                          <select className={`${controlCompact} mt-1 cursor-pointer`}
                            value={cadence === "daily_times" ? "twice-daily" : String(repeatEvery)}
                            onChange={(e) => {
                              const v = e.target.value
                              if (v === "twice-daily") setCadence("daily_times")
                              else { setCadence("interval"); setRepeatEvery(Number(v)) }
                            }}>
                            <option value="twice-daily">Twice Daily</option>
                            <option value="14">Every 14 days</option><option value="30">Every 30 days</option><option value="60">Every 60 days</option>
                          </select>
                        </label>
                        {cadence === "daily_times" && (
                          <>
                            <label className="block min-w-0">
                              <span className="text-[11px] text-[var(--crm-text-muted)]">First post</span>
                              <select className={`${controlCompact} mt-1 cursor-pointer`} value={firstTimeMin} onChange={(e) => setFirstTimeMin(Number(e.target.value))}>
                                {TIME_CHOICES.map((t) => <option key={t.min} value={t.min}>{t.label}</option>)}
                              </select>
                            </label>
                            <label className="block min-w-0">
                              <span className="text-[11px] text-[var(--crm-text-muted)]">Second post</span>
                              <select className={`${controlCompact} mt-1 cursor-pointer`} value={secondTimeMin} onChange={(e) => setSecondTimeMin(Number(e.target.value))}>
                                {TIME_CHOICES.map((t) => <option key={t.min} value={t.min}>{t.label}</option>)}
                              </select>
                            </label>
                          </>
                        )}
                        <label className="block min-w-0">
                          <span className="text-[11px] text-[var(--crm-text-muted)]">Duration</span>
                          <select className={`${controlCompact} mt-1 cursor-pointer`}
                            value={durationMode === "days" ? `d${durationDays}` : durationMode === "date" ? "date" : "until"}
                            onChange={(e) => { const v = e.target.value; if (v === "date") setDurationMode("date"); else if (v === "until") setDurationMode("until_stopped"); else { setDurationMode("days"); setDurationDays(Number(v.slice(1))) } }}>
                            <option value="d30">30 days</option><option value="d60">60 days</option><option value="d90">90 days</option><option value="date">Custom date</option><option value="until">Until stopped</option>
                          </select>
                        </label>
                        <label className="block min-w-0">
                          <span className="text-[11px] text-[var(--crm-text-muted)]">Posting time</span>
                          <select className={`${controlCompact} mt-1 cursor-pointer`} value={placement} onChange={(e) => setPlacement(e.target.value as "any" | "morning" | "midday" | "evening")}>
                            <option value="any">Social Beast chooses</option><option value="morning">Morning</option><option value="midday">Afternoon</option><option value="evening">Evening</option>
                          </select>
                        </label>
                      </div>
                      {durationMode === "date" && <input type="date" className={`${control} sm:max-w-[220px]`} value={repeatEndDate} onChange={(e) => setRepeatEndDate(e.target.value)} />}
                      <span className="text-[10.5px] text-[var(--crm-text-muted)]">Social Beast chooses the next open Morning, Afternoon, or Evening slot.</span>
                      {editingRule && (
                        <div className="flex items-center gap-2">
                          <button type="button" className={actionLight} disabled={busy || (durationMode === "date" && !repeatEndDate)} onClick={() => void saveRuleEdit()}>{busy ? "Saving…" : "Save Changes"}</button>
                          <button type="button" className={btn} disabled={busy} onClick={() => setEditingRule(false)}>Cancel</button>
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  /* Post Once, not mid-edit: Posting (toggle) | Scheduled — one compact desktop row,
                     each label above its control, stacking on mobile. */
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <span className={fieldLabel}>Posting</span>
                      <div className="mt-1">{postingToggle}</div>
                    </div>
                    <div>
                      <span className={fieldLabel}>Scheduled</span>
                      {scheduleVal ? (
                        // Read-only; any later override happens from the Calendar/Queue, not here.
                        <div className="mt-1 text-[13px] text-[var(--crm-text-primary)]">{fmtSchedule(scheduleVal)}</div>
                      ) : (
                        // Not yet placed. Publish hands it to Social Beast, which picks the next open
                        // slot — no date/time picker here.
                        <div className="mt-1 text-[10.5px] text-[var(--crm-text-muted)]">Social Beast will add this to the next open posting slot.</div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Action row: exactly the three primary editor-completion actions — Preview Video +
                  Save Draft (secondary, equal weight), Publish (primary green — hands the post to
                  Social Beast for automatic placement; NO Instagram publish). "Move back to Draft" is
                  post-status management, not a completion action — it now lives next to the status
                  pill at the top of the editor (same backToDraft() handler). */}
              <div className="mt-3 flex items-center justify-end gap-2 flex-wrap">
                {/* Preview Video replaces Create Variation in the primary row: hearing the real
                    render (overlays + music choice + Hook + CTA + ducking) is the action a locator
                    needs before publishing. It renders through the SAME route Publish uses and
                    publishes/schedules nothing. Variation moved to a secondary link above. */}
                <button type="button" className={actionSecondary} disabled={busy || publishing || previewing} onClick={() => void previewVideo()}>{previewing ? "Rendering…" : "Preview Video"}</button>
                <button type="button" className={actionSecondary} disabled={busy || publishing || previewing} onClick={() => void saveDraft()}>{busy ? "Saving…" : "Save Draft"}</button>
                <button type="button" className={actionGreen} disabled={busy || publishing || publishingNow || previewing || selectedPlatforms.has("tiktok")} onClick={() => void publish()}>{publishing ? "Publishing…" : "Publish"}</button>
                {/* PUBLISH NOW — shown only when the post can actually be published this second:
                    approved, a current render, a destination, Instagram, and a status the route will
                    claim ('ready' or 'scheduled'). Hiding it otherwise is deliberate — a control that
                    is present but always fails teaches an operator to distrust the screen. The route
                    re-checks every one of these server-side; this only decides visibility. */}
                {canPublishNow && (
                  <button type="button" className={actionGreen} disabled={busy || publishing || publishingNow || previewing} onClick={() => void publishNow()}>{publishingNow ? "Publishing to Instagram…" : "Publish Now"}</button>
                )}
                {/* A post already in flight shows what is happening instead of a bare status pill
                    and no control. The work is the resume effect above; this is only its label, so
                    there is nothing to click and nothing that could start a second publish. */}
                {post.status === "publishing" && (
                  <span className="text-[12.5px] font-semibold px-3.5 py-2 text-[var(--crm-text-secondary)]">Finishing publication…</span>
                )}
              </div>
              {/* Publish/autoschedule is the Instagram scheduler; there is no TikTok scheduler yet.
                  When TikTok is selected, Publish is disabled to prevent an accidental Instagram
                  schedule — TikTok's action is "Post to TikTok (Sandbox)". */}
              {selectedPlatforms.has("tiktok") && (
                <p className="mt-1.5 text-right text-[10.5px] text-[var(--crm-text-muted)]">Publish schedules Instagram only. TikTok is selected — post it with “Post to TikTok (Sandbox),” or deselect TikTok to schedule Instagram.</p>
              )}
            </div>
          </div>
          </>
          )}
        </div>
      </div>

      {/* Enlarged 9:16 video preview — the SHARED lightbox (also used by History thumbnails). The
          pre-render text approximation (PreviewOverlay) is layered only when the burned-in rendered
          derivative isn't the source; the render already has its text baked in. */}
      {lightbox && (
        <VideoLightbox
          src={lightbox}
          onClose={() => setLightbox(null)}
          overlay={!rendered ? <PreviewOverlay layout={overlayLayout} /> : undefined}
          // THE ENLARGED PLAYER TAKES OVER while it is open, and hands back on close. Pausing the
          // small one first is what stops the two playing at once: the lightbox autoplays, and a
          // still-running inline player would put a second copy of the bed under the same clips.
          onVideo={(el) => {
            if (el) { inlineVideo.current?.pause(); setPlayer(el) }
            else setPlayer(inlineVideo.current)
          }}
        />
      )}
    </div>
  )
}
