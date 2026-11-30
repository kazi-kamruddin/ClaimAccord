import { readFile, writeFile } from "node:fs/promises";
import { generatorIdentities, hashRows, parameters, planHistory, preregisterCases, sha256 } from "./plan.mjs";

const [snapshotPath, supplementPath] = process.argv.slice(2);
if (!snapshotPath || !supplementPath) throw new Error("Supply the read-only episode snapshot and the unclaimed episode proof");
const [snapshotBytes, supplementBytes, sourceIdentity] = await Promise.all([
  readFile(snapshotPath), readFile(supplementPath), generatorIdentities(),
]);
const snapshot = JSON.parse(snapshotBytes);
const supplement = JSON.parse(supplementBytes);
if (snapshot.channel !== "insurance-dev-lite-190" || snapshot.entries.length !== 28 ||
    snapshot.entries.filter(row => row.invoiceDate === null && row.episodeId === supplement.episodeId).length !== 1 ||
    !supplement.indexed || typeof supplement.invoiceDate !== "string") throw new Error("The ledger inputs differ from the 28-episode baseline");

const { generated, proposed } = planHistory();
const serviceCounts = {};
for (const row of proposed) serviceCounts[row.service] = (serviceCounts[row.service] ?? 0) + 1;
const manifest = {
  purpose: "Frozen synthetic operating history and predeclared E4 gate cases for the Fabric defence rehearsal",
  recordedAt: new Date().toISOString(),
  parameters,
  ...sourceIdentity,
  selection: "Keep target and prior records at the selected site only when the originating generator case has label zero",
  patientBinding: "Hospital-local unlinked synthetic references, with the same equality relationships as the generator",
  history: { rowCount: proposed.length, rowsSha256: hashRows(proposed), serviceCounts },
  baseline: {
    channel: snapshot.channel, height: snapshot.height, head: snapshot.head, capturedAt: snapshot.capturedAt,
    snapshotSha256: sha256(snapshotBytes), supplementSha256: sha256(supplementBytes),
    assumption: "The unclaimed episode's billing date is proven by its public date index. Its diagnosis is taken as blank from the owner-supplied baseline description.",
  },
  cases: preregisterCases(generated, proposed),
  criterion: "Both ordinary cases must have OOD off, risk below E4 threshold, and REQUEST_EVIDENCE. The near-duplicate must route directly to PANEL_REVIEW.",
};
const content = JSON.stringify(manifest, null, 2) + "\n";
await writeFile(new URL("./manifest.json", import.meta.url), content, { flag: "wx" });
console.log(JSON.stringify({ rows: proposed.length, serviceCounts, manifestSha256: sha256(content), seed: parameters.seed }));
