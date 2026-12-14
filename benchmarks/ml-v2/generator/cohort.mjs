import { createHash, createHmac } from "node:crypto";

export const GENERATOR_V2_TEST_TOKEN_KEY = "block-insure-generator-v2-synthetic-test-only";
export const SPLITS = Object.freeze({ train: 30, calibration: 6, conformal: 6, test: 12, sealed: 6 });
export const SEALED = Object.freeze(["split-billing", "slow-drift"]);
export const DAY = 86_400_000;

const BEHAVIOURAL = ["upcoding", "near-duplicate", "unbundling", "ring", "provider-drift", "phantom"];
const BENIGN = ["routine", "high-cost", "follow-up", "referral", "chronic"];
const START = Date.parse("2026-11-01");
const BANDS = [
  { DIAGNOSTIC: [300_000, 4_500_000], INPATIENT: [4_000_000, 15_000_000] },
  { DIAGNOSTIC: [250_000, 4_000_000], INPATIENT: [3_500_000, 13_000_000] },
];
const DIAGNOSES = { DIAGNOSTIC: ["R51.9", "R10.9", "M54.5"], INPATIENT: ["J18.9", "K35.8", "I10"] };
const date = day => new Date(START + day * DAY).toISOString().slice(0, 10);
const timestamp = day => date(day) + "T00:00:00.000Z";
const sha = value => createHash("sha256").update(value).digest("hex");
const bounded = (value, [low, high]) => Math.round(Math.max(low, Math.min(value, high)));

export const token = id => createHmac("sha256", GENERATOR_V2_TEST_TOKEN_KEY).update(id).digest("hex");

function random(seed, split) {
  // Mulberry32, independently scoped by split identity.
  let state = createHash("sha256").update(JSON.stringify([seed, split])).digest().readUInt32LE();
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 2 ** 32;
  };
}

function positiveDays(rnd, count) {
  const indexes = Array.from({ length: count }, (_, n) => n);
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [indexes[i], indexes[j]] = [indexes[j], indexes[i]];
  }
  return new Set(indexes.slice(0, Math.round(count * 0.12)));
}

function lowerBound(entries, day) {
  let lo = 0, hi = entries.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (entries[mid].day < day) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function historyIndex(entries) {
  const patients = new Map(), hospitals = new Map();
  for (const entry of entries.sort((a, b) => a.day - b.day)) {
    for (const [map, key] of [[patients, entry.record.patientReferenceHash], [hospitals, entry.record.hospitalId]]) {
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(entry);
    }
  }
  const window = (map, key, day) => {
    const rows = map.get(key);
    return rows.slice(lowerBound(rows, day - 90), lowerBound(rows, day));
  };
  return ({ day, record }) => [...new Set([
    ...window(hospitals, record.hospitalId, day),
    ...window(patients, record.patientReferenceHash, day),
  ])].map(entry => entry.record);
}

export function buildSplit(split, seed, casesPerHospital) {
  if (!Object.hasOwn(SPLITS, split)) throw new RangeError("Unknown split");
  const rnd = random(seed, split);
  const integer = (low, high) => low + Math.floor(rnd() * (high - low + 1));
  const size = SPLITS[split];
  const offset = Object.entries(SPLITS).slice(0, Object.keys(SPLITS).indexOf(split)).reduce((n, [, count]) => n + count, 0);
  const sites = Array.from({ length: size }, (_, i) => ({
    id: "HSP-MLV2-" + String(offset + i + 1).padStart(3, "0"), bands: BANDS[i % 2], bias: rnd(),
  }));
  const positiveFamilies = split === "sealed" ? SEALED : BEHAVIOURAL;
  const entries = [], targets = [];

  for (const [siteIndex, site] of sites.entries()) {
    const selected = positiveDays(rnd, casesPerHospital);
    const neighbour = sites[siteIndex ^ 1];
    const ring = Math.floor(siteIndex / 3) * 3;
    const ringPeers = sites.slice(ring, ring + 3).filter(peer => peer !== site);
    let positiveOrdinal = 0, benignOrdinal = 0;
    for (let day = 0; day < casesPerHospital; day++) {
      const label = Number(selected.has(day));
      const family = label ? positiveFamilies[(positiveOrdinal + siteIndex) % positiveFamilies.length]
        : BENIGN[(benignOrdinal++ + siteIndex) % BENIGN.length];
      const strength = label ? 1 + (Math.floor(positiveOrdinal++ / positiveFamilies.length) + siteIndex) % 5 : 0;
      const level = strength - 1;
      const profile = family === "phantom" ? BENIGN[integer(0, BENIGN.length - 1)] : family;
      const treatment = rnd() < 0.85 ? "DIAGNOSTIC" : "INPATIENT";
      const alternate = treatment === "INPATIENT" ? "DIAGNOSTIC" : "INPATIENT";
      const diagnoses = DIAGNOSES[treatment];
      const diagnosis = diagnoses[integer(0, diagnoses.length - 1)];
      const bands = site.bands[treatment];
      const tail = rnd() < 0.12;
      let quantile = tail ? 0.78 + 0.2 * rnd() : 0.09 + 0.73 * (0.8 * rnd() ** 1.6 + 0.2 * site.bias);
      if (profile === "high-cost") quantile = 0.84 + 0.16 * rnd();
      let amount = bounded(bands[0] + quantile * (bands[1] - bands[0]), bands);
      const stay = treatment === "DIAGNOSTIC" ? 0 : 1 + Math.floor(6 * quantile) + integer(0, 5);
      const id = "CLM-MLV2-" + site.id.slice(-3) + "-" + String(day + 1).padStart(5, "0");
      const namespace = "generator-v2:" + seed + ":" + split + ":";
      let patient = namespace + site.id + ":patient:" + integer(1, 360);
      if (profile === "ring") patient = namespace + "ring:" + ring + ":" + integer(1, 20);
      if (profile === "referral") patient = namespace + "referral:" + Math.floor(siteIndex / 2) + ":" + integer(1, 80);
      if (profile === "split-billing") patient = namespace + "split:" + Math.floor(siteIndex / 2) + ":" + integer(1, 140);
      const patientToken = token(patient);
      const patientReferenceHash = sha(patientToken);
      let priorOrdinal = 0;

      function addVisit(visitSite, service, visitDiagnosis, amountMinor, visitDay, span, isTarget = false) {
        const suffix = isTarget ? "T" : "P" + (++priorOrdinal);
        const serviceCode = service === "DIAGNOSTIC" ? "DX" : "IP";
        const invoiceId = "MLV2-" + serviceCode + "-" + site.id.slice(-3) + "-" + (day + 1) + "-" + suffix;
        const [expectedMinMinor, expectedMaxMinor] = visitSite.bands[service];
        const record = { invoiceId, invoiceHash: sha(invoiceId), hospitalId: visitSite.id, hospitalMsp: "HospitalMSP",
          patientReferenceHash, patientIssuerMsp: "InsurerMSP", associationStatus: "VERIFIED", treatmentType: service,
          diagnosisCode: visitDiagnosis, amountMinor: bounded(amountMinor, visitSite.bands[service]), expectedMinMinor, expectedMaxMinor,
          admissionDate: date(visitDay - span), dischargeDate: date(visitDay), invoiceDate: date(visitDay),
          recordStatus: "VALID", invoiceStatus: "VALID", licenseStatus: "ACTIVE" };
        const entry = { day: visitDay, record };
        entries.push(entry);
        return entry;
      }

      const prior = (lag, bill, provider = site, service = treatment) =>
        addVisit(provider, service, service === treatment ? diagnosis : DIAGNOSES[service][0], bill, day - lag,
          service === "DIAGNOSTIC" ? 0 : Math.max(1, stay));
      const lift = fraction => amount += fraction * (bands[1] - amount);
      switch (profile) {
        case "upcoding":
          lift([0.08, 0.16, 0.28, 0.42, 0.60][level] * (treatment === "DIAGNOSTIC" ? 1 : 0.7));
          break;
        case "near-duplicate":
          prior([13, 9, 6, 3, 1][level], amount * (1 + (2 * rnd() - 1) * [0.18, 0.12, 0.08, 0.04, 0.01][level]));
          break;
        case "unbundling":
          for (let i = 0; i < strength; i++) prior(2 * i + integer(1, 2), amount * (0.20 + 0.45 * rnd()));
          break;
        case "ring":
          for (let i = 0; i < strength; i++) {
            const horizon = [18, 14, 10, 6, 5][level];
            prior(horizon - i, amount * (0.86 + 0.28 * rnd()), ringPeers[i % 2]);
          }
          break;
        case "provider-drift":
          lift([0.10, 0.20, 0.32, 0.45, 0.65][level] * day / (casesPerHospital - 1));
          break;
        case "split-billing": {
          const share = [0.15, 0.25, 0.35, 0.45, 0.50][level];
          prior([18, 12, 8, 4, 1][level], amount * share, neighbour);
          amount *= 1 - share;
          break;
        }
        case "slow-drift":
          lift([0.03, 0.05, 0.08, 0.12, 0.17][level] * (day / (casesPerHospital - 1)) ** 2);
          break;
        case "follow-up":
          prior(integer(3, 14), amount * (0.85 + 0.3 * rnd()));
          break;
        case "referral":
          prior(integer(2, 21), neighbour.bands[alternate][0] + 0.32 * (neighbour.bands[alternate][1] - neighbour.bands[alternate][0]), neighbour, alternate);
          break;
        case "chronic": {
          const visits = integer(3, 6);
          for (let i = 0; i < visits; i++) prior(7 * i + integer(1, 7), amount * (0.48 + 0.68 * rnd()));
          break;
        }
      }
      const entry = addVisit(site, treatment, diagnosis, amount, day, stay, true);
      const { record } = entry;
      const claim = { hospitalInvoiceId: record.invoiceId, hospitalId: site.id, hospitalMsp: "HospitalMSP",
        claimantId: patientToken, claimantMsp: "InsurerMSP", createdAt: record.invoiceDate + "T18:00:00.000Z",
        treatmentType: treatment, invoiceHash: record.invoiceHash, incidentDate: record.dischargeDate, amountMinor: record.amountMinor };
      targets.push({ ...entry, id, claim, label, family, strength, stay, patientToken });
    }
  }
  return { targets, records: entries.map(entry => entry.record), history: historyIndex(entries) };
}

export function sourceRecords(target) {
  const { record, id, family, day } = target;
  const { hospitalId, amountMinor: billMinor, treatmentType: service, dischargeDate: serviceDate } = record;
  const episode = { hospitalId, serviceDate, claimId: id, claimVersion: 1 };
  const span = { hospitalId, validFrom: date(-90), validUntil: date(10_000) };
  const invoiceId = record.invoiceId + "-his";
  const create = (recordId, originId, effectiveAt, payload, derivedFrom = []) =>
    ({ recordId, originId, derivedFrom, effectiveAt, payload });
  const sB = (suffix, payload) => {
    const key = hospitalId + "-" + suffix;
    return create(key + "-1", key + "-origin", timestamp(-90), { ...span, ...payload });
  };
  return {
    "S-A": [create(invoiceId, id + "-invoice-origin", timestamp(day), { kind: "INVOICE", ...episode, service,
      billMinor, intakeDate: record.admissionDate, dischargeDate: serviceDate, invoiceDate: record.invoiceDate,
      diagnosisCode: record.diagnosisCode, patientReferenceHash: record.patientReferenceHash })],
    "S-B": [
      sB("licence", { kind: "LICENCE", status: "ACTIVE" }),
      sB("accredit-" + service, { kind: "ACCREDITATION", service, status: "ACCREDITED" }),
      sB("tariff-" + service, { kind: "TARIFF", service, bandMinMinor: record.expectedMinMinor, bandMaxMinor: record.expectedMaxMinor }),
    ],
    "S-C": [create(id + "-receipt", id + "-receipt-copy", timestamp(day), { kind: "RECEIPT", ...episode, billMinor, invoiceRecordId: invoiceId }, [invoiceId])],
    "S-D": family === "phantom" ? [] : [create(id + "-payment", id + "-bank-origin", timestamp(day), {
      kind: "PAYMENT", claimId: id, claimVersion: 1, hospitalId, status: "OCCURRED", paymentDate: serviceDate, paidMinor: billMinor,
    })],
  };
}
