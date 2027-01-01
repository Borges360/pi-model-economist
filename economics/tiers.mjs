/**
 * Starting tier of a model the user has not tiered. Claude families have a published
 * order, so their tier does not move when an unrelated model enters the pool. Everything
 * else is ordered by price, which is a proxy and not a measurement.
 */
const FAMILIES = [
  [/(?:^|[/~])claude-(?:fable|opus)\b/i, 5],
  [/(?:^|[/~])claude-sonnet\b/i, 4],
  [/(?:^|[/~])claude-haiku\b/i, 3],
];
export const LOCAL_TIER = 2;
export const familyTier = (id) => FAMILIES.find(([rx]) => rx.test(String(id)))?.[1] ?? null;
