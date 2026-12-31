import "server-only";

import { hashBriefDocument } from "@/lib/brief-document-hash";
import {
  parseDonorBriefDocument,
  type DonorBriefDocument,
  type PublicBriefSummary,
} from "@/lib/donor-brief-view";
import { createClient } from "@/lib/supabase/server";
import type { BriefValidity } from "@/lib/validity";

/**
 * How donors and the public read a SAVE Brief (founder decision M-12).
 *
 * Every read is made with the reader's own session, through a database
 * function that decides whether they may have it and returns only that: the
 * public summary for anyone, the full Brief for a signed-in donor or SAVE
 * staff. None of them returns anything for a Brief that is a draft, withdrawn,
 * unpublished or out of date (M-5). A refusal or a failed read is an error,
 * never an empty page that looks like an answer.
 */

export type FullBrief = {
  document: DonorBriefDocument;
  slug: string;
  validity: BriefValidity;
};

type StoredBrief = {
  contentHash: string;
  document: unknown;
  slug: string;
  validity: BriefValidity;
};

/** The approved version, or null when it is not exactly what was approved. */
function verify(stored: StoredBrief): FullBrief | null {
  const document = parseDonorBriefDocument(stored.document);

  return document && hashBriefDocument(document) === stored.contentHash
    ? { document, slug: stored.slug, validity: stored.validity }
    : null;
}

export async function getPublicBriefSummary(
  slug: string,
): Promise<PublicBriefSummary | null> {
  const { data, error } = await createClient().rpc("brief_public_summary", {
    p_slug: slug,
  });

  if (error) {
    throw new Error("The public summary could not be read.");
  }

  return data as PublicBriefSummary | null;
}

export async function getFullBrief(slug: string): Promise<FullBrief | null> {
  const { data, error } = await createClient().rpc("brief_full", {
    p_slug: slug,
  });

  if (error) {
    throw new Error("The Brief could not be read.");
  }

  return data ? verify(data as unknown as StoredBrief) : null;
}

/** Every ministry staff have listed in the donor library, newest first. */
export async function getBriefLibrary(): Promise<FullBrief[]> {
  const { data, error } = await createClient().rpc("brief_library");

  if (error) {
    throw new Error("The donor library could not be read.");
  }

  return ((data ?? []) as unknown as StoredBrief[])
    .map(verify)
    .filter((brief): brief is FullBrief => brief !== null);
}
