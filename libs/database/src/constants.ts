/**
 * Well-known UUID for system-generated records
 * (seeds, migrations, NATS consumers, Temporal workflows).
 */
export const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';

/** The built-in reseller: takes the institutes that have no reseller, and those of a deleted one. */
export const ROVIQ_DIRECT_RESELLER_ID = '00000000-0000-7000-a000-000000000011';

/** The built-in reseller's name, which institute and reseller users see. */
export const SYSTEM_RESELLER_NAME = 'Campilot';

/** The built-in reseller's slug, shown on the reseller portal's profile page. */
export const SYSTEM_RESELLER_SLUG = 'campilot';
