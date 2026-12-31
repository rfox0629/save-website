"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import {
  DeclarationFields,
  EMPTY_DECLARATION,
  declarationPayload,
  isDeclarationComplete,
  type DeclarationState,
} from "@/components/assessment/declaration-fields";
import { PrintButton } from "@/components/brief/print-button";
import { SaveBrief } from "@/components/brief/save-brief";
import {
  Badge,
  Btn,
  Callout,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  Field,
  Input,
  Select,
  Textarea,
  formatDate,
} from "@/components/save/primitives";
import type { BriefWording } from "@/lib/brief-document-inputs";
import type { BriefApprovalBasis } from "@/lib/brief-review";
import {
  BRIEF_FIELD_LABEL,
  getBriefChanges,
  mergeBriefWording,
  RECOMMENDATION_LEVELS,
  toBriefFormData,
  toBriefWording,
  type BriefField,
  type BriefFormData,
} from "@/lib/brief-shared";
import {
  buildDonorBriefDocument,
  type BriefDocumentContext,
} from "@/lib/donor-brief-view";
import { needsJustification } from "@/lib/recommendation-thresholds";

/**
 * The SAVE Brief editor.
 *
 * The preview is the Brief itself (decision F-4): the same document and
 * component the second reviewer approves and donors read, built live from the
 * form. The second-reviewer gate (decision B3) is visible here, so a reviewer
 * understands why publishing is unavailable. The author declares any conflict
 * of interest before first saving the Brief's wording, and whoever publishes
 * declares before publishing.
 *
 * Saving sends the wording the author started from. If a colleague has saved
 * the Brief since, nothing is overwritten and nothing typed here is lost: the
 * editor takes over what only the colleague changed, and asks about the rest.
 */

type SaveAction = "publish" | "save" | "unpublish";

type SaveResult = {
  /** With a 409: the wording as it is saved now, and who saved it. */
  current?: BriefWording | null;
  error?: string;
  public_url?: string | null;
  revocation?: { message: string } | null;
  updatedAt?: string | null;
  updatedBy?: string;
  wording?: BriefWording;
};

type Collision = {
  adopted: BriefField[];
  at: string | null;
  by: string;
  conflicts: BriefField[];
  saved: BriefWording;
};

const DEMONSTRATION_MESSAGE: Record<SaveAction, string> = {
  publish:
    "Simulated: the Brief would now be published to donors. Nothing was saved or published.",
  save: "Simulated: the draft would now be saved. Nothing was saved.",
  unpublish:
    "Simulated: the Brief would now be unpublished. Nothing was saved.",
};

const DONE_MESSAGE: Record<SaveAction, string> = {
  publish: "Donor brief published.",
  save: "Draft saved.",
  unpublish: "Donor brief unpublished.",
};

export function BriefEditor({
  applicationId,
  approvedAt,
  approvedBy,
  basis,
  context,
  demonstration,
  hasAuthorDeclaration = false,
  initialGeneratedAt,
  initialPublicUrl,
  initialWording,
  isAuthor,
  reviewHref,
  voiceAlignmentDraft = null,
}: {
  applicationId: string;
  approvedAt: string | null;
  approvedBy: string | null;
  /** The score the level is read against (decision M-2). */
  basis?: Pick<BriefApprovalBasis, "hard_stop" | "indicated_level" | "score">;
  /**
   * Set only by the public preview. Saving and publishing are simulated in
   * the browser: nothing is sent to the server, and "publishing" links to the
   * preview's own donor view.
   */
  demonstration?: { publishedHref: string; quiet?: boolean };
  /** What SAVE's record supplies around the author's words. */
  context: BriefDocumentContext | null;
  /** The signed-in person already declared, as this Brief's author. */
  hasAuthorDeclaration?: boolean;
  initialGeneratedAt: string | null;
  initialPublicUrl: string | null;
  /** The wording exactly as stored: null before the first draft. */
  initialWording: BriefWording | null;
  isAuthor: boolean;
  /** The second reviewer's screen, with the version history. */
  reviewHref?: string;
  /** The AI Voice Alignment insight, offered as a starting point only. */
  voiceAlignmentDraft?: string | null;
}) {
  const router = useRouter();
  const [form, setForm] = useState(() => toBriefFormData(initialWording));
  const [saved, setSaved] = useState(initialWording);
  const [collision, setCollision] = useState<Collision | null>(null);
  const [publicUrl, setPublicUrl] = useState(initialPublicUrl);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copyMessage, setCopyMessage] = useState<string | null>(null);
  const [authorDeclaration, setAuthorDeclaration] =
    useState<DeclarationState>(EMPTY_DECLARATION);
  const [publishDeclaration, setPublishDeclaration] =
    useState<DeclarationState>(EMPTY_DECLARATION);
  const [authorDeclared, setAuthorDeclared] = useState(hasAuthorDeclaration);
  // Whether it is live is the server's to say, whoever changed it.
  useEffect(() => setPublicUrl(initialPublicUrl), [initialPublicUrl]);
  // A colleague's wording arrives with a refresh. With nothing unsaved here the
  // form takes it on, so nobody publishes a Brief other than the one they see,
  // and a declaration given for the earlier one is asked for again.
  useEffect(() => {
    if (
      !initialWording ||
      getBriefChanges(saved, form).length > 0 ||
      getBriefChanges(saved, initialWording).length === 0
    ) {
      return;
    }
    setForm(toBriefFormData(initialWording));
    setSaved(initialWording);
    setPublishDeclaration(EMPTY_DECLARATION);
    // Only what the server sends starts this, never typing or saving.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialWording]);
  const generatedAt = initialGeneratedAt ?? new Date().toISOString();
  const isPublished = Boolean(publicUrl);
  const unsaved = getBriefChanges(saved, form).length > 0;
  const justify =
    basis !== undefined &&
    form.recommendation_level !== null &&
    needsJustification(form.recommendation_level, basis);
  const approved = Boolean(approvedAt);
  const needsAuthorDeclaration = !demonstration && !authorDeclared;

  const previewDocument = useMemo(
    () =>
      context
        ? buildDonorBriefDocument(context, {
            cautions: form.cautions,
            commendations: form.commendations,
            generated_at: generatedAt,
            headline: form.headline,
            include_voice_alignment: form.include_voice_alignment,
            ministry_description: form.ministry_description,
            rationale: form.rationale,
            recommendation_level: form.recommendation_level,
            voice_alignment_statement: form.voice_alignment_statement,
          })
        : null,
    [context, form, generatedAt],
  );

  async function send(action: SaveAction) {
    setPending(true);
    setMessage(null);
    setError(null);
    setCopyMessage(null);

    if (demonstration) {
      if (action !== "save") {
        setPublicUrl(action === "publish" ? demonstration.publishedHref : null);
      }
      setMessage(
        demonstration.quiet
          ? DONE_MESSAGE[action]
          : DEMONSTRATION_MESSAGE[action],
      );
      setPending(false);
      return;
    }

    const wording = toBriefWording(form);
    const declaration =
      action === "publish"
        ? declarationPayload(publishDeclaration)
        : action === "save" && isDeclarationComplete(authorDeclaration)
          ? declarationPayload(authorDeclaration)
          : undefined;

    try {
      const response = await fetch("/api/brief", {
        body: JSON.stringify({
          action,
          application_id: applicationId,
          declaration,
          ...(action === "save" ? { expected: saved, wording } : {}),
          ...(action === "publish" ? { approved_at: approvedAt } : {}),
        }),
        headers: {
          "Content-Type": "application/json",
        },
        method: "POST",
      });
      const result = (await response.json()) as SaveResult;

      if (!response.ok) {
        if (response.status === 409 && result.current) {
          const { adopted, conflicts, ...merged } = mergeBriefWording({
            base: saved,
            mine: wording,
            saved: result.current,
          });

          setForm(toBriefFormData(merged.wording));
          setSaved(result.current);
          setCollision({
            adopted,
            at: result.updatedAt ?? null,
            by: result.updatedBy ?? "A SAVE reviewer",
            conflicts,
            saved: result.current,
          });
        }
        if (response.status === 409 || response.status === 403) {
          router.refresh();
        }

        throw new Error(result.error ?? "Unable to save brief.");
      }

      if (action === "save") {
        setSaved(result.wording ?? wording);
        setCollision(null);
        if (declaration) setAuthorDeclared(true);
      } else {
        setPublishDeclaration(EMPTY_DECLARATION);
      }

      // The server decides what is live: an edit to a published brief's
      // donor-facing content revokes its approval and takes it down.
      setPublicUrl(result.public_url ?? null);
      setMessage(result.revocation?.message ?? DONE_MESSAGE[action]);
      router.refresh();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Unable to save brief.",
      );
    } finally {
      setPending(false);
    }
  }

  async function copyShareLink() {
    if (!publicUrl) {
      return;
    }

    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopyMessage("Share link copied.");
    } catch {
      setCopyMessage("Unable to copy — select the link above instead.");
    }
  }

  function updateList(
    key: "cautions" | "commendations",
    index: number,
    value: string,
  ) {
    setForm((current) => {
      const next = [...current[key]];
      next[index] = value;
      return { ...current, [key]: next };
    });
  }

  function addListEntry(key: "cautions" | "commendations") {
    setForm((current) => ({ ...current, [key]: [...current[key], ""] }));
  }

  // Removing an entry is how a reviewer curates. It is a deliberate act with a
  // confirmation, never something the form does quietly on their behalf.
  function removeListEntry(key: "cautions" | "commendations", index: number) {
    const existing = form[key][index]?.trim();

    if (
      existing &&
      !window.confirm(
        key === "cautions"
          ? "Remove this caution from the brief? A donor will not see it."
          : "Remove this commendation from the brief?",
      )
    ) {
      return;
    }

    setForm((current) => ({
      ...current,
      [key]: current[key].filter((_, position) => position !== index),
    }));
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,460px)]">
      <div className="min-w-0 space-y-6">
        <Card>
          <CardHeader
            description="Two sentences a donor sees first, then the fuller description."
            title="What donors read"
          />
          <CardBody className="space-y-5">
            <Field label="Headline" required>
              <Input
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    headline: event.target.value,
                  }))
                }
                value={form.headline}
              />
            </Field>

            <Field
              help="What a donor needs to know before a first conversation."
              label="Ministry description"
              required
            >
              <Textarea
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    ministry_description: event.target.value,
                  }))
                }
                rows={7}
                value={form.ministry_description}
              />
            </Field>

            <Field
              help={basis ? describeScore(basis) : undefined}
              label="Recommendation level"
              required
            >
              <Select
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    recommendation_level: (event.target.value ||
                      null) as BriefFormData["recommendation_level"],
                  }))
                }
                value={form.recommendation_level ?? ""}
              >
                <option value="">Choose a level</option>
                {RECOMMENDATION_LEVELS.map((level) => (
                  <option key={level} value={level}>
                    {level}
                  </option>
                ))}
              </Select>
            </Field>

            <Field
              help={
                justify
                  ? "This level is not the one the score indicates, so explain why in at least 20 characters. Donors read this, and the second reviewer approves it."
                  : "Donors read this below the level. Left empty, they read SAVE's standard sentence for the level."
              }
              label="Recommendation rationale"
              required={justify}
            >
              <Textarea
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    rationale: event.target.value,
                  }))
                }
                rows={4}
                value={form.rationale}
              />
            </Field>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            description="Say plainly what is strong and what a donor should weigh. Cautions are not a failure — they are the honesty that makes the commendations credible."
            title="Commendations and cautions"
          />
          <CardBody className="grid gap-5 md:grid-cols-2">
            <div className="space-y-3">
              <p className="save-eyebrow text-ink-400">
                Commendations ({form.commendations.length})
              </p>
              {form.commendations.map((value, index) => (
                <div className="flex gap-2" key={`commendation-${index + 1}`}>
                  <Input
                    onChange={(event) =>
                      updateList("commendations", index, event.target.value)
                    }
                    placeholder={`Commendation ${index + 1}`}
                    value={value}
                  />
                  <Btn
                    aria-label={`Remove commendation ${index + 1}`}
                    onClick={() => removeListEntry("commendations", index)}
                    size="sm"
                    variant="ghost"
                  >
                    Remove
                  </Btn>
                </div>
              ))}
              <Btn
                onClick={() => addListEntry("commendations")}
                size="sm"
                variant="secondary"
              >
                Add a commendation
              </Btn>
            </div>
            <div className="space-y-3">
              <p className="save-eyebrow text-ink-400">
                Cautions ({form.cautions.length})
              </p>
              {form.cautions.map((value, index) => (
                <div className="flex gap-2" key={`caution-${index + 1}`}>
                  <Input
                    onChange={(event) =>
                      updateList("cautions", index, event.target.value)
                    }
                    placeholder={`Caution ${index + 1}`}
                    value={value}
                  />
                  <Btn
                    aria-label={`Remove caution ${index + 1}`}
                    onClick={() => removeListEntry("cautions", index)}
                    size="sm"
                    variant="ghost"
                  >
                    Remove
                  </Btn>
                </div>
              ))}
              <Btn
                onClick={() => addListEntry("cautions")}
                size="sm"
                variant="secondary"
              >
                Add a caution
              </Btn>
              <p className="text-caption leading-relaxed text-ink-400">
                Every material caution belongs here. If one should not reach
                donors, remove it deliberately — the brief will not drop it for
                you.
              </p>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            description="Shown to donors only when you include it, and only in your words."
            title="Voice Alignment"
          />
          <CardBody className="space-y-4">
            <label className="flex items-start gap-3 rounded-md border border-hairline px-4 py-3.5">
              <input
                checked={form.include_voice_alignment}
                className="save-focus-ring mt-0.5 h-4 w-4"
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    include_voice_alignment: event.target.checked,
                  }))
                }
                type="checkbox"
              />
              <span>
                <span className="block text-sm font-medium text-ink-900">
                  Include Voice Alignment in the Brief
                </span>
                <span className="mt-1 block text-caption leading-relaxed text-ink-500">
                  Off by default. Individual respondents are never named.
                </span>
              </span>
            </label>

            {form.include_voice_alignment ? (
              <>
                <Field
                  help="You are responsible for this text. Review and edit it before saving; AI wording is never published unless you save it here."
                  label="Voice Alignment statement for donors (written by the author)"
                  required
                >
                  <Textarea
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        voice_alignment_statement: event.target.value,
                      }))
                    }
                    rows={5}
                    value={form.voice_alignment_statement}
                  />
                </Field>
                {voiceAlignmentDraft ? (
                  <Btn
                    onClick={() => {
                      if (
                        form.voice_alignment_statement.trim() &&
                        !window.confirm(
                          "Replace your statement with the AI synthesis? You can edit it afterwards.",
                        )
                      ) {
                        return;
                      }
                      setForm((current) => ({
                        ...current,
                        voice_alignment_statement: voiceAlignmentDraft,
                      }));
                    }}
                    size="sm"
                    variant="secondary"
                  >
                    Start from the AI synthesis
                  </Btn>
                ) : null}
              </>
            ) : null}
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            action={
              approved ? (
                <Badge tone="sage">Second reviewer approved</Badge>
              ) : (
                <Badge tone="clay">Awaiting second reviewer</Badge>
              )
            }
            description="SAVE does not put its name behind a ministry on one reviewer's judgment."
            title="Publishing"
          />
          <CardBody className="space-y-5">
            {approved ? (
              <Callout title="Approved for donors" tone="sage">
                Approved by {approvedBy ?? "another reviewer"} on{" "}
                {formatDate(approvedAt)}. Publishing is available.
              </Callout>
            ) : (
              <Callout
                title="A second reviewer must approve this first"
                tone="clay"
              >
                {isAuthor
                  ? "You wrote some or all of this brief, so you cannot be its second reviewer. Another reviewer approves it on the Brief review screen."
                  : "A second reviewer approves it on the Brief review screen. Until then it cannot be published to donors."}
              </Callout>
            )}

            {initialWording && !isAuthor && !demonstration ? (
              <Callout title="A colleague wrote this Brief" tone="ink">
                If you change its wording you become one of its authors, and
                cannot be its second reviewer. To ask for changes instead, send
                it back with notes on the Brief review screen.
              </Callout>
            ) : null}

            {needsAuthorDeclaration ? (
              <DeclarationFields
                onChange={setAuthorDeclaration}
                role="brief_author"
                value={authorDeclaration}
              />
            ) : null}

            {approved && !isPublished && !demonstration ? (
              <DeclarationFields
                onChange={setPublishDeclaration}
                role="assessment_lead"
                value={publishDeclaration}
              />
            ) : null}

            {publicUrl ? (
              <div className="rounded-md border border-hairline bg-surface-sunken px-4 py-3.5">
                <p className="save-eyebrow text-ink-400">
                  Share link: public summary
                </p>
                <a
                  className="save-focus-ring mt-1.5 block break-all text-caption text-ink-700 underline decoration-hairline underline-offset-4"
                  href={publicUrl}
                  rel="noreferrer"
                  target="_blank"
                >
                  {publicUrl}
                </a>
              </div>
            ) : null}

            {collision ? (
              <CollisionNotice
                collision={collision}
                onUseSaved={(field) => {
                  setForm(
                    toBriefFormData({
                      ...toBriefWording(form),
                      [field]: collision.saved[field],
                    }),
                  );
                  setCollision({
                    ...collision,
                    adopted: [...collision.adopted, field],
                    conflicts: collision.conflicts.filter(
                      (item) => item !== field,
                    ),
                  });
                }}
              />
            ) : null}
            {approved && !isPublished && unsaved ? (
              <p className="text-caption text-clay-700">
                You have unsaved changes. Publishing never carries an edit: save
                first, and a second reviewer approves the new version.
              </p>
            ) : null}
            {message ? (
              <p className="text-caption text-sage-700">{message}</p>
            ) : null}
            {error ? (
              <p className="text-caption text-risk-700">{error}</p>
            ) : null}
            {copyMessage ? (
              <p className="text-caption text-ink-500">{copyMessage}</p>
            ) : null}
          </CardBody>

          <CardFooter>
            <div className="flex flex-wrap gap-2.5">
              <Btn
                disabled={
                  pending ||
                  (needsAuthorDeclaration &&
                    !isDeclarationComplete(authorDeclaration))
                }
                onClick={() => void send("save")}
                size="sm"
                variant="secondary"
              >
                {pending ? "Saving…" : "Save draft"}
              </Btn>
              {reviewHref ? (
                <Btn href={reviewHref} size="sm" variant="ghost">
                  Review and history
                </Btn>
              ) : null}
              {demonstration ? null : (
                <Btn
                  href={`/applications/${applicationId}/brief/export`}
                  size="sm"
                  variant="ghost"
                >
                  Export PDF
                </Btn>
              )}
              <PrintButton label="Print" />
            </div>

            <div className="flex flex-wrap gap-2.5">
              {isPublished ? (
                <>
                  <Btn
                    disabled={pending || !publicUrl}
                    onClick={() => void copyShareLink()}
                    size="sm"
                    variant="ghost"
                  >
                    Copy share link
                  </Btn>
                  <Btn
                    disabled={pending}
                    onClick={() => void send("unpublish")}
                    size="sm"
                    variant="danger"
                  >
                    Unpublish
                  </Btn>
                </>
              ) : (
                <Btn
                  disabled={
                    pending ||
                    !approved ||
                    (!demonstration &&
                      (unsaved || !isDeclarationComplete(publishDeclaration)))
                  }
                  onClick={() => void send("publish")}
                  size="sm"
                >
                  {pending ? "Publishing…" : "Publish to donors"}
                </Btn>
              )}
            </div>
          </CardFooter>
        </Card>
      </div>

      <aside className="min-w-0 xl:sticky xl:top-[calc(var(--preview-bar-h,0px)_+_1.5rem)] xl:self-start">
        <Card>
          <CardHeader
            description="The Brief exactly as a donor would read it, built from this form. Save to keep it."
            title="Preview"
          />
          <CardBody className="overflow-x-auto">
            {previewDocument ? (
              <SaveBrief document={previewDocument} />
            ) : (
              <p className="text-caption text-ink-500">
                The preview is unavailable because the record could not be read.
              </p>
            )}
          </CardBody>
        </Card>
      </aside>
    </div>
  );
}

function describeScore({
  hard_stop,
  indicated_level,
  score,
}: Pick<BriefApprovalBasis, "hard_stop" | "indicated_level" | "score">) {
  if (!indicated_level) {
    return "There is no valid score yet, so any level needs your reasons below.";
  }

  return hard_stop
    ? `The score is ${score} out of 100 with a hard stop, which indicates Not Recommended. It informs your judgment; it does not decide.`
    : `The score is ${score} out of 100, which indicates ${indicated_level}. It informs your judgment; it does not decide.`;
}

function describeSaved(value: BriefWording[BriefField]) {
  if (typeof value === "boolean") return value ? "Included" : "Not included";
  const text = Array.isArray(value) ? value.join("\n") : value;
  return text?.trim() ? text : "(empty)";
}

/** What a colleague saved while this person was editing. */
function CollisionNotice({
  collision,
  onUseSaved,
}: {
  collision: Collision;
  onUseSaved: (field: BriefField) => void;
}) {
  const { adopted, at, by, conflicts, saved } = collision;

  return (
    <Callout
      title={`${by} saved this Brief${at ? ` on ${formatDate(at)}` : ""} while you were editing`}
      tone="clay"
    >
      <div className="space-y-3" data-brief-collision="">
        <p>
          Nothing of yours was saved or lost: your text is still in the form.
        </p>
        {adopted.length > 0 ? (
          <p>
            Now in the form from the saved Brief:{" "}
            {adopted.map((field) => BRIEF_FIELD_LABEL[field]).join(", ")}.
          </p>
        ) : null}
        {conflicts.map((field) => (
          <div key={field}>
            <p>
              You both changed the {BRIEF_FIELD_LABEL[field]}. The form has
              yours. The saved version is:
            </p>
            <blockquote className="mt-1.5 whitespace-pre-wrap border-l-2 border-hairline-strong pl-3">
              {describeSaved(saved[field])}
            </blockquote>
            <Btn
              className="mt-2"
              onClick={() => onUseSaved(field)}
              size="sm"
              variant="secondary"
            >
              Use the saved {BRIEF_FIELD_LABEL[field]}
            </Btn>
          </div>
        ))}
        <p>Read the form through, then save again.</p>
      </div>
    </Callout>
  );
}
