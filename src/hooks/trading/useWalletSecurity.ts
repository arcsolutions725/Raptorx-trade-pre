"use client";
/**
 * Wallet export and import, entirely through Privy.
 *
 * - exportWallet(address): opens Privy's own export window. The key/seed
 *   phrase is shown inside an iframe on Privy's domain, so RaptorX code can't
 *   read it. We only record that the window was opened (for a security alert).
 * - importSeedPhrase(phrase) / importPrivateKey(key): hand what the user typed
 *   straight to Privy, which keeps it in its secure enclave (TEE). It never goes
 *   to the RaptorX API. Then the wallet list is re-synced from Privy on the server.
 *
 * Import screens must follow the rules in src/lib/trading/seedPhrase.ts (for a
 * private key too). Never use Privy's useGetWalletPrivateKey anywhere in this app.
 */
import { useCallback, useState } from "react";
import { useExportWallet, useImportSeedPhrase, useImportWallet } from "@privy-io/react-auth";
import type { Address } from "@/lib/contracts/trading";
import { tradingApi } from "@/lib/trading/client";
import { checkPrivateKey, checkSeedPhrase, SEED_PROBLEM_MESSAGES } from "@/lib/trading/seedPhrase";
import { useTradingWallet } from "./useTradingWallet";

export type ImportResult =
  | { ok: true; address: Address }
  | { ok: false; message: string };

export function useWalletSecurity() {
  const { exportWallet: privyExport } = useExportWallet();
  const { importSeedPhrase: privyImport } = useImportSeedPhrase();
  const { importWallet: privyImportKey } = useImportWallet();
  const { resync, setActive } = useTradingWallet();
  const [busy, setBusy] = useState(false);

  /** Opens Privy's export window for one of the user's wallets. */
  const exportWallet = useCallback(
    async (address: string) => {
      // Best effort: the alert must not block the user from their own keys.
      await tradingApi.recordWalletEvent({ type: "export_opened", address }).catch(() => undefined);
      await privyExport({ address });
    },
    [privyExport],
  );

  /** Runs an import. Messages never include any part of the phrase or key. */
  const runImport = useCallback(
    async (hand: () => Promise<string>, opts: { makeActive?: boolean }, retry: string): Promise<ImportResult> => {
      setBusy(true);
      try {
        const address = (await hand()) as Address;
        // The server must know the wallet before the event is recorded for it.
        await resync().catch(() => undefined);
        await tradingApi.recordWalletEvent({ type: "import_completed", address }).catch(() => undefined);
        if (opts.makeActive) await setActive(address);
        return { ok: true, address };
      } catch (err) {
        // Privy's error text never contains the secret, but don't show raw errors anyway.
        const already = err instanceof Error && /already/i.test(err.message);
        return {
          ok: false,
          message: already ? "You've already imported a wallet. Only one imported wallet is supported." : retry,
        };
      } finally {
        setBusy(false);
      }
    },
    [resync, setActive],
  );

  /**
   * Imports a wallet from a seed phrase via Privy. Pass the value read from an
   * uncontrolled input and clear the input right after (see seedPhrase.ts).
   */
  const importSeedPhrase = useCallback(
    async (rawPhrase: string, opts: { makeActive?: boolean } = {}): Promise<ImportResult> => {
      const checked = checkSeedPhrase(rawPhrase);
      if (!checked.ok) return { ok: false, message: SEED_PROBLEM_MESSAGES[checked.problem] };
      return runImport(
        async () => (await privyImport({ mnemonic: checked.phrase, chainType: "ethereum" })).wallet.address,
        opts,
        "The wallet couldn't be imported. Check the seed phrase and try again.",
      );
    },
    [privyImport, runImport],
  );

  /** The same for a private key. */
  const importPrivateKey = useCallback(
    async (rawKey: string, opts: { makeActive?: boolean } = {}): Promise<ImportResult> => {
      const key = checkPrivateKey(rawKey);
      if (!key) return { ok: false, message: "A private key is 64 characters, 0–9 and a–f, with or without 0x in front." };
      return runImport(
        async () => (await privyImportKey({ privateKey: key })).address,
        opts,
        "The wallet couldn't be imported. Check the private key and try again.",
      );
    },
    [privyImportKey, runImport],
  );

  return { exportWallet, importSeedPhrase, importPrivateKey, importing: busy };
}
