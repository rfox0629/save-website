import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Throwaway identities for one E2E run against the local stack. Passwords are
 * generated per run and kept only in e2e/.state (gitignored), so nothing that
 * resembles a credential is committed or reused.
 */
export type Identity = {
  email: string;
  password: string;
  displayName: string;
  role: "admin" | "reviewer" | "ministry" | "donor";
  /** Staff only: the key their authenticator app would hold. */
  totpSecret?: string;
  userId?: string;
};

export type RunState = {
  runId: string;
  author: Identity;
  reviewer: Identity;
  ministry: Identity & { organizationName: string; ein: string };
  otherMinistry: Identity & {
    organizationId?: string;
    applicationId?: string;
  };
  donor: Identity;
  /** Filled in as the journey progresses. */
  applicationId?: string;
  organizationId?: string;
  briefSlug?: string;
  voiceInviteUrls?: string[];
};

const STATE_DIR = path.join(__dirname, "..", ".state");
const STATE_FILE = path.join(STATE_DIR, "run.json");

function password() {
  return `E2e-${randomBytes(12).toString("base64url")}`;
}

function einFor(seed: string) {
  const digits = seed.replace(/\D/g, "").padEnd(9, "7").slice(0, 9);
  return `${digits.slice(0, 2)}-${digits.slice(2)}`;
}

export function newRunState(): RunState {
  const runId = randomUUID().slice(0, 8);
  const tag = (label: string) => `e2e-${label}-${runId}@example.test`;

  return {
    runId,
    author: {
      email: tag("author"),
      password: password(),
      displayName: "E2E Brief Author",
      role: "admin",
    },
    reviewer: {
      email: tag("reviewer"),
      password: password(),
      displayName: "E2E Independent Reviewer",
      role: "reviewer",
    },
    ministry: {
      email: tag("ministry"),
      password: password(),
      displayName: "E2E Ministry",
      role: "ministry",
      organizationName: `E2E Test Ministry ${runId}`,
      ein: einFor(`${Date.now()}`),
    },
    otherMinistry: {
      email: tag("other-ministry"),
      password: password(),
      displayName: "E2E Other Ministry",
      role: "ministry",
    },
    donor: {
      email: tag("donor"),
      password: password(),
      displayName: "E2E Donor",
      role: "donor",
    },
  };
}

export function saveRunState(state: RunState) {
  if (!existsSync(STATE_DIR)) {
    mkdirSync(STATE_DIR, { recursive: true });
  }

  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

export function loadRunState(): RunState {
  if (!existsSync(STATE_FILE)) {
    throw new Error("E2E run state is missing; global setup did not run.");
  }

  return JSON.parse(readFileSync(STATE_FILE, "utf8")) as RunState;
}

export function updateRunState(patch: Partial<RunState>) {
  const next = { ...loadRunState(), ...patch };
  saveRunState(next);
  return next;
}
