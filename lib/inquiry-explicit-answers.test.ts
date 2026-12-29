import { describe, expect, it } from "vitest";

import {
  discernmentSchema,
  EXPLICIT_ANSWERS_MARKER,
  financialsSchema,
  fruitAndReachSchema,
  inquiryDefaultValues,
  inquiryFormSchema,
  inquiryStepSchemas,
  leadershipSchema,
  organizationIdentitySchema,
  REFERRAL_SOURCE_OTHER_MAX_LENGTH,
  RETIRED_INQUIRY_DEFAULTS,
  theologicalFoundationSchema,
  type InquiryFormValues,
} from "@/lib/inquiry";
import { mapDraftToPersistence } from "@/lib/inquiry-persistence";
import { answersMatchingRetiredDefaults } from "@/lib/staff-inquiry";
import type { Database } from "@/lib/supabase/types";

type InquiryRow = Database["public"]["Tables"]["inquiry_responses"]["Row"];

const DOCTRINAL = [
  "denomination",
  "scripture_position",
  "gospel_clarity",
  "baptism_position",
  "doctrinal_statement_public",
] as const;
const COMPLIANCE = [
  "entity_type",
  "state_of_incorporation",
  "annual_revenue_range",
  "files_990",
  "audit_level",
  "board_approved_budget",
  "board_compensated",
] as const;
const RISK = [
  "legal_action",
  "moral_failure",
  "financial_investigation",
] as const;
const LEADERSHIP_AND_REACH = [
  "ordination_status",
  "theological_education",
  "board_size",
  "years_in_role",
  "year_founded",
  "geographic_scope",
  "annual_reach",
  "has_references",
  "referral_source",
] as const;

function issuesFor(
  schema: {
    safeParse: (value: unknown) => {
      error?: { issues: { path: PropertyKey[]; message: string }[] };
    };
  },
  values: Record<string, unknown>,
) {
  const result = schema.safeParse(values);
  return new Map(
    (result.error?.issues ?? []).map((issue) => [
      String(issue.path[0]),
      issue.message,
    ]),
  );
}

/** A complete inquiry with every answer chosen; used to vary one at a time. */
const chosen: InquiryFormValues = {
  annual_reach: 120,
  annual_revenue_range: "Under $100K",
  attestation_complete: true,
  attestation_research: true,
  audit_level: "No audit",
  baptism_position: "Believer baptism only",
  board_approved_budget: false,
  board_compensated: "None compensated",
  board_size: 3,
  countries: [],
  dba_name: "",
  denomination: "Non-denominational",
  doctrinal_statement_public: false,
  doctrinal_statement_url: "",
  ein: "12-3456789",
  entity_type: "501(c)(3)",
  files_990: "Exempt",
  financial_investigation: false,
  funding_rationale: "E2E fixture rationale for outside funding.",
  funding_sources: ["Individual donors"],
  geographic_scope: "National",
  gospel_clarity: "Faith alone in Christ alone",
  has_references: true,
  key_metric: "Fixture metric",
  lead_name: "Fixture Leader",
  legal_action: false,
  legal_name: "Fixture Ministry",
  media_presence_url: "",
  moral_failure: false,
  ordaining_body: "",
  ordination_status: "Not ordained",
  primary_focus: ["Discipleship"],
  referral_source: "Other",
  referral_source_other: "E2E fixture: a fictional newsletter",
  scripture_position: "Inerrant",
  state_of_incorporation: "Arizona",
  theological_education: "Certificate",
  website_url: "",
  year_founded: 2025,
  years_in_role: 1,
};

describe("a Yes to a risk question (M-4)", () => {
  it.each(["legal_action", "moral_failure", "financial_investigation"])(
    "needs an explanation for %s, and is then accepted like any other answer",
    (field) => {
      const details = `${field}_details`;

      expect(
        inquiryFormSchema
          .safeParse({ ...chosen, [field]: true, [details]: " " })
          .error?.issues.map((issue) => issue.path[0]),
      ).toEqual([details]);
      expect(
        inquiryFormSchema.safeParse({
          ...chosen,
          [field]: true,
          [details]: "E2E fixture: what happened, and how it was settled.",
        }).success,
      ).toBe(true);
    },
  );
});

describe("a new inquiry pre-selects nothing", () => {
  it.each([...DOCTRINAL, ...COMPLIANCE, ...RISK, ...LEADERSHIP_AND_REACH])(
    "has no default for %s",
    (field) => {
      expect(inquiryDefaultValues).not.toHaveProperty(field);
    },
  );

  it("cannot pass any step on its defaults alone", () => {
    const steps = [
      organizationIdentitySchema,
      leadershipSchema,
      theologicalFoundationSchema,
      financialsSchema,
      fruitAndReachSchema,
      discernmentSchema,
    ];

    for (const step of steps) {
      expect(step.safeParse(inquiryDefaultValues).success).toBe(false);
    }
  });

  it("asks for each doctrinal, compliance and risk answer by name", () => {
    expect(
      issuesFor(theologicalFoundationSchema, inquiryDefaultValues),
    ).toEqual(
      new Map([
        ["baptism_position", "Select a baptism position."],
        ["denomination", "Select a denomination."],
        [
          "doctrinal_statement_public",
          "Say whether your doctrinal statement is public.",
        ],
        ["gospel_clarity", "Select gospel clarity."],
        ["scripture_position", "Select a scripture position."],
      ]),
    );

    const financial = issuesFor(financialsSchema, inquiryDefaultValues);
    expect(financial.get("files_990")).toBe("Select 990 filing status.");
    expect(financial.get("audit_level")).toBe("Select an audit level.");
    expect(financial.get("board_approved_budget")).toBe(
      "Say whether your board approved this year's budget.",
    );

    const discernment = issuesFor(discernmentSchema, inquiryDefaultValues);
    expect(discernment.get("legal_action")).toBe(
      "Answer the legal action question.",
    );
    expect(discernment.get("moral_failure")).toBe(
      "Answer the moral failure question.",
    );
    expect(discernment.get("financial_investigation")).toBe(
      "Answer the financial investigation question.",
    );
  });
});

describe("an unanswered question is never a favourable answer", () => {
  it.each([...DOCTRINAL, ...COMPLIANCE, ...RISK, ...LEADERSHIP_AND_REACH])(
    "rejects a submission missing %s",
    (field) => {
      const values: Record<string, unknown> = { ...chosen };
      delete values[field];
      expect(inquiryFormSchema.safeParse(values).success).toBe(false);
    },
  );

  it.each(["board_size", "years_in_role", "annual_reach", "year_founded"])(
    "does not read a blank or null %s as 0",
    (field) => {
      for (const blank of [null, "", Number.NaN]) {
        expect(
          inquiryFormSchema.safeParse({ ...chosen, [field]: blank }).success,
        ).toBe(false);
      }
    },
  );

  it("accepts an explicit No, which is a real answer", () => {
    expect(inquiryFormSchema.safeParse(chosen).success).toBe(true);
  });
});

describe("a Licensed leader (December 2026 form fix)", () => {
  function issues(values: Record<string, unknown>) {
    const result = inquiryFormSchema.safeParse(values);
    return result.success
      ? []
      : result.error.issues.map((issue) => issue.path.join("."));
  }

  it("needs the licensing body when Licensed, and only then", () => {
    expect(
      issues({ ...chosen, licensing_body: "", ordination_status: "Licensed" }),
    ).toEqual(["licensing_body"]);
    expect(
      issues({
        ...chosen,
        licensing_body: "E2E Licensing Council",
        ordination_status: "Licensed",
      }),
    ).toEqual([]);
    expect(
      issues({
        ...chosen,
        licensing_body: "",
        ordination_status: "Not ordained",
      }),
    ).toEqual([]);
  });
});

describe("an Other referral source", () => {
  function issues(values: Record<string, unknown>) {
    const result = inquiryFormSchema.safeParse(values);
    return result.success
      ? []
      : result.error.issues.map((issue) => issue.path.join("."));
  }

  it("needs a description when Other is chosen", () => {
    for (const description of [undefined, "", "   ", "x"]) {
      expect(
        issues({ ...chosen, referral_source_other: description }),
        String(description),
      ).toEqual(["referral_source_other"]);
    }
    expect(issues(chosen)).toEqual([]);
  });

  it("trims the description it accepts", () => {
    const result = inquiryFormSchema.safeParse({
      ...chosen,
      referral_source_other: "  E2E fixture: a fictional podcast  ",
    });
    expect(result.data?.referral_source_other).toBe(
      "E2E fixture: a fictional podcast",
    );
  });

  it("keeps the description within the limit", () => {
    expect(
      issues({
        ...chosen,
        referral_source_other: "x".repeat(REFERRAL_SOURCE_OTHER_MAX_LENGTH),
      }),
    ).toEqual([]);
    expect(
      issues({
        ...chosen,
        referral_source_other: "x".repeat(REFERRAL_SOURCE_OTHER_MAX_LENGTH + 1),
      }),
    ).toEqual(["referral_source_other"]);
  });

  it("ignores the description for any other referral source", () => {
    for (const description of [undefined, "", "x".repeat(1000)]) {
      expect(
        issues({
          ...chosen,
          referral_source: "Conference",
          referral_source_other: description,
        }),
        String(description),
      ).toEqual([]);
    }
  });

  it("asks for the description at the discernment step itself", () => {
    const step = inquiryStepSchemas[5];
    const discernment = {
      attestation_complete: true,
      attestation_research: true,
      financial_investigation: false,
      funding_rationale: "E2E fixture rationale for outside funding.",
      legal_action: false,
      moral_failure: false,
    };

    const missing = step.safeParse({
      ...discernment,
      referral_source: "Other",
    });
    expect(missing.success).toBe(false);
    expect(missing.error?.issues.map((issue) => issue.path.join("."))).toEqual([
      "referral_source_other",
    ]);
    expect(
      step.safeParse({
        ...discernment,
        referral_source: "Other",
        referral_source_other: "E2E fixture: a fictional newsletter",
      }).success,
    ).toBe(true);
    expect(
      step.safeParse({ ...discernment, referral_source: "Social media" })
        .success,
    ).toBe(true);
  });

  it("lets a draft be saved without the description", () => {
    // Drafts are stored without validation; only submission requires it.
    expect(
      mapDraftToPersistence({ referral_source: "Other" }).inquiryResponse
        .raw_data.referral_source_other,
    ).toBeNull();
    expect(
      mapDraftToPersistence({
        referral_source: "Other",
        referral_source_other: "",
      }).inquiryResponse.raw_data.referral_source_other,
    ).toBe("");
  });
});

describe("saving a draft", () => {
  it("stores unanswered questions as null, never as Yes or No", () => {
    const { inquiryResponse, organization } = mapDraftToPersistence({
      lead_name: "Fixture Leader",
    });

    expect(inquiryResponse.board_compensated).toBeNull();
    expect(inquiryResponse.files_990).toBeNull();
    expect(inquiryResponse.board_size).toBeNull();
    expect(inquiryResponse.years_in_role).toBeNull();
    expect(inquiryResponse.annual_reach).toBeNull();
    expect(inquiryResponse.legal_action).toBeUndefined();
    expect(inquiryResponse.moral_failure).toBeUndefined();
    expect(organization.geographic_scope).toEqual([]);
    expect(organization.year_founded).toBeNull();
  });

  it("keeps a stored United States at any scope, and other countries only for wider work", () => {
    const saved = (
      geographic_scope: InquiryFormValues["geographic_scope"],
      countries: InquiryFormValues["countries"],
    ) =>
      mapDraftToPersistence({ countries, geographic_scope }).organization
        .countries;

    expect(saved("National", ["United States"])).toEqual(["United States"]);
    expect(saved("Local", ["United States", "Kenya"])).toEqual([
      "United States",
    ]);
    expect(saved("International", ["United States", "Kenya"])).toEqual([
      "United States",
      "Kenya",
    ]);
    expect(mapDraftToPersistence({}).organization.countries).toEqual([]);
  });

  it("stores chosen answers as chosen and marks the explicit-answer form", () => {
    const { inquiryResponse } = mapDraftToPersistence({
      ...chosen,
      board_compensated: "Some members",
      files_990: "No",
    });

    expect(inquiryResponse.board_compensated).toBe(true);
    expect(inquiryResponse.files_990).toBe(false);
    expect(inquiryResponse.legal_action).toBe(false);
    expect(inquiryResponse.raw_data.files_990).toBe("No");
    expect(inquiryResponse.raw_data.answer_form).toBe(EXPLICIT_ANSWERS_MARKER);
  });
});

describe("inquiries saved before explicit answers were required", () => {
  const organization = {
    countries: [],
    dba_name: null,
    ein: "12-3456789",
    entity_type: "501c3",
    geographic_scope: ["National"],
    legal_name: "Fixture Ministry",
    primary_focus: ["Discipleship"],
    state_of_incorporation: "Minnesota",
    website_url: null,
    year_founded: 2025,
  };
  const legacy = {
    annual_reach: 84,
    annual_revenue_range: "Under $100K",
    audit_level: "No audit",
    baptism_position: "Believer baptism only",
    board_approved_budget: true,
    board_compensated: false,
    board_size: 4,
    denomination: "Non-denominational",
    files_990: true,
    financial_investigation: false,
    gospel_clarity: "Faith alone in Christ alone",
    has_references: true,
    legal_action: false,
    moral_failure: false,
    ordination_status: "Ordained",
    raw_data: {
      board_compensated: "None compensated",
      doctrinal_statement_public: true,
      files_990: "Yes",
    },
    referral_source: "Referral from ministry",
    scripture_position: "Inerrant",
    theological_education: "Certificate",
    years_in_role: 1,
  } as unknown as InquiryRow;

  it("names each answer that equals the retired pre-selection", () => {
    expect(answersMatchingRetiredDefaults(organization, legacy)).toEqual([
      "Entity type",
      "Board compensation",
      "Denomination",
      "View of scripture",
      "Gospel clarity",
      "Baptism position",
      "Annual revenue range",
      "Files Form 990",
      "Audit level",
      "Legal action",
      "Moral failure",
      "Financial investigation",
      "Heard about SAVE through",
    ]);
  });

  it("leaves the submitted answers unchanged", () => {
    const before = JSON.stringify(legacy);
    answersMatchingRetiredDefaults(organization, legacy);
    expect(JSON.stringify(legacy)).toBe(before);
  });

  it("flags nothing for an inquiry saved by the explicit-answer form", () => {
    const current = {
      ...legacy,
      raw_data: {
        ...(legacy.raw_data as object),
        answer_form: EXPLICIT_ANSWERS_MARKER,
      },
    } as InquiryRow;
    expect(answersMatchingRetiredDefaults(organization, current)).toEqual([]);
  });

  it("records every value the form used to pre-select", () => {
    expect(Object.keys(RETIRED_INQUIRY_DEFAULTS).sort()).toEqual(
      [...DOCTRINAL, ...COMPLIANCE, ...RISK, ...LEADERSHIP_AND_REACH]
        .filter((field) => field !== "year_founded")
        .sort(),
    );
  });
});
