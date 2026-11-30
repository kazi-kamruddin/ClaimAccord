import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { setTimeout } from "node:timers/promises";
import { withDevLitePeer, devLiteOrganizations, devLiteProfile } from "../../../scripts/dev-lite-gateway.mjs";
import { e4ThresholdUnits } from "../../../services/oracle-worker/src/v3/release.mjs";
import { historyRecord, scoreCase } from "./gate.mjs";
import { hashRows, ledgerDate, missingEpisodes, parameters, planHistory, sha256 } from "./plan.mjs";

const root = new URL("../../../.project-context/implementation/ml-phase3/", import.meta.url);
const files = file => readFile(new URL(file, root));
const { common, ledger, peer } = createRequire(new URL("../../../apps/web/package.json", import.meta.url))("@hyperledger/fabric-protos");
const parse = bytes => JSON.parse(Buffer.from(bytes).toString("utf8"));
const channel = "insurance-dev-lite-190";

async function readHead(network) {
  const qscc = network.getContract("qscc");
  const info = common.BlockchainInfo.deserializeBinary(await qscc.evaluateTransaction("GetChainInfo", channel));
  return { height: info.getHeight(), head: Buffer.from(info.getCurrentblockhash_asU8()).toString("hex") };
}

function verifyIntake(block, receipt, row) {
  const valid = block.getMetadata().getMetadataList_asU8()[common.BlockMetadataIndex.TRANSACTIONS_FILTER];
  for (const [index, raw] of block.getData().getDataList_asU8().entries()) {
    if (valid[index] !== peer.TxValidationCode.VALID) continue;
    const envelope = common.Envelope.deserializeBinary(raw);
    const payload = common.Payload.deserializeBinary(envelope.getPayload_asU8());
    const header = common.ChannelHeader.deserializeBinary(payload.getHeader().getChannelHeader_asU8());
    if (header.getTxId() !== receipt.transactionId || header.getChannelId() !== channel ||
        header.getType() !== common.HeaderType.ENDORSER_TRANSACTION) continue;
    for (const action of peer.Transaction.deserializeBinary(payload.getData_asU8()).getActionsList()) {
      const data = peer.ChaincodeActionPayload.deserializeBinary(action.getPayload_asU8());
      const proposal = peer.ChaincodeProposalPayload.deserializeBinary(data.getChaincodeProposalPayload_asU8());
      const invocation = peer.ChaincodeInvocationSpec.deserializeBinary(proposal.getInput_asU8()).getChaincodeSpec();
      const args = invocation?.getInput().getArgsList_asU8().map(bytes => Buffer.from(bytes).toString("utf8"));
      if (invocation?.getChaincodeId()?.getName() !== "insurance-contract" ||
          args[0] !== "SaveMedicalEpisode" || args[1] !== sha256(row.reference) || args[2] !== "0") continue;
      const endorsed = peer.ProposalResponsePayload.deserializeBinary(data.getAction().getProposalResponsePayload_asU8());
      const result = peer.ChaincodeAction.deserializeBinary(endorsed.getExtension_asU8());
      const writes = ledger.rwset.TxReadWriteSet.deserializeBinary(result.getResults_asU8()).getNsRwsetList()
        .filter(ns => ns.getNamespace() === "insurance-contract")
        .flatMap(ns => ledger.rwset.kvrwset.KVRWSet.deserializeBinary(ns.getRwset_asU8()).getWritesList())
        .filter(value => !value.getIsDelete());
      const head = writes.find(value => value.getKey() === `\0medicalEpisode\0${row.episodeId}\0`);
      const date = writes.some(value =>
        value.getKey() === `\0hospitalEpisodeByDate\0hospital-2\0${row.invoiceDate}\0${row.episodeId}\0`);
      const revision = head ? parse(head.getValue_asU8()) : null;
      assert.deepEqual([revision?.id, revision?.revision, revision?.revisionHash, revision?.digestVersion, date],
        [row.episodeId, 1, receipt.revisionHash, 2, true], "The committed intake or date index differs");
      return;
    }
  }
  throw new Error(`No valid intake transaction ${receipt.transactionId} in block ${receipt.block}`);
}

assert.equal(devLiteProfile.channel, channel);
assert.equal(devLiteProfile.expectedSequence, 5);
const [snapshotBytes, proofBytes, logBytes, manifestBytes] = await Promise.all([
  files("closeout-hospital2-snapshot.json"), files("closeout-hospital2-unclaimed.json"),
  files("phase3-history-transactions.ndjson"), readFile(new URL("./manifest.json", import.meta.url)),
]);
const snapshot = parse(snapshotBytes);
const supplement = parse(proofBytes);
const manifest = parse(manifestBytes);
assert.equal(manifest.baseline.snapshotSha256, sha256(snapshotBytes));
assert.equal(manifest.baseline.supplementSha256, sha256(proofBytes));
const { proposed } = planHistory();
assert.equal(manifest.history.rowsSha256, hashRows(proposed));
assert.equal(manifest.history.rowCount, proposed.length);

const receipts = new Map();
for (const line of logBytes.toString("utf8").trim().split(/\r?\n/).filter(Boolean)) {
  const row = JSON.parse(line);
  if (row.stage === "commit" && row.code === peer.TxValidationCode.VALID &&
      /^[a-f0-9]{64}$/.test(row.revisionHash) && row.manifestSha256 === sha256(manifestBytes)) {
    assert.ok(!receipts.has(row.episodeId), "Duplicate valid history receipt");
    receipts.set(row.episodeId, row);
  }
}

const verified = await withDevLitePeer("insurer", async ({ contract, network }) => {
  const before = await readHead(network);
  const hospital = parse(await contract.evaluateTransaction("ListMedicalEpisodes")).filter(row => row.hospitalId === "hospital-2");
  assert.deepEqual(missingEpisodes(proposed, hospital), [], "The initial history is incomplete");
  const byId = new Map(hospital.map(row => [row.id, row]));
  assert.equal(byId.size, snapshot.entries.length + proposed.length, "Unexpected Hospital 2 history since the fixed snapshot");
  for (const previous of snapshot.entries) {
    const current = byId.get(previous.episodeId);
    assert.deepEqual([current?.service, current?.billMinor, current?.dischargeDate, current?.admissionDate, current?.associationStatus],
      [previous.treatmentType, previous.amountMinor, previous.dischargeDate, previous.admissionDate, previous.associationStatus],
      "A prior Hospital 2 episode differs from the fixed snapshot");
  }

  const blocks = new Map();
  const qscc = network.getContract("qscc");
  const byInvoiceDate = {};
  const ledgerRows = [];
  for (const row of proposed) {
    const receipt = receipts.get(row.episodeId);
    if (!receipt) throw new Error(`Missing nonce-verified commit receipt for ${row.reference}`);
    const block = blocks.get(receipt.block) ?? common.Block.deserializeBinary(
      await qscc.evaluateTransaction("GetBlockByNumber", channel, receipt.block));
    blocks.set(receipt.block, block);
    verifyIntake(block, receipt, row);
    const current = byId.get(row.episodeId);
    ledgerRows.push({
      ...historyRecord(row),
      amountMinor: current.billMinor, admissionDate: current.admissionDate,
      dischargeDate: current.dischargeDate, serviceDate: current.serviceDate,
      patientReferenceHash: current.patientReferenceHash, invoiceHash: receipt.revisionHash,
    });
    byInvoiceDate[row.invoiceDate] = (byInvoiceDate[row.invoiceDate] ?? 0) + 1;
  }
  const after = await readHead(network);
  assert.deepEqual(before, after, "The ledger moved during readback");
  return { ...before, byInvoiceDate, ledgerRows };
});

const heights = {};
for (let attempt = 0; attempt < 5; attempt++) {
  for (const org of devLiteOrganizations) heights[org] = await withDevLitePeer(org, ({ network }) => readHead(network));
  if (Object.values(heights).every(row => row.height === verified.height && row.head === verified.head)) break;
  if (attempt < 4) await setTimeout(2000);
}
assert.ok(Object.values(heights).every(row => row.height === verified.height && row.head === verified.head),
  "Five-peer head agreement did not verify");

const baseline = snapshot.entries.map(row => row.episodeId === supplement.episodeId
  ? { ...row, invoiceDate: supplement.invoiceDate, diagnosisCode: supplement.diagnosisCode ?? "", invoiceHash: supplement.invoiceHash } : row);
const context = [...baseline, ...verified.ledgerRows];
const days = [...new Set([parameters.anchorDate, ledgerDate()])];
const cases = days.flatMap(date => manifest.cases.ordinary.map(fixture => scoreCase(fixture, date, context)));
const pass = cases.every(item => !item.ood && item.riskScoreUnits < e4ThresholdUnits);
const output = { measuredAt: new Date().toISOString(), channel, ledgerHeight: verified.height, ledgerHead: verified.head,
  manifestSha256: sha256(manifestBytes), verifiedRows: verified.ledgerRows.length, byInvoiceDate: verified.byInvoiceDate,
  peers: heights, cases, pass };
await writeFile(new URL("closeout-history-ledger-recheck.json", root), JSON.stringify(output, null, 2) + "\n", { flag: "wx" });
console.log(JSON.stringify({ ...output, cases: cases.map(({ contributingFeatures: _, ...row }) => row) }));
if (!pass) process.exitCode = 2;
