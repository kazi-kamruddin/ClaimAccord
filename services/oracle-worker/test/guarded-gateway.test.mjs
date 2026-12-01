import assert from "node:assert/strict";
import test from "node:test";
import { submitGuardedOracleTransaction } from "../src/gateway.mjs";

test("R2 submission guards before both endorsement and submission", async () => {
  const reports = [];
  let submitted = false;
  const contract = { newProposal: () => ({ endorse: async () => ({
    submit: async () => { submitted = true; },
  }) }) };
  const memory = [720, 699];
  await assert.rejects(submitGuardedOracleTransaction(contract, "Commit", [], row => reports.push(row),
    () => memory.shift() * 1024 * 1024), { code: "ORACLE_MEMORY_FLOOR" });
  assert.equal(submitted, false);
  assert.deepEqual(reports.map(row => row.refusal), ["MEMORY_GUARD"]);
});

test("R2 submission reports committed validation status without arguments", async () => {
  const reports = [];
  const status = { transactionId: "tx", blockNumber: 235n, code: 11, successful: false };
  const contract = { newProposal: () => ({ endorse: async () => ({
    submit: async () => ({ getStatus: async () => status }),
  }) }) };
  await assert.rejects(submitGuardedOracleTransaction(contract, "Reveal", ["private"], row => reports.push(row),
    () => 700 * 1024 * 1024), { name: "CommitError", code: 11 });
  assert.deepEqual(reports.map(({ elapsedMs, ...row }) => row),
    [{ method: "Reveal", code: 11, transactionId: "tx", blockNumber: "235" }]);
});

test("Oracle submission passes explicit collection member endorsers to the proposal", async () => {
  let options;
  const contract = { newProposal: (_method, values) => {
    options = values;
    return { endorse: async () => ({ submit: async () => ({
      getStatus: async () => ({ transactionId: "tx", blockNumber: 236n, code: 0, successful: true }),
      getResult: () => "accepted",
    }) }) };
  } };
  const endorsingOrganizations = ["OracleMSP", "InsurerMSP"];
  const result = await submitGuardedOracleTransaction(contract, "RevealOracleResultV2", ["request"], () => {},
    () => 700 * 1024 * 1024, { endorsingOrganizations });
  assert.equal(result, "accepted");
  assert.deepEqual(options, { arguments: ["request"], endorsingOrganizations });
});
