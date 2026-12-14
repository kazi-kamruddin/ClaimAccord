import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { readFile, writeFile } from "node:fs/promises";
import { evaluateV2 } from "../../../services/oracle-worker/src/v2/evaluator-v2.mjs";
import { decideV3 } from "../../../services/oracle-worker/src/v3/evidence.mjs";
import { e4ThresholdUnits, evaluatorE4Hash, inferE4, scoreE4 } from "../../../services/oracle-worker/src/v3/release.mjs";
import { FEATURE_SCALE, clipSymmetric, roundDiv, inputUnits } from "../../../services/oracle-worker/src/ml-v2/integer-math.mjs";
import { dot } from "../../../services/oracle-worker/src/ml-v2/dense-i64.mjs";
import { addDays, generatorIdentities, hashRows, parameters, planHistory, preregisterCases, sha256 } from "./plan.mjs";

const require = createRequire(import.meta.url);
const { pipeline } = require("../../../services/oracle-worker/frozen/bundle.json");
const { temporalFeatures, oodDistance } = require("../../../services/oracle-worker/frozen/xgboost.cjs");
const artifact = require("../../../services/oracle-worker/models/ml-v2/a4fe03bf8a32/artifact.json");
const tariff = { bandMinMinor: 250_000, bandMaxMinor: 4_000_000 };
const facts = Object.fromEntries(["invoiceIssued", "licenceActiveOnServiceDate", "serviceAccredited", "tariffBand", "receiptConsistent",
  "paymentOccurred"].map(name => [name, { status: name === "paymentOccurred" ? "UNVERIFIABLE" : "PASS" }]));

const syntheticRecord = (fixture, date, id, patient) => {
  const invoiceId = "offline-" + id;
  return {
    invoiceId, invoiceHash: sha256(invoiceId), invoiceDate: date, serviceDate: date, admissionDate: date, dischargeDate: date,
    amountMinor: fixture.billMinor, treatmentType: fixture.service, diagnosisCode: fixture.diagnosisCode,
    patientReferenceHash: patient, associationStatus: "VERIFIED", patientIssuerMsp: "InsurerMSP",
    hospitalId: parameters.hospital, hospitalMsp: "HospitalMSP",
  };
};
export function historyRecord(row) {
  return {
    invoiceId: row.episodeId + "-1", invoiceHash: sha256("offline-episode:" + row.episodeId),
    invoiceDate: row.invoiceDate, serviceDate: row.serviceDate, admissionDate: row.admissionDate, dischargeDate: row.dischargeDate,
    amountMinor: row.billMinor, treatmentType: row.service, diagnosisCode: row.diagnosisCode, episodeId: row.episodeId,
    patientReferenceHash: row.patientReferenceHash, associationStatus: "PENDING", patientIssuerMsp: "",
    hospitalId: parameters.hospital, hospitalMsp: "HospitalMSP",
  };
}
function contributionRows(inputs) {
  const { mean, invSd, precision } = artifact.ood;
  const z = inputs.map((value, i) => clipSymmetric(
    roundDiv((inputUnits(value, "C") - BigInt(mean[i])) * BigInt(invSd[i]), FEATURE_SCALE), 8n * FEATURE_SCALE));
  const magn = n => n < 0n ? -n : n;
  return pipeline.features.map((feature, i) => ({
    feature, value: inputs[i], standardized: Number(z[i]) / Number(FEATURE_SCALE), term: z[i] * dot(precision[i].map(BigInt), z),
  })).sort((a, b) => magn(a.term) > magn(b.term) ? -1 : Number(magn(a.term) < magn(b.term)));
}
function vectors(request, claim, sources) {
  const adapt = row => ({ ...row, patientReferenceHash: sha256(row.patientReferenceHash) });
  const current = { ...adapt(sources.current), expectedMinMinor: tariff.bandMinMinor, expectedMaxMinor: tariff.bandMaxMinor,
    invoiceStatus: "VALID", recordStatus: "VALID", licenseStatus: "ACTIVE" };
  const { prepared } = evaluateV2({
    records: [current, ...sources.priors.map(adapt)],
    claim: { ...claim, claimantId: sources.current.patientReferenceHash, claimantMsp: "InsurerMSP", hospitalMsp: current.hospitalMsp,
      hospitalInvoiceId: current.invoiceId, invoiceHash: current.invoiceHash, treatmentType: current.treatmentType },
    snapshotTimestamp: request.requestedAt,
  });
  const observation = prepared.observation;
  const features = { ...observation.features, ...temporalFeatures(observation.providerLags, pipeline.hawkes) };
  features.ood_distance = oodDistance(features, observation.group, observation.diagnosis, pipeline.ood).distance;
  return pipeline.features.map(name => Math.fround(features[name]));
}
export function scoreCase(fixture, date, priorRows, { compareBaseline = false } = {}) {
  const id = fixture.name + "-" + fixture.generatorInvoiceId + "-" + date;
  const patient = sha256("offline-gate-patient:" + fixture.name);
  const current = syntheticRecord(fixture, date, id, patient);
  const earliest = addDays(date, -parameters.historyDays);
  const priors = priorRows.filter(row => row.invoiceDate >= earliest && row.invoiceDate < date)
    .map(row => row.episodeId === fixture.historyEpisodeId
      ? { ...row, patientReferenceHash: patient, associationStatus: "VERIFIED", patientIssuerMsp: "InsurerMSP" } : row);
  if (fixture.historyEpisodeId && compareBaseline) {
    // Add the same hypothetical linked earlier visit to the unseeded context.
    priors.push({ ...compareBaseline, patientReferenceHash: patient, associationStatus: "VERIFIED", patientIssuerMsp: "InsurerMSP" });
  } else if (fixture.historyEpisodeId && !priors.some(row => row.episodeId === fixture.historyEpisodeId)) {
    throw new Error("The predeclared earlier visit is outside the measured window");
  }
  if (fixture.prior) priors.push(syntheticRecord(fixture.prior, addDays(date, -fixture.prior.lagDays), id + "-prior", patient));
  const request = { requestedAt: date + "T17:00:00Z" };
  const claim = { id, amountMinor: Math.floor(fixture.billMinor * 0.72), incidentDate: date,
    hospitalId: parameters.hospital, createdAt: date + "T16:00:00Z" };
  const sources = { current, priors };
  const scored = inferE4({ request, claim, sources, tariff, licenceActive: true });
  const inputs = vectors(request, claim, sources);
  assert.deepEqual(scoreE4(inputs), scored, "Diagnostic features must reproduce the actual E4 result");
  const contributions = contributionRows(inputs);
  const sum = contributions.reduce((total, row) => total + row.term, 0n);
  assert.equal(String(sum < 0n ? 0n : sum), scored.distance, "Feature contributions must sum to the exact integer distance");
  const decision = decideV3({ facts, tariffBand: "IN", receiptCheck: "MATCH", evidenceRound: 1,
    riskScoreUnits: Number(scored.probability), thresholdUnits: e4ThresholdUnits,
    conformalSet: scored.conformal.reduce((set, label) => set | 1 << label, 0), oodFlag: Number(scored.ood) });
  return {
    case: fixture.name, fixtureId: id, date, billMinor: fixture.billMinor, diagnosisCode: fixture.diagnosisCode,
    priors: priors.length, riskScoreUnits: Number(scored.probability), conformalSet: scored.conformal, ood: scored.ood,
    distance: scored.distance, oodThreshold: artifact.ood.threshold, decision,
    contributingFeatures: contributions.slice(0, 10).map(({ term, ...row }) => ({ ...row, contribution: String(term) })),
  };
}

async function main() {
  const [snapshotPath, supplementPath, output] = process.argv.slice(2);
  if (!snapshotPath || !supplementPath || !output) throw new Error("Supply the snapshot, unclaimed proof and ignored result path");
  const [manifestBytes, snapshotBytes, supplementBytes, identity] = await Promise.all([
    readFile(new URL("./manifest.json", import.meta.url)), readFile(snapshotPath), readFile(supplementPath), generatorIdentities(),
  ]);
  const manifest = JSON.parse(manifestBytes);
  const snapshot = JSON.parse(snapshotBytes);
  const supplement = JSON.parse(supplementBytes);
  const { generated, proposed } = planHistory();
  assert.deepEqual(manifest.parameters, parameters);
  assert.equal(identity.generatorSha256, manifest.generatorSha256);
  assert.equal(manifest.history.rowCount, proposed.length);
  assert.equal(manifest.history.rowsSha256, hashRows(proposed));
  assert.deepEqual(manifest.cases, preregisterCases(generated, proposed));
  assert.equal(manifest.baseline.snapshotSha256, sha256(snapshotBytes));
  assert.equal(manifest.baseline.supplementSha256, sha256(supplementBytes));
  const ledgerRows = snapshot.entries.map(row => row.episodeId === supplement.episodeId
    ? { ...row, invoiceDate: supplement.invoiceDate, diagnosisCode: supplement.diagnosisCode ?? "", invoiceHash: supplement.invoiceHash } : row);
  const seeded = proposed.map(historyRecord);
  const context = [...ledgerRows, ...seeded];
  const { ordinary, suspicious, demonstrationVisits } = manifest.cases;
  const cases = [...ordinary, suspicious];
  const date = parameters.anchorDate;
  const before = cases.map(fixture => scoreCase(fixture, date, ledgerRows, {
    compareBaseline: seeded.find(row => row.episodeId === fixture.historyEpisodeId),
  }));
  const after = cases.map(fixture => scoreCase(fixture, date, context));
  const pass = after.slice(0, ordinary.length).every(row => row.decision === "REQUEST_EVIDENCE") &&
    after.at(-1).decision === "PANEL_REVIEW";

  const dayAfter = addDays(date, 1);
  const nextDayHistory = planHistory(dayAfter, { topUp: true }).proposed.map(historyRecord);
  const nextDayBase = [...ledgerRows, ...nextDayHistory];
  const extra = demonstrationVisits.map((row, i) =>
    syntheticRecord(row, date, "extra-" + i, sha256("additional-visit:" + i)));
  const nextDay = Array.from({ length: extra.length + 1 }, (_, count) => {
    const measured = ordinary.map(fixture => scoreCase(fixture, dayAfter, [...nextDayBase, ...extra.slice(0, count)]));
    return { additionalPriorDayClaims: count, cases: measured.map(({ case: name, riskScoreUnits, distance, ood, decision }) =>
      ({ name, riskScoreUnits, distance, ood, decision })) };
  });
  let measuredExtraDailyBudget = null;
  for (const row of nextDay) {
    if (row.cases.some(measured => measured.ood)) break;
    measuredExtraDailyBudget = row.additionalPriorDayClaims;
  }
  const result = { measuredAt: new Date().toISOString(), ledgerHeight: snapshot.height, ledgerHead: snapshot.head,
    manifestSha256: sha256(manifestBytes), rowsSha256: manifest.history.rowsSha256, snapshotSha256: manifest.baseline.snapshotSha256,
    evaluatorIdentity: evaluatorE4Hash, e4ThresholdUnits, before, after, pass, measuredExtraDailyBudget, nextDay };
  await writeFile(output, JSON.stringify(result, null, 2) + "\n", { flag: "wx" });
  console.log(JSON.stringify({ measuredAt: result.measuredAt, ledgerHeight: result.ledgerHeight, manifestSha256: result.manifestSha256,
    historyRows: proposed.length, before, after, pass, measuredExtraDailyBudget }));
  if (!pass) process.exitCode = 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
