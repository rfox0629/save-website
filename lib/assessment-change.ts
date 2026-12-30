import "server-only";

import { revalidatePath } from "next/cache";

import { hashBriefDocument } from "@/lib/brief-document-hash";
import {
  buildBriefFromInputs,
  type BriefDocumentInputs,
} from "@/lib/brief-document-inputs";
import type { DonorBriefDocument } from "@/lib/donor-brief-view";
import type { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/types";

/**
 * How every staff change to an assessment is saved.
 *
 * Each kind of change is one database function
 * (supabase/migrations/20261230130000_atomic_assessment_changes.sql): the
 * change, the Brief version it produces, the withdrawal of an approval it
 * makes stale, and its history event are saved together or not at all.
 *
 * The server's part is the plan: what the record a Brief is built from will be
 * once the change is made, and the Brief it gives. The function refuses if the
 * record turns out to be anything else, because a colleague changed something
 * in between. Nothing was written, so the plan is made again from the new
 * record and tried again.
 */

type AdminClient = ReturnType<typeof createAdminClient>;

type RpcError = { code: string; message: string };
type RpcResult = PromiseLike<{ data: unknown; error: RpcError | null }>;

export type AssessmentChangeStatus = 400 | 403 | 404 | 409 | 500;

/** Why a change was refused, or that it failed, and the answer it should get. */
export class AssessmentChangeError extends Error {
  constructor(
    message: string,
    readonly status: AssessmentChangeStatus,
  ) {
    super(message);
    this.name = "AssessmentChangeError";
  }
}

const REFUSALS: Record<string, AssessmentChangeStatus> = {
  // A malformed id in the request, so no such record.
  "22P02": 404,
  PT400: 400,
  PT403: 403,
  PT404: 404,
  PT409: 409,
};

const FAILED_MESSAGE =
  "This could not be saved, and nothing was changed. Try again.";

export function toAssessmentChangeError(error: RpcError) {
  const status = REFUSALS[error.code];

  if (!status) {
    console.error("An assessment change failed and was rolled back", error);
    return new AssessmentChangeError(FAILED_MESSAGE, 500);
  }

  return new AssessmentChangeError(
    error.code === "22P02" ? "This record could not be found." : error.message,
    status,
  );
}

/** Everything the Brief is made of, in one snapshot. */
export async function readBriefInputs(
  admin: AdminClient,
  applicationId: string,
): Promise<BriefDocumentInputs> {
  const { data, error } = await admin.rpc("brief_document_inputs", {
    p_application_id: applicationId,
  });

  if (error) {
    throw toAssessmentChangeError(error);
  }

  if (!data) {
    throw new AssessmentChangeError(
      "This application could not be found.",
      404,
    );
  }

  return data as unknown as BriefDocumentInputs;
}

export type LiveBrief = { document: DonorBriefDocument; hash: string };

/** The Brief these inputs make, and its hash. Null when there is no Brief. */
export function buildLiveBrief(inputs: BriefDocumentInputs): LiveBrief | null {
  const document = buildBriefFromInputs(inputs);

  return document ? { document, hash: hashBriefDocument(document) } : null;
}

export type AssessmentChange = {
  /** What the database function returned. */
  result: Record<string, unknown>;
  /** The change withdrew a second reviewer's approval. */
  revoked: boolean;
  /** The Brief had been published, and is not any more. */
  wasPublished: boolean;
};

/** The staff pages that show this assessment. */
export function revalidateAssessment(applicationId: string) {
  revalidatePath("/dashboard");
  revalidatePath(`/applications/${applicationId}`, "layout");
}

type Attempt = {
  /** Calls the database function that makes the change. */
  call: (plan: Json | null) => RpcResult;
  /** The inputs once the change is made. Left out when they stay the same. */
  inputs?: BriefDocumentInputs;
};

const ATTEMPTS = 3;

export async function changeAssessment(
  admin: AdminClient,
  applicationId: string,
  /** Called with the current record, again for each attempt. */
  attempt: (inputs: BriefDocumentInputs) => Attempt | Promise<Attempt>,
): Promise<AssessmentChange> {
  for (let count = 1; ; count += 1) {
    const current = await readBriefInputs(admin, applicationId);
    const { call, inputs = current } = await attempt(current);
    const brief = buildLiveBrief(inputs);
    const { data, error } = await call(
      brief ? ({ ...brief, inputs } as unknown as Json) : null,
    );

    if (error) {
      // Trying again is always safe: a refused change wrote nothing, and one
      // refused because of what the person was shown is refused again.
      if (error.code === "PT409" && count < ATTEMPTS) {
        continue;
      }

      throw toAssessmentChangeError(error);
    }

    revalidateAssessment(applicationId);

    const result = (data ?? {}) as Record<string, unknown>;

    return {
      result,
      revoked: result.revoked === true,
      wasPublished: result.was_published === true,
    };
  }
}
