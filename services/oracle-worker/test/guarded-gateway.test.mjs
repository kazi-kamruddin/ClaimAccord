import assert from "node:assert/strict";
import test from "node:test";
import { loadOracleConfig } from "../src/config.mjs";
import { submitGuardedOracleTransaction } from "../src/gateway.mjs";

const MIB = 1024 * 1024;
const VALID_E4_HASH = "a".repeat(64);
const VALID_MANIFEST_HASH = "b".repeat(64);

function sampleOracleEnv(extra = {}) {
  return {
    ORACLE_ID: "oracle1",
    ORACLE_REGISTRY_PATH: "test/fixtures/registry.json",
    ORACLE_MODEL_VERSION: "medical-ebm-e4-v1",
    ORACLE_MODEL_HASH: VALID_E4_HASH,
    ORACLE_E4_EVALUATOR_HASH: VALID_E4_HASH,
    ORACLE_E4_MODEL_RELEASE_ID: "medical-ebm-e4-v1",
    ORACLE_E4_MODEL_ARTIFACTS_MANIFEST_HASH: VALID_MANIFEST_HASH,
    ...extra,
  };
}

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

test("Oracle guarded gateway enforces 700 MiB default and 600 MiB opt-in boundaries", async () => {
  const mkContract = () => ({
    newProposal: () => ({
      endorse: async () => ({
        submit: async () => ({
          getStatus: async () => ({ transactionId: "tx-ok", blockNumber: 300n, code: 0, successful: true }),
          getResult: () => "ok",
        }),
      }),
    }),
  });

  for (const [profile, availableMiB, shouldPass] of [
    ["standard", 599, false],
    ["standard", 600, false],
    ["standard", 601, false],
    ["standard", 699, false],
    ["standard", 700, true],
    ["standard", 701, true],
    ["low-memory", 599, false],
    ["low-memory", 600, true],
    ["low-memory", 601, true],
    ["low-memory", 699, true],
    ["low-memory", 700, true],
    ["low-memory", 701, true],
  ]) {
    const reports = [];
    const run = submitGuardedOracleTransaction(
      mkContract(),
      "RevealOracleResultV3",
      ["arg"],
      (row) => reports.push(row),
      () => availableMiB * MIB,
      { memoryProfile: profile }
    );
    if (shouldPass) {
      assert.equal(await run, "ok", `${profile} @ ${availableMiB} MiB should pass`);
      assert.equal(reports.some((r) => r.refusal === "MEMORY_GUARD"), false);
    } else {
      await assert.rejects(run, (err) => {
        assert.equal(err.code, "ORACLE_MEMORY_FLOOR");
        assert.equal(err.memoryProfile, profile);
        assert.equal(err.availableMiB, availableMiB);
        assert.equal(err.requiredMiB, profile === "low-memory" ? 600 : 700);
        assert.match(
          err.message,
          new RegExp(`Oracle worker: Host available memory ${availableMiB} MiB is below the ${err.requiredMiB} MiB business-write floor \\[pre-endorse\\] \\(profile: ${profile}\\)`)
        );
        return true;
      });
      const guardReport = reports.find((r) => r.refusal === "MEMORY_GUARD");
      assert.ok(guardReport);
      assert.equal(guardReport.memoryProfile, profile);
      assert.equal(guardReport.availableMiB, availableMiB);
      assert.equal(guardReport.requiredMiB, profile === "low-memory" ? 600 : 700);
    }
  }
});

test("loadOracleConfig defaults to standard, accepts low-memory, and rejects invalid memory profiles", () => {
  assert.equal(loadOracleConfig(sampleOracleEnv()).memoryProfile.id, "standard");
  assert.equal(loadOracleConfig(sampleOracleEnv()).memoryProfile.writeMemoryFloorMiB, 700);
  const low = loadOracleConfig(sampleOracleEnv({ FABRIC_MEMORY_PROFILE: "LowMemory" }));
  assert.equal(low.memoryProfile.id, "low-memory");
  assert.equal(low.memoryProfile.writeMemoryFloorMiB, 600);
  for (const invalid of ["500", "off", "disabled", "custom"]) {
    assert.throws(
      () => loadOracleConfig(sampleOracleEnv({ FABRIC_MEMORY_PROFILE: invalid })),
      /Invalid memory profile/
    );
  }
});
