import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const devLiteProfile = Object.freeze(JSON.parse(
  readFileSync(new URL("./profiles/dev-lite-190.json", import.meta.url), "utf8"),
));

const repoRoot = devLiteProfile.repoRoot ?? fileURLToPath(new URL("..", import.meta.url));
const peerIdentity = {
  insurer: { mspId: "InsurerMSP", port: 31051, user: "insurerAdmin" },
  hospital: { mspId: "HospitalMSP", port: 31151, user: "hospitalOfficer" },
  auditor: { mspId: "AuditorMSP", port: 31251, user: "auditor1" },
  bank: { mspId: "BankMSP", port: 31351, user: "bankOfficer" },
  oracle: { mspId: "OracleMSP", port: 31451, user: "oracle1" },
};

export const devLiteOrganizations = Object.freeze(Object.keys(peerIdentity));

const orgRoot = org => path.join(repoRoot, "data", "dev-lite", "organizations", "peerOrganizations", `${org}.blockinsure.test`);
const userMsp = (org, user) => path.join(orgRoot(org), "users", `${user}@${org}.blockinsure.test`, "msp");

export async function withDevLitePeer(org, action, hospitalUser) {
  if (!Object.hasOwn(peerIdentity, org)) throw new Error("Unknown dev-lite organization");
  if (hospitalUser !== undefined && (org !== "hospital" || hospitalUser !== "hospital2")) throw new Error("Unknown dev-lite source identity");
  return withPeer(org, hospitalUser ?? peerIdentity[org].user, action);
}

export async function withDevLiteBankPaymentPeer(org, action) {
  if (org !== "bank") throw new Error("The dedicated Bank payment identity requires the Bank organization");
  const paymentUser = "bankPaymentOfficer";
  // Earlier installations can already have a subject-scoped ordinary Bank signer.
  const user = existsSync(userMsp("bank", paymentUser)) ? paymentUser : peerIdentity.bank.user;
  return withPeer("bank", user, action);
}

async function withPeer(org, user, action) {
  const { mspId, port } = peerIdentity[org];
  const { connectOracleGateway } = await import("../services/oracle-worker/src/gateway.mjs");
  const domain = `${org}.blockinsure.test`;
  const peerHostAlias = `peer0.${domain}`;
  const connection = await connectOracleGateway({
    fabric: {
      mspId,
      peerHostAlias,
      peerEndpoint: `localhost:${port}`,
      channelName: devLiteProfile.channel,
      chaincodeName: devLiteProfile.chaincodeName,
      tlsCertificatePath: path.join(orgRoot(org), "peers", peerHostAlias, "tls", "ca.crt"),
      userMspPath: userMsp(org, user),
    },
  });
  try {
    return await action({ network: connection.network, contract: connection.contract });
  } finally {
    connection.close();
  }
}
