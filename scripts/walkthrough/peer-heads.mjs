import { createRequire } from "node:module";
import { devLiteOrganizations, devLiteProfile, withDevLitePeer } from "../dev-lite-gateway.mjs";

const requireWeb = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { common } = requireWeb("@hyperledger/fabric-protos");
const channel = devLiteProfile.channel;
if (devLiteOrganizations.length !== 5) throw new Error("Expected five business peers");

async function readHead(org) {
  return withDevLitePeer(org, async ({ network }) => {
    const bytes = await network.getContract("qscc").evaluateTransaction("GetChainInfo", channel);
    const info = common.BlockchainInfo.deserializeBinary(bytes);
    const height = info.getHeight();
    const hash = Buffer.from(info.getCurrentblockhash_asU8()).toString("hex");
    if (!Number.isSafeInteger(height) || height < 1 || hash.length !== 64) {
      throw new Error("Invalid channel head for " + org);
    }
    return {org, height, hash};
  });
}

for (let attempt = 1; attempt <= 5; attempt++) {
  const heads = [];
  for (const org of devLiteOrganizations) heads.push(await readHead(org));
  const consistent = heads.every(({height,hash}) => height === heads[0].height && hash === heads[0].hash);
  console.log(JSON.stringify({channel, checkedAt:new Date().toISOString(), attempt, consistent, heads}));
  if (consistent) break;
  if (attempt === 5) throw new Error("The five peers did not converge");
  await new Promise(resolve => setTimeout(resolve, 1500));
}
