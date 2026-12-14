import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const modelDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(modelDir, "../..");
const jar = path.resolve(process.env.TLA2TOOLS_JAR ??
  path.join(root, "formal/insurance-workflow/.cache/tla2tools.jar"));
const java = process.env.TLC_JAVA ?? "java";
const jvm = ["-XX:+UseSerialGC", "-Xmx512m"];
const args = process.argv.slice(2);
const caseNames = new Set();
const options = new Map();
for (let i = 0; i < args.length; i += 2) {
  const key = args[i];
  const value = args[i + 1];
  if (!["--case", "--report"].includes(key) || !value || options.has(key)) {
    throw new Error("Usage: node formal/oracle-v3/check-model.mjs [--case NAME] [--report FILE]");
  }
  if (key === "--case") caseNames.add(value);
  else options.set(key, value);
}

const sourceFiles = [
  "oracle.go",
  "oracle_v2.go",
  "oracle_v2_canonical.go",
  "oracle_v3.go",
  "oracle_v3_evidence.go",
  "oracle_v3_predicate.go",
  "medical_approval.go",
  "medical_approval_v3.go",
  "medical_episode.go",
  "medical_v3_governance.go",
  "types.go",
].map(file => "chaincode/insurance-contract/src/" + file).concat([
  "services/integrations/source-adapters/medical-publisher-v3.mjs",
  "services/integrations/source-adapters/predicate-payload.mjs",
  "services/oracle-worker/src/v3/evidence.mjs",
  "services/oracle-worker/src/v3/worker.mjs",
]);
const sha256 = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const sourceHashes = Object.fromEntries(sourceFiles.map(file => [file, sha256(path.join(root, file))]));
const head = spawnSync("git", [
  "-c", "safe.directory=" + root.replaceAll("\\", "/"), "rev-parse", "HEAD",
], { cwd: root, encoding: "utf8" }).stdout?.trim() || null;
const versions = spawnSync(java, ["-version"], { encoding: "utf8" });
if (versions.error || versions.status !== 0) throw new Error("Java is required", { cause: versions.error });
if (!existsSync(jar)) throw new Error("Set TLA2TOOLS_JAR to the path of a local TLC jar");
const javaVersion = (versions.stderr || versions.stdout).trim();
if (!/\bversion "17(?:\.|")/.test(javaVersion)) {
  throw new Error("TLC evidence requires Java 17. Set TLC_JAVA to the Java 17 executable.");
}

const cases = [{ name: "OracleV3", cwd: modelDir, module: "OracleV3", config: "OracleV3.cfg" }];
for (const file of readdirSync(path.join(modelDir, "mutants")).sort()) {
  if (!file.endsWith(".cfg")) continue;
  cases.push({
    name: path.basename(file, ".cfg"), cwd: modelDir, module: "OracleV3",
    config: path.join("mutants", file), mutant: true,
  });
}
cases.push(
  { name: "SemanticLicence", cwd: modelDir, module: "OracleV3",
    config: "SemanticLicence.cfg" },
  { name: "SemanticPredicates", cwd: modelDir, module: "OracleV3",
    config: "SemanticPredicates.cfg" },
  { name: "LegacySemanticLicence", cwd: modelDir, module: "OracleV3",
    config: "LegacySemanticLicence.cfg", semantic: true },
  { name: "OracleV2", cwd: path.join(root, "formal/oracle-v2"),
    module: "OracleV2", config: "OracleV2.cfg" },
  { name: "MedicalCertificate", cwd: path.join(root, "formal/medical-certificate"),
    module: "MedicalCertificate", config: "MedicalCertificate.cfg" },
  { name: "MedicalCertificateSealed", cwd: path.join(root, "formal/medical-certificate"),
    module: "MedicalCertificate", config: "MedicalCertificateSealed.cfg" },
  { name: "MedicalModelRelease", cwd: path.join(root, "formal/medical-certificate"),
    module: "MedicalCertificate", config: "MedicalModelRelease.cfg" },
);
for (const name of caseNames) {
  if (!cases.some(test => test.name === name)) throw new Error("Unknown model case: " + name);
}
const selected = cases.filter(test => !caseNames.size || caseNames.has(test.name));

const startedAt = new Date().toISOString();
const runDir = path.join(root, "data/oracle-v3-formal",
  startedAt.replace(/[-:.]/g, "") + "-" + process.pid);
mkdirSync(runDir, { recursive: true });
const reportFile = path.join(runDir, "report.json");
const report = {
  schemaVersion: 1,
  startedAt,
  localRunDirectory: path.relative(root, runDir).replaceAll("\\", "/"),
  environment: { javaVersion, jvm, workers: 1, fingerprintPolynomial: 0, jarSha256: sha256(jar) },
  source: { gitHead: head, sha256: sourceHashes },
  cases: [],
};

function configuredChecks(config) {
  const checks = [];
  let kind = "";
  for (const raw of config.split(/\r?\n/)) {
    const line = raw.trim();
    const declaration = line.match(/^(INVARIANTS?|PROPERT(?:Y|IES))(?:\s+(\w+))?$/);
    if (declaration) {
      kind = declaration[1].startsWith("INVARIANT") ? "invariant" : "temporal";
      if (declaration[2]) checks.push({ property: declaration[2], kind });
    } else if (/^[A-Z_]+(?:\s|$)/.test(line)) kind = "";
    else if (kind && /^\w+$/.test(line)) checks.push({ property: line, kind });
  }
  return checks;
}

function readCounterexample(output) {
  const headers = [...output.matchAll(/^State (\d+): *(.+)\r?$/gm)];
  return headers.map((match, index) => {
    const end = headers[index + 1]?.index ?? output.search(/^\d+ states generated,/m);
    const state = output.slice(match.index + match[0].length, end < 0 ? undefined : end).trim();
    return { number: Number(match[1]), action: match[2].trim(), state };
  });
}

function run(test) {
  const configPath = path.join(test.cwd, test.config);
  const checks = configuredChecks(readFileSync(configPath, "utf8"));
  const logPath = path.join(runDir, test.name + ".log");
  const before = performance.now();
  const execution = spawnSync(java, [
    ...jvm, "-cp", jar, "tlc2.TLC", "-nowarning", "-workers", "1", "-fp", "0",
    "-noGenerateSpecTE", "-metadir", path.join(runDir, test.name + "-states"),
    "-config", test.config, test.module + ".tla",
  ], { cwd: test.cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  const elapsedSeconds = Math.round(performance.now() - before) / 1000;
  const output = [execution.stdout, execution.stderr, execution.error?.message].filter(Boolean).join("\n");
  writeFileSync(logPath, output);
  const version = output.match(/^TLC2 Version (.+)$/m)?.[1].trim() ?? null;
  const stats = [...output.matchAll(/^([\d,]+) states generated, ([\d,]+) distinct states found, ([\d,]+) states left on queue\./gm)].at(-1);
  const depth = output.match(/^The depth of the complete state graph search is (\d+)\./m)?.[1];
  const violation = output.match(/^Error: Invariant (\w+) is violated\./m)?.[1] ?? null;
  const trace = readCounterexample(output);
  const clean = execution.status === 0 && output.includes("Model checking completed. No error has been found.");
  const witnessExpected = test.mutant || test.semantic;
  const witnessFound = witnessExpected && execution.status === 12 &&
    checks.length === 1 && violation === checks[0].property && trace.length > 1;
  let result = "UNEXPECTED";
  if (version && stats && checks.length && witnessFound) {
    result = test.semantic ? "SEMANTIC_COUNTEREXAMPLE" : "COUNTEREXAMPLE";
  } else if (version && stats && checks.length && clean && !witnessExpected) {
    result = "PASS";
  }
  return {
    name: test.name,
    config: path.relative(root, configPath).replaceAll("\\", "/"),
    localLog: path.relative(root, logPath).replaceAll("\\", "/"),
    configSha256: sha256(configPath),
    moduleSha256: sha256(path.join(test.cwd, test.module + ".tla")),
    toolVersion: version,
    result,
    exitCode: execution.status,
    statesGenerated: stats ? Number(stats[1].replaceAll(",", "")) : null,
    distinctStates: stats ? Number(stats[2].replaceAll(",", "")) : null,
    statesLeftOnQueue: stats ? Number(stats[3].replaceAll(",", "")) : null,
    searchDepth: depth ? Number(depth) : null,
    elapsedSeconds,
    checks: checks.map(check => ({
      ...check,
      result: clean ? "PASS" : violation === check.property ? "VIOLATED" : "UNCONFIRMED",
    })),
    counterexample: trace.length ? { property: violation, depth: trace.length, states: trace } : null,
    ...(result === "UNEXPECTED" && {
      firstError: output.match(/^Error: .+$/m)?.[0] ?? execution.error?.message ?? null,
    }),
  };
}

console.log("TLC output: " + runDir);
for (const test of selected) {
  console.log("Running " + test.name);
  const result = run(test);
  report.cases.push(result);
  console.log([test.name, result.result, result.distinctStates ?? "no count",
    result.elapsedSeconds + "s"].join("  "));
  if (result.result === "UNEXPECTED") {
    process.exitCode = 1;
    break;
  }
}
report.finishedAt = new Date().toISOString();
const json = JSON.stringify(report, null, 2) + "\n";
writeFileSync(reportFile, json);
console.log("Report: " + reportFile);
if (options.has("--report")) writeFileSync(path.resolve(options.get("--report")), json);
