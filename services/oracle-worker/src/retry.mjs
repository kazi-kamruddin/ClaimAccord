const submissionMarginMs = 1_000;
const commitMethod = /^SubmitOracleCommitment(?:V[23])?$/;
const revealMethod = /^RevealOracleResult(?:V[23])?$/;

export function bindOracleSubmissionDeadline(submit, request) {
  return async (method, ...args) => {
    try {
      return await submit(method, ...args);
    } catch (error) {
      if (error?.code === "ORACLE_MEMORY_FLOOR") {
        if (commitMethod.test(method)) error.oracleSubmissionDeadline = Date.parse(request.commitDeadline);
        if (revealMethod.test(method)) error.oracleSubmissionDeadline = Date.parse(request.revealDeadline);
      }
      throw error;
    }
  };
}

export async function withBoundedRetry(operation, options = {}) {
  const attempts = options.attempts ?? 4;
  const baseDelayMs = options.baseDelayMs ?? 500;
  const maximumDelayMs = options.maximumDelayMs ?? 5_000;
  const delay = options.delay ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  const now = options.now ?? Date.now;
  const stopping = options.stopping ?? (() => false);
  const maxMemoryBackoff = Math.min(5_000, Math.max(100, maximumDelayMs));
  let memoryBackoff = Math.min(maxMemoryBackoff, Math.max(100, baseDelayMs));
  let attempt = 1;
  while (true) {
    try {
      return await operation(attempt);
    } catch (error) {
      if (error?.code === "ORACLE_MEMORY_FLOOR" && Number.isFinite(error.oracleSubmissionDeadline)) {
        const cutoff = error.oracleSubmissionDeadline - submissionMarginMs;
        const remaining = cutoff - now();
        if (stopping() || remaining <= 0) return null;
        await delay(Math.min(memoryBackoff, remaining));
        if (stopping() || now() >= cutoff) return null;
        memoryBackoff = Math.min(maxMemoryBackoff, memoryBackoff * 2);
        // Rerun the caller's ledger checks before submitting. A local
        // memory refusal never consumed a submission or the ordinary budget.
        continue;
      }
      if (attempt >= attempts) throw error;
      await delay(Math.min(baseDelayMs * (2 ** (attempt - 1)), maximumDelayMs));
      attempt++;
    }
  }
}
