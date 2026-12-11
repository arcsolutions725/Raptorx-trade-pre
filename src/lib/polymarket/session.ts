import type { ApiKeyCreds, SecureClient, Signer } from "@polymarket/client";
import { encodeFunctionData, erc20Abi, maxUint256, type Address, type Hex, type PublicClient, type WalletClient } from "viem";
import { CTF_ADDRESS, NEG_RISK_ADAPTER_ADDRESS, PUSD_ADDRESS } from "./config";
import type { PolymarketAccountWallet } from "./wallets";

/**
 * A Polymarket trading session in the browser on @polymarket/client (the old clob-client stopped working in
 * 2026-04). The user's Privy EOA signs; trades settle in their Polymarket wallet (Deposit Wallet, or the Safe
 * they already have). Gasless relayer actions (wallet deploy, approvals, redeem, transfers) are authorised by
 * our builder key through /api/polymarket/sign, so the secret stays on the server.
 *
 * Opened inside the first click that needs it (owner, 2026-12-08: no separate "Initialize trading" step).
 * The SDK is imported on demand so it never loads on the server or on pages where nobody trades.
 */
export type PolymarketClient = SecureClient;

/** The signed-in client, and the wallet adapter it signs with (low-level gasless batches need it too). */
export interface PolymarketSession {
  client: PolymarketClient;
  signer: Signer;
}

export type SessionStep = "idle" | "signing-in" | "approvals" | "ready";

/** CLOB L2 API keys (`key` is a branded string in the SDK; what we store is the same value). */
type ApiCreds = ApiKeyCreds;

const CREDS_KEY = (signer: string) => `rx:polymarket:creds:${signer.toLowerCase()}`;
/** The old integration's stored session (removed 2026-12-11): the same signer's L2 keys, reusable (nonce 0). */
const OLD_SESSION_KEY = (signer: string) => `polymarket_trading_session_${signer.toLowerCase()}`;

function isCreds(v: unknown): v is ApiCreds {
  const c = v as ApiCreds | null;
  return !!c && typeof c.key === "string" && !!c.key && typeof c.secret === "string" && !!c.secret && typeof c.passphrase === "string" && !!c.passphrase;
}

/**
 * The signer's CLOB API keys from an earlier session on this device. They let a new session start without
 * the sign-in signature, and only read/cancel orders (every order still needs a fresh wallet signature).
 */
export function loadCreds(signer: string): ApiCreds | null {
  try {
    const raw = localStorage.getItem(CREDS_KEY(signer));
    if (raw) {
      const c = JSON.parse(raw);
      if (isCreds(c)) return c;
    }
    const old = localStorage.getItem(OLD_SESSION_KEY(signer));
    if (old) {
      const c = (JSON.parse(old) as { apiCredentials?: unknown }).apiCredentials;
      localStorage.removeItem(OLD_SESSION_KEY(signer));
      if (isCreds(c)) {
        saveCreds(signer, c);
        return c;
      }
    }
  } catch {
    /* storage blocked or bad JSON: sign in again */
  }
  return null;
}

function saveCreds(signer: string, c: ApiCreds): void {
  try {
    localStorage.setItem(CREDS_KEY(signer), JSON.stringify({ key: c.key, secret: c.secret, passphrase: c.passphrase }));
  } catch {
    /* storage blocked: the next session signs in again */
  }
}

export function clearCreds(signer: string): void {
  try {
    localStorage.removeItem(CREDS_KEY(signer));
  } catch {
    /* ignore */
  }
}

export interface OpenSessionOptions {
  /** viem client over the Privy wallet's provider, with the EOA as `account`. */
  walletClient: WalletClient;
  signer: Address;
  /** The account wallet the screens already show (lib/polymarket/wallets pickAccountWallet). */
  wallet: PolymarketAccountWallet;
  getAccessToken: () => Promise<string | null>;
  /** Only start when it needs no signature (stored API keys); otherwise return null. */
  silent?: boolean;
  onStep?: (step: SessionStep) => void;
}

const SIGN_URL = "/api/polymarket/sign";

/** One cheap call to our sign route so a missing key or an expired login reads clearly (the SDK only says "Could not authorize"). */
async function preflightSignRoute(token: string | null): Promise<void> {
  if (!token) throw new Error("Log in to trade on Polymarket.");
  const res = await fetch(SIGN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ method: "GET", path: "/" }),
    cache: "no-store",
  }).catch(() => null);
  if (!res) throw new Error("Couldn't reach RaptorX. Check your connection and try again.");
  if (res.ok) return;
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (res.status === 401) throw new Error("Your login expired. Log in again to trade.");
  if (res.status === 503) throw new Error(body.error || "Polymarket trading isn't switched on yet. Please try again later.");
  throw new Error(body.error || "Couldn't start Polymarket trading. Try again.");
}

/**
 * Signs in to Polymarket (1 signature, skipped with stored API keys), deploys the Deposit Wallet when it
 * doesn't exist yet (gasless, no signature), then grants any missing trading approvals (one gasless batch,
 * 1 signature, only the first time).
 */
export async function openPolymarketSession(opts: OpenSessionOptions): Promise<PolymarketSession | null> {
  const { walletClient, signer, wallet, getAccessToken, silent, onStep } = opts;
  const stored = loadCreds(signer);
  if (silent && !stored) return null;

  await preflightSignRoute(await getAccessToken());

  const [{ createSecureClient, remoteBuilderSigning }, { signerFrom }] = await Promise.all([
    import("@polymarket/client"),
    import("@polymarket/client/viem"),
  ]);

  onStep?.("signing-in");
  const apiKey = remoteBuilderSigning({
    url: SIGN_URL,
    headers: async (): Promise<Record<string, string>> => {
      const t = await getAccessToken();
      return t ? { Authorization: `Bearer ${t}` } : {};
    },
  });
  const pmSigner = signerFrom(walletClient);
  const base = { signer: pmSigner, apiKey, wallet: wallet.address };
  const client = stored
    ? await createSecureClient({ ...base, credentials: stored }).catch((e) => {
        // stored keys revoked or for another wallet: sign in fresh (one signature)
        if (silent) throw e;
        clearCreds(signer);
        return createSecureClient(base);
      })
    : await createSecureClient(base);

  if (client.account.wallet.toLowerCase() !== wallet.address.toLowerCase()) {
    // never trade from a wallet the screens don't show (deposits, balance and positions read `wallet`)
    throw new Error("Your Polymarket wallet didn't match. Refresh the page and try again.");
  }
  saveCreds(signer, client.credentials);
  return { client, signer: pmSigner };
}

/** Approvals the CLOB checks on CTF neg-risk markets that setupTradingApprovals no longer grants (docs: resources/contracts). */
async function missingNegRiskAdapterApprovals(publicClient: PublicClient, wallet: Address): Promise<{ to: Address; data: Hex }[]> {
  const [allowance, approved] = await Promise.all([
    publicClient.readContract({ address: PUSD_ADDRESS, abi: erc20Abi, functionName: "allowance", args: [wallet, NEG_RISK_ADAPTER_ADDRESS] }),
    publicClient.readContract({
      address: CTF_ADDRESS,
      abi: ERC1155_APPROVAL_ABI,
      functionName: "isApprovedForAll",
      args: [wallet, NEG_RISK_ADAPTER_ADDRESS],
    }),
  ]);
  const calls: { to: Address; data: Hex }[] = [];
  if (allowance < maxUint256 / BigInt(2)) calls.push(erc20ApproveCall(PUSD_ADDRESS, NEG_RISK_ADAPTER_ADDRESS, maxUint256));
  if (!approved) calls.push(setApprovalForAllCall(CTF_ADDRESS, NEG_RISK_ADAPTER_ADDRESS));
  return calls;
}

const ERC1155_APPROVAL_ABI = [
  {
    type: "function",
    name: "isApprovedForAll",
    stateMutability: "view",
    inputs: [
      { name: "account", type: "address" },
      { name: "operator", type: "address" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "setApprovalForAll",
    stateMutability: "nonpayable",
    inputs: [
      { name: "operator", type: "address" },
      { name: "approved", type: "bool" },
    ],
    outputs: [],
  },
] as const;

function erc20ApproveCall(token: Address, spender: Address, amount: bigint) {
  return { to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, amount] }) };
}

function setApprovalForAllCall(token: Address, operator: Address) {
  return { to: token, data: encodeFunctionData({ abi: ERC1155_APPROVAL_ABI, functionName: "setApprovalForAll", args: [operator, true] }) };
}

/**
 * Grants every approval the wallet is missing in ONE gasless batch: what setupTradingApprovals would send
 * (pUSD and outcome tokens for the exchanges, adapters and router) plus the Neg Risk Adapter pair the CLOB
 * still checks. Separately that was up to 3 signatures and 3 relayer transactions (100 a day on the
 * unverified builder tier). Returns false when nothing was missing.
 */
export async function ensureTradingApprovals(
  { client, signer }: PolymarketSession,
  publicClient: PublicClient,
  onStep?: (step: SessionStep) => void,
): Promise<boolean> {
  const wallet = client.account.wallet as Address;
  const [state, negRisk] = await Promise.all([
    client.fetchTradingApprovalsState(),
    missingNegRiskAdapterApprovals(publicClient, wallet),
  ]);
  const calls = [
    ...state.missing.erc20.map((a) => erc20ApproveCall(a.tokenAddress, a.spenderAddress, a.amount)),
    ...state.missing.erc1155.map((a) => setApprovalForAllCall(a.tokenAddress, a.operatorAddress)),
    ...negRisk,
  ];
  if (calls.length === 0) return false;

  onStep?.("approvals");
  const { prepareGaslessTransaction } = await import("@polymarket/client/actions");
  const workflow = await prepareGaslessTransaction(client, { calls, metadata: "RaptorX trading approvals" });
  const handle = await driveWorkflow(workflow, signer);
  await handle.wait();
  return true;
}

/**
 * Answers a low-level gasless workflow's requests (signer address, the batch signature) until it returns the
 * submitted transaction, the way the SDK's own setupTradingApprovals does internally (its driver is not
 * exported). A signing error goes back into the workflow, as the SDK does.
 */
async function driveWorkflow<R>(workflow: AsyncGenerator<{ kind: string; payload?: unknown }, R, never>, signer: Signer): Promise<R> {
  let step = await workflow.next(undefined as never);
  while (!step.done) {
    const req = step.value;
    try {
      let reply: unknown;
      if (req.kind === "requestAddress") reply = await signer.getAddress();
      else if (req.kind === "signGaslessTypedData") reply = await signer.signTypedData(req.payload as Parameters<Signer["signTypedData"]>[0]);
      else if (req.kind === "signGaslessMessage") reply = await signer.signMessage(req.payload as Hex);
      else throw new Error(`Unexpected Polymarket workflow step: ${req.kind}`);
      step = await workflow.next(reply as never);
    } catch (e) {
      step = await workflow.throw(e);
    }
  }
  return step.value;
}
