import { beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({
  assignReviewer: vi.fn(async () => undefined),
  createReviewerNote: vi.fn(async () => undefined),
  saveExternalCheck: vi.fn(async () => undefined),
  updateApplicationStatus: vi.fn(async () => undefined),
}));

vi.mock("@/lib/review", () => actions);

import { POST as assignReviewer } from "./[id]/assign-reviewer/route";
import { POST as createNote } from "./[id]/notes/route";
import { POST as saveCheck } from "./[id]/external-checks/route";
import { POST as updateStatus } from "./[id]/status/route";

const routes = [
  {
    name: "assign reviewer",
    post: assignReviewer,
    action: actions.assignReviewer,
    body: { reviewer_id: "fixture-reviewer" },
  },
  {
    name: "reviewer note",
    post: createNote,
    action: actions.createReviewerNote,
    body: { note: "Fixture note", section: "overview" },
  },
  {
    name: "external check",
    post: saveCheck,
    action: actions.saveExternalCheck,
    body: { source: "website", status: "verified" },
  },
  {
    name: "application status",
    post: updateStatus,
    action: actions.updateApplicationStatus,
    body: { status: "under_review" },
  },
] as const;

describe("staff API access error responses", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  for (const route of routes) {
    it.each([
      ["Unauthorized", 401],
      ["Forbidden", 403],
      ["Invalid input", 400],
    ] as const)(`${route.name}: %s returns %i`, async (message, status) => {
      route.action.mockRejectedValueOnce(new Error(message));
      const request = {
        json: async () => route.body,
      } as unknown as Request;

      const response = await route.post(request, {
        params: { id: "fixture-application" },
      });

      expect(response.status).toBe(status);
      expect(await response.json()).toMatchObject({ error: message });
      expect(route.action).toHaveBeenCalledTimes(1);
    });
  }
});
