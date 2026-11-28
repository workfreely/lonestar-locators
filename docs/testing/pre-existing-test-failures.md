# Pre-existing test failures

**As of 2026-11-28, on `feature/quick-match-chip-inline`.**

A full run of every suite under `scripts/` gives roughly **17,000 assertions passing and 62
failing across 22 suites**. All 62 fail on the branch tip with no local changes, and none is
caused by the washer/dryer unification, the Searching deadline, the workflow-state unification
or the Top Pick restore. They are recorded here so a red suite is never mistaken for a
regression, and so each one can be picked off deliberately.

## How to tell a real regression from this list

Count `✗` LINES, not the suites' own "N failed" summary lines — the two disagree (the summary
sum reads 75 for the same run that has 62 `✗` lines), and mixing them makes a clean change look
like a regression.

Then baseline before attributing anything:

```bash
git worktree add -q --detach /tmp/baseline HEAD
ln -s "$PWD/node_modules" /tmp/baseline/node_modules
cp .env.local /tmp/baseline/.env.local
# run the suspect suite in BOTH trees and compare the ✗ counts
npx tsx <suite>                      # yours
( cd /tmp/baseline && npx tsx <suite> )   # HEAD
```

`propertyResearch.test.ts` exists **twice** (`scripts/social/` and `scripts/tests/`) with
different results, so always match on the full path, not the basename.

## The 62

| suite | ✗ |
|---|---|
| `scripts/auth/licenseEnforcement.test.ts` | 1 |
| `scripts/auth/serverAuthBoundary.test.ts` | 1 |
| `scripts/auth/verifyLicensePage.test.ts` | 1 |
| `scripts/companion/emptyState.test.ts` | 1 |
| `scripts/leads/averageRent.test.ts` | 2 |
| `scripts/leads/criteriaSemantics.test.ts` | 26 |
| `scripts/leads/mapPropertyEditor.test.ts` | 1 |
| `scripts/leads/moveDateDisplay.test.ts` | 1 |
| `scripts/leads/oooNewLeadHold.test.ts` | 2 |
| `scripts/leads/pricingReadPath.test.ts` | 3 |
| `scripts/leads/recommendationImageSource.test.ts` | 1 |
| `scripts/leads/recommendationOrder.test.ts` | 1 |
| `scripts/leads/recommendationReasons.test.ts` | 5 |
| `scripts/leads/thankYouSteps.test.ts` | 3 |
| `scripts/notifications/clientContactEmail.test.ts` | 1 |
| `scripts/share/shareContract.test.ts` | 1 |
| `scripts/tests/edit-client-lead-values.test.ts` | 2 |
| `scripts/tests/follow-up-overrides.test.ts` | 3 |
| `scripts/tests/follow-up-templates.test.ts` | 1 |
| `scripts/tests/property-website.test.ts` | 2 |
| `scripts/tests/propertyResearch.test.ts` | 2 |
| `scripts/tests/screeningBalance.test.ts` | 1 |

## What they are

Nearly all are **stale scope guards**. The pattern is consistent: a release pinned a file as
byte-identical, or regexed for an exact code shape, to prove it had not disturbed something. A
later release then changed that thing deliberately and did not update the guard, so the guard
now fails while asserting a design decision that has been superseded.

Examples confirmed while fixing adjacent ones:

- `scripts/leads/dueStateConsistency.test.ts` pinned `autoDueInDays(0, …)` for `contact_lead`,
  which commit `a23c2eae` replaced with `speedToLeadDue` — fixed in the workflow-state release.
- `scripts/leads/clientHistory.test.ts` pinned two Companion sections as collapsed by default,
  which `ef01e136` opened on purpose — fixed in the same release.
- `scripts/leads/agentTopPick.test.ts` pinned `<WasherDryerBadge status={washerDryerShown}>`,
  which the washer/dryer unification replaced with one `washerDryerCardLine()` answer. Not one
  of the 62 — this suite arrived with the Top Pick restore, written in October, and showed the
  same rot on its first run — but it is the clearest example of how the rot happens.

A second, smaller group is **clock-dependent fixtures**: absolute dates chosen when the test was
written, now in the past, so an assertion like "neither action is due yet" fails on the calendar
rather than on behaviour. `scripts/leads/taskEditing.test.ts` was one, fixed by making its dates
relative to `Date.now()`.

`scripts/leads/criteriaSemantics.test.ts` is the one real outlier at 26 — worth looking at on
its own rather than as part of this list.

## The rule when you fix one

Re-point the guard at what the code now does, or assert the behaviour directly instead of the
file's bytes. Never relax it and never delete the line: the precedent to follow is in
`scripts/leads/doFirstRow.test.ts`, which moves a legitimately-changed file out of its
`mustNotChange` list and replaces it with explicit assertions about the behaviour that list was
standing in for.
