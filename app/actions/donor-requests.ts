"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { sendInvitation } from "@/lib/invitations";
import { requireAdminPageAccess } from "@/lib/review";
import { describeSaveError } from "@/lib/save-error";
import { createAdminClient } from "@/lib/supabase/admin";
import type { DonorRequest } from "@/lib/supabase/types";

const donorRequestSchema = z.object({
  email: z.string().email("Enter a valid email address."),
  fullName: z.string().min(2, "Full name is required."),
  givingFocus: z
    .string()
    .min(10, "Please share a brief description of your giving focus.")
    .max(300, "Keep this to 300 characters or fewer."),
  organization: z.string().max(120).optional(),
  referralSource: z.enum([
    "Ministry referral",
    "Peer referral",
    "Conference",
    "Other",
  ]),
});

type ActionResult = {
  error?: string;
  success?: boolean;
};

export async function submitDonorAccessRequest(values: {
  email: string;
  fullName: string;
  givingFocus: string;
  organization?: string;
  referralSource:
    | "Ministry referral"
    | "Peer referral"
    | "Conference"
    | "Other";
}): Promise<ActionResult> {
  const parsed = donorRequestSchema.safeParse(values);

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message };
  }

  const admin = createAdminClient();
  // The generated schema is ahead of the local client types for this new table.
  // Cast narrowly here so we can use the table before the next type refresh.
  const db = admin;
  const { error } = await db.from("donor_requests").insert({
    email: parsed.data.email,
    full_name: parsed.data.fullName,
    giving_focus: parsed.data.givingFocus,
    organization: parsed.data.organization?.trim() || null,
    referral_source: parsed.data.referralSource,
  });

  if (error) {
    return { error: describeSaveError(error) };
  }

  return { success: true };
}

export async function getDonorRequests() {
  await requireAdminPageAccess();

  const admin = createAdminClient();
  const db = admin;
  const { data } = await db
    .from("donor_requests")
    .select("*")
    .order("created_at", { ascending: false });

  return (data ?? []) as DonorRequest[];
}

export async function approveDonorRequest(id: string): Promise<ActionResult> {
  await requireAdminPageAccess();

  const admin = createAdminClient();
  const db = admin;
  const { data: request } = await db
    .from("donor_requests")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  const donorRequest = request as DonorRequest | null;

  if (!donorRequest) {
    return { error: "Request not found." };
  }

  if (donorRequest.status === "approved") {
    return { success: true };
  }

  let invitation: Awaited<ReturnType<typeof sendInvitation>>;

  try {
    invitation = await sendInvitation(admin, {
      email: donorRequest.email,
      mayResend: ({ role }) => role === "donor",
      metadata: { full_name: donorRequest.full_name, role: "donor" },
    });
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "The invitation could not be sent. Try again.",
    };
  }

  if (!invitation.resent) {
    const { error: profileError } = await db.from("profiles").insert({
      id: invitation.userId,
      organization_id: null,
      role: "donor",
    });

    if (profileError) {
      return { error: describeSaveError(profileError) };
    }
  }

  const { error: updateError } = await db
    .from("donor_requests")
    .update({ status: "approved" })
    .eq("id", id);

  if (updateError) {
    return { error: describeSaveError(updateError) };
  }

  revalidatePath("/admin/donor-requests");
  return { success: true };
}

export async function declineDonorRequest(id: string): Promise<ActionResult> {
  await requireAdminPageAccess();

  const admin = createAdminClient();
  const db = admin;
  const { error } = await db
    .from("donor_requests")
    .update({ status: "declined" })
    .eq("id", id);

  if (error) {
    return { error: describeSaveError(error) };
  }

  revalidatePath("/admin/donor-requests");
  return { success: true };
}
