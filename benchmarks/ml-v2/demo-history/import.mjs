import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { appendFile, readFile } from "node:fs/promises";
import { freemem } from "node:os";
import { fileURLToPath } from "node:url";
import { withDevLitePeer, devLiteProfile } from "../../../scripts/dev-lite-gateway.mjs";
import { e4ThresholdUnits, evaluatorE4Hash } from "../../../services/oracle-worker/src/v3/release.mjs";
import { generatorIdentities, hashRows, ledgerDate, missingEpisodes, parameters, planHistory, sha256 } from "./plan.mjs";

const gatePath = new URL("../../../.project-context/implementation/ml-phase3/closeout-history-gate.json", import.meta.url);
const logPath = new URL("../../../.project-context/implementation/ml-phase3/phase3-history-transactions.ndjson", import.meta.url);
const parse = data => JSON.parse(Buffer.from(data).toString("utf8"));
const memoryFloor = 700 * 1024 * 1024;
function assertMemory() {
  const available = freemem();
  if (available < memoryFloor) throw new Error(`History import stopped below the 700 MiB write floor (${Math.floor(available / 1048576)} MiB available)`);
}

export function validateGate(gate, manifestBytes, manifest, acceptance) {
  const manifestSha256 = sha256(manifestBytes);
  if (gate.manifestSha256 !== manifestSha256 || gate.rowsSha256 !== manifest.history.rowsSha256 ||
      gate.evaluatorIdentity !== evaluatorE4Hash || gate.e4ThresholdUnits !== e4ThresholdUnits ||
      gate.snapshotSha256 !== manifest.baseline.snapshotSha256) {
    throw new Error("The operating-history gate identity differs from this manifest and evaluator");
  }
  if (gate.pass === true) return;

  const ordinary = manifest.cases.ordinary.every(fixture => {
    const result = gate.after?.find(row => row.case === fixture.name);
    return result?.ood === false && result.riskScoreUnits < e4ThresholdUnits && result.decision === "REQUEST_EVIDENCE";
  });
  const suspicious = gate.after?.find(row => row.case === manifest.cases.suspicious.name);
  const exactAcceptance = gate.pass === false && acceptance?.decision.postExposure === true &&
    acceptance.decision.manifestSha256 === manifestSha256 && acceptance.decision.gateSha256 === acceptance.gateSha256 &&
    suspicious?.riskScoreUnits === acceptance.decision.nearDuplicateRiskScoreUnits &&
    suspicious?.decision === acceptance.decision.nearDuplicateDecision;
  if (!ordinary || !exactAcceptance) {
    throw new Error("The operating-history gate has no passing result or matching post-result owner decision");
  }
}

export async function writeMissing(proposed, readEpisodes, writeEpisode, batchSize = 10, concurrency = 1) {
  let committed = 0;
  for (let start = 0; start < proposed.length; start += batchSize) {
    const batch = missingEpisodes(proposed.slice(start, start + batchSize), await readEpisodes());
    for (let cursor = 0; cursor < batch.length; cursor += concurrency) {
      const results = await Promise.allSettled(batch.slice(cursor, cursor + concurrency).map(writeEpisode));
      const failure = results.find(result => result.status === "rejected");
      if (failure) throw failure.reason;
      committed += results.length;
    }
  }
  return committed;
}

function revisionDigest(row, nonce) {
  const fields = [nonce.toString("hex"), row.episodeId, row.patientReferenceHash, row.service, row.serviceDate,
    row.admissionDate, row.dischargeDate, row.billMinor, row.invoiceDate, row.diagnosisCode];
  return sha256("fabric-medical-intake-v2" + fields.map(value => `|${Buffer.byteLength(String(value))}:${value}`).join(""));
}

async function main(args) {
  if (args.length > 1 || (args.length === 1 && args[0] !== "--top-up")) {
    throw new Error("Usage: node benchmarks/ml-v2/demo-history/import.mjs [--top-up]");
  }
  const [manifestBytes, gateBytes, decisionBytes, identity] = await Promise.all([
    readFile(new URL("./manifest.json", import.meta.url)), readFile(gatePath),
    readFile(new URL("./owner-decision.json", import.meta.url)), generatorIdentities(),
  ]);
  const manifest = parse(manifestBytes);
  const gate = parse(gateBytes);
  validateGate(gate, manifestBytes, manifest, { decision: parse(decisionBytes), gateSha256: sha256(gateBytes) });
  assert.deepEqual(manifest.parameters, parameters);
  assert.equal(manifest.generatorSha256, identity.generatorSha256);
  assert.equal(hashRows(planHistory().proposed), manifest.history.rowsSha256);
  assert.equal(devLiteProfile.channel, "insurance-dev-lite-190");
  const expectedVersion = new Map([[5, "1.10.0-ml"], [6, "1.11.0-ml"]]).get(devLiteProfile.expectedSequence);
  assert.ok(expectedVersion && expectedVersion === devLiteProfile.chaincodeVersion,
    "The history importer requires a retained E4 lifecycle profile");
  const asOf = ledgerDate();
  const { proposed } = planHistory(asOf, { topUp: args.length === 1 });
  const readEpisodes = () => withDevLitePeer("insurer", async ({ contract }) => parse(await contract.evaluateTransaction("ListMedicalEpisodes")));
  await withDevLitePeer("insurer", async ({ contract }) => {
    const active = parse(await contract.evaluateTransaction("ReadActiveMedicalModelRelease"));
    assert.equal(active.status, "ACTIVE");
    assert.equal(active.artifactHash, evaluatorE4Hash);
  });
  const writeEpisode = row => withDevLitePeer("hospital", async ({ contract }) => {
    assertMemory();
    if (row.invoiceDate >= ledgerDate()) throw new Error("Only completed billing days can be imported");
    const { patientReferenceHash, service, serviceDate, admissionDate, dischargeDate, billMinor, invoiceDate, diagnosisCode } = row;
    const nonce = randomBytes(32);
    const expectedRevisionHash = revisionDigest(row, nonce);
    const proposal = contract.newProposal("SaveMedicalEpisode", {
      arguments: [sha256(row.reference), "0"],
      transientData: {
        medicalEpisode: Buffer.from(JSON.stringify({ patientReferenceHash, service, serviceDate, admissionDate, dischargeDate,
          billMinor, invoiceDate, diagnosisCode })),
        revisionNonce: nonce,
        medicalHospitalInvoiceNumber: Buffer.from(row.reference),
      },
    });
    const endorsed = await proposal.endorse();
    assertMemory();
    const submitted = await endorsed.submit();
    const receipt = { at: new Date().toISOString(), invoiceDate: row.invoiceDate, episodeId: row.episodeId,
      manifestSha256: gate.manifestSha256, transactionId: submitted.getTransactionId() };
    await appendFile(logPath, JSON.stringify({ ...receipt, stage: "submitted" }) + "\n");
    const status = await submitted.getStatus();
    const committed = { ...receipt, stage: "commit", code: status.code, block: String(status.blockNumber) };
    if (!status.successful) {
      await appendFile(logPath, JSON.stringify(committed) + "\n");
      throw new Error(`History write ${receipt.transactionId} committed with status ${status.code}`);
    }
    const head = parse(submitted.getResult());
    assert.equal(head.id, row.episodeId);
    assert.equal(head.revision, 1);
    assert.equal(head.digestVersion, 2);
    assert.equal(head.revisionHash, expectedRevisionHash);
    await appendFile(logPath, JSON.stringify({ ...committed, revisionHash: head.revisionHash }) + "\n");
  }, "hospital2");

  const committed = await writeMissing(proposed, readEpisodes, writeEpisode, 12, 3);
  const readback = await readEpisodes();
  assert.deepEqual(missingEpisodes(proposed, readback), []);
  const dates = {};
  for (const row of proposed) dates[row.invoiceDate] = (dates[row.invoiceDate] ?? 0) + 1;
  console.log(JSON.stringify({ asOf, planned: proposed.length, committed, readBackByInvoiceDate: dates }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main(process.argv.slice(2));
