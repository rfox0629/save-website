"use server";

import { revalidatePath } from "next/cache";

import { ForbiddenError } from "@/lib/access-error";
import {
  generatePreviewToken,
  hashPreviewToken,
} from "@/lib/preview-links";
import {
  isPreviewScope,
  previewLifetimeHours,
  previewLinkPath,
} from "@/lib/preview-links-shared";
import { requireReviewerMutationAccess } from "@/lib/review";
import { getRequestBaseUrl } from "@/lib/site-url";
import { createAdminClient } from "@/lib/supabase/admin";

type PreviewActionResult =
  | { error: string }
  | { expiresAt: string; id: string; url: string };

/**
 * Generating and revoking preview links is an administrator's act: a reviewer
 * cannot hand out views of a ministry. The check runs on the server before
 * the input is read.
 */
async function requireAdministrator() {
  const context = await requireReviewerMutationAccess();
  if (context.profile?.role !== "admin") {
    throw new ForbiddenError(
      "Only a SAVE administrator can manage preview links.",
    );
  }

  return context;
}

function refusal(error: unknown, fallback: string) {
  return { error: error instanceof Error ? error.message : fallback };
}

export async function createPreviewLink(input: {
  lifetimeHours: number;
  organizationId: string;
  scope: string;
}): Promise<PreviewActionResult> {
  let context;
  try {
    context = await requireAdministrator();
  } catch (error) {
    return refusal(error, "Not allowed.");
  }

  const hours = previewLifetimeHours(input?.lifetimeHours);
  if (!isPreviewScope(input?.scope) || hours === null) {
    return { error: "Choose a perspective and how long the link lasts." };
  }

  const admin = createAdminClient();
  const { data: organization } = await admin
    .from("organizations")
    .select("id, legal_name")
    .eq("id", String(input.organizationId ?? ""))
    .maybeSingle();

  if (!organization) {
    return { error: "That ministry was not found." };
  }

  const token = generatePreviewToken();
  const expiresAt = new Date(Date.now() + hours * 3_600_000).toISOString();
  const { data: link, error } = await admin
    .from("preview_links")
    .insert({
      created_by: context.user.id,
      created_by_name:
        context.profile?.display_name ?? context.user.email ?? null,
      expires_at: expiresAt,
      label: organization.legal_name,
      organization_id: organization.id,
      scope: input.scope,
      token_hash: hashPreviewToken(token),
    })
    .select("id")
    .single();

  if (error || !link) {
    return { error: "The preview link could not be created." };
  }

  revalidatePath("/dashboard");

  return {
    expiresAt,
    id: link.id,
    url: `${getRequestBaseUrl()}${previewLinkPath(token)}`,
  };
}

export async function revokePreviewLink(
  linkId: string,
): Promise<{ error?: string }> {
  let context;
  try {
    context = await requireAdministrator();
  } catch (error) {
    return refusal(error, "Not allowed.");
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from("preview_links")
    .update({ revoked_at: new Date().toISOString(), revoked_by: context.user.id })
    .eq("id", String(linkId ?? ""))
    .is("revoked_at", null);

  if (error) {
    return { error: "The preview link could not be revoked." };
  }

  revalidatePath("/dashboard");
  return {};
}
