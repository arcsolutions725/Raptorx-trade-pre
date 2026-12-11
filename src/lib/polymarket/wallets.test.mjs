// Run with: npm test
// Vectors computed 2026-12-11 with a verbatim port of @polymarket/client 0.20.1 src/wallet.ts (ox), and the
// Safe ones also with the old @polymarket/builder-relayer-client deriveSafe; 800 random checks matched.
import { test } from "node:test";
import assert from "node:assert/strict";

const {
  deriveDepositWalletAddress,
  deriveLegacyDepositWalletAddress,
  deriveSafeWalletAddress,
  pickAccountWallet,
} = await import("./wallets.ts");

const VECTORS = [
  {
    signer: "0x5340ccfca6728fdfa171b857c8d384c57dddc84f",
    beacon: "0x55cf7b1d9e9562ce74c0bf30909bb62ea2e5749a",
    uups: "0x054db8dea96d825fe9b714df3fa3105adeccac1e",
    safe: "0xd1d90931e49c2ae0a6d621fd90203fd1daf62001",
  },
  {
    signer: "0xe308868c750980fb33ff27eddd7f3600752eecd1",
    beacon: "0x5bccb8e5aa15117f38bfdf0467909cf3a6d1531c",
    uups: "0x2523b9ca66fbf88782f9ffa13f65323f8d8a537f",
    safe: "0x18200d94439da23a251edf3d430de8f45694cea7",
  },
];

const lc = (a) => a.toLowerCase();

test("Deposit Wallet (beacon), legacy UUPS Deposit Wallet and Safe match the SDK", () => {
  for (const v of VECTORS) {
    assert.equal(lc(deriveDepositWalletAddress(v.signer)), v.beacon);
    assert.equal(lc(deriveLegacyDepositWalletAddress(v.signer)), v.uups);
    assert.equal(lc(deriveSafeWalletAddress(v.signer)), v.safe);
  }
});

test("checksummed and lowercase signers give the same wallet", () => {
  const v = VECTORS[0];
  const upper = `0x${v.signer.slice(2).toUpperCase()}`;
  assert.equal(lc(deriveDepositWalletAddress(upper)), v.beacon);
  assert.equal(lc(deriveSafeWalletAddress(upper)), v.safe);
});

test("account wallet: a deployed Safe first, then a deployed UUPS Deposit Wallet, else the current Deposit Wallet", () => {
  const v = VECTORS[1];
  const deployed = (set) => (a) => set.includes(lc(a));
  assert.deepEqual(
    { ...pickAccountWallet(v.signer, deployed([v.safe, v.uups])), address: undefined },
    { address: undefined, kind: "safe" },
  );
  assert.equal(lc(pickAccountWallet(v.signer, deployed([v.safe])).address), v.safe);
  const legacy = pickAccountWallet(v.signer, deployed([v.uups]));
  assert.equal(lc(legacy.address), v.uups);
  assert.equal(legacy.kind, "deposit");
  const fresh = pickAccountWallet(v.signer, deployed([]));
  assert.equal(lc(fresh.address), v.beacon);
  assert.equal(fresh.kind, "deposit");
});
