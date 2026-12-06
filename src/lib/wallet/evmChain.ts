import type { providers } from "ethers";

/** An EIP-1193 provider (what Privy's `getEthereumProvider()` and MetaMask give). */
export type Eip1193 = { request: (args: { method: string; params?: unknown }) => Promise<unknown> };

type SwitchableWallet = { chainId?: string; switchChain: (chainId: number) => Promise<void> };

/**
 * Puts the user's wallet AND the provider the app already signs with on `chainId`, and waits until it is.
 *
 * Privy 3 (installed 3.52): an embedded wallet's `switchChain` only updates React state. Providers handed out
 * earlier keep the chain they were made on ("This will not update any existing provider instances"), and the
 * embedded wallet starts on Polygon (PrivyProvider defaultChain). So a Myriad / Predict.fun / Limitless trade
 * switched to BNB Chain or Base, then read, signed and sent through a provider still on Polygon: the first click
 * failed and only a retry worked. The provider's own `wallet_switchEthereumChain` moves it in place (Privy's
 * embedded provider handles the method itself; an external wallet switches the wallet).
 *
 * Returns the provider to send through: always this one, never a fresh `wallet.getEthereumProvider()`,
 * which comes back on the wallet's starting chain.
 */
export async function moveToChain(
  chainId: number,
  opts: {
    wallet?: SwitchableWallet | null;
    signer?: providers.JsonRpcSigner | null;
    /** A bare provider the caller already holds (when there is no ethers signer). */
    provider?: Eip1193 | null;
    chainName?: string;
    timeoutMs?: number;
  },
): Promise<{ ok: true; provider: Eip1193 | null } | { ok: false; error: string }> {
  const name = opts.chainName ?? `chain ${chainId}`;
  const hex = `0x${chainId.toString(16)}`;
  try {
    if (opts.wallet && opts.wallet.chainId !== `eip155:${chainId}` && opts.wallet.chainId !== String(chainId)) {
      await opts.wallet.switchChain(chainId);
    }
    const web3 = opts.signer?.provider as providers.Web3Provider | undefined;
    const ext = ((web3?.provider as Eip1193 | undefined) ?? opts.provider ?? null) as Eip1193 | null;
    if (ext?.request) await ext.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
    if (!web3 && ext?.request) {
      const deadline = Date.now() + (opts.timeoutMs ?? 12_000);
      while (Number(await ext.request({ method: "eth_chainId" }).catch(() => 0)) !== chainId) {
        if (Date.now() > deadline) return { ok: false, error: `Your wallet didn't switch to ${name}. Switch network and try again.` };
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    if (web3) {
      const deadline = Date.now() + (opts.timeoutMs ?? 12_000);
      for (;;) {
        try {
          const net = await web3.getNetwork();
          if (Number(net.chainId) === chainId) break;
        } catch {
          /* "underlying network changed": ask again */
        }
        if (Date.now() > deadline) return { ok: false, error: `Your wallet didn't switch to ${name}. Switch network and try again.` };
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    return { ok: true, provider: ext };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: `Switch your wallet to ${name} to trade. (${msg})` };
  }
}

/** Rejects when `p` takes longer than `ms` (a wallet popup or an RPC that never answers must not hang a button). */
export function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p.finally(() => clearTimeout(timer)),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]);
}
