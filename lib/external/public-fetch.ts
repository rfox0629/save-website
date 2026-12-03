import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import type { Readable } from "node:stream";
import zlib from "node:zlib";

/**
 * Fetching a page from an address someone outside SAVE supplied.
 *
 * A ministry types its own website address, and the server then fetches it.
 * That request must only ever reach the public web: never this server's own
 * machine, the network it sits on, or anything else that is reachable only
 * from the inside. So:
 *
 * - only http(s), on the default port, with no credentials in the address;
 * - the host is resolved here, every address it resolves to must be public,
 *   and the connection is made to the address that was checked (the request
 *   cannot be steered elsewhere by a second, different DNS answer);
 * - redirects are followed by hand, a few at most, and each target is checked
 *   the same way;
 * - the whole exchange has one deadline, and the body read is capped.
 */

export class PublicFetchError extends Error {
  constructor(
    message: string,
    readonly reason:
      | "invalid_url"
      | "not_public"
      | "too_many_redirects"
      | "timeout"
      | "network",
  ) {
    super(message);
    this.name = "PublicFetchError";
  }
}

export type PublicPage = {
  body: string;
  /** The address the body came from, after any redirects. */
  finalUrl: string;
  ok: boolean;
  status: number;
  /** True when the body was cut off at `maxBytes`. */
  truncated: boolean;
};

export type PublicFetchOptions = {
  maxBytes?: number;
  maxRedirects?: number;
  timeoutMs?: number;
  /**
   * For tests only: what counts as a reachable address and port, and how
   * names resolve. Production code passes none of these.
   */
  allowAddress?: (address: string) => boolean;
  allowPort?: (port: number) => boolean;
  resolve?: (hostname: string) => Promise<string[]>;
};

const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_REDIRECTS = 3;
const DEFAULT_TIMEOUT_MS = 10_000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const USER_AGENT = "Mozilla/5.0 (compatible; website-check)";

// ---------------------------------------------------------------- addresses --

function parseIPv4(address: string): number[] | null {
  if (isIP(address) !== 4) {
    return null;
  }

  return address.split(".").map(Number);
}

/** Eight 16-bit groups, with any embedded dotted IPv4 tail expanded. */
function parseIPv6(input: string): number[] | null {
  const address = input.replace(/^\[|\]$/g, "").split("%")[0]!;

  if (isIP(address) !== 6) {
    return null;
  }

  let text = address.toLowerCase();
  const dotted = text.match(/(\d+\.\d+\.\d+\.\d+)$/);

  if (dotted) {
    const v4 = parseIPv4(dotted[1]!);

    if (!v4) {
      return null;
    }

    text =
      text.slice(0, -dotted[1]!.length) +
      `${((v4[0]! << 8) | v4[1]!).toString(16)}:${((v4[2]! << 8) | v4[3]!).toString(16)}`;
  }

  const [head, tail] = text.split("::") as [string, string | undefined];
  const headGroups = head ? head.split(":") : [];
  const tailGroups = tail ? tail.split(":") : [];
  const missing = 8 - headGroups.length - tailGroups.length;

  if (tail === undefined && missing !== 0) {
    return null;
  }

  const groups = [
    ...headGroups,
    ...Array<string>(tail === undefined ? 0 : missing).fill("0"),
    ...tailGroups,
  ].map((group) => parseInt(group, 16));

  return groups.length === 8 && groups.every((g) => g >= 0 && g <= 0xffff)
    ? groups
    : null;
}

function isPublicIPv4([a, b, c]: number[]): boolean {
  if (a === undefined || b === undefined || c === undefined) {
    return false;
  }

  return !(
    a === 0 || // "this" network
    a === 10 || // private
    (a === 100 && b >= 64 && b <= 127) || // shared address space (CGNAT)
    a === 127 || // loopback
    (a === 169 && b === 254) || // link-local, including cloud metadata
    (a === 172 && b >= 16 && b <= 31) || // private
    (a === 192 && b === 0 && c === 0) || // IETF protocol assignments
    (a === 192 && b === 0 && c === 2) || // documentation
    (a === 192 && b === 88 && c === 99) || // 6to4 relay anycast
    (a === 192 && b === 168) || // private
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    (a === 198 && b === 51 && c === 100) || // documentation
    (a === 203 && b === 0 && c === 113) || // documentation
    a >= 224 // multicast, reserved and broadcast
  );
}

function isPublicIPv6(groups: number[]): boolean {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const embeddedV4 = [g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff];

  // ::ffff:a.b.c.d (IPv4-mapped) and 64:ff9b::a.b.c.d (NAT64) reach an IPv4
  // address, so they are exactly as public as that address.
  if (
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0xffff
  ) {
    return isPublicIPv4(embeddedV4);
  }

  if (
    g0 === 0x64 &&
    g1 === 0xff9b &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0
  ) {
    return isPublicIPv4(embeddedV4);
  }

  // Only global unicast (2000::/3) is public at all; within it, refuse the
  // special-purpose blocks.
  if ((g0 & 0xe000) !== 0x2000) {
    return false; // ::, ::1, fc00::/7, fe80::/10, ff00::/8 and the rest
  }

  if (g0 === 0x2001 && g1 < 0x0200) {
    return false; // 2001::/23 IETF protocol assignments (Teredo, ORCHID, …)
  }

  if (g0 === 0x2001 && g1 === 0x0db8) {
    return false; // documentation
  }

  if (g0 === 0x2002) {
    return false; // 6to4: tunnels to an arbitrary IPv4 address
  }

  if (g0 === 0x3fff && g1 < 0x1000) {
    return false; // documentation (3fff::/20)
  }

  return true;
}

/**
 * True only for a unicast address on the public internet. Anything that is
 * not a well-formed IP address is not public.
 */
export function isPublicAddress(address: string): boolean {
  const v4 = parseIPv4(address);

  if (v4) {
    return isPublicIPv4(v4);
  }

  const v6 = parseIPv6(address);

  return v6 ? isPublicIPv6(v6) : false;
}

// --------------------------------------------------------------------- URLs --

/** Accepts what a person types ("example.org") as well as a full address. */
export function toWebsiteUrl(input: string): string {
  const trimmed = input.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function assertFetchableUrl(
  raw: string,
  allowPort: (port: number) => boolean,
): URL {
  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    throw new PublicFetchError(
      "The website address is not valid.",
      "invalid_url",
    );
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new PublicFetchError(
      "Only http and https website addresses can be checked.",
      "invalid_url",
    );
  }

  if (url.username || url.password) {
    throw new PublicFetchError(
      "A website address with a username or password cannot be checked.",
      "invalid_url",
    );
  }

  if (url.port !== "" && !allowPort(Number(url.port))) {
    throw new PublicFetchError(
      "Only websites on the standard web ports can be checked.",
      "not_public",
    );
  }

  return url;
}

function defaultResolve(hostname: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    dnsLookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
      if (error) {
        reject(error);
        return;
      }

      resolve((addresses as LookupAddress[]).map((entry) => entry.address));
    });
  });
}

/**
 * Resolves the host and returns the addresses to connect to, IPv4 first (many
 * serverless hosts have no IPv6 route out). Every address the name resolves
 * to must be allowed: a name that also points inside is refused outright
 * rather than tried address by address.
 */
async function resolvePublicAddresses(
  hostname: string,
  resolve: (hostname: string) => Promise<string[]>,
  allowAddress: (address: string) => boolean,
): Promise<string[]> {
  const bare = hostname.replace(/^\[|\]$/g, "");

  if (isIP(bare)) {
    if (!allowAddress(bare)) {
      throw new PublicFetchError(
        "The website address is not a public website.",
        "not_public",
      );
    }

    return [bare];
  }

  let addresses: string[];

  try {
    addresses = await resolve(bare);
  } catch {
    throw new PublicFetchError("The website could not be found.", "network");
  }

  if (addresses.length === 0 || !addresses.every(allowAddress)) {
    throw new PublicFetchError(
      "The website address is not a public website.",
      "not_public",
    );
  }

  return [
    ...addresses.filter((address) => isIP(address) === 4),
    ...addresses.filter((address) => isIP(address) === 6),
  ];
}

// ------------------------------------------------------------------ request --

function decode(response: IncomingMessage): Readable {
  const encoding = String(response.headers["content-encoding"] ?? "")
    .trim()
    .toLowerCase();

  if (encoding === "gzip" || encoding === "x-gzip") {
    return response.pipe(zlib.createGunzip());
  }

  if (encoding === "deflate") {
    return response.pipe(zlib.createInflate());
  }

  if (encoding === "br") {
    return response.pipe(zlib.createBrotliDecompress());
  }

  return response;
}

type RawResponse = {
  body: string;
  location: string | null;
  status: number;
  truncated: boolean;
};

function requestOnce(
  url: URL,
  addresses: string[],
  options: { maxBytes: number; signal: AbortSignal },
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const settle = (outcome: () => void) => {
      if (!settled) {
        settled = true;
        outcome();
      }
    };
    const fail = (error: unknown) => settle(() => reject(error));
    const succeed = (value: RawResponse) => settle(() => resolve(value));

    if (options.signal.aborted) {
      fail(new Error("aborted"));
      return;
    }

    options.signal.addEventListener("abort", () => fail(new Error("aborted")), {
      once: true,
    });

    // The connection goes only to the addresses that were checked, whatever
    // DNS says by the time the socket opens.
    const entries = addresses.map((address) => ({
      address,
      family: isIP(address),
    }));
    const pinnedLookup = ((
      _hostname: string,
      lookupOptions: { all?: boolean },
      callback: (...args: unknown[]) => void,
    ) => {
      if (lookupOptions?.all) {
        callback(null, entries);
        return;
      }

      callback(null, entries[0]!.address, entries[0]!.family);
    }) as unknown as LookupFunction;

    const client = url.protocol === "https:" ? https : http;
    const request = client.request(
      url,
      {
        headers: {
          accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
          "accept-encoding": "gzip, deflate, br",
          "user-agent": USER_AGENT,
        },
        lookup: pinnedLookup,
        method: "GET",
        signal: options.signal,
      },
      (response) => {
        const status = response.statusCode ?? 0;

        if (REDIRECT_STATUSES.has(status)) {
          response.resume();
          succeed({
            body: "",
            location: response.headers.location ?? null,
            status,
            truncated: false,
          });
          return;
        }

        const chunks: Buffer[] = [];
        let received = 0;
        let truncated = false;
        const body = () => Buffer.concat(chunks).toString("utf8");
        const stream = decode(response);

        stream.on("data", (chunk: Buffer) => {
          if (settled) {
            return;
          }

          const room = options.maxBytes - received;

          if (chunk.length >= room) {
            chunks.push(chunk.subarray(0, room));
            truncated = true;
            succeed({ body: body(), location: null, status, truncated });
            response.destroy();
            return;
          }

          chunks.push(chunk);
          received += chunk.length;
        });
        stream.on("end", () =>
          succeed({ body: body(), location: null, status, truncated }),
        );
        stream.on("error", fail);
        response.on("error", fail);
        response.on("close", () => {
          if (!response.complete) {
            fail(new Error("The connection closed before the page arrived."));
          }
        });
      },
    );

    request.on("error", fail);
    request.end();
  });
}

/**
 * GET a page from the public web, following at most `maxRedirects` redirects,
 * each of which must itself lead to a public address. Resolves with any HTTP
 * status (check `ok`); rejects with a `PublicFetchError` when the address may
 * not be fetched, cannot be reached, or takes longer than `timeoutMs` in all.
 */
export async function fetchPublicPage(
  input: string,
  options: PublicFetchOptions = {},
): Promise<PublicPage> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const allowAddress = options.allowAddress ?? isPublicAddress;
  const allowPort = options.allowPort ?? (() => false);
  const resolve = options.resolve ?? defaultResolve;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let url = assertFetchableUrl(input, allowPort);

    for (let redirects = 0; ; redirects += 1) {
      const addresses = await resolvePublicAddresses(
        url.hostname,
        resolve,
        allowAddress,
      );

      const response = await requestOnce(url, addresses, {
        maxBytes,
        signal: controller.signal,
      });

      if (response.location === null) {
        return {
          body: response.body,
          finalUrl: url.toString(),
          ok: response.status >= 200 && response.status < 300,
          status: response.status,
          truncated: response.truncated,
        };
      }

      if (redirects >= maxRedirects) {
        throw new PublicFetchError(
          "The website redirected too many times.",
          "too_many_redirects",
        );
      }

      let next: string;

      try {
        next = new URL(response.location, url).toString();
      } catch {
        throw new PublicFetchError(
          "The website redirected to an invalid address.",
          "invalid_url",
        );
      }

      url = assertFetchableUrl(next, allowPort);
    }
  } catch (error) {
    if (error instanceof PublicFetchError) {
      throw error;
    }

    if (controller.signal.aborted) {
      throw new PublicFetchError(
        "The website took too long to respond.",
        "timeout",
      );
    }

    throw new PublicFetchError("The website could not be reached.", "network");
  } finally {
    clearTimeout(timer);
  }
}
