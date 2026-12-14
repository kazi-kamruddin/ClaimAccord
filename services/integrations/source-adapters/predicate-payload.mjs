import { identifier } from "../../oracle-worker/src/v2/fact-vector.mjs";

const regulatorFields = ["hospitalId", "kind", "validFrom", "validUntil"];
const schemas = {
  LICENCE: { required: [...regulatorFields, "status"], optional: "service" },
  ACCREDITATION: { required: [...regulatorFields, "service", "status"] },
  TARIFF: { required: [...regulatorFields, "service", "bandMinMinor", "bandMaxMinor"], optional: "supersedes" },
  PAYMENT: { required: ["kind", "claimId", "claimVersion", "hospitalId", "invoiceId", "paidMinor", "status", "paymentDate"] },
};

const isId = value => typeof value === "string" && identifier.test(value);
const isStatus = value => typeof value === "string" && /^[A-Z][A-Z0-9_]{0,31}$/.test(value);
const isPositive = value => Number.isSafeInteger(value) && value > 0;
const isDate = value => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
};

export function publicPredicatePayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
      typeof payload.kind !== "string" || !Object.hasOwn(schemas, payload.kind)) return undefined;
  const { required, optional } = schemas[payload.kind];
  if (!required.every(field => Object.hasOwn(payload, field)) ||
      Object.keys(payload).some(field => field !== optional && !required.includes(field)) ||
      !isId(payload.hospitalId)) return undefined;

  if (payload.kind === "PAYMENT") {
    return isId(payload.claimId) && isPositive(payload.claimVersion) && isId(payload.invoiceId) &&
      Number.isSafeInteger(payload.paidMinor) && payload.paidMinor >= 0 &&
      isStatus(payload.status) && isDate(payload.paymentDate) ? payload : undefined;
  }

  if (!isDate(payload.validFrom) || !isDate(payload.validUntil) ||
      (Object.hasOwn(payload, "service") && !isId(payload.service))) return undefined;
  if (payload.kind === "TARIFF") {
    return Number.isSafeInteger(payload.bandMinMinor) && payload.bandMinMinor >= 0 && isPositive(payload.bandMaxMinor) &&
      payload.bandMinMinor <= payload.bandMaxMinor &&
      (!Object.hasOwn(payload, "supersedes") || isId(payload.supersedes)) ? payload : undefined;
  }
  return isStatus(payload.status) ? payload : undefined;
}
