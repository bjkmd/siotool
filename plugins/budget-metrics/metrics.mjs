/**
 * Pure functions that turn the result of the sitespeed.io budget plugin into
 * numbers a time series database can store. Kept free of sitespeed.io
 * imports so they can be unit tested with plain Node.js.
 */

/** Graphite uses dots as separator, so a key part must not contain one. */
export function toKeyPart(value) {
  return String(value)
    .trim()
    .replaceAll(/[^\w-]+/g, '_')
    .replaceAll(/^_+|_+$/g, '');
}

/**
 * The connectivity part of a Graphite key, built the way sitespeed.io builds
 * it for its own metrics (lib/support/tsdbUtil.js): the alias with the same
 * characters replaced, else the profile. The budget metrics and the standard
 * metrics of a page then carry the same connectivity, which is what the
 * dashboard selects both by.
 *
 * @param {{alias?: string, profile?: string}} [connectivity] the browsertime.connectivity options
 */
export function connectivityKeyPart({ alias, profile } = {}) {
  return alias
    ? String(alias).replaceAll(/[ %&+,./:?|~–]|%7C/g, '_')
    : (profile ?? 'unknown');
}

/**
 * How far a value is from its limit in percent of the limit. Positive means
 * the budget is exceeded, negative means there is headroom left. For budgets
 * with a lower bound (scores, where higher is better) the sign is flipped so
 * that positive always means "worse than the budget".
 *
 * @returns {number|undefined} undefined when the limit is 0: there is no
 *   percentage of nothing. Such a rule is still published with value, limit
 *   and passed.
 */
export function diffPercent(value, limit, limitType = 'max') {
  if (!Number.isFinite(value) || !Number.isFinite(limit) || limit === 0) {
    return undefined;
  }
  const overshoot = limitType === 'min' ? limit - value : value - limit;
  return Math.round((overshoot / Math.abs(limit)) * 10_000) / 100;
}

/**
 * Metrics for one budget rule of one page.
 *
 * @param {{value: number, limit: number, limitType?: 'max'|'min', status?: string}} item
 */
export function metricsForItem(item) {
  const limitType = item.limitType ?? 'max';
  const passed =
    limitType === 'min' ? item.value >= item.limit : item.value <= item.limit;
  const metrics = {
    value: item.value,
    limit: item.limit,
    passed: passed ? 1 : 0
  };
  const percent = diffPercent(item.value, item.limit, limitType);
  if (percent !== undefined) {
    metrics.diffPercent = percent;
  }
  return metrics;
}

/**
 * Groups the budget result per page.
 *
 * The budget plugin reports `{ working: { page: [item] }, failing: { page: [item] } }`
 * where page is the alias of the page (or the URL when it has no alias) and
 * an item is `{ metric, type, value, limit, limitType, status }`.
 *
 * @returns {Record<string, Record<string, Record<string, object>>>}
 *   `{ page: { type: { metric: { value, limit, passed, diffPercent } } } }`
 */
export function metricsPerPage(budgetResult) {
  const pages = {};
  for (const status of ['working', 'failing']) {
    for (const [page, items] of Object.entries(budgetResult?.[status] ?? {})) {
      for (const item of items) {
        if (!Number.isFinite(item.value) || !Number.isFinite(item.limit)) {
          continue;
        }
        const type = toKeyPart(item.type);
        const metric = toKeyPart(item.metric);
        pages[page] ??= {};
        pages[page][type] ??= {};
        pages[page][type][metric] = metricsForItem(item);
      }
    }
  }
  return pages;
}
