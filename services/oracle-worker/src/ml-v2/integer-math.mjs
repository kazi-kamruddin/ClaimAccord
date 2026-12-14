export const FEATURE_SCALE = 1_000_000n;
export const PROBABILITY_SCALE = 1_000_000_000n;
export const TABM_SCALE = 1n << 20n;

const bits = new DataView(new ArrayBuffer(8));
const fractionMask = (1n << 52n) - 1n;

export function roundDiv(numerator, denominator) {
  if (denominator <= 0n) throw new RangeError("Denominator must be positive");
  const half = denominator / 2n;
  if (numerator < 0n) return -((-numerator + half) / denominator);
  return (numerator + half) / denominator;
}

export function inputUnits(input, task) {
  if (typeof input !== "number" || !Number.isFinite(input)) throw new TypeError("Expected a finite feature");
  const value = task === "C" ? Math.fround(input) : input;
  if (!Number.isFinite(value)) throw new TypeError("Feature exceeds float32 range");
  if (value === 0) return 0n;

  // Decode the exact binary input. Multiplying a Number by a decimal
  // scale first can round a value onto the wrong side of a half tie.
  bits.setFloat64(0, value);
  const encoding = bits.getBigUint64(0);
  const exponent = Number((encoding >> 52n) & 0x7ffn);
  let mantissa = encoding & fractionMask;
  if (exponent !== 0) mantissa |= 1n << 52n;
  const shift = exponent === 0 ? -1074 : exponent - 1023 - 52;
  const signed = (value < 0 ? -mantissa : mantissa) * FEATURE_SCALE;
  return shift >= 0
    ? signed << BigInt(shift)
    : roundDiv(signed, 1n << BigInt(-shift));
}

export function clipSymmetric(value, maximum) {
  if (value < -maximum) return -maximum;
  return value > maximum ? maximum : value;
}

export function upperBound(values, query) {
  let first = 0;
  let end = values.length;
  while (first < end) {
    const middle = Math.floor((first + end) / 2);
    if (values[middle] <= query) first = middle + 1;
    else end = middle;
  }
  return first;
}
