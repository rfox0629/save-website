// @vitest-environment node
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";

import { afterEach, describe, expect, it } from "vitest";

import {
  fetchPublicPage,
  isPublicAddress,
  PublicFetchError,
  type PublicFetchOptions,
} from "./public-fetch";

/**
 * The website check fetches an address a ministry typed. These tests pin down
 * that only the public web is ever reached, and that a slow, endless or
 * redirecting site cannot hold the check open.
 */

describe("isPublicAddress", () => {
  it.each([
    "0.0.0.0",
    "0.1.2.3",
    "10.0.0.1",
    "10.255.255.255",
    "100.64.0.1",
    "100.127.255.254",
    "127.0.0.1",
    "127.1.2.3",
    "169.254.169.254",
    "169.254.0.1",
    "172.16.0.1",
    "172.31.255.255",
    "192.0.0.8",
    "192.0.2.1",
    "192.88.99.1",
    "192.168.0.1",
    "198.18.0.1",
    "198.19.255.255",
    "198.51.100.7",
    "203.0.113.9",
    "224.0.0.1",
    "239.255.255.250",
    "240.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "[::1]",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:10.0.0.1",
    "::ffff:169.254.169.254",
    "::ffff:a9fe:a9fe",
    "::127.0.0.1",
    "64:ff9b::a9fe:a9fe",
    "64:ff9b::10.0.0.1",
    "64:ff9b:1::1",
    "100::1",
    "fc00::1",
    "fd12:3456:789a::1",
    "fe80::1",
    "fe80::1%en0",
    "fec0::1",
    "ff02::1",
    "2001::1",
    "2001:db8::1",
    "2002:7f00:1::1",
    "3fff::1",
    "",
    "localhost",
    "example.org",
    "999.1.1.1",
    "1.2.3",
  ])("refuses %s", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each([
    "1.1.1.1",
    "8.8.8.8",
    "93.184.215.14",
    "100.63.255.255",
    "100.128.0.1",
    "172.15.255.255",
    "172.32.0.1",
    "192.167.1.1",
    "192.169.0.1",
    "223.255.255.254",
    "2606:4700:4700::1111",
    "2a00:1450:4001:80b::200e",
    "::ffff:8.8.8.8",
    "64:ff9b::808:808",
  ])("allows %s", (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });
});

// ------------------------------------------------------------ local servers --

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

const servers: Array<{ close: () => void }> = [];

async function serve(handler: Handler) {
  const requests: IncomingMessage[] = [];
  const server = createServer((request, response) => {
    requests.push(request);
    handler(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push({
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  });

  return { port: (server.address() as AddressInfo).port, requests };
}

afterEach(() => {
  while (servers.length > 0) {
    servers.pop()!.close();
  }
});

async function refusal(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );

  expect(error).toBeInstanceOf(PublicFetchError);
  return (error as PublicFetchError).reason;
}

describe("fetchPublicPage refuses anything but the public web", () => {
  it("does not connect to this machine, by address or by name", async () => {
    const local = await serve((_request, response) => response.end("inside"));

    for (const url of [
      `http://127.0.0.1:${local.port}/`,
      "http://127.0.0.1/",
      "http://localhost/",
      `http://localhost:${local.port}/`,
      "http://[::1]/",
      "http://[::ffff:127.0.0.1]/",
      // Other spellings of 127.0.0.1 that URL parsing normalises.
      "http://2130706433/",
      "http://0x7f.1/",
      "http://0177.0.0.1/",
    ]) {
      expect(await refusal(fetchPublicPage(url)), url).toBe("not_public");
    }

    expect(local.requests).toHaveLength(0);
  });

  it("does not connect to link-local or private addresses", async () => {
    for (const url of [
      "http://169.254.169.254/latest/meta-data/",
      "http://10.0.0.1/",
      "http://192.168.1.1/admin",
      "http://[fe80::1]/",
      "http://[fd00::1]/",
    ]) {
      expect(await refusal(fetchPublicPage(url)), url).toBe("not_public");
    }
  });

  it("refuses a name that resolves inside, even alongside a public address", async () => {
    const resolve = async (name: string) =>
      name === "inside.example.test"
        ? ["10.0.0.5"]
        : ["93.184.215.14", "127.0.0.1"];

    expect(
      await refusal(
        fetchPublicPage("https://inside.example.test/", { resolve }),
      ),
    ).toBe("not_public");
    expect(
      await refusal(
        fetchPublicPage("https://mixed.example.test/", { resolve }),
      ),
    ).toBe("not_public");
  });

  it.each([
    "ftp://example.org/",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "data:text/html,hello",
    "http://user:secret@example.org/",
    "not a url",
  ])("refuses %s before resolving anything", async (url) => {
    let resolved = false;
    const reason = await refusal(
      fetchPublicPage(url, {
        resolve: async () => {
          resolved = true;
          return ["93.184.215.14"];
        },
      }),
    );

    expect(reason).toBe("invalid_url");
    expect(resolved).toBe(false);
  });

  it("refuses a non-standard port", async () => {
    expect(
      await refusal(
        fetchPublicPage("http://site.example.test:8080/", {
          resolve: async () => ["93.184.215.14"],
        }),
      ),
    ).toBe("not_public");
  });
});

/**
 * To exercise a real exchange, a local server stands in for a public site:
 * the test resolver maps `*.example.test` to it and the policy allows only
 * that one address. Everything else keeps the production rules.
 */
function standIn(port: number, extra: Partial<PublicFetchOptions> = {}) {
  return {
    allowAddress: (address: string) => address === "127.0.0.1",
    allowPort: (candidate: number) => candidate === port,
    resolve: async (name: string) =>
      name === "inside.example.test" ? ["10.0.0.5"] : ["127.0.0.1"],
    ...extra,
  } satisfies PublicFetchOptions;
}

describe("fetchPublicPage against a stand-in public site", () => {
  it("returns the page, connecting to the address it checked", async () => {
    const site = await serve((request, response) => {
      response.setHeader("content-type", "text/html");
      response.end(`<h1>Hello from ${request.headers.host}</h1>`);
    });

    // `site.example.test` does not exist in real DNS: the page can only have
    // come from the address the resolver returned and the policy approved.
    const page = await fetchPublicPage(
      `http://site.example.test:${site.port}/`,
      standIn(site.port),
    );

    expect(page.ok).toBe(true);
    expect(page.status).toBe(200);
    expect(page.body).toBe(
      `<h1>Hello from site.example.test:${site.port}</h1>`,
    );
    expect(page.truncated).toBe(false);
  });

  it("reports an error status without throwing", async () => {
    const site = await serve((_request, response) => {
      response.statusCode = 404;
      response.end("missing");
    });

    const page = await fetchPublicPage(
      `http://site.example.test:${site.port}/`,
      standIn(site.port),
    );

    expect(page.ok).toBe(false);
    expect(page.status).toBe(404);
  });

  it("follows a few redirects to public addresses", async () => {
    const site = await serve((request, response) => {
      const hop = Number(
        new URL(request.url!, "http://x").searchParams.get("hop") ?? 0,
      );

      if (hop < 2) {
        response.statusCode = 302;
        response.setHeader("location", `/?hop=${hop + 1}`);
        response.end();
        return;
      }

      response.end("arrived");
    });

    const page = await fetchPublicPage(
      `http://site.example.test:${site.port}/`,
      standIn(site.port),
    );

    expect(page.body).toBe("arrived");
    expect(page.finalUrl).toBe(`http://site.example.test:${site.port}/?hop=2`);
    expect(site.requests).toHaveLength(3);
  });

  it("stops after the redirect limit", async () => {
    const site = await serve((_request, response) => {
      response.statusCode = 301;
      response.setHeader("location", "/again");
      response.end();
    });

    expect(
      await refusal(
        fetchPublicPage(
          `http://site.example.test:${site.port}/`,
          standIn(site.port),
        ),
      ),
    ).toBe("too_many_redirects");
    // The first request and three redirects; never a fifth.
    expect(site.requests).toHaveLength(4);
  });

  it.each([
    ["a private name", "http://inside.example.test/", "not_public"],
    [
      "a link-local address",
      "http://169.254.169.254/latest/meta-data/",
      "not_public",
    ],
    ["a loopback address on another port", "http://127.0.0.1:1/", "not_public"],
    ["another scheme", "file:///etc/passwd", "invalid_url"],
  ])("refuses a redirect to %s", async (_label, location, reason) => {
    const site = await serve((_request, response) => {
      response.statusCode = 302;
      response.setHeader("location", location);
      response.end();
    });

    expect(
      await refusal(
        fetchPublicPage(
          `http://site.example.test:${site.port}/`,
          standIn(site.port),
        ),
      ),
    ).toBe(reason);
    expect(site.requests).toHaveLength(1);
  });

  it("gives up on a site that never answers", async () => {
    const site = await serve(() => {
      // Never respond.
    });
    const started = Date.now();

    expect(
      await refusal(
        fetchPublicPage(
          `http://site.example.test:${site.port}/`,
          standIn(site.port, { timeoutMs: 300 }),
        ),
      ),
    ).toBe("timeout");
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it("gives up on a body that never finishes", async () => {
    const site = await serve((_request, response) => {
      response.writeHead(200, { "content-type": "text/html" });
      response.write("<html>");
      // …and never end.
    });

    expect(
      await refusal(
        fetchPublicPage(
          `http://site.example.test:${site.port}/`,
          standIn(site.port, { timeoutMs: 300 }),
        ),
      ),
    ).toBe("timeout");
  });

  it("reads no more than the size cap", async () => {
    const site = await serve((_request, response) => {
      response.end("x".repeat(256 * 1024));
    });

    const page = await fetchPublicPage(
      `http://site.example.test:${site.port}/`,
      standIn(site.port, { maxBytes: 1024 }),
    );

    expect(page.truncated).toBe(true);
    expect(page.body).toHaveLength(1024);
  });

  it("caps a compressed body by its decompressed size", async () => {
    const site = await serve((_request, response) => {
      response.setHeader("content-encoding", "gzip");
      response.end(gzipSync(Buffer.alloc(4 * 1024 * 1024, "a")));
    });

    const page = await fetchPublicPage(
      `http://site.example.test:${site.port}/`,
      standIn(site.port, { maxBytes: 4096 }),
    );

    expect(page.truncated).toBe(true);
    expect(page.body).toHaveLength(4096);
  });

  it("decodes a gzip page", async () => {
    const site = await serve((_request, response) => {
      response.setHeader("content-encoding", "gzip");
      response.end(gzipSync("<p>Statement of faith</p>"));
    });

    const page = await fetchPublicPage(
      `http://site.example.test:${site.port}/`,
      standIn(site.port),
    );

    expect(page.body).toBe("<p>Statement of faith</p>");
  });
});
