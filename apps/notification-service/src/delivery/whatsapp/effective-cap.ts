/**
 * Messages a sender may send in 24 hours: the platform's own limit, or the provider's when it is
 * lower (ROV-334). A provider limit above `dailyCap` never raises it: a platform admin decides.
 */
export function effectiveDailyCap(sender: {
  dailyCap: number;
  providerDailyLimit: number | null;
}): number {
  return sender.providerDailyLimit === null
    ? sender.dailyCap
    : Math.min(sender.dailyCap, sender.providerDailyLimit);
}
