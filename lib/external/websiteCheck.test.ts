// @vitest-environment node
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The website check runs on SAVE's server against the address a ministry
 * typed into its inquiry. It must check public websites only: an address on
 * this machine is recorded as not checked, and no request reaches it.
 */

const recorded = vi.hoisted(() => ({
  inserts: [] as Array<Record<string, unknown>>,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      delete: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
      insert: async (row: Record<string, unknown>) => {
        recorded.inserts.push(row);
        return { error: null };
      },
    }),
  }),
}));

import { checkWebsite } from "./websiteCheck";

const closers: Array<() => void> = [];

async function serve(html: string) {
  const requests: IncomingMessage[] = [];
  const server = createServer((request, response) => {
    requests.push(request);
    response.setHeader("content-type", "text/html");
    response.end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(() => {
    server.closeAllConnections();
    server.close();
  });

  return { port: (server.address() as AddressInfo).port, requests };
}

beforeEach(() => {
  recorded.inserts.length = 0;
});

afterEach(() => {
  while (closers.length > 0) {
    closers.pop()!();
  }
});

const MINISTRY_PAGE =
  "<h1>The gospel of Jesus Christ</h1><a>Statement of faith</a><a>Our staff</a>";

describe("checkWebsite", () => {
  it.each([
    (port: number) => `http://127.0.0.1:${port}/`,
    (port: number) => `localhost:${port}`,
    (port: number) => `http://[::ffff:127.0.0.1]:${port}/`,
  ])("never fetches an address on this machine (%#)", async (address) => {
    const local = await serve(MINISTRY_PAGE);

    const result = await checkWebsite(address(local.port), "app-1");

    expect(local.requests).toHaveLength(0);
    expect(result.status).toBe("flag");
    expect(result.summary).toMatch(/not a public website/);
    expect(recorded.inserts).toHaveLength(1);
    expect(recorded.inserts[0]).toMatchObject({
      application_id: "app-1",
      source: "website",
      status: "flag",
    });
  });

  it("records a link-local address as not checked", async () => {
    const result = await checkWebsite("http://169.254.169.254/", "app-1");

    expect(result.status).toBe("flag");
    expect(result.summary).toMatch(/not a public website/);
  });

  it("reads a public page and records what it found", async () => {
    const site = await serve(MINISTRY_PAGE);

    // A local server standing in for the ministry's public site.
    const result = await checkWebsite(
      `http://ministry.example.test:${site.port}/`,
      "app-1",
      {
        allowAddress: (address) => address === "127.0.0.1",
        allowPort: (port) => port === site.port,
        resolve: async () => ["127.0.0.1"],
      },
    );

    expect(site.requests).toHaveLength(1);
    expect(result).toMatchObject({
      doctrinal_found: true,
      gospel_found: true,
      staff_found: true,
      status: "pass",
    });
    expect(recorded.inserts[0]).toMatchObject({
      source: "website",
      status: "pass",
    });
  });
});
