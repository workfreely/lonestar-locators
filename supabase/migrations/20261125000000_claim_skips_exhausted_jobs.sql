-- A JOB THAT HAS EXHAUSTED ITS ATTEMPTS MUST NOT BLOCK THE QUEUE.
--
-- THE DEFECT, observed in production on 25 Nov 2026. lb_claim_render_job picks the oldest
-- eligible row in a sub-select, then guards the UPDATE with `attempt_count < max_attempts`:
--
--     where j.id = (select c.id from social_render_jobs c
--                   where c.status = 'queued'
--                      or (c.status = 'claimed' and c.claim_expires_at < now())
--                   order by c.created_at limit 1)
--       and j.attempt_count < j.max_attempts
--
-- A worker that dies mid-render leaves its job 'claimed' with a lease that later expires. If that
-- job has also reached max_attempts, the sub-select keeps choosing it — it is the oldest row that
-- matches — and the outer guard keeps rejecting the update, so the function returns NO ROWS. The
-- caller reads that as "queue empty" and stops. Every younger job sits behind it indefinitely.
--
-- It is specifically the combination that bites: exhausted-and-queued is fine (the guard rejects
-- it once and the row is never picked again because finish moved it to 'failed'), and
-- claimed-and-expired is fine while attempts remain. Only a dead worker on its LAST attempt
-- creates a row that is permanently eligible and permanently un-updatable. Tonight that was one
-- post, and it held two others for 32 minutes.
--
-- THE FIX is to apply the same condition inside the sub-select, so an exhausted job is never
-- selected in the first place and the scan moves on to the next candidate. The guard on the
-- UPDATE stays as well: it costs nothing and it keeps the function correct if the sub-select is
-- ever changed again.
--
-- Deliberately NOT done here: reaping dead jobs into 'failed'. That is a separate decision about
-- when to give up on a render, it needs its own owner, and it is not required to stop one row
-- blocking the rest. A job left claimed-and-exhausted is now simply skipped and stays visible as
-- what it is.
create or replace function public.lb_claim_render_job(p_worker text, p_lease_seconds int default 1800)
returns setof public.social_render_jobs
language sql volatile security definer set search_path to 'public' as $$
  update public.social_render_jobs j
  set status = 'claimed', claimed_by = p_worker, claimed_at = now(),
      claim_expires_at = now() + make_interval(secs => p_lease_seconds),
      attempt_count = j.attempt_count + 1, started_at = coalesce(j.started_at, now()), updated_at = now()
  where j.id = (
    select c.id from public.social_render_jobs c
    where ((c.status = 'queued')
        or (c.status = 'claimed' and c.claim_expires_at < now()))   -- reclaim a dead worker's lease
      and c.attempt_count < c.max_attempts                          -- ...but never a spent one
    order by c.created_at
    for update skip locked
    limit 1
  )
  and j.attempt_count < j.max_attempts
  returning j.*;
$$;
