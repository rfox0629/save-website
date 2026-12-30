/**
 * `cycle_year` is the assigned SAVE assessment cycle year (founder decision,
 * Phase B): the calendar year in which SAVE formally advances an inquiry into
 * the assessment process.
 *
 * It is deliberately NOT the registration year, the inquiry-submission year,
 * the ministry's fiscal year, or the Form 990 year. An inquiry submitted in
 * December 2026 and advanced in January 2027 belongs to cycle 2027.
 *
 * It is also NOT a reassessment clock. Reassessment (normally two years, or
 * earlier after material leadership, financial, doctrinal, governance or
 * organisational change) must be modelled from the completed/published
 * assessment event, never inferred from 1 January of this value.
 *
 * The database sets it once, when the inquiry is approved (`inquiry_decide`),
 * and no later change of stage rewrites it.
 */
export function resolveCycleYear(now: Date = new Date()): number {
  return now.getFullYear();
}
