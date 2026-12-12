import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { e4ThresholdUnits, evaluatorE4Hash } from "../../../services/oracle-worker/src/v3/release.mjs";
import { assertMemory, parseImportArgs, validateGate, writeMissing } from "./import.mjs";
import { addDays, benignSiteRecords, generatorIdentities, hashRows, ledgerDate,
  missingEpisodes, parameters, planHistory, preregisterCases, sha256 } from "./plan.mjs";

const { generated, proposed } = planHistory();
const manifestBytes = await readFile(new URL("./manifest.json", import.meta.url));
const manifest = JSON.parse(manifestBytes);

test("fixed operating history uses past billing days and a Dhaka rollover", () => {
  const start = addDays(parameters.anchorDate, -90);
  assert.ok(proposed.every(row => start <= row.invoiceDate && row.invoiceDate < parameters.anchorDate));
  assert.ok(proposed.every(row => row.admissionDate <= row.dischargeDate && row.dischargeDate <= row.invoiceDate));
  assert.equal(ledgerDate(new Date("2026-11-30T18:01:00Z")), "2026-12-01");
  const next = addDays(parameters.anchorDate, 2);
  const topUp = planHistory(next, { topUp: true }).proposed;
  assert.deepEqual(topUp.filter(row => row.invoiceDate < parameters.anchorDate), proposed);
  assert.ok(topUp.every(row => row.invoiceDate < next));
});

test("generator source and canonical rows reproduce the predeclared manifest", async () => {
  assert.equal((await generatorIdentities()).generatorSha256, manifest.generatorSha256);
  assert.equal(hashRows(proposed), manifest.history.rowsSha256);
  assert.equal(proposed.length, manifest.history.rowCount);
  assert.deepEqual(preregisterCases(generated, proposed), manifest.cases);
  assert.notEqual(hashRows(proposed.map((row, i) => i ? row : { ...row, billMinor: row.billMinor + 1 })), manifest.history.rowsSha256);
});

test("hospital-local operating history includes only benign originating generator cases", async () => {
  const accepted = new Set(benignSiteRecords(generated).map(row => row.invoiceId));
  const positive = new Set(generated.targets.filter(row => row.label === 1)
    .map(row => row.record.invoiceId.split("-").slice(2, 4).join("-")));
  assert.ok(proposed.every(row => accepted.has(row.generatorInvoiceId) &&
    !positive.has(row.generatorInvoiceId.split("-").slice(2, 4).join("-"))));
  assert.ok(proposed.every(row => /^[a-f0-9]{64}$/.test(row.patientReferenceHash)));
  assert.notEqual(String((await generatorIdentities()).taskCSeed), parameters.seed);
});

test("repeat intake does not submit existing deterministic episode IDs", async () => {
  const existing = [];
  const batch = proposed.slice(0, 3);
  const read = async () => existing;
  const write = async row => existing.push({ ...row, id: row.episodeId, revision: 1, hospitalId: parameters.hospital });
  assert.equal(await writeMissing(batch, read, write, 2), 3);
  assert.equal(await writeMissing(batch, read, write, 2), 0);
  assert.throws(() => missingEpisodes(batch, [{ ...existing[0], billMinor: 1 }]), /differs/);
});

test("a failed or different offline gate blocks history intake", () => {
  assert.throws(() => validateGate({ pass: false, manifestSha256: sha256(manifestBytes) }, manifestBytes, manifest), /identity differs/);
  assert.throws(() => validateGate({ pass: true, manifestSha256: "different" }, manifestBytes, manifest), /identity differs/);
});

test("the post-result decision preserves the control and still requires both ordinary cases to pass", async () => {
  const decision = JSON.parse(await readFile(new URL("./owner-decision.json", import.meta.url)));
  const gate = {
    pass: false,
    manifestSha256: sha256(manifestBytes),
    rowsSha256: manifest.history.rowsSha256,
    snapshotSha256: manifest.baseline.snapshotSha256,
    evaluatorIdentity: evaluatorE4Hash,
    e4ThresholdUnits,
    after: [
      ...manifest.cases.ordinary.map(({ name }) => ({
        case: name, ood: false, riskScoreUnits: e4ThresholdUnits - 1, decision: "REQUEST_EVIDENCE",
      })),
      { case: manifest.cases.suspicious.name, ood: false, riskScoreUnits: decision.nearDuplicateRiskScoreUnits,
        decision: decision.nearDuplicateDecision },
    ],
  };
  const acceptance = { decision, gateSha256: decision.gateSha256 };
  assert.doesNotThrow(() => validateGate(gate, manifestBytes, manifest, acceptance));
  assert.throws(() => validateGate(gate, manifestBytes, manifest, { ...acceptance, gateSha256: "different" }), /post-result owner decision/);
  gate.after[0].ood = true;
  assert.throws(() => validateGate(gate, manifestBytes, manifest, acceptance), /post-result owner decision/);
  gate.after[0].ood = false;
  gate.after[1].riskScoreUnits = e4ThresholdUnits;
  assert.throws(() => validateGate(gate, manifestBytes, manifest, acceptance), /post-result owner decision/);
});

test("history importer enforces standard (700 MiB) and low-memory (600 MiB) CLI profiles and boundaries", () => {
  const defaultArgs = parseImportArgs(["--top-up"], {});
  assert.equal(defaultArgs.topUp, true);
  assert.equal(defaultArgs.memoryProfile.id, "standard");
  assert.equal(defaultArgs.memoryProfile.writeMemoryFloorMiB, 700);

  const lowArgs = parseImportArgs(["--top-up", "--memory-profile", "low-memory"], {});
  assert.equal(lowArgs.topUp, true);
  assert.equal(lowArgs.memoryProfile.id, "low-memory");
  assert.equal(lowArgs.memoryProfile.writeMemoryFloorMiB, 600);

  const lowEqArgs = parseImportArgs(["--memory-profile=LowMemory"], {});
  assert.equal(lowEqArgs.memoryProfile.id, "low-memory");

  assert.throws(() => parseImportArgs(["--memory-profile", "500"], {}), /Invalid memory profile/);
  assert.throws(() => parseImportArgs(["--memory-profile"], {}), /--memory-profile.*argument missing|Missing value for --memory-profile/);

  const MIB = 1024 * 1024;
  assert.throws(() => assertMemory(() => 699 * MIB, defaultArgs.memoryProfile), /History import stopped below the 700 MiB write floor \(profile: standard; 699 MiB available\)/);
  assert.doesNotThrow(() => assertMemory(() => 700 * MIB, defaultArgs.memoryProfile));
  assert.throws(() => assertMemory(() => 599 * MIB, lowArgs.memoryProfile), /History import stopped below the 600 MiB write floor \(profile: low-memory; 599 MiB available\)/);
  assert.doesNotThrow(() => assertMemory(() => 600 * MIB, lowArgs.memoryProfile));
});
