import assert from "node:assert/strict";
import test from "node:test";
import { submitGuardedOracleTransaction } from "../src/gateway.mjs";
import { bindOracleSubmissionDeadline, withBoundedRetry } from "../src/retry.mjs";

const MiB = 1024 * 1024;
const request = {
  id: "synthetic-corrected-appeal-v2",
  commitDeadline: new Date(15_000).toISOString(),
  revealDeadline: new Date(30_000).toISOString(),
};

function guardedFixture({ request, method, start, recoverAt }) {
  let clock = start;
  const refusals = [], submitted = [];
  const contract = {
    newProposal(actualMethod, { arguments: [requestId] }) {
      assert.equal(actualMethod, method);
      assert.equal(requestId, request.id);
      return { async endorse() {
        return { async submit() {
          submitted.push(clock);
          return {
            async getStatus() { return { successful: true, transactionId: "synthetic", blockNumber: 1n, code: 0 }; },
            getResult() { return "committed"; },
          };
        } };
      } };
    },
  };
  const submit = bindOracleSubmissionDeadline((transaction, ...args) =>
    submitGuardedOracleTransaction(contract, transaction, args, report => {
      if (report.refusal === "MEMORY_GUARD") refusals.push(clock);
    }, () => (clock < recoverAt ? 650 : 850) * MiB), request);
  const run = (options = {}) => withBoundedRetry(() => submit(method, request.id), {
    attempts: 5, baseDelayMs: 500, maximumDelayMs: 5_000,
    now: () => clock,
    delay: async ms => { clock += ms; },
    ...options,
  });
  return { run, refusals, submitted, now: () => clock };
}

test("corrected appeal reaches quorum after host memory recovers before the commit deadline", async () => {
  const workers = [1, 2, 3].map(() => guardedFixture({
    request, method: "SubmitOracleCommitmentV2", start: 0, recoverAt: 8_000,
  }));
  const results = await Promise.all(workers.map(worker => worker.run()));
  assert.ok(results.filter(value => value === "committed").length >= 2);
  for (const worker of workers) {
    assert.deepEqual(worker.refusals, [0, 500, 1_500, 3_500, 7_500]);
    assert.deepEqual(worker.submitted, [12_500]);
  }
});

test("guarded reveal can recover after the commit window has already closed", async () => {
  const worker = guardedFixture({ request, method: "RevealOracleResultV2", start: 15_000, recoverAt: 23_000 });
  assert.equal(await worker.run(), "committed");
  assert.deepEqual(worker.submitted, [27_500]);
});

test("persistent memory pressure stops at the one-second submission margin", async () => {
  const worker = guardedFixture({ request, method: "SubmitOracleCommitmentV2", start: 0, recoverAt: 14_500 });
  assert.equal(await worker.run(), null);
  assert.equal(worker.now(), 14_000);
  assert.deepEqual(worker.refusals, [0, 500, 1_500, 3_500, 7_500, 12_500]);
  assert.deepEqual(worker.submitted, []);
});

test("memory refusal does not consume the configured retry budget for other failures", async () => {
  const normal = new Error("proposal failed");
  const memory = Object.assign(new Error("insufficient memory"), { code: "ORACLE_MEMORY_FLOOR" });
  const errors = [memory, memory, normal, normal];
  let attempts = 0, clock = 0;
  const submit = bindOracleSubmissionDeadline(async () => { throw errors[attempts++]; }, request);
  await assert.rejects(withBoundedRetry(() => submit("SubmitOracleCommitmentV2"), {
    attempts: 2, now: () => clock, delay: async ms => { clock += ms; },
  }), error => error === normal);
  assert.equal(attempts, 4);
});

test("worker shutdown ends a delayed submission", async () => {
  const worker = guardedFixture({ request, method: "RevealOracleResultV2", start: 15_000, recoverAt: 18_000 });
  assert.equal(await worker.run({ stopping: () => true }), null);
  assert.deepEqual(worker.submitted, []);
});

test("low-memory profile allows recovery at 650 MiB while keeping deadline & shutdown protections", async () => {
  let clock = 0;
  const refusals = [];
  const submitted = [];
  const contract = {
    newProposal: () => ({
      endorse: async () => ({
        submit: async () => {
          submitted.push(clock);
          return {
            async getStatus() { return { successful: true, transactionId: "synthetic-low", blockNumber: 2n, code: 0 }; },
            getResult() { return "committed"; },
          };
        },
      }),
    }),
  };
  const submit = bindOracleSubmissionDeadline((tx, ...args) =>
    submitGuardedOracleTransaction(
      contract,
      tx,
      args,
      row => { if (row.refusal === "MEMORY_GUARD") refusals.push(row); },
      () => (clock < 4_000 ? 550 : 650) * MiB,
      { memoryProfile: "low-memory" },
    ),
    request,
  );
  const res = await withBoundedRetry(() => submit("SubmitOracleCommitmentV3", request.id), {
    attempts: 5,
    baseDelayMs: 500,
    maximumDelayMs: 5_000,
    now: () => clock,
    delay: async ms => { clock += ms; },
  });
  assert.equal(res, "committed");
  assert.equal(refusals.length > 0, true);
  assert.equal(refusals[0].requiredMiB, 600);
  assert.equal(refusals[0].memoryProfile, "low-memory");
  assert.equal(submitted.length, 1);

  // Under persistent 599 MiB pressure, submission never fires past deadline margin.
  let stuckClock = 0;
  const stuckSubmitted = [];
  const stuckSubmit = bindOracleSubmissionDeadline((tx, ...args) =>
    submitGuardedOracleTransaction(
      { newProposal: () => ({ endorse: async () => ({ submit: async () => { stuckSubmitted.push(stuckClock); return {}; } }) }) },
      tx,
      args,
      () => {},
      () => 599 * MiB,
      { memoryProfile: "low-memory" },
    ),
    request,
  );
  const stuckRes = await withBoundedRetry(() => stuckSubmit("SubmitOracleCommitmentV3", request.id), {
    attempts: 5,
    baseDelayMs: 500,
    maximumDelayMs: 5_000,
    now: () => stuckClock,
    delay: async ms => { stuckClock += ms; },
  });
  assert.equal(stuckRes, null);
  assert.equal(stuckSubmitted.length, 0);
});
