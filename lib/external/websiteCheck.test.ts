// @vitest-environment node
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The website check runs on SAVE's server against the address a ministry
 * typed into its inquiry. It must check public websites only: an address on
 * this machine is reported as not checked, and no request reaches it.
 */

vi.mock("server-only", () => ({}));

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

    const results = await checkWebsite(address(local.port));

    expect(local.requests).toHaveLength(0);
    expect(results).toEqual([
      expect.objectContaining({
        source: "website",
        status: "flag",
        summary: expect.stringMatching(/not a public website/),
      }),
    ]);
  });

  it("reports a link-local address as not checked", async () => {
    const [result] = await checkWebsite("http://169.254.169.254/");

    expect(result.status).toBe("flag");
    expect(result.summary).toMatch(/not a public website/);
  });

  it("reads a public page and reports what it found", async () => {
    const site = await serve(MINISTRY_PAGE);

    // A local server standing in for the ministry's public site.
    const [result] = await checkWebsite(
      `http://ministry.example.test:${site.port}/`,
      {
        allowAddress: (address) => address === "127.0.0.1",
        allowPort: (port) => port === site.port,
        resolve: async () => ["127.0.0.1"],
      },
    );

    expect(site.requests).toHaveLength(1);
    expect(result).toMatchObject({
      raw_result: {
        checks: {
          doctrinal_found: true,
          gospel_found: true,
          staff_found: true,
        },
      },
      source: "website",
      status: "pass",
    });
  });
});
