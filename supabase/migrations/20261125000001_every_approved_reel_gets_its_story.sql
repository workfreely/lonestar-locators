-- EVERY APPROVED REEL GETS ITS COMPANION STORY — whatever approved it.
--
-- WHAT WENT WRONG. The only code anywhere that creates an instagram_story row is
-- ensureStoryCompanion (lib/social/storyCompanion.ts), and it is called from exactly one place:
-- the approved_at branch of the admin PATCH route. So "approve a Reel" meant two things that only
-- happened together when the approval travelled through that route — set a column, and create the
-- companion. Any other approval path sets the column alone.
--
-- On 2026-11-25 the 13:30Z slot was approved by a script that wrote approved_at straight to the
-- table. All three Reels published on time. None of them had a Story, and nothing anywhere
-- reported that: releaseStoryForReel ran at each publish, found no companion, returned
-- reason='no_story' and left the Reel alone, exactly as designed. The feature was absent, not
-- broken, so no error existed to notice.
--
-- WHY A TRIGGER AND NOT A FIX TO THE CALLER. Adding the call to that script fixes that script.
-- The guarantee asked for is "regardless of the approval method" — the editor, auto-placement, a
-- recurring rule, the autopilot, a backfill script, a hand-written UPDATE in the SQL editor, or a
-- route not yet written. Only the database sees all of those. The IG publish worker already takes
-- this position for approval itself: its comment says "whatever route put a row into
-- status='scheduled' … an unapproved post is never even READ here". This is the same reasoning
-- applied one step earlier.
--
-- WHY IT ALSO FIRES ON render_status. ensureStoryCompanion refuses when the Reel has no finished
-- artifact, because the companion reuses it — reason='no_render'. That is correct, and it means
-- approval-before-render produces no companion, with nothing to re-fire when the render lands. So
-- the trigger watches the artifact columns too and creates the companion at whichever of the two
-- events completes the pair. Both orders are now covered; neither needs anyone to intervene.
--
-- IT MIRRORS companionRowFrom, WHICH IS A DUPLICATION AND IS NAMED AS ONE. The column list below
-- and that function must agree, so scripts/social/storyCompanionTrigger.test.ts asserts they do,
-- field by field, and fails if either side gains a column the other lacks. The alternative —
-- deleting the TS and leaving only SQL — would take the companion out of the route's response,
-- which the editor uses to tell the operator what happened. Both callers stay; the index below
-- makes the second one a no-op rather than a duplicate.
--
-- WHAT IT DOES NOT DO. It does not schedule, assign, approve or publish the Story, and it does
-- not touch the 45-minute delay. The row is created as a draft with no slot and no connection,
-- exactly as companionRowFrom creates it, and releaseStoryForReel still arms it 45 minutes after
-- the Reel actually publishes. This changes when a companion EXISTS, never when it goes out.
begin;

create or replace function public.social_posts_ensure_story_companion()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  -- A STORY NEVER FOLLOWS A STORY. Without this the companion's own insert would re-enter this
  -- function and create a companion-of-a-companion, and the chain would not terminate. The guard
  -- below on approved_at already stops it (a companion is created unapproved), but the recursion
  -- is too important to leave resting on that.
  if new.follows_post_id is not null then
    return null;
  end if;

  -- REELS ONLY. instagram_reel is the one destination with surface 'reel' in destinations.ts.
  -- A null destination is a legacy Reel, which is how ensureStoryCompanion reads it too.
  if coalesce(new.destination, 'instagram_reel') <> 'instagram_reel' then
    return null;
  end if;

  -- THE PAIR THAT MAKES A COMPANION POSSIBLE: a human's approval, and an artifact to reuse.
  -- Whichever arrives second brings us here.
  if new.approved_at is null then
    return null;
  end if;
  if new.render_status is distinct from 'ready' or new.rendered_storage_path is null then
    return null;
  end if;

  -- HISTORY IS NOT REWRITTEN. A Reel that published before this trigger existed keeps whatever it
  -- has; its companion window has passed and releaseStoryForReel would refuse it anyway. The
  -- backfill for the three Reels this bug caught is a separate, deliberate act, not a side effect
  -- of installing a trigger.
  if new.published_at is not null or new.external_post_id is not null then
    return null;
  end if;

  insert into public.social_posts (
    owner_user_id, source_content_id, platform, destination, post_type, post_name,
    rendered_storage_path, render_id, render_status, render_version, source_storage_path,
    presenter_id, presenter_intro_seconds, presenter_side, presenter_width_px,
    presenter_clip_storage_path, presenter_audio_storage_path,
    follows_post_id, status, scheduled_at, connection_id, approved_at, created_via
  ) values (
    new.owner_user_id, new.source_content_id, 'instagram', 'instagram_story',
    coalesce(new.post_type, 'story'), new.post_name,
    -- THE SAME ARTIFACT, not a re-render: the two surfaces share safe-area geometry.
    new.rendered_storage_path, new.render_id, 'ready', new.render_version, new.source_storage_path,
    new.presenter_id, new.presenter_intro_seconds, new.presenter_side, new.presenter_width_px,
    new.presenter_clip_storage_path, new.presenter_audio_storage_path,
    -- THE LINK. social_posts_one_story_per_reel_uidx keys on exactly this.
    new.id, 'draft', null, null, null, 'variation'
  )
  -- The one-story-per-reel index. This fires on approval AND on the artifact landing, so for the
  -- common case — approved after rendering, then edited again — the second and later attempts
  -- arrive here and do nothing. That is the intended path, not an error being swallowed.
  on conflict (follows_post_id) where (follows_post_id is not null and destination = 'instagram_story')
  do nothing;

  return null;
end $function$;

comment on function public.social_posts_ensure_story_companion() is
  'Creates the companion instagram_story row for an approved, rendered instagram_reel — whatever '
  'approved it. Mirrors companionRowFrom in lib/social/storyCompanion.ts; the two are held in step '
  'by scripts/social/storyCompanionTrigger.test.ts. Creates only: it never schedules, approves or '
  'publishes the Story, and the 45-minute release delay is unchanged.';

-- AFTER, not BEFORE: the inserted Story references new.id through follows_post_id, so the Reel row
-- has to exist before the FK is checked.
--
-- The UPDATE column list is the narrow part. Without it this would run on every write to every
-- social_posts row — a caption edit, a status round-trip, a publish timestamp — and attempt an
-- insert that the index then discards. With it, only a change to approval or to the artifact can
-- reach the function at all.
drop trigger if exists social_posts_ensure_story_companion on public.social_posts;
create trigger social_posts_ensure_story_companion
  after insert or update of approved_at, render_status, rendered_storage_path
  on public.social_posts
  for each row
  execute function public.social_posts_ensure_story_companion();

-- ── VERIFY ────────────────────────────────────────────────────────────────────────────────────
-- Proves the thing was installed AND that it actually creates a companion, on a throwaway Reel
-- that is rolled back. A migration that only checks pg_trigger would pass with a function whose
-- insert silently fails every guard.
do $$
declare
  v_owner  uuid;
  v_source uuid;
  v_reel   uuid;
  v_story  uuid;
  v_count  integer;
begin
  if not exists (
    select 1 from pg_trigger
     where tgname = 'social_posts_ensure_story_companion'
       and tgrelid = 'public.social_posts'::regclass
       and not tgisinternal
  ) then
    raise exception 'the trigger was not created';
  end if;

  -- A real owner AND a real source: source_content_id is NOT NULL and references
  -- social_content, so the self-test borrows both from an existing row rather than inventing
  -- ids that the foreign key would reject.
  select owner_user_id, source_content_id into v_owner, v_source
    from public.social_posts where source_content_id is not null limit 1;
  if v_owner is null or v_source is null then
    raise notice 'no existing post to borrow an owner and source from — behavioural check skipped';
    return;
  end if;

  insert into public.social_posts (
    owner_user_id, source_content_id, platform, destination, post_name, status,
    render_status, rendered_storage_path, render_version, approved_at
  ) values (
    v_owner, v_source, 'instagram', 'instagram_reel', '__trigger_selftest__', 'draft',
    'ready', 'selftest/never-published.mp4', 1, now()
  ) returning id into v_reel;

  select id into v_story from public.social_posts
   where follows_post_id = v_reel and destination = 'instagram_story';
  if v_story is null then
    raise exception 'an approved, rendered Reel produced no companion Story';
  end if;

  -- The companion must arrive inert: a slot, a connection or an approval here would mean the
  -- trigger publishes Stories, which is precisely what it must not do.
  perform 1 from public.social_posts
   where id = v_story
     and status = 'draft' and scheduled_at is null
     and connection_id is null and approved_at is null
     and rendered_storage_path = 'selftest/never-published.mp4';
  if not found then
    raise exception 'the companion was created, but not as an unscheduled, unapproved draft';
  end if;

  -- Idempotency: re-approving must not add a second Story.
  update public.social_posts set approved_at = now() where id = v_reel;
  select count(*) into v_count from public.social_posts
   where follows_post_id = v_reel and destination = 'instagram_story';
  if v_count <> 1 then
    raise exception 'a second approval produced % companion Stories, expected 1', v_count;
  end if;

  delete from public.social_posts where id = v_story;
  delete from public.social_posts where id = v_reel;
  raise notice 'self-test passed: companion created once, inert, idempotent';
end $$;

commit;
