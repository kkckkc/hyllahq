import { z } from 'zod';

/**
 * Who may see an attribute of a digital product passport: anyone, or those entitled to a point of
 * Annex XIII to Regulation (EU) 2023/1542 (batteries).
 */
export const PASSPORT_ACCESS_LEVELS = [
  'public',
  'composition',
  'spare_parts',
  'dismantling',
  'safety',
  'test_reports',
  'individual_battery'
] as const;
export const passportAccessLevelSchema = z.enum(PASSPORT_ACCESS_LEVELS);
export type PassportAccessLevel = z.infer<typeof passportAccessLevelSchema>;
export type RestrictedAccessLevel = Exclude<PassportAccessLevel, 'public'>;

/** The point of Annex XIII each restricted level stands for. */
export const ACCESS_LEVEL_POINTS: Record<RestrictedAccessLevel, string> = {
  composition: '2(a)',
  spare_parts: '2(b)',
  dismantling: '2(c)',
  safety: '2(d)',
  test_reports: '3',
  individual_battery: '4'
};

/** The kinds of readers an access code to restricted passport data is given to. */
export const PASSPORT_AUDIENCES = [
  'repair',
  'treatment',
  'dismantler',
  'purchaser',
  'purchaser_agent',
  'authority'
] as const;
export const passportAudienceSchema = z.enum(PASSPORT_AUDIENCES);
export type PassportAudience = z.infer<typeof passportAudienceSchema>;

/**
 * What each kind of reader sees besides the public data. Codes store the kind of reader only, so a
 * change here applies to the codes already given out.
 *
 * Based on the Commission's DRAFT of the implementing act under Article 77(9), WTO notification
 * G/TBT/N/EU/1248: it was not adopted on 24 December 2026. The authorities follow from
 * Article 77(2), point (b), which is still to be checked against the official text. Compare all of
 * it with the act once adopted, together with `docs/battery-passport.md`.
 */
export const AUDIENCE_ACCESS: Record<PassportAudience, readonly RestrictedAccessLevel[]> = {
  // Repairers, remanufacturers and repurposers: draft Article 1(1) to (3)
  repair: ['composition', 'spare_parts', 'dismantling', 'safety'],
  // Waste operators carrying out treatment, recyclers, training centres: draft Article 1(1) and (3)
  treatment: ['composition', 'dismantling', 'safety'],
  // Treatment facilities for end-of-life vehicles and electronic waste: draft Article 1(3)
  dismantler: ['safety'],
  // Draft Article 1(2) to (4)
  purchaser: ['spare_parts', 'safety', 'individual_battery'],
  // Third parties acting for the purchaser: draft Article 1(4)
  purchaser_agent: ['individual_battery'],
  // Notified bodies, market surveillance authorities and the Commission
  authority: ['composition', 'spare_parts', 'dismantling', 'safety', 'test_reports']
};

/** Readers who may only see the batteries they have bought, so their codes name the records. */
export const needsRecords = (audience: PassportAudience) =>
  AUDIENCE_ACCESS[audience].includes('individual_battery');
