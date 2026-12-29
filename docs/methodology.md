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
| P-2 | AI assists; qualified humans decide. AI output is labelled and is never an approval, an official recommendation or a publication | Phase 1b labels; Phase 3 reviewer confirmation of the Voice Alignment status |
| P-3 | Publish the methodology, scoring framework, levels, process, approval rules, reassessment and limitations; keep evidence confidential | Phase 1b: `/methodology` |
| M-1 | Four levels only: Strongly Recommended, Recommended, Recommended with Conditions, Not Recommended. The SAVE tier is retired from donor views | Phase 1a (PR #71) |
| M-2 | One threshold implementation: 85–100, 70 to below 85, 55 to below 70, below 55. A score informs and never replaces judgement; a departure from the score-indicated level is justified and independently approved | Phase 1a: `lib/recommendation-thresholds.ts`; Phase 3: departures |
| M-3 | Donors see approved content only | PRs #67–#69 |
| M-12 | Hybrid access: an approved public summary without an account, the full Brief for registered donors | Phase 4 |
| M-5 | Valid 12 months, then 90 days marked Review Due, then withdrawn until reassessed and approved. Material adverse findings trigger an early review | Phase 4 |
| M-4 | Risk questions cover the last five years. Yes needs an explanation and creates a medium staff flag; no deduction, no automatic disqualification | Phase 2 |
| M-6 | Leadership and board members answer B-7 independently; board answers come through Voice Alignment and are compared by the reviewer; no penalty | Phase 2 |
| M-7 | Remove B-12 and B-46; keep B-33 as self-reported context | Phase 2 |
| F-1, F-2 | Credentials and Form 990 filing type are descriptive, with no effect on the score | Phase 2 |
| M-8 | A shorter Complete Application, from a full crosswalk of the existing questions | Phase 2, after the founder reviews the crosswalk |
| M-10 | Add "Missionary Sending and Support" as a focus (descriptive) | Phase 2 |
| F-3 | ECFA: current, former or never a member; ask about a lapse only for current and former members | Phase 2 |
| M-11 | Uploads close at the decision; an authorised reviewer may reopen them, with an audited reason | Phase 3 |
| M-9 | Five stages, used everywhere (below) | Phase 1b: `lib/assessment-stages.ts` |
| E-1 | Four evidence classes: self-reported, documented, Voice Alignment, reviewer finding | Phase 1b: `lib/evidence-classes.ts` |
| B4 | Strongly Recommended needs completed time with leadership (or a documented exception) | Earlier decision; enforced at approval in Phase 3 |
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

## Application crosswalk (M-8)

The crosswalk covers all 86 existing questions. For each, it records whether
the question is retained, pre-filled, combined, conditional, removed from the
active form, moved to Voice Alignment or collected through supporting
evidence, with its scoring dependency, evidence requirement and historical
handling. It is with the founder for review and is added here with the Phase 2
change. All 35 scored inputs are kept, and historical answers are preserved as
given.

## Published ahead of enforcement

`/methodology` states the approved rules. These parts are policy today and are
enforced by the product in later phases, all before any Brief is published:
the written, approved reason for departing from the score-indicated level and
the time-with-leadership rule (Phase 3), and the twelve-month validity, Review
Due and withdrawal dates (Phase 4).
