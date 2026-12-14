// The dev-lite demonstration profile sets ENABLE_DEMO_AUTH=true. In that
// profile the owner must be able to rehearse sign-in and payment journeys as
// often as needed, so the send/verify rate limits are skipped. Code expiry,
// single use and the per-code wrong-attempt limit still apply. Every other
// deployment keeps the limits.
export function demoRateLimitsDisabled() {
  return process.env.ENABLE_DEMO_AUTH === "true";
}
