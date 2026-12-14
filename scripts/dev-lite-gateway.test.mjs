import assert from "node:assert/strict";
import test from "node:test";
import * as gateway from "./dev-lite-gateway.mjs";

test("the dedicated payment Gateway accepts only the Bank organization", async () => {
  for (const org of ["insurer", "hospital", "auditor", "oracle"]) {
    await assert.rejects(
      () => gateway.withDevLiteBankPaymentPeer(org, () => assert.fail("Unscoped callback executed")),
      /Bank payment identity/,
    );
  }
});

test("ordinary Gateway calls cannot select the dedicated Bank payment signer", async () => {
  await assert.rejects(
    () => gateway.withDevLitePeer("bank", () => assert.fail("Payment identity escaped its adapter"), "bankPaymentOfficer"),
    /Unknown dev-lite source identity/,
  );
});
