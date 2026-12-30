import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MinistryDocumentCenter } from "@/components/forms/ministry-document-center";

/**
 * The document center adds evidence to a ministry's record. A new upload is
 * always a new file: it never replaces one SAVE already holds, even when the
 * name is the same.
 */

const upload =
  vi.fn<
    (
      path: string,
      file: File,
      options: Record<string, unknown>,
    ) => Promise<{ error: null }>
  >();
const insert =
  vi.fn<(row: Record<string, unknown>) => Promise<{ error: null }>>();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    from: () => ({ insert }),
    storage: { from: () => ({ upload }) },
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  upload.mockResolvedValue({ error: null });
  insert.mockResolvedValue({ error: null });
});

async function uploadOnce(name: string) {
  const user = userEvent.setup();
  const { container, unmount } = render(
    <MinistryDocumentCenter
      applicationId="app-1"
      documents={[]}
      organizationId="org-1"
      uploadsClosed={false}
      userId="ministry-user-1"
    />,
  );
  const input = container.querySelector(
    'input[type="file"]',
  ) as HTMLInputElement;

  await user.upload(
    input,
    new File(["%PDF-1.4"], name, { type: "application/pdf" }),
  );
  await user.click(screen.getByRole("button", { name: "Upload document" }));
  await waitFor(() => expect(insert).toHaveBeenCalled());
  unmount();
}

describe("uploading from the document center", () => {
  it("stores each upload at a new path inside the organisation's folder, without overwriting", async () => {
    await uploadOnce("Annual Report.pdf");
    await uploadOnce("Annual Report.pdf");

    expect(upload).toHaveBeenCalledTimes(2);
    const [first, second] = upload.mock.calls.map((call) => call[0]);

    for (const call of upload.mock.calls) {
      expect(call[0]).toMatch(
        /^org-1\/documents\/990\/[0-9a-f-]{32,36}-Annual-Report\.pdf$/,
      );
      expect(call[2]).toEqual({ cacheControl: "3600", upsert: false });
    }
    expect(first).not.toBe(second);

    // The recorded row points at the file that was actually stored.
    expect(insert.mock.calls[0]![0]).toMatchObject({
      file_name: "Annual Report.pdf",
      reviewed: false,
      storage_path: first,
    });
  });
});

it("offers no upload once SAVE has recorded its decision (M-11)", () => {
  const { container } = render(
    <MinistryDocumentCenter
      applicationId="app-1"
      documents={[]}
      organizationId="org-1"
      uploadsClosed
      userId="ministry-user-1"
    />,
  );

  expect(container.querySelector('input[type="file"]')).toBeNull();
  expect(screen.queryByRole("button", { name: "Upload document" })).toBeNull();
});
