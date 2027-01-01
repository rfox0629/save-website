# SAVE methodology: decisions and where they live in code

This is the working record of SAVE's methodology decisions and how the product
implements them. The public explanation is the `/methodology` page; this file
is for the people who maintain the product. Change the methodology only with
the founder's approval (see `CLAUDE.md`).

## What SAVE is (P-1)

SAVE is an independent ministry assessment and donor discernment platform.
It is not a certification, an automated rating, a directory or a guarantee.
Qualified people assess a ministry, a second person independently approves the
SAVE Brief, and donors read the approved result.

## Decision register

Approved by the founder on December 11, 2026, unless noted otherwise.

| # | Decision | Implemented |
|---|---|---|
| P-1 | Positioning as above | Phase 1b: public copy, `/methodology` |
| P-2 | AI assists; qualified humans decide. AI output is labelled and is never an approval, an official recommendation or a publication | Phase 1b labels; Phase 2: the Complete Application and the SAVE Brief say where AI helps and that reviewers decide; Phase 3: the AI only suggests a Voice Alignment status, and a reviewer confirms it (`voice_alignment_confirm_status`) |
| P-3 | Publish the methodology, scoring framework, levels, process, approval rules, reassessment and limitations; keep evidence confidential | Phase 1b: `/methodology` |
| M-1 | Four levels only: Strongly Recommended, Recommended, Recommended with Conditions, Not Recommended. The SAVE tier is retired from donor views | Phase 1a (PR #71) |
| M-2 | One threshold implementation: 85–100, 70 to below 85, 55 to below 70, below 55. A score informs and never replaces judgement; a departure from the score-indicated level is justified and independently approved | Phase 1a: `lib/recommendation-thresholds.ts`; Phase 3: departures and overrides (below) |
| M-3 | Donors see approved content only | PRs #67–#69 |
| M-12 | Hybrid access: an approved public summary without an account, the full Brief for registered donors | Phase 4 (below) |
| M-5 | Valid 12 months, then 90 days marked Review Due, then withdrawn until reassessed and approved. Material adverse findings trigger an early review | Phase 4 (below) |
| M-4 | Risk questions cover the last five years. Yes needs an explanation and creates a medium staff flag; no deduction, no automatic disqualification | Phase 2: `lib/risk-disclosures.ts`, `lib/record-disclosure-flags.ts` |
| M-6 | Leadership and board members answer B-7 independently; board answers come through Voice Alignment and are compared by the reviewer; no penalty | Phase 2: `getBoardOversight` in `lib/voice-alignment.ts`, `components/dashboard/board-oversight-card.tsx` |
| M-7 | Remove B-12 and B-46; keep B-33 as self-reported context | Phase 2: `RETIRED_VETTING_QUESTIONS` in `lib/vetting.ts` |
| F-1, F-2 | Credentials and Form 990 filing type are descriptive, with no effect on the score | No change needed: `lib/scoring` reads neither answer |
| M-8 | A shorter Complete Application, from a full crosswalk of the existing questions (below) | Phase 2: `lib/vetting.ts`, `components/forms/vetting-form.tsx` |
| M-10 | Add "Missionary Sending and Support" as a focus (descriptive) | Phase 2: `lib/inquiry.ts` |
| F-3 | ECFA: current, former or never a member; ask about a lapse only for current and former members | Phase 2: `ecfa_status` in `lib/vetting.ts` |
| M-11 | Uploads close at the decision; an authorised reviewer may reopen them, with an audited reason | Phase 3: `evidence_collection_set` (below) |
| M-9 | Five stages, used everywhere (below) | Phase 1b: `lib/assessment-stages.ts` |
| E-1 | Four evidence classes: self-reported, documented, Voice Alignment, reviewer finding | Phase 1b: `lib/evidence-classes.ts` |
| B4 | Strongly Recommended needs completed time with leadership (or a documented exception) | Earlier decision; Phase 3: `check_approval_rules`, at approval |
| F-4 to F-7 | One Brief layout, External Signals wording, no flag count for donors, version history | Earlier decisions; live |

## The five stages (M-9)

1. **Initial Inquiry**
2. **Complete Application**
3. **Voice Alignment**
4. **Assessment & Due Diligence**
5. **Independent Approval & SAVE Brief**

Ongoing accountability follows publication.

`lib/assessment-stages.ts` is the only definition. It maps the existing
application statuses onto these stages; it adds no new status and no parallel
lifecycle. Every view that shows progress (public pages, ministry portal,
staff workspace, previews) reads it.

## Evidence classes (E-1)

| Class | Meaning |
|---|---|
| Self-reported | What the ministry told SAVE in its inquiry or application |
| Documented | Supported by a document the ministry provided or a public record SAVE checked |
| Voice Alignment | From the confidential responses of the ministry's staff, board and partners |
| Reviewer finding | A SAVE reviewer's own conclusion from the evidence and time with leadership |

AI output is none of these. It is a staff aid and is labelled wherever it appears.

## Scoring

The scoring engine (`lib/scoring`) is mechanical and unchanged by these
decisions: no weights, inputs or factors were added or removed. The score
indicates a level through `lib/recommendation-thresholds.ts`; the official
level is the one in the approved SAVE Brief.

## How an assessment changes (Phase 3)

Every change to an assessment is one database function, called through
`lib/assessment-change.ts`. It takes a lock on the application, checks who is
asking, saves the change, records the Brief version it produces, withdraws the
approval and publication it makes out of date, and writes its history entry:
all of it, or none of it. Donors read the approved Brief or nothing.

**What withdraws an approval.** A score override, a changed or added external
check, a resolved risk flag, a new evaluation, an exception to in-person time,
reopened evidence, and time with leadership that found something new always do.
So do confirming another Voice Alignment status, moving the application back to
the inquiry, and a conflict of interest declared by someone who had worked on
the assessment. Anything else does when it changes what donors read. An internal note, a new AI summary or a new AI
synthesis changes nothing a Brief rests on, so it does not (F-7).

**Overrides (M-2).** A score override needs a written reason. The score it
replaces is kept, and every override is in the history. The weights and the
thresholds are the same for an overridden score.

**Departing from the score (M-2).** The score indicates a level; the author
chooses one. When they differ, or there is no valid score, the author explains
why in the Brief's Recommendation rationale (20 characters or more). The second
reviewer sees both levels and approves the reasons with the Brief, and donors
read them. After a hard stop every level but Not Recommended is a departure.

**Strongly Recommended (B4)** cannot be approved without completed in-person
time with leadership, or an administrator's documented exception, which stays
in the history.

**Voice Alignment (P-2).** The status the AI suggests is shown to staff as a
suggestion. A reviewer reads the synthesis and confirms a status, with a reason
when it is not the suggested one. A Brief that includes Voice Alignment cannot
be approved until the status of the latest synthesis is confirmed. A
disagreement is something to discuss, not evidence of wrongdoing (M-6).

**Independent approval (B3).** Everyone who has changed a Brief's wording is one
of its authors and cannot approve it. Neither can the reviewer who overrode the
score it rests on: that would be approving their own departure from the score.
The second reviewer sees each override, who made it and why. The decision and
the publication each name the approval they rest on, and are refused if the
Brief has been approved again since the page was opened.

**Evidence collection (M-11).** Once SAVE has recorded its decision, a ministry
can add no document: not on the page, not through the database, not in file
storage. A reviewer without a conflict can reopen uploads with a reason, which
withdraws approval and unpublishes the Brief. Documents already reviewed cannot
be replaced or removed, and later ones are marked as added after the decision.
A new decision, or a reviewer with a reason, closes uploads again. Until the
decision a ministry can still add documents: one added after the approval has
to be reviewed before SAVE decides.

**Conflicts of interest.** Whoever declares a disqualifying conflict on an
assessment can no longer read or change it, on this or any other application
of that ministry. Staff can declare one at any time from the assessment page.
They still see in the queue that the application exists and who has it, and
can hand it to a colleague, withdraw an approval or take a Brief down. What
they did before stays on record. A tie to a ministry does not affect that
ministry's own portal account. The database applies this to every table
(`20261231180000_conflict_access_and_declined_briefs`), and so does the server,
which reads past the database's row rules (`getConflictedApplications`).
Individual Voice Alignment answers are shown
only to staff who have declared none. Opening them, or a ministry's
document, is recorded.

**Declined, or Not Recommended.** They are different outcomes, reached in
different ways:

- **Assessment completed** (`decision = 'approved'`): SAVE stands behind the
  Brief at the level it gives. Not Recommended is one of those levels: donors
  read it, with its reasons. An administrator records it, on a Brief a second
  reviewer approved.
- **Application declined** (`decision = 'declined'`): SAVE does not complete the
  assessment. There is no level, and none can be published while it stands. The
  ministry reads the date and the reasons in its portal; donors and the public
  are told nothing. Whatever was assessed, approved or decided before is kept.

**Declining takes two people, and no Brief** (founder's direction, December 31,
2026; `20270101120000_declining_takes_two_people`, `lib/decline.ts`). Once the
Complete Application is in:

1. One staff member proposes it, with the reasons the ministry will read.
2. A different one approves it, or sends it back with a note for staff. Both
   declare any conflict of interest. Until the approval nothing is decided, and
   the ministry is not told that a decline was proposed.
3. If the application changes in between (the ministry's answers or documents,
   the score, a check or a risk flag), or the person who proposed it declares a
   conflict or leaves, it has to be proposed again.

There is no other way to decline: an approved Brief does not let one
administrator do it. A completed assessment has to be reopened first. AI never
proposes or approves a decline.

Two defaults stand until the founder decides otherwise: at least one of the two
people is an administrator, and there is no rule on when a declined ministry may
apply again.

SAVE sends no email about a decision: staff write to the ministry from the
assessment page, with a message that names neither the outcome nor the reasons.

**History.** `staff_audit_events` holds who did what, when and why.
`assessment_record_history` keeps the record as it was before each change,
including the answers and organization details a ministry submitted before a
reopened inquiry changed them. The database refuses to edit or delete either.

**External checks.** A lookup that fails keeps the evidence SAVE already had,
and a result a reviewer recorded is never replaced by a new run. A website that
does not answer SAVE's server is a check not performed, for a reviewer to do by
hand. Only a site that answers that the page is gone is a concern.

## Application crosswalk (M-8)

Approved by the founder on December 29, 2026. It covers all 86 questions asked
before Phase 2: A-1 to A-37 in the Initial Inquiry and B-1 to B-49 in the
Complete Application. Every question not listed here is asked as before.

| Question | Now |
|---|---|
| A-9 Primary focus | Gains "Missionary Sending and Support"; existing selections are unchanged |
| A-31 to A-33 Legal action, moral failure, financial investigation | Ask about the last five years, or anything older still unresolved; a Yes needs an explanation |
| B-7 Board's willingness to challenge the leader | Still asked of leadership and scored as before; board members answer a matching question in Voice Alignment, which is not scored |
| B-12, B-46 Self-ratings of doctrine and strategy | No longer asked |
| B-16 Board turnover | Optional, in the board step |
| B-20, B-21 Program and overhead shares | One question with two answers |
| B-23 Executive salary benchmark | An optional compensation analysis, and a question the reviewer records |
| B-27 Non-cash gifts | An optional gift acceptance policy, and a question the reviewer records |
| B-28 Primary output, B-44 Effect of outside funding, B-49 Signatory name | Shown with the inquiry's answer, used only if the ministry chooses to |
| B-29, B-42 Theory of change and primary strategy | One question; the strategy is an optional addition |
| B-33 Spiritual fruit self-rating | Labelled as the ministry's own view, never a verified result; scored as before |
| B-34 ECFA membership | Current, former or never a member |
| B-35 ECFA lapse | Asked only of current and former members |
| B-40, B-41 Church partners | Asked only when churches fund the ministry |
| B-43 Three-year plan | An optional strategic plan, and a question the reviewer records |
| B-45 Funding reduction | A question the reviewer records, during time with leadership |

Three questions are new. The Complete Application opens with the inquiry's
answers and asks whether they are still accurate. It asks the three risk
questions again when the inquiry answered them before they named a time
period. Voice Alignment asks the board question above.

### Rules this change keeps

- **All 35 scored inputs are still asked, with the same weights.**
  `app/actions/vetting-save.test.ts` lists each one, and checks that the
  earlier and the shorter form give the same score for the same answers.
- **Answers are never erased or rewritten.** Saving merges over the stored
  record (`mergeStoredAnswers`), so an answer to a question no longer asked
  stays there and staff still see it. The inquiry is never changed from the
  Complete Application: what the ministry says has changed is recorded beside
  it. A risk answer given before the five-year wording stays labelled as such.
  When the ministry changes one, both answers stay on record, and an earlier
  Yes is still flagged for staff.
- **Nothing carried over is saved on the ministry's behalf.** A suggested
  answer is shown, can be edited, and is stored only once the ministry uses it.
- **A former No on ECFA is not read as "never".** The ministry chooses, and an
  unanswered question is never treated as a finding.
- **Relocated questions stay in the assessment.** `lib/relocated-diligence.ts`
  lists the four a reviewer now records. The assessment page shows each as
  recorded or not, with any document received, and the decision panel names
  those still open. They inform the reviewer; they do not block a decision.
- **Board answers stay confidential.** Only staff with a clear
  conflict-of-interest declaration on that assessment can open an individual
  answer, and each opening is recorded; everyone else on staff sees how many
  were received. They are not scored, sent to AI, or shown to the ministry or
  donors.

## Phase 4: who reads a Brief, and for how long

Both views come from the approved version, through database functions that
decide who may have it (`20261231120000_donor_access_and_validity`). None of
them returns anything for a Brief that is a draft, withdrawn, unpublished,
under reassessment or out of date.

- **Public summary (M-12):** `/brief/<slug>`, for anyone. The ministry's
  details, the level and its reasons, the dates, the summary, the commendations,
  how many areas for donor awareness there are with the first in full, the five
  stages, and which external checks were run. It says what the full Brief adds.
- **Full Brief (M-12):** `/donors/<slug>`, the library and the comparison, for a
  signed-in donor or SAVE staff. Everyone else is sent to the summary, the
  ministry included. No search engine lists either, and neither is cached.
- **Never in either:** documents, financial records, individual Voice Alignment
  responses, reviewer notes, scores, flags or AI text.
- **Validity (M-5):** Current for twelve months from SAVE's decision, Review due
  for ninety days, then out of date and gone from donors' view. It is worked out
  from the decision date each time a Brief is read (`lib/validity.ts` shows it,
  the database applies it), so there is no scheduled job to fail. Nothing is
  deleted.
- **Restarting the twelve months** takes a new decision, which needs a second
  reviewer's approval given since the last one.
- **Material change (M-5):** any reviewer without a conflict can report one, with
  a reason. The Brief comes down and its approval is withdrawn at once, and the
  assessment is open again.
- **Reassessments:** `/dashboard/reassessments` lists every assessment SAVE has
  published as overdue, due, withdrawn or current.
