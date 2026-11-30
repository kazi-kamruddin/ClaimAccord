function empirical(histogram, transform) {
  return Object.entries(histogram).map(([value, count]) => [transform(Number(value)), count]).sort(([a], [b]) => a - b);
}

function standardisedLog(histogram, divisor) {
  const pairs = empirical(histogram, value => Math.log1p(value / divisor));
  const n = pairs.reduce((sum, [, count]) => sum + count, 0);
  const mean = pairs.reduce((sum, [x, count]) => sum + x * count, 0) / n;
  const sd = Math.sqrt(pairs.reduce((sum, [x, count]) => sum + (x - mean) ** 2 * count, 0) / n);
  return pairs.map(([x, count]) => [(x - mean) / (sd || 1), count]);
}

function ks(a, b) {
  const size = sample => sample.reduce((sum, [, count]) => sum + count, 0);
  const n = size(a), m = size(b);
  if (!n || !m) throw new Error("Empty KS sample");
  let i = 0, j = 0, cdfA = 0, cdfB = 0, maximum = 0;
  while (i < a.length || j < b.length) {
    const x = Math.min(a[i]?.[0] ?? Infinity, b[j]?.[0] ?? Infinity);
    while (a[i]?.[0] === x) cdfA += a[i++][1];
    while (b[j]?.[0] === x) cdfB += b[j++][1];
    maximum = Math.max(maximum, Math.abs(cdfA / n - cdfB / m));
  }
  return { statistic: maximum, syntheticCount: n, medicareCount: m };
}

export function compareRealism(synthetic, medicare) {
  return {
    definition: "Benign labelled Task C targets vs all Medicare claims (claim truth unavailable). log1p whole-currency amount z-scored within source. Outpatient stay is zero; patient visits count strictly prior 90-day visits across hospitals/providers. KS D is descriptive.",
    logAmount: ks(standardisedLog(synthetic.amountMinor, 100), standardisedLog(medicare.amountUsd, 1)),
    stayDays: ks(empirical(synthetic.stayDays, Number), empirical(medicare.stayDays, Number)),
    priorVisits90Days: ks(empirical(synthetic.priorVisits90Days, Number), empirical(medicare.priorVisits90Days, Number)),
  };
}
