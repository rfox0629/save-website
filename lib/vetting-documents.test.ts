import { describe, expect, it, vi } from "vitest";

import {
  buildStoragePath,
  buildUploadPath,
  DocumentUploadError,
  MAX_DOCUMENT_BYTES,
  STORAGE_UPLOAD_OPTIONS,
  UPLOAD_FAILED_MESSAGE,
  uploadVettingDocument,
} from "@/lib/vetting-documents";

// `<organization>/vetting/<field>/<upload id>-<file name>`
const UPLOAD_ID = "[0-9a-f-]{32,36}";

/**
 * Step 8 regression: every document field belongs to the last step, and the
 * last step has no Next button. Uploads were triggered by the step-advance
 * handler, so nothing reached storage until final Submit and a reload lost it.
 * These cases pin the rules that decide whether a chosen file is persisted.
 */

function pdf(name = "Form 990 (2025).pdf", size = 1024) {
  return { name, size, type: "application/pdf" } as unknown as File;
}

function uploadSpy() {
  return vi.fn<(storagePath: string, file: File) => Promise<{ error: null }>>(
    async () => ({ error: null }),
  );
}

function deps(
  overrides: Partial<Parameters<typeof uploadVettingDocument>[0]["deps"]> = {},
) {
  return {
    insertDocument: vi.fn(async () => ({ error: null })),
    uploadToStorage: vi.fn(async () => ({ error: null })),
    ...overrides,
  };
}

const base = {
  applicationId: "app-1",
  field: "form_990" as const,
  organizationId: "org-1",
};

describe("evidence provenance", () => {
  it("records the authenticated uploader with the document", async () => {
    const d = deps();

    await uploadVettingDocument({
      ...base,
      deps: d,
      file: pdf(),
      uploadedBy: "ministry-user-1",
    });

    expect(d.insertDocument).toHaveBeenCalledWith(
      expect.objectContaining({ uploaded_by: "ministry-user-1" }),
    );
  });

  it("still records the document when no uploader is supplied", async () => {
    // The database trigger overrides this with the session's own user, so a
    // client-supplied value can never claim someone else.
    const d = deps();

    await uploadVettingDocument({ ...base, deps: d, file: pdf() });

    expect(d.insertDocument).toHaveBeenCalledWith(
      expect.objectContaining({ uploaded_by: null }),
    );
  });
});

describe("persisting a supplied document", () => {
  it("stores the file and records the row in one step", async () => {
    const upload = uploadSpy();
    const d = deps({ uploadToStorage: upload });
    const result = await uploadVettingDocument({
      ...base,
      deps: d,
      file: pdf(),
    });

    expect(upload).toHaveBeenCalledOnce();
    const storagePath = upload.mock.calls[0]![0];
    expect(storagePath).toMatch(
      new RegExp(`^org-1/vetting/form_990/${UPLOAD_ID}-Form-990-2025\\.pdf$`),
    );
    expect(d.insertDocument).toHaveBeenCalledWith({
      application_id: "app-1",
      document_type: "form_990",
      file_name: "Form-990-2025.pdf",
      file_size_bytes: 1024,
      reviewed: false,
      storage_path: storagePath,
      uploaded_by: null,
    });
    expect(result).toEqual({ fileName: "Form-990-2025.pdf", storagePath });
  });

  it("keeps the storage path scoped to the organization and field", () => {
    expect(buildStoragePath("org-1", "bylaws", "Our Bylaws.pdf", "u-1")).toBe(
      "org-1/vetting/bylaws/u-1-Our-Bylaws.pdf",
    );
    expect(
      buildUploadPath({
        area: "documents",
        fileName: "Board minutes.pdf",
        organizationId: "org-1",
        type: "board-minutes",
        uploadId: "u-2",
      }),
    ).toBe("org-1/documents/board-minutes/u-2-Board-minutes.pdf");
  });

  it("refuses a file that is not a PDF, and records nothing", async () => {
    const d = deps();
    const file = {
      name: "notes.txt",
      size: 10,
      type: "text/plain",
    } as unknown as File;

    await expect(
      uploadVettingDocument({ ...base, deps: d, file }),
    ).rejects.toThrow(DocumentUploadError);
    expect(d.uploadToStorage).not.toHaveBeenCalled();
    expect(d.insertDocument).not.toHaveBeenCalled();
  });

  it("refuses a file over the size limit, and records nothing", async () => {
    const d = deps();

    await expect(
      uploadVettingDocument({
        ...base,
        deps: d,
        file: pdf("big.pdf", MAX_DOCUMENT_BYTES + 1),
      }),
    ).rejects.toThrow("10MB or smaller");
    expect(d.insertDocument).not.toHaveBeenCalled();
  });

  it("does not record a row when the file never reached storage", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const d = deps({
      uploadToStorage: vi.fn(async () => ({
        error: { message: "storage is full" },
      })),
    });

    await expect(
      uploadVettingDocument({ ...base, deps: d, file: pdf() }),
    ).rejects.toThrow(UPLOAD_FAILED_MESSAGE);
    expect(d.insertDocument).not.toHaveBeenCalled();
  });

  it("surfaces a failed row write rather than reporting success", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const d = deps({
      insertDocument: vi.fn(async () => ({
        error: { message: "row rejected" },
      })),
    });

    await expect(
      uploadVettingDocument({ ...base, deps: d, file: pdf() }),
    ).rejects.toThrow(UPLOAD_FAILED_MESSAGE);
  });
});

/**
 * A document SAVE has received is evidence, and may already have been
 * reviewed. Sending a file again never replaces one already on record: each
 * upload has its own path, and storage is never asked to overwrite.
 */
describe("a sent document is never replaced", () => {
  it("gives every upload its own path, even for the same file", async () => {
    const upload = uploadSpy();
    const d = deps({ uploadToStorage: upload });

    await uploadVettingDocument({ ...base, deps: d, file: pdf() });
    await uploadVettingDocument({ ...base, deps: d, file: pdf() });

    const [first, second] = upload.mock.calls.map((call) => call[0]);
    expect(first).not.toBe(second);
    expect(
      new Set(
        Array.from({ length: 50 }, () => buildStoragePath("o", "f", "a.pdf")),
      ).size,
    ).toBe(50);
  });

  it("never asks storage to overwrite", () => {
    expect(STORAGE_UPLOAD_OPTIONS.upsert).toBe(false);
  });
});
