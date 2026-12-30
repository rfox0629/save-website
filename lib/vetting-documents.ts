import { describeSaveError } from "@/lib/save-error";
import type { VettingDocumentType } from "@/lib/vetting";

/**
 * Persisting a document the ministry has supplied.
 *
 * The core documents belong to step 8, the only step with no Next button.
 * Uploads used to be triggered by the step-advance handler, so nothing on that
 * step reached storage until final Submit: a ministry that attached its 990,
 * audit, budget, bylaws, minutes and doctrinal statement and then reloaded lost
 * all six with no warning, and was asked to supply them again.
 *
 * A document now persists the moment it is chosen. The rules that used to live
 * inside the form's upload loop live here instead, so the validation and the
 * storage path are covered by tests against the code that actually runs rather
 * than a copy of it.
 */

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const DOCUMENT_CONTENT_TYPE = "application/pdf";

export const UPLOAD_FAILED_MESSAGE =
  "This document could not be saved. Please try again.";

export type UploadedDocument = {
  fileName: string;
  storagePath: string;
};

type StorageResult = { error?: { message: string } | null };

export type DocumentUploadDeps = {
  // Supabase query builders are thenable rather than real promises, so the
  // dependency accepts anything awaitable.
  uploadToStorage: (
    storagePath: string,
    file: File,
  ) => PromiseLike<StorageResult> | StorageResult;
  insertDocument: (row: {
    application_id: string;
    document_type: string;
    file_name: string;
    file_size_bytes: number;
    reviewed: boolean;
    storage_path: string;
    uploaded_by: string | null;
  }) => PromiseLike<StorageResult> | StorageResult;
};

export function sanitizeFilename(fileName: string) {
  return fileName.replace(/\s+/g, "-").replace(/[^a-zA-Z0-9._-]/g, "");
}

/**
 * How every ministry upload is sent to storage. Never an upsert: each upload
 * gets a path of its own (below), so a file SAVE has received, and perhaps
 * already reviewed, is never replaced in place. A ministry that wants to send
 * a corrected file sends a new one, and both stay on record.
 */
export const STORAGE_UPLOAD_OPTIONS = {
  cacheControl: "3600",
  upsert: false,
} as const;

/** A random identifier for one upload. */
export function newUploadId(): string {
  const cryptoApi = globalThis.crypto;

  if (typeof cryptoApi?.randomUUID === "function") {
    return cryptoApi.randomUUID();
  }

  const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

/**
 * `<organization>/<area>/<type>/<upload id>-<file name>`. The organisation
 * folder is what the storage policies check; the upload id makes every path
 * new, so two uploads of the same file name never meet.
 */
export function buildUploadPath({
  area,
  fileName,
  organizationId,
  type,
  uploadId = newUploadId(),
}: {
  area: "documents" | "vetting";
  fileName: string;
  organizationId: string;
  type: string;
  uploadId?: string;
}) {
  return `${organizationId}/${area}/${type}/${uploadId}-${sanitizeFilename(fileName)}`;
}

export function buildStoragePath(
  organizationId: string,
  field: string,
  fileName: string,
  uploadId?: string,
) {
  return buildUploadPath({
    area: "vetting",
    fileName,
    organizationId,
    type: field,
    uploadId,
  });
}

/** Thrown for a file the ministry can correct, so the form can say why. */
export class DocumentUploadError extends Error {}

export async function uploadVettingDocument({
  applicationId,
  deps,
  field,
  file,
  organizationId,
  uploadedBy,
}: {
  applicationId: string;
  deps: DocumentUploadDeps;
  field: VettingDocumentType;
  file: File;
  organizationId: string;
  /**
   * The authenticated uploader. The database trigger overrides this with the
   * session's own user, so a client-supplied value cannot claim someone else.
   */
  uploadedBy?: string | null;
}): Promise<UploadedDocument> {
  if (file.type !== DOCUMENT_CONTENT_TYPE) {
    throw new DocumentUploadError("Only PDF files are allowed.");
  }

  if (file.size > MAX_DOCUMENT_BYTES) {
    throw new DocumentUploadError("Each file must be 10MB or smaller.");
  }

  const fileName = sanitizeFilename(file.name);
  const storagePath = buildStoragePath(organizationId, field, file.name);

  const uploaded = await deps.uploadToStorage(storagePath, file);

  if (uploaded?.error) {
    throw new DocumentUploadError(
      describeSaveError(uploaded.error, UPLOAD_FAILED_MESSAGE),
    );
  }

  const inserted = await deps.insertDocument({
    application_id: applicationId,
    document_type: field,
    file_name: fileName,
    file_size_bytes: file.size,
    reviewed: false,
    storage_path: storagePath,
    uploaded_by: uploadedBy ?? null,
  });

  if (inserted?.error) {
    throw new DocumentUploadError(
      describeSaveError(inserted.error, UPLOAD_FAILED_MESSAGE),
    );
  }

  return { fileName, storagePath };
}
