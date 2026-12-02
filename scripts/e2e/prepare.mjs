// Makes the test-only login keys, and finds recent real transactions on Base
// (public chain data) that the tests replay: swaps through 0x's AllowanceHolder
// (a buy with ETH, a sell for USDC, one more of either, a failed one), a plain
// ETH send, a USDC send, and a wallet holding a little ETH and USDC. Nothing is
// sent or signed. What it found is kept for 12 hours; run it again after that.
import crypto from "node:crypto";
import fs from "node:fs";
import { RPC, out, require, webhookSecret } from "./config.mjs";

const { createPublicClient, erc20Abi, fallback, http, pad, parseAbi } = require("viem");
const { base } = require("viem/chains");

for (const name of ["test-signing-key", "wrong-signing-key"]) {
  if (fs.existsSync(out(`${name}.pem`)) && fs.existsSync(out(`${name}.pub.pem`))) continue;
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  fs.writeFileSync(out(`${name}.pem`), privateKey.export({ type: "pkcs8", format: "pem" }));
  fs.writeFileSync(out(`${name}.pub.pem`), publicKey.export({ type: "spki", format: "pem" }));
}
webhookSecret();

const HOLDER = "0x0000000000001ff3684f28c67538d4d072c22734";
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const WETH = "0x4200000000000000000000000000000000000006";
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const WANT = ["buy", "sellUsdc", "recover", "failed", "ethSend", "usdcSend", "funded"];
const PUBLIC_RPCS = [RPC, "https://base-rpc.publicnode.com", "https://gateway.tenderly.co/public/base", "https://base.drpc.org"];
const client = createPublicClient({
  chain: base,
  transport: fallback(PUBLIC_RPCS.map((u) => http(u, { retryCount: 1, retryDelay: 400 })), { retryCount: 3, retryDelay: 1_000 }),
});
const addr = (topic) => "0x" + topic.slice(26);
const isToken = (a) => client.readContract({ address: a, abi: erc20Abi, functionName: "decimals" }).then(() => true, () => false);
const isWallet = async (a) => {
  const code = await client.getCode({ address: a }).catch(() => "0x01");
  return !code || code === "0x";
};

let found = {};
try {
  const fresh = (f) => Date.now() - (f.minedAt ?? f.foundAt ?? 0) < 12 * 3_600_000;
  found = Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(out("real.json"), "utf8"))).filter(([k, f]) => WANT.includes(k) && fresh(f)));
} catch {
  /* first run */
}
const save = () => fs.writeFileSync(out("real.json"), JSON.stringify(found, null, 1));
const missing = () => WANT.filter((k) => !found[k]);
const senders = () => new Set(Object.values(found).map((f) => f.from));
let n = (await client.getBlockNumber()) - 60n;
const started = Date.now();

async function look(tx, block) {
  const from = tx.from.toLowerCase();
  const to = tx.to?.toLowerCase();
  const at = { hash: tx.hash, from, minedAt: Number(block.timestamp) * 1000 };
  if (!to || senders().has(from)) return;

  if (to === HOLDER && missing().some((k) => ["buy", "sellUsdc", "recover", "failed"].includes(k))) {
    const r = await client.getTransactionReceipt({ hash: tx.hash }).catch(() => null);
    if (!r) return;
    if (r.status !== "success") {
      if (!found.failed) found.failed = { ...at };
      return;
    }
    const net = new Map();
    for (const l of r.logs) {
      if (l.topics[0] !== TRANSFER || l.topics.length !== 3 || l.data.length !== 66) continue;
      const k = l.address.toLowerCase();
      if (addr(l.topics[2]) === from) net.set(k, (net.get(k) ?? 0n) + BigInt(l.data));
      if (addr(l.topics[1]) === from) net.set(k, (net.get(k) ?? 0n) - BigInt(l.data));
    }
    const ups = [...net].filter(([, v]) => v > 0n);
    const downs = [...net].filter(([, v]) => v < 0n);
    if (tx.value > 10n ** 13n && ups.length === 1 && !downs.length && ![USDC, WETH].includes(ups[0][0]) && (await isToken(ups[0][0]))) {
      const hit = { ...at, side: "BUY", token: ups[0][0], received: ups[0][1].toString() };
      found[found.buy ? "recover" : "buy"] ??= hit;
    } else if (tx.value === 0n && ups.length === 1 && ups[0][0] === USDC && ups[0][1] > 100_000n && downs.length === 1 && downs[0][0] !== WETH && (await isToken(downs[0][0]))) {
      const hit = { ...at, side: "SELL", token: downs[0][0], sold: (-downs[0][1]).toString(), got: ups[0][1].toString() };
      found[found.sellUsdc ? "recover" : "sellUsdc"] ??= hit;
    }
    return;
  }
  if (!found.ethSend && tx.input === "0x" && tx.value > 10n ** 12n && to !== from && (await isWallet(to)) && (await isWallet(from))) {
    found.ethSend = { ...at, to, value: tx.value.toString() };
    return;
  }
  if (to === USDC && /^0xa9059cbb0{24}[0-9a-f]{104}$/.test(tx.input) && tx.value === 0n) {
    const recipient = "0x" + tx.input.slice(34, 74);
    const amount = BigInt("0x" + tx.input.slice(74));
    if (amount < 10_000n || recipient === from) return;
    if (!found.usdcSend) {
      const r = await client.getTransactionReceipt({ hash: tx.hash }).catch(() => null);
      if (r?.status === "success") found.usdcSend = { ...at, to: recipient, amount: amount.toString() };
    } else if (!found.funded && (await isWallet(from))) {
      const [eth, usdc] = await Promise.all([
        client.getBalance({ address: from }),
        client.readContract({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [from] }),
      ]);
      if (eth > 2n * 10n ** 14n && usdc > 2_000_000n) found.funded = { from, foundAt: Date.now() };
    }
  }
}

// Swaps are rare among all of Base's transactions, but 0x's Settler wraps the ETH
// it sells, so WETH's Deposit logs point at the buys.
const registry = { address: "0x00000000000004533Fe15556B1E086BB1A72cEae", abi: parseAbi(["function ownerOf(uint256) view returns (address)", "function prev(uint128) view returns (address)"]) };
const settlers = (await Promise.all(["ownerOf", "prev"].map((functionName) => client.readContract({ ...registry, functionName, args: [2n] }).catch(() => null)))).filter(Boolean);
async function logs(filter) {
  for (const url of PUBLIC_RPCS.slice(1, 3)) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getLogs", params: [filter] }),
        signal: AbortSignal.timeout(15_000),
      });
      const j = await res.json();
      if (Array.isArray(j.result)) return j.result;
    } catch {
      /* next one */
    }
  }
  return [];
}
for (let hi = n; !found.buy && n - hi < 300_000n && Date.now() - started < 5 * 60_000; hi -= 900n) {
  const hex = (x) => `0x${x.toString(16)}`;
  const hits = await logs({
    address: WETH,
    topics: ["0xe1fffcc4923d04b559f4d29a8bfc6cda04eb5b0d3c460751c2402c5c5cc9109c", settlers.map((s) => pad(s))],
    fromBlock: hex(hi - 899n),
    toBlock: hex(hi),
  });
  for (const hash of new Set(hits.map((l) => l.transactionHash))) {
    if (found.buy) break;
    const tx = await client.getTransaction({ hash }).catch(() => null);
    if (tx?.to?.toLowerCase() !== HOLDER || tx.value === 0n) continue;
    await look(tx, await client.getBlock({ blockNumber: tx.blockNumber }));
    save();
  }
}
console.log(`have ${Object.keys(found).join(", ") || "nothing yet"}`);

while (missing().length && Date.now() - started < 8 * 60_000) {
  const blocks = await Promise.all(
    Array.from({ length: 6 }, (_, k) => client.getBlock({ blockNumber: n - BigInt(k), includeTransactions: true }).catch(() => null)),
  );
  n -= 6n;
  for (const b of blocks) for (const tx of b?.transactions ?? []) {
    const before = missing().length;
    await look(tx, b);
    if (missing().length < before) {
      save();
      console.log(`have ${WANT.filter((k) => found[k]).join(", ")}`);
    }
  }
}
save();
const need = missing().filter((k) => k !== "failed");
console.log(need.length ? `INCOMPLETE: no ${need.join(", ")} found; run again` : "ready");
process.exit(need.length ? 1 : 0);
