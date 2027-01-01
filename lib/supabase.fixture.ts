import type { BriefDocumentInputs } from "@/lib/brief-document-inputs";
import { CONFIDENTIALITY_VERSION } from "@/lib/confidentiality";

/**
 * Stand-ins for the two Supabase clients, for unit tests of staff code: the
 * signed-in person's session, and the service-role client. SAVE's own access
 * checks and plans run for real on top of them. All data is fictional.
 *
 *   vi.mock("@/lib/supabase/admin", async () => {
 *     const { supabase } = await import("@/lib/supabase.fixture");
 *     return { createAdminClient: () => supabase.admin };
 *   });
 */

type Row = Record<string, unknown>;
type DbError = { code: string; message: string };
type Reply = { data?: unknown; error?: DbError | null };

export const APP = "app-1";

export const FIXTURE_ACTOR = {
  email: "reviewer-1@example.test",
  id: "reviewer-1",
  name: "E2E reviewer",
};

/** An assessment with a saved Brief and nothing unusual on record. */
export function briefInputs(
  change: Partial<BriefDocumentInputs> = {},
): BriefDocumentInputs {
  return {
    brief: {
      cautions: [],
      commendations: ["E2E fixture commendation."],
      generated_at: "2026-12-01T00:00:00.000Z",
      headline: "E2E fixture headline",
      include_voice_alignment: false,
      ministry_description: "E2E fixture description.",
      rationale: null,
      recommendation_level: "Recommended",
      voice_alignment_statement: null,
    },
    checks: [],
    organization: {
      countries: ["United States"],
      focus: ["Discipleship"],
      founded: 2010,
      name: "E2E Fixture Ministry",
      state: "IL",
    },
    record: {
      application_status: "under_review",
      complete_application_received: true,
      documents: 2,
      inquiry_approved: true,
      notes: 1,
      open_flags: 1,
      scores: 1,
      unreviewed_documents: 1,
    },
    ...change,
  };
}

class FakeSupabase {
  /** What a colleague does right after a database function has answered. */
  afterCall: (() => void) | null = null;
  /** Every database function called, except the read of the Brief's inputs. */
  calls: Array<{ name: string; params: Row }> = [];
  /** Tables whose reads fail. */
  failing = new Set<string>();
  /** What `brief_document_inputs` returns. */
  inputs: BriefDocumentInputs | null = briefInputs();
  /** Links to files that were made. */
  links: string[] = [];
  /** Answers of the next database functions, in order; then `{}`. */
  replies: Reply[] = [];
  tables: Record<string, Row[]> = {};
  /** Every direct write to a table. */
  writes: Array<{ table: string; type: string; values: unknown }> = [];

  private level = "aal2";
  private profile: Row | null = null;
  private user: (Row & { id: string }) | null = null;

  reset() {
    this.afterCall = null;
    this.calls = [];
    this.failing.clear();
    this.inputs = briefInputs();
    this.level = "aal2";
    this.links = [];
    this.profile = null;
    this.replies = [];
    this.tables = {};
    this.user = null;
    this.writes = [];
  }

  /** Signs someone in; staff fully, unless `change` says otherwise. */
  signInAs(
    role: "admin" | "donor" | "ministry" | "reviewer" | null,
    change: { authenticators?: number; level?: string; profile?: Row } = {},
  ) {
    const id = `${role ?? "nobody"}-1`;
    this.level = change.level ?? "aal2";
    this.user = {
      email: `${id}@example.test`,
      factors: Array.from({ length: change.authenticators ?? 1 }, (_, n) => ({
        id: `factor-${n + 1}`,
        status: "verified",
      })),
      id,
    };
    this.profile = role && {
      confidentiality_version: CONFIDENTIALITY_VERSION,
      deactivated_at: null,
      display_name: `E2E ${role}`,
      id,
      organization_id: role === "ministry" ? "org-1" : null,
      role,
      ...change.profile,
    };

    return { email: this.user.email, id, name: this.profile?.display_name };
  }

  /** The parameters of the only database function called, by its name. */
  onlyCall(name: string) {
    if (this.calls.length !== 1 || this.calls[0].name !== name) {
      throw new Error(
        `Expected one call of ${name}, not [${this.calls.map((call) => call.name).join(", ")}]`,
      );
    }

    return this.calls[0].params as Row & {
      p_plan: {
        document: Row & { externalChecks: { rows: Row[] } };
        hash: string;
        inputs: BriefDocumentInputs;
      } | null;
    };
  }

  async rpc(name: string, params: Row) {
    if (name === "brief_document_inputs") {
      return { data: this.inputs, error: null };
    }

    // As the database does: a declared conflict covers the ministry's every
    // application, whatever the person says later.
    if (name === "staff_conflicts") {
      if (this.failing.has("assessment_declarations")) {
        return { data: null, error: { code: "XX000", message: "E2E" } };
      }
      const applications = this.tables.applications ?? [];
      const ministryOf = (id: unknown) =>
        applications.find((row) => row.id === id)?.organization_id ?? id;
      const closed = (this.tables.assessment_declarations ?? [])
        .filter(
          (row) =>
            row.declarant_id === params.p_person_id &&
            row.has_disqualifying_conflict,
        )
        .map((row) => row.application_id);

      return {
        data: [
          ...closed,
          ...applications
            .filter((row) =>
              closed.some((id) => ministryOf(id) === ministryOf(row.id)),
            )
            .map((row) => row.id),
        ],
        error: null,
      };
    }

    this.calls.push({ name, params });
    const { data = {}, error = null } = this.replies.shift() ?? {};
    this.afterCall?.();

    return { data: error ? null : data, error };
  }

  readonly admin = {
    from: (table: string) => this.query(table, this.tables[table] ?? []),
    rpc: (name: string, params: Row) => this.rpc(name, params),
    storage: {
      from: () => ({
        createSignedUrl: async (path: string) => {
          this.links.push(path);
          return { data: { signedUrl: `https://files.example.test/${path}` } };
        },
        download: async () => ({ data: new Blob(["E2E"]), error: null }),
      }),
    },
  } as never;

  readonly session = {
    auth: {
      getUser: async () => ({ data: { user: this.user } }),
      mfa: {
        getAuthenticatorAssuranceLevel: async () => ({
          data: { currentLevel: this.level },
        }),
      },
    },
    from: (table: string) =>
      this.query(
        table,
        table === "profiles" && this.profile
          ? [this.profile]
          : (this.tables[table] ?? []),
      ),
  } as never;

  private query(table: string, all: Row[]) {
    let rows = all;
    let head = false;
    const error = this.failing.has(table)
      ? { code: "XX000", message: "E2E: simulated read failure" }
      : null;
    const write = (type: string) => (values?: unknown) => {
      this.writes.push({ table, type, values });
      rows = [{ id: `new-${table}`, ...(values as Row) }];
      return query;
    };
    const one = async () => ({ data: error ? null : (rows[0] ?? null), error });
    const query = {
      delete: write("delete"),
      eq: (column: string, value: unknown) => {
        rows = rows.filter((row) => row[column] === value);
        return query;
      },
      in: (column: string, values: unknown[]) => {
        rows = rows.filter((row) => values.includes(row[column]));
        return query;
      },
      insert: write("insert"),
      like: () => query,
      limit: () => query,
      maybeSingle: one,
      order: () => query,
      select: (_columns?: string, options?: { head?: boolean }) => {
        head = options?.head ?? false;
        return query;
      },
      single: one,
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve({
          count: error ? null : rows.length,
          data: error || head ? null : rows,
          error,
        }).then(resolve),
      update: write("update"),
      upsert: write("upsert"),
    };

    return query;
  }
}

export const supabase = new FakeSupabase();
