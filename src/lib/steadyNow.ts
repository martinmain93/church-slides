const origin = Date.now() - performance.now();

/** Milliseconds, like `Date.now()`, but never set forward or back while the
 * page is open: a laptop correcting its clock mid-service changes nothing. */
export const steadyNow = (): number => origin + performance.now();
