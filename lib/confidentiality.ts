/**
 * What every SAVE staff member accepts before they see an assessment, and
 * again when these rules change: raise the version with any change of meaning.
 * Who accepted which version, and when, is kept (profiles and
 * staff_audit_events). The signed confidentiality agreement is separate.
 */
export const CONFIDENTIALITY_VERSION = "2026-12";

export const CONFIDENTIALITY_RULES = [
  "Ministry applications, financial documents, reviewer notes and drafts stay inside SAVE. I do not copy them to personal storage, email, or AI tools outside SAVE.",
  "Voice Alignment responses are confidential to SAVE. I never quote one with a name, and never show one to the ministry or to donors. Only the author's reviewed statement reaches a Brief.",
  "I open ministry documents in SAVE only.",
  "I do not share draft Briefs or findings outside SAVE before they are approved and published.",
  "These obligations continue after I stop serving.",
] as const;
