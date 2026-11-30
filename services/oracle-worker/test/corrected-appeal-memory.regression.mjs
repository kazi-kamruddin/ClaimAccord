// Opt-in expected failure. The standard worker suite uses test/*.test.mjs.
import assert from "node:assert/strict";
import test from "node:test";
import { submitGuardedOracleTransaction } from "../src/gateway.mjs";
import { withBoundedRetry } from "../src/retry.mjs";

test("corrected appeal remains eligible when host memory recovers before its commit deadline", async () => {
  const requestId = "synthetic-corrected-appeal-v2";
  const commitDeadline = 15_000;
  const recoveryAt = 8_000;
  const MiB = 1024 * 1024;
  const commitments = new Set();

  async function worker(subject) {
    let clock = 0;
    const contract = {
      newProposal(method, { arguments: [id] }) {
        assert.equal(method, "SubmitOracleCommitmentV2");
        assert.equal(id, requestId);
        return { async endorse() {
          return { async submit() {
            assert.ok(clock >= recoveryAt && clock <= commitDeadline);
            commitments.add(subject);
            return { async getStatus() {
              return { successful: true, transactionId: "synthetic-" + subject, blockNumber: 1n, code: 0 };
            } };
          } };
        } };
      },
    };
    const attempts = { attempts: 5, baseDelayMs: 500, maximumDelayMs: 5_000,
      delay: async milliseconds => { clock += milliseconds; } };
    try {
      await withBoundedRetry(() => {
        assert.ok(clock < commitDeadline);
        return submitGuardedOracleTransaction(contract, "SubmitOracleCommitmentV2", [requestId], status => {
          if (status.refusal) assert.equal(status.refusal, "MEMORY_GUARD");
        }, () => (clock < recoveryAt ? 650 : 850) * MiB);
      }, attempts);
    } catch (error) {
      if (error.code !== "ORACLE_MEMORY_FLOOR") throw error;
    }
  }

  await Promise.all(["oracle1", "oracle2", "oracle3"].map(worker));
  assert.ok(commitments.size >= 2, "transient host pressure must not exhaust the quorum while the request is still eligible");
});
