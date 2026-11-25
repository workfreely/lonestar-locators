// THE SQL TRIGGER AND companionRowFrom MUST AGREE ON WHAT A COMPANION STORY IS.
//
// WHY THIS DUPLICATION EXISTS AT ALL. A companion Story is created in two places on purpose:
//
//   · ensureStoryCompanion / companionRowFrom (TypeScript), called by the admin PATCH route, so
//     the route can report back what happened and the editor can show it
//   · social_posts_ensure_story_companion (SQL trigger, 20261125000001), so that an approval
//     written by ANY other route — a script, the autopilot, a hand-written UPDATE — produces the
//     companion too. Only the database sees every writer.
//
// Keeping both means the column list is written twice, and a column added to one side and not the
// other is a silent divergence: the Story created by a script would differ from the Story created
// by the editor, and nothing would say so. This test is the thing that says so.
//
// WHAT IT CANNOT CHECK. That the VALUES mean the same thing — only that the same columns are set,
// and that the handful whose literal value is the whole point (destination, status, the three
// nulls that keep the row inert) are right on the SQL side. Behaviour is checked against a real
// Postgres by the migration's own self-test block.
//
// Run: npx tsx scripts/social/storyCompanionTrigger.test.ts
import { readFileSync, readdirSync } from "node:fs"
import { companionRowFrom } from "../../lib/social/storyCompanion"

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = "") => {
  if (c) { pass++; console.log(`  ✓ ${l}`) } else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ""}`) }
}

const DIR = "supabase/migrations"
const FN = "social_posts_ensure_story_companion"

// The newest migration that defines the function — the same rule sqlAmbiguity.test.ts uses, so a
// superseded definition in an older file is history and is not judged.
const file = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort().reverse()
  .find((f) => readFileSync(`${DIR}/${f}`, "utf8").includes(`function public.${FN}(`))
ok("a migration defines the trigger function", !!file)
if (!file) { console.log(`\n${pass} passed, ${fail} failed`); process.exit(1) }
const sql = readFileSync(`${DIR}/${file}`, "utf8")
console.log(`\n${FN} — ${file}\n`)

// ── THE COLUMN LISTS ──────────────────────────────────────────────────────────────────────────
const ins = sql.match(/insert\s+into\s+public\.social_posts\s*\(([\s\S]*?)\)\s*values/i)
ok("the function inserts into social_posts", !!ins)
const sqlCols = new Set((ins?.[1] ?? "").split(",").map((c) => c.replace(/--.*$/gm, "").trim()).filter(Boolean))

// Every field companionRowFrom sets, from a reel row with nothing left undefined — an optional
// field left out here would look like a column the TS side does not set.
const tsCols = new Set(Object.keys(companionRowFrom({
  owner_user_id: "o", source_content_id: "s", platform: "instagram", destination: "instagram_reel",
  post_type: "reel", post_name: "n", rendered_storage_path: "r.mp4", render_id: "ri",
  render_status: "ready", render_version: 2, source_storage_path: "src.mp4",
  presenter_id: "p", presenter_intro_seconds: 3, presenter_side: "left", presenter_width_px: 420,
  presenter_clip_storage_path: "pc.mp4", presenter_audio_storage_path: "pa.m4a",
} as never, "reel-id")))

const onlyTs = [...tsCols].filter((c) => !sqlCols.has(c))
const onlySql = [...sqlCols].filter((c) => !tsCols.has(c))
ok("the SQL sets every column companionRowFrom sets", onlyTs.length === 0, `missing in SQL: ${onlyTs.join(", ")}`)
ok("the SQL sets no column companionRowFrom does not", onlySql.length === 0, `extra in SQL: ${onlySql.join(", ")}`)
ok(`both sides set the same ${tsCols.size} columns`, tsCols.size === sqlCols.size, `ts ${tsCols.size} vs sql ${sqlCols.size}`)

// ── THE VALUES THAT ARE THE WHOLE POINT ───────────────────────────────────────────────────────
const vals = sql.match(/insert\s+into\s+public\.social_posts\s*\([\s\S]*?\)\s*values\s*\(([\s\S]*?)\)\s*(?:--[^\n]*\n\s*)*on\s+conflict/i)?.[1] ?? ""
const bare = vals.replace(/--[^\n]*/g, " ")
ok("the companion's destination is instagram_story", /'instagram_story'/.test(bare))
ok("the companion is created as a draft", /'draft'/.test(bare))
ok("the companion reuses the Reel's artifact", /new\.rendered_storage_path/.test(bare))
ok("the companion carries the Reel's render_version", /new\.render_version/.test(bare))
ok("the companion links back through follows_post_id", /new\.id/.test(bare))
// Inert on arrival: a slot, a connection or an approval here would mean the trigger publishes.
ok("the companion gets no slot, no connection and no approval", (bare.match(/\bnull\b/gi) ?? []).length >= 3,
  `found ${(bare.match(/\bnull\b/gi) ?? []).length} nulls, expected at least 3`)
ok("the insert is guarded by the one-story-per-reel index", /on\s+conflict[\s\S]*?do\s+nothing/i.test(sql))

// ── THE GUARDS ────────────────────────────────────────────────────────────────────────────────
ok("a Story never spawns its own companion", /new\.follows_post_id\s+is\s+not\s+null/.test(sql))
ok("only instagram_reel qualifies", /coalesce\(new\.destination,\s*'instagram_reel'\)\s*<>\s*'instagram_reel'/.test(sql))
ok("an unapproved Reel is skipped", /new\.approved_at\s+is\s+null/.test(sql))
ok("a Reel with no finished artifact is skipped", /new\.render_status\s+is\s+distinct\s+from\s+'ready'/.test(sql))
ok("an already-published Reel is left alone", /new\.published_at\s+is\s+not\s+null/.test(sql))

// ── THE TRIGGER ITSELF ────────────────────────────────────────────────────────────────────────
const trg = sql.match(new RegExp(`create\\s+trigger\\s+${FN}([\\s\\S]*?);`, "i"))?.[1] ?? ""
ok("it fires AFTER, so follows_post_id can reference the Reel", /\bafter\b/i.test(trg))
ok("it fires on insert as well as update", /insert/i.test(trg) && /update/i.test(trg))
// The narrow column list is what keeps this off every ordinary write to the table.
for (const c of ["approved_at", "render_status", "rendered_storage_path"]) {
  ok(`it watches ${c}`, new RegExp(`update\\s+of[^\\n]*\\b${c}\\b`, "is").test(trg))
}
ok("it does not watch caption or status", !/\bcaption\b/i.test(trg) && !/\bof[^\n]*\bstatus\b/i.test(trg))
ok("it is a row trigger", /for\s+each\s+row/i.test(trg))

// ── IT MUST NOT PUBLISH ───────────────────────────────────────────────────────────────────────
// The 45-minute delay lives in releaseStoryForReel. A trigger that scheduled or approved the Story
// would bypass it, which is the one thing this feature must never do.
// Comments stripped: the migration's prose names releaseStoryForReel precisely to say that this
// is NOT it, and a check that reads the prose would fail on the explanation of its own rule.
const body = sql.slice(sql.indexOf(`function public.${FN}(`)).replace(/--[^\n]*/g, " ")
ok("the function never writes scheduled_at onto the companion", !/scheduled_at\s*(:?=|=>)\s*(?!null)/i.test(body))
ok("the function never calls the release path", !/releaseStoryForReel|storyDueAt/i.test(body))

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
