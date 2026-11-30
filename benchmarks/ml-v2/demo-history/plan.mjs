import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { buildSplit, DAY } from "../generator/cohort.mjs";
import { canonical } from "../../../services/oracle-worker/src/v2/canonical.mjs";

export const parameters = Object.freeze({
  seed: "demo-history-hospital-2-v1",
  split: "calibration",
  casesPerHospital: 834,
  site: "HSP-MLV2-032",
  hospital: "hospital-2",
  anchorDate: "2026-11-30",
  anchorGeneratorDay: 180,
  historyDays: 90,
  demoBudgetMaximum: 10,
});
export const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
export const hashRows = rows => sha256(canonical(rows));
const generatorStart = Date.parse("2026-11-01");
const diagnostic = row => row.treatmentType === "DIAGNOSTIC";
const idFor = row => row.invoiceId.split("-").slice(2, 4).join("-");
const fields = record => ({
  service: record.treatmentType,
  billMinor: record.amountMinor,
  diagnosisCode: record.diagnosisCode,
});
export function addDays(date, offset) {
  const time = Date.parse(date + "T00:00:00Z");
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date) {
    throw new Error("Expected an ISO billing date");
  }
  return new Date(time + offset * DAY).toISOString().slice(0, 10);
}
export function ledgerDate(now = new Date()) {
  return new Date(now.getTime() + DAY / 4).toISOString().slice(0, 10);
}
export function fromGenerator(date) {
  const offset = (Date.parse(date) - generatorStart) / DAY - parameters.anchorGeneratorDay;
  if (!Number.isInteger(offset)) throw new Error("Generator date is not a whole day");
  return addDays(parameters.anchorDate, offset);
}
export function episodeId(reference) {
  const hash = sha256(reference);
  const hospital = parameters.hospital;
  return sha256(`fabric-medical-episode-v1|${Buffer.byteLength(hospital)}:${hospital}|64:${hash}`);
}

export function benignSiteRecords({ targets, records }) {
  const benign = new Set(targets.filter(row => row.label === 0).map(row => idFor(row.record)));
  return records.filter(row => row.hospitalId === parameters.site && benign.has(idFor(row)));
}
export function planHistory(asOf = parameters.anchorDate, { topUp = false } = {}) {
  addDays(asOf, 0);
  if (asOf < parameters.anchorDate) throw new Error("History is pinned to the first rehearsal day");
  const { split, seed, casesPerHospital } = parameters;
  const generated = buildSplit(split, seed, casesPerHospital);
  const first = addDays(parameters.anchorDate, -parameters.historyDays);
  const last = fromGenerator(new Date(generatorStart + (casesPerHospital - 1) * DAY).toISOString().slice(0, 10));
  if (asOf > addDays(last, 1)) throw new Error("The fixed generator stream is exhausted");
  const upper = topUp ? asOf : parameters.anchorDate;
  const proposed = benignSiteRecords(generated).map(record => {
    const reference = `HIST-H2-${seed}-${record.invoiceId}`;
    const dischargeDate = fromGenerator(record.dischargeDate);
    return {
      reference, episodeId: episodeId(reference), generatorInvoiceId: record.invoiceId,
      patientReferenceHash: sha256(`block-insure:synthetic-operating-history:${seed}:${parameters.hospital}:${record.patientReferenceHash}`),
      ...fields(record), invoiceDate: fromGenerator(record.invoiceDate), admissionDate: fromGenerator(record.admissionDate),
      serviceDate: dischargeDate, dischargeDate,
    };
  }).filter(row => first <= row.invoiceDate && row.invoiceDate < upper)
    .sort((a, b) => a.invoiceDate.localeCompare(b.invoiceDate) || a.generatorInvoiceId.localeCompare(b.generatorInvoiceId));
  if (!proposed.length || new Set(proposed.map(row => row.episodeId)).size !== proposed.length ||
      proposed.some(row => row.invoiceDate >= asOf || row.dischargeDate > row.invoiceDate || row.admissionDate > row.dischargeDate)) {
    throw new Error("The generated intake window is invalid");
  }
  return { generated, proposed };
}

export function preregisterCases(generated, proposed) {
  const byInvoice = new Map(benignSiteRecords(generated).map(row => [row.invoiceId, row]));
  const priors = new Map();
  for (const row of proposed) {
    const token = byInvoice.get(row.generatorInvoiceId).patientReferenceHash;
    priors.set(token, [...(priors.get(token) ?? []), row.episodeId]);
  }
  const candidates = generated.targets.filter(row => row.record.hospitalId === parameters.site &&
    row.day >= parameters.anchorGeneratorDay && diagnostic(row.record));
  const fixture = (name, target, historyEpisodeId = "") => {
    if (!target) throw new Error(`The pinned generator stream lacks the ${name} case`);
    return { name, generatorInvoiceId: target.record.invoiceId, ...fields(target.record), historyEpisodeId };
  };
  const fresh = candidates.find(row => row.family === "routine" && !priors.has(row.record.patientReferenceHash));
  const returning = candidates.find(row => row.family === "follow-up" && priors.get(row.record.patientReferenceHash)?.length === 1);
  const risky = candidates.find(row => row.family === "near-duplicate");
  const suspiciousPrior = generated.records.find(row => row.hospitalId === parameters.site &&
    idFor(row) === idFor(risky.record) && row.invoiceId.endsWith("-P1"));
  if (!suspiciousPrior) throw new Error("The near-duplicate case is missing its earlier visit");
  const demonstrationVisits = candidates.filter(row => row.label === 0).slice(0, parameters.demoBudgetMaximum);
  const plan = {
    ordinary: [fixture("first-visit", fresh), fixture("returning-visit", returning, priors.get(returning.record.patientReferenceHash)[0])],
    suspicious: {
      ...fixture("near-duplicate", risky),
      prior: { ...fields(suspiciousPrior), lagDays: (Date.parse(risky.record.invoiceDate) - Date.parse(suspiciousPrior.invoiceDate)) / DAY },
    },
    demonstrationVisits: demonstrationVisits.map(row => fixture("hypothetical-visit", row)),
  };
  return plan;
}

export function missingEpisodes(proposed, existing) {
  const expected = new Map(existing.filter(row => row.hospitalId === parameters.hospital).map(row => [row.id, row]));
  return proposed.filter(row => {
    const previous = expected.get(row.episodeId);
    if (!previous) return true;
    if (previous.revision !== 1 || previous.associationStatus === "VERIFIED" ||
        ["admissionDate", "dischargeDate", "serviceDate", "service", "billMinor", "patientReferenceHash"]
          .some(field => previous[field] !== row[field])) throw new Error(`Committed history differs for ${row.reference}`);
    return false;
  });
}

export async function generatorIdentities() {
  const generator = await readFile(new URL("../generator/cohort.mjs", import.meta.url));
  const taskC = JSON.parse(await readFile(new URL("../../../data/research/ml-v2/task-c-52bf7de7600c/manifest.json", import.meta.url), "utf8"));
  if (String(taskC.seed) === parameters.seed || taskC.casesPerHospital !== parameters.casesPerHospital) {
    throw new Error("The disjoint seed or production-sized generator length differs from Task C");
  }
  return { generatorSha256: sha256(generator), taskCSeed: taskC.seed, taskCGeneratorSha256: taskC.generatorSourceHash };
}
