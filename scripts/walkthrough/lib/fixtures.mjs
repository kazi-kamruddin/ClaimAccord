import { createHash, randomInt } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "./config.mjs";

export const PACK_DIR = path.join(REPO_ROOT, "data/dev-lite/hands-on-readiness");
export const PRESENTATION_RECEIPTS_DIR = path.join(PACK_DIR, "recording-receipts");
export const CUSTOMERS_STORE_PATH = path.join(REPO_ROOT, "data/dev-lite/customers.json");
export const FIXTURE_MANIFEST_FILE = "fixture-manifest.json";

export const PRESENTATION_CUSTOMERS = Object.freeze([
  Object.freeze({
    key: "kazi",
    role: "primary",
    fullName: "Kazi Kamruddin Ahmed",
    email: "kazi.kamruddin@blockinsure.bd",
    nid: "1999124801",
    phone: "+8801711240801",
    dob: "1999-04-14",
    address: "House 18, Road 4, Panchlaish, Chattogram",
    accountLabel: "Primary Savings",
    lastDigits: "4801",
    openingBalanceBdt: "60000.00",
    packageId: "HLT-DGN-2026",
  }),
  Object.freeze({
    key: "sumit",
    role: "primary",
    fullName: "Sumit Majumder",
    email: "sumit.majumder@blockinsure.bd",
    nid: "1998225902",
    phone: "+8801712250902",
    dob: "1998-08-22",
    address: "Flat 3B, Nasirabad Housing, Chattogram",
    accountLabel: "Salary Account",
    lastDigits: "5902",
    openingBalanceBdt: "60000.00",
    packageId: "HLT-DGN-2026",
  }),
  Object.freeze({
    key: "abdullah",
    role: "primary",
    fullName: "Abdullah Ishtiaq",
    email: "abdullah.ishtiaq@blockinsure.bd",
    nid: "1999336103",
    phone: "+8801713360103",
    dob: "1999-11-05",
    address: "24 Zakir Hossain Road, Khulshi, Chattogram",
    accountLabel: "Personal Savings",
    lastDigits: "6103",
    openingBalanceBdt: "60000.00",
    packageId: "HLT-DGN-2026",
  }),
  Object.freeze({
    key: "sadik",
    role: "primary",
    fullName: "Sadik Rahman",
    email: "sadik.rahman@blockinsure.bd",
    nid: "1998447204",
    phone: "+8801714470204",
    dob: "1998-03-19",
    address: "110 Station Road, Kotwali, Chattogram",
    accountLabel: "Current Savings",
    lastDigits: "7204",
    openingBalanceBdt: "60000.00",
    packageId: "HLT-DGN-2026",
  }),
  Object.freeze({
    key: "rakibul",
    role: "primary",
    fullName: "Rakibul Islam Rahi",
    email: "rakibul.rahi@blockinsure.bd",
    nid: "1999558305",
    phone: "+8801715580305",
    dob: "1999-09-27",
    address: "72 Agrabad C/A, Chattogram",
    accountLabel: "Savings Account",
    lastDigits: "8305",
    openingBalanceBdt: "60000.00",
    packageId: "HLT-DGN-2026",
  }),
]);

export const PRESENTATION_SUPPLEMENTARY = Object.freeze({
  s8AuditSampling: Object.freeze({
    key: "s8Audit",
    fullName: "Finisher Diagnostics Customer One",
    memberId: "BI-9B73X78Y",
    email: "finisher-dccdc5617d0c@example.invalid",
    policyId: "finisher-diag-dccdc5617d0c",
    lastDigits: "4882",
    preSeeded: true,
    packageId: "HLT-DGN-2026",
  }),
  s9ApprovalRetire: Object.freeze({
    key: "s9Retire",
    fullName: "Finisher Diagnostics Customer Two",
    memberId: "BI-WE2S5EDY",
    email: "finisher-8a857be26453@example.invalid",
    policyId: "finisher-diag-8a857be26453",
    lastDigits: "",
    preSeeded: true,
    packageId: "HLT-DGN-2026",
  }),
  waitingPeriod: Object.freeze({
    key: "waitGuard",
    usePrimaryKey: "rakibul",
    packageId: "HLT-SRG-2026",
    service: "SURGERY",
    billBdt: "45000.00",
  }),
});

export const SCENARIO_BLUEPRINTS = Object.freeze([
  {
    scenarioKey: "S1",
    patientKey: "kazi",
    suffix: "1042",
    variant: "",
    diagnosis: "M54.5",
    hospitalBillBdt: "37284.86",
    receiptBillBdt: "37284.86",
    expectedPayableBdt: "29027.88",
    expectedRound1: "REQUEST_EVIDENCE",
    expectedFinal: "SETTLED",
  },
  {
    scenarioKey: "S2",
    patientKey: "sumit",
    suffix: "1051",
    variant: "",
    diagnosis: "R10.9",
    hospitalBillBdt: "40000.00",
    receiptBillBdt: "40000.00",
    expectedPayableBdt: "31200.00",
    expectedRound1: "REQUEST_EVIDENCE",
    expectedFinal: "REJECTED",
  },
  {
    scenarioKey: "S3A",
    patientKey: "abdullah",
    suffix: "1062",
    variant: "Copy",
    diagnosis: "M54.5",
    hospitalBillBdt: "12500.00",
    receiptBillBdt: "15800.00",
    expectedPayableBdt: "9200.00",
    expectedRound1: "PANEL_REVIEW",
    expectedFinal: "REJECTED",
  },
  {
    scenarioKey: "S3B",
    patientKey: "abdullah",
    suffix: "1062",
    variant: "Verified",
    diagnosis: "M54.5",
    hospitalBillBdt: "12500.00",
    receiptBillBdt: "12500.00",
    expectedPayableBdt: "9200.00",
    expectedRound1: "PANEL_REVIEW",
    expectedFinal: "SETTLED",
  },
  {
    scenarioKey: "S4",
    patientKey: "sadik",
    suffix: "1084",
    variant: "",
    diagnosis: "R51.9",
    hospitalBillBdt: "50000.00",
    receiptBillBdt: "50000.00",
    expectedPayableBdt: "31200.00",
    expectedRound1: "PANEL_REVIEW",
    expectedFinal: "MEDICAL_REVIEW_REQUIRED",
  },
  {
    scenarioKey: "S5",
    patientKey: "rakibul",
    suffix: "1073",
    variant: "",
    diagnosis: "R51.9",
    hospitalBillBdt: "29500.00",
    receiptBillBdt: "29500.00",
    expectedPayableBdt: "22800.00",
    expectedRound1: "PANEL_REVIEW",
    expectedFinal: "SETTLED",
  },
  {
    scenarioKey: "S6",
    patientKey: "kazi",
    suffix: "1094",
    variant: "",
    diagnosis: "R10.9",
    hospitalBillBdt: "9800.00",
    receiptBillBdt: "9800.00",
    expectedPayableBdt: "7056.00",
    expectedRound1: "REQUEST_EVIDENCE",
    expectedFinal: "MEDICAL_REVIEW_REQUIRED",
  },
  {
    scenarioKey: "S7A",
    patientKey: "sumit",
    suffix: "1102",
    variant: "",
    diagnosis: "M54.5",
    hospitalBillBdt: "14500.00",
    receiptBillBdt: "14500.00",
    expectedPayableBdt: "10800.00",
    expectedRound1: "REQUEST_EVIDENCE",
    expectedFinal: "MEDICAL_REVIEW_REQUIRED",
  },
  {
    scenarioKey: "S7B",
    patientKey: "sadik",
    suffix: "1108",
    variant: "",
    diagnosis: "R10.9",
    hospitalBillBdt: "11500.00",
    receiptBillBdt: "11500.00",
    expectedPayableBdt: "8400.00",
    expectedRound1: "TIMEOUT_ESCALATED",
    expectedFinal: "MEDICAL_REVIEW_PREPARING",
  },
  {
    scenarioKey: "S8",
    patientKey: "s8Audit",
    suffix: "1114",
    variant: "",
    diagnosis: "M54.5",
    hospitalBillBdt: "8500.00",
    receiptBillBdt: "8500.00",
    expectedPayableBdt: "6120.00",
    expectedRound1: "REQUEST_EVIDENCE",
    expectedFinal: "MEDICAL_AUDIT_PENDING",
  },
  {
    scenarioKey: "S9",
    patientKey: "s9Retire",
    suffix: "1120",
    variant: "",
    diagnosis: "M54.5",
    hospitalBillBdt: "6500.00",
    receiptBillBdt: "6500.00",
    expectedPayableBdt: "4680.00",
    expectedRound1: "REQUEST_EVIDENCE",
    expectedFinal: "RETIRED_OR_APPROVED",
  },
  {
    scenarioKey: "BACKUP_clean",
    patientKey: "kazi",
    suffix: "1191",
    variant: "CleanFallback",
    diagnosis: "M54.5",
    hospitalBillBdt: "35500.00",
    receiptBillBdt: "35500.00",
    expectedPayableBdt: "27600.00",
    expectedRound1: "REQUEST_EVIDENCE",
    expectedFinal: "SETTLED",
  },
  {
    scenarioKey: "BACKUP_high_risk",
    patientKey: "rakibul",
    suffix: "1192",
    variant: "RiskFallback",
    diagnosis: "R51.9",
    hospitalBillBdt: "31500.00",
    receiptBillBdt: "31500.00",
    expectedPayableBdt: "24400.00",
    expectedRound1: "PANEL_REVIEW",
    expectedFinal: "SETTLED",
  },
]);

export function readExistingCustomerStore(storePath = CUSTOMERS_STORE_PATH) {
  if (!existsSync(storePath)) return { emails: new Set(), nidLast3: new Set() };
  try {
    const raw = JSON.parse(readFileSync(storePath, "utf8"));
    const rows = Array.isArray(raw) ? raw : Array.isArray(raw?.customers) ? raw.customers : Object.values(raw ?? {});
    const emails = new Set();
    const nidLast3 = new Set();
    for (const row of rows) {
      if (row && typeof row === "object") {
        if (typeof row.email === "string") emails.add(row.email.trim().toLowerCase());
        if (typeof row.nidLast3 === "string") nidLast3.add(row.nidLast3.trim());
      }
    }
    return { emails, nidLast3 };
  } catch {
    return { emails: new Set(), nidLast3: new Set() };
  }
}

function makeRehearsalTag() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let tag = "R";
  for (let i = 0; i < 4; i++) {
    tag += alphabet[randomInt(0, alphabet.length)];
  }
  return tag;
}

function allocateUniqueNid(reservedNids, reservedLast3 = new Set()) {
  for (let attempt = 0; attempt < 5000; attempt++) {
    const prefix = String(randomInt(2000000, 9999999));
    const tail = String(randomInt(100, 999));
    if (reservedLast3.size < 850 && reservedLast3.has(tail)) continue;
    const nid = `${prefix}${tail}`;
    if (!reservedNids.has(nid)) {
      reservedNids.add(nid);
      reservedLast3.add(tail);
      return nid;
    }
  }
  throw new Error("Unable to allocate unique 10-digit synthetic NID.");
}

function slugifyName(fullName) {
  return fullName.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function buildPassphrase(seed) {
  return "BI-" + createHash("sha256").update(`walkthrough-evidence:${seed}`).digest("hex").slice(0, 18);
}

/**
 * Builds the serializable fixture manifest WITHOUT embedding runtime passphrases.
 * Rehearsal random values (tag, synthetic NIDs, phones, lastDigits) are generated once here.
 */
export function createFixtureManifest({
  profile,
  serviceDate,
  runId,
  rehearsalTag,
  customerStorePath = CUSTOMERS_STORE_PATH,
  runDir,
}) {
  if (!["rehearsal", "presentation"].includes(profile)) {
    throw new Error(`Unsupported profile: ${profile}`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(serviceDate)) {
    throw new Error(`Invalid serviceDate: ${serviceDate}`);
  }
  const dateCompact = serviceDate.replaceAll("-", "");
  const effectiveRunDir =
    runDir ?? path.join(REPO_ROOT, "data/dev-lite/walkthrough-runs", profile, runId);

  if (profile === "presentation") {
    const customers = {};
    for (const row of PRESENTATION_CUSTOMERS) {
      customers[row.key] = { ...row };
    }
    const supplementary = {
      s8AuditSampling: { ...PRESENTATION_SUPPLEMENTARY.s8AuditSampling },
      s9ApprovalRetire: { ...PRESENTATION_SUPPLEMENTARY.s9ApprovalRetire },
      waitingPeriod: { ...PRESENTATION_SUPPLEMENTARY.waitingPeriod },
    };

    const scenarios = {};
    for (const bp of SCENARIO_BLUEPRINTS) {
      const patient =
        customers[bp.patientKey] ??
        (bp.patientKey === "s8Audit" ? supplementary.s8AuditSampling : supplementary.s9ApprovalRetire);
      const invoiceNumber = `CMH-DX-${dateCompact}-${bp.suffix}`;
      const variantPart = bp.variant ? `-${bp.variant}` : "";
      const patientSlug =
        bp.patientKey === "s8Audit"
          ? "Audit-Sampling-Demo"
          : bp.patientKey === "s9Retire"
            ? "Approval-Retirement-Demo"
            : slugifyName(patient.fullName);
      const pdfFileName = `${invoiceNumber}-${patientSlug}${variantPart}.pdf`;
      scenarios[bp.scenarioKey] = {
        ...bp,
        invoiceNumber,
        evidenceId: `evd-pres-${bp.scenarioKey.toLowerCase()}-${bp.suffix}`,
        bankReference: `DEMO-PAYOUT-${bp.suffix}`,
        pdfPath: path.join(PRESENTATION_RECEIPTS_DIR, pdfFileName),
      };
    }

    return {
      schemaVersion: 1,
      profile,
      runId,
      runDir: effectiveRunDir,
      serviceDate,
      dateCompact,
      tag: "PRES",
      receiptsDir: PRESENTATION_RECEIPTS_DIR,
      customers,
      supplementary,
      scenarios,
      auditPeriodId: `audit-pres-${dateCompact}`,
    };
  }

  // Rehearsal profile: 100% synthetic & collision-checked against presentation + existing customers.json
  const tag = (rehearsalTag || makeRehearsalTag()).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  const existing = readExistingCustomerStore(customerStorePath);
  const presentationNids = new Set(PRESENTATION_CUSTOMERS.map((c) => c.nid));
  const reservedLast3 = new Set(existing.nidLast3);
  const reservedEmails = new Set([
    ...existing.emails,
    ...PRESENTATION_CUSTOMERS.map((c) => c.email.toLowerCase()),
    PRESENTATION_SUPPLEMENTARY.s8AuditSampling.email.toLowerCase(),
    PRESENTATION_SUPPLEMENTARY.s9ApprovalRetire.email.toLowerCase(),
  ]);

  const rehearsalNames = [
    ["kazi", "Rehearsal Alpha Patient", "Panchlaish Rehearsal, Chattogram", "1998-04-14", "11"],
    ["sumit", "Rehearsal Beta Patient", "Nasirabad Rehearsal, Chattogram", "1997-08-22", "22"],
    ["abdullah", "Rehearsal Gamma Patient", "Khulshi Rehearsal, Chattogram", "1998-11-05", "33"],
    ["sadik", "Rehearsal Delta Patient", "Kotwali Rehearsal, Chattogram", "1997-03-19", "44"],
    ["rakibul", "Rehearsal Epsilon Patient", "Agrabad Rehearsal, Chattogram", "1998-09-27", "55"],
  ];

  const customers = {};
  const tagLower = tag.toLowerCase();
  for (const [key, fullName, address, dob, digits] of rehearsalNames) {
    const email = `rh-${tagLower}-${key}@rehearsal.local`;
    if (reservedEmails.has(email)) {
      throw new Error(`Rehearsal email collision detected: ${email}`);
    }
    reservedEmails.add(email);
    const nid = allocateUniqueNid(presentationNids, reservedLast3);
    customers[key] = {
      key,
      role: "primary",
      fullName,
      email,
      nid,
      phone: `+88018${String(randomInt(10000000, 99999999))}`,
      dob,
      address,
      accountLabel: `Rehearsal Account ${tag}`,
      lastDigits: `${digits}${String(randomInt(10, 99))}`,
      openingBalanceBdt: "60000.00",
      packageId: "HLT-DGN-2026",
    };
  }

  const s8Nid = allocateUniqueNid(presentationNids, reservedLast3);
  const s8Email = `rh-${tagLower}-audit@rehearsal.local`;
  if (reservedEmails.has(s8Email)) {
    throw new Error(`Rehearsal email collision detected: ${s8Email}`);
  }
  reservedEmails.add(s8Email);

  const s9Nid = allocateUniqueNid(presentationNids, reservedLast3);
  const s9Email = `rh-${tagLower}-retire@rehearsal.local`;
  if (reservedEmails.has(s9Email)) {
    throw new Error(`Rehearsal email collision detected: ${s9Email}`);
  }
  reservedEmails.add(s9Email);

  const supplementary = {
    s8AuditSampling: {
      key: "s8Audit",
      fullName: "Rehearsal Audit Patient",
      email: s8Email,
      nid: s8Nid,
      phone: `+88018${String(randomInt(10000000, 99999999))}`,
      dob: "1996-05-12",
      address: "10 Halishahar Rehearsal, Chattogram",
      accountLabel: `Rehearsal Audit ${tag}`,
      lastDigits: "9108",
      openingBalanceBdt: "60000.00",
      preSeeded: false,
      packageId: "HLT-DGN-2026",
    },
    s9ApprovalRetire: {
      key: "s9Retire",
      fullName: "Rehearsal Retire Patient",
      email: s9Email,
      nid: s9Nid,
      phone: `+88018${String(randomInt(10000000, 99999999))}`,
      dob: "1995-07-18",
      address: "20 Patenga Rehearsal, Chattogram",
      accountLabel: `Rehearsal Retire ${tag}`,
      lastDigits: "9209",
      openingBalanceBdt: "60000.00",
      preSeeded: false,
      packageId: "HLT-DGN-2026",
    },
    waitingPeriod: {
      key: "waitGuard",
      usePrimaryKey: "rakibul",
      packageId: "HLT-SRG-2026",
      service: "SURGERY",
      billBdt: "45000.00",
    },
  };

  const receiptsDir = path.join(effectiveRunDir, "receipts");
  const scenarios = {};
  for (const bp of SCENARIO_BLUEPRINTS) {
    const invoiceNumber = `RH-DX-${dateCompact}-${tag}-${bp.suffix}`;
    const variantPart = bp.variant ? `-${bp.variant}` : "";
    const patientSlug =
      bp.patientKey === "s8Audit"
        ? "Rehearsal-Audit-Patient"
        : bp.patientKey === "s9Retire"
          ? "Rehearsal-Retire-Patient"
          : slugifyName(customers[bp.patientKey].fullName);
    const pdfFileName = `${invoiceNumber}-${patientSlug}${variantPart}.pdf`;
    scenarios[bp.scenarioKey] = {
      ...bp,
      invoiceNumber,
      evidenceId: `evd-rh-${tagLower}-${bp.scenarioKey.toLowerCase()}-${bp.suffix}`,
      bankReference: `RH-PAYOUT-${tag}-${bp.suffix}`,
      pdfPath: path.join(receiptsDir, pdfFileName),
    };
  }

  return {
    schemaVersion: 1,
    profile,
    runId,
    runDir: effectiveRunDir,
    serviceDate,
    dateCompact,
    tag,
    receiptsDir,
    customers,
    supplementary,
    scenarios,
    auditPeriodId: `audit-rh-${dateCompact}-${tagLower}`,
  };
}

export function hydrateWalkthroughPlan(manifest) {
  const hydratedScenarios = {};
  const seedPrefix = manifest.profile === "presentation"
    ? `pres:${manifest.runId}`
    : `rh:${manifest.runId}:${manifest.tag}`;

  for (const [key, sc] of Object.entries(manifest.scenarios)) {
    hydratedScenarios[key] = {
      ...sc,
      passphrase: buildPassphrase(`${seedPrefix}:${sc.scenarioKey}:${sc.suffix}`),
    };
  }
  return {
    ...manifest,
    scenarios: hydratedScenarios,
  };
}

export function saveFixtureManifest(runDir, manifest) {
  mkdirSync(runDir, { recursive: true });
  const targetPath = path.join(runDir, FIXTURE_MANIFEST_FILE);
  const tmpPath = `${targetPath}.tmp.${process.pid}`;
  writeFileSync(tmpPath, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(tmpPath, targetPath);
  return targetPath;
}

export function loadFixtureManifest(runDir) {
  const targetPath = path.join(runDir, FIXTURE_MANIFEST_FILE);
  if (!existsSync(targetPath)) {
    throw new Error(`Fixture manifest missing at ${targetPath}. Cannot safely resume without original fixture identity.`);
  }
  const parsed = JSON.parse(readFileSync(targetPath, "utf8"));
  if (!parsed || parsed.schemaVersion !== 1 || !parsed.customers || !parsed.scenarios) {
    throw new Error(`Invalid fixture manifest at ${targetPath}.`);
  }
  return parsed;
}

export function resolveOrCreateWalkthroughPlan({
  runDir,
  profile,
  serviceDate,
  runId,
  rehearsalTag,
  shouldLoadExisting = false,
  customerStorePath = CUSTOMERS_STORE_PATH,
}) {
  const presentationProbe = hydrateWalkthroughPlan(
    createFixtureManifest({
      profile: "presentation",
      serviceDate,
      runId: "probe",
    }),
  );

  if (shouldLoadExisting) {
    const manifest = loadFixtureManifest(runDir);
    if (manifest.profile !== profile) {
      throw new Error(
        `Fixture manifest profile mismatch: expected "${profile}", found "${manifest.profile}".`,
      );
    }
    const plan = hydrateWalkthroughPlan(manifest);
    if (profile === "rehearsal") {
      // Reuse existing same-run customers without failing against customers.json
      assertFixtureIsolation(plan, presentationProbe);
    }
    return plan;
  }

  const manifest = createFixtureManifest({
    profile,
    serviceDate,
    runId,
    rehearsalTag,
    customerStorePath,
    runDir,
  });
  const plan = hydrateWalkthroughPlan(manifest);
  if (profile === "rehearsal") {
    assertFixtureIsolation(plan, presentationProbe);
  }
  saveFixtureManifest(runDir, manifest);
  return plan;
}

export function buildWalkthroughPlan(options) {
  return hydrateWalkthroughPlan(createFixtureManifest(options));
}

export function assertFixtureIsolation(rehearsalPlan, presentationPlan) {
  const presEmails = new Set([
    ...Object.values(presentationPlan.customers).map((c) => c.email.toLowerCase()),
    presentationPlan.supplementary.s8AuditSampling.email.toLowerCase(),
    presentationPlan.supplementary.s9ApprovalRetire.email.toLowerCase(),
  ]);
  const presNids = new Set(Object.values(presentationPlan.customers).map((c) => c.nid));
  const presInvoices = new Set(Object.values(presentationPlan.scenarios).map((s) => s.invoiceNumber));
  const presEvidence = new Set(Object.values(presentationPlan.scenarios).map((s) => s.evidenceId));
  const presPdfs = new Set(Object.values(presentationPlan.scenarios).map((s) => path.resolve(s.pdfPath)));

  const rhCustomers = [
    ...Object.values(rehearsalPlan.customers),
    rehearsalPlan.supplementary.s8AuditSampling,
    rehearsalPlan.supplementary.s9ApprovalRetire,
  ];
  for (const c of rhCustomers) {
    if (presEmails.has(c.email.toLowerCase())) {
      throw new Error(`Rehearsal email overlaps presentation: ${c.email}`);
    }
    if (c.nid && presNids.has(c.nid)) {
      throw new Error(`Rehearsal NID overlaps presentation: ${c.nid}`);
    }
    if (c.memberId && (c.memberId === "BI-9B73X78Y" || c.memberId === "BI-WE2S5EDY")) {
      throw new Error(`Rehearsal must not touch pre-seeded presentation customer ${c.memberId}`);
    }
  }
  for (const s of Object.values(rehearsalPlan.scenarios)) {
    if (presInvoices.has(s.invoiceNumber)) {
      throw new Error(`Rehearsal invoice overlaps presentation: ${s.invoiceNumber}`);
    }
    if (presEvidence.has(s.evidenceId)) {
      throw new Error(`Rehearsal evidence ID overlaps presentation: ${s.evidenceId}`);
    }
    if (presPdfs.has(path.resolve(s.pdfPath))) {
      throw new Error(`Rehearsal PDF path points into presentation pack: ${s.pdfPath}`);
    }
  }
}

export function resolveScenarioFixture(plan, scenarioKey, liveE4Report) {
  const primary = plan.scenarios[scenarioKey];
  if (!primary) throw new Error(`Unknown scenario key: ${scenarioKey}`);
  if (!liveE4Report || !Array.isArray(liveE4Report.rows)) {
    return { active: primary, usedFallback: false, reason: "live E4 report unavailable" };
  }
  if (plan.defence && scenarioKey === "S1") {
    return { active: primary, usedFallback: false, reason: "Show the actual E4 decision for the primary claim" };
  }
  const backupRow = liveE4Report.rows.find(r => r.id === (scenarioKey === "S1" ? "BACKUP_clean" : "BACKUP_high_risk"));
  const approvedBackup = backupRow?.ood === false && (scenarioKey === "S1"
    ? backupRow.round1 === "REQUEST_EVIDENCE"
    : backupRow.round1 === "PANEL_REVIEW" && backupRow.riskPercent > 17.07);
  if ((scenarioKey === "S1" && !liveE4Report.s1Go || scenarioKey === "S5" && !liveE4Report.s5Go) && !approvedBackup) {
    const reason = `${scenarioKey}: no verified fixture for the planned E4 route`;
    if (plan.profile === "presentation") {
      const row = liveE4Report.rows.find(r => r.id.startsWith(scenarioKey + "_"));
      if (!plan.allowHistorical || row?.ood !== true || row.round1 !== "PANEL_REVIEW") throw new Error(reason);
    }
    return { active: primary, usedFallback: false, reason };
  }
  if (scenarioKey === "S1" && liveE4Report.s1Go === false) {
    const backup = plan.scenarios.BACKUP_clean;
    return {
      active: { ...backup, logicalScenario: "S1", fallbackFrom: primary.scenarioKey },
      usedFallback: true,
      reason: "Live E4 indicated S1 drifted; switched to BACKUP_clean",
    };
  }
  if (scenarioKey === "S5" && liveE4Report.s5Go === false) {
    const backup = plan.scenarios.BACKUP_high_risk;
    return {
      active: { ...backup, logicalScenario: "S5", fallbackFrom: primary.scenarioKey },
      usedFallback: true,
      reason: "Live E4 indicated S5 drifted below threshold; switched to BACKUP_high_risk",
    };
  }
  return { active: primary, usedFallback: false, reason: "primary fixture validated" };
}
