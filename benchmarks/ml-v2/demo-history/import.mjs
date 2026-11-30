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

export function validateGate(gate, manifestBytes, manifest) {
  if (!gate.pass || gate.manifestSha256 !== sha256(manifestBytes) || gate.rowsSha256 !== manifest.history.rowsSha256 ||
      gate.evaluatorIdentity !== evaluatorE4Hash || gate.e4ThresholdUnits !== e4ThresholdUnits ||
      gate.snapshotSha256 !== manifest.baseline.snapshotSha256) {
    throw new Error("The frozen operating-history gate has no passing result for this manifest and evaluator");
  }
}

export async function writeMissing(proposed, readEpisodes, writeEpisode, batchSize = 10) {
  let committed = 0;
  for (let start = 0; start < proposed.length; start += batchSize) {
    const batch = missingEpisodes(proposed.slice(start, start + batchSize), await readEpisodes());
    if (!batch.length) continue;
    for (const row of batch) {
      await writeEpisode(row);
      committed++;
    }
  }
  return committed;
}

async function main(args) {
  if (args.length > 1 || (args.length === 1 && args[0] !== "--top-up")) {
    throw new Error("Usage: node benchmarks/ml-v2/demo-history/import.mjs [--top-up]");
  }
  const [manifestBytes, gateBytes, identity] = await Promise.all([
    readFile(new URL("./manifest.json", import.meta.url)), readFile(gatePath), generatorIdentities(),
  ]);
  const manifest = parse(manifestBytes);
  const gate = parse(gateBytes);
  validateGate(gate, manifestBytes, manifest);
  assert.deepEqual(manifest.parameters, parameters);
  assert.equal(manifest.generatorSha256, identity.generatorSha256);
  assert.equal(hashRows(planHistory().proposed), manifest.history.rowsSha256);
  assert.equal(devLiteProfile.channel, "insurance-dev-lite-190");
  assert.equal(devLiteProfile.expectedSequence, 5);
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
    const proposal = contract.newProposal("SaveMedicalEpisode", {
      arguments: [sha256(row.reference), "0"],
      transientData: {
        medicalEpisode: Buffer.from(JSON.stringify({ patientReferenceHash, service, serviceDate, admissionDate, dischargeDate,
          billMinor, invoiceDate, diagnosisCode })),
        revisionNonce: randomBytes(32),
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
    await appendFile(logPath, JSON.stringify({ ...receipt, stage: "commit", code: status.code, block: String(status.blockNumber) }) + "\n");
    if (!status.successful) throw new Error(`History write ${receipt.transactionId} committed with status ${status.code}`);
    const head = parse(submitted.getResult());
    assert.equal(head.id, row.episodeId);
    assert.equal(head.revision, 1);
  }, "hospital2");

  const committed = await writeMissing(proposed, readEpisodes, writeEpisode);
  const readback = await readEpisodes();
  assert.deepEqual(missingEpisodes(proposed, readback), []);
  const dates = {};
  for (const row of proposed) dates[row.invoiceDate] = (dates[row.invoiceDate] ?? 0) + 1;
  console.log(JSON.stringify({ asOf, planned: proposed.length, committed, readBackByInvoiceDate: dates }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main(process.argv.slice(2));
