/**
 * Seed-phrase input safety. The phrase a user types to import a wallet is the
 * most sensitive value the app ever touches: it goes from the input straight
 * to Privy (useImportSeedPhrase) and nowhere else.
 *
 * Rules for any screen that asks for a seed phrase (the designer builds the
 * look; these rules are not optional):
 * 1. Spread SECRET_INPUT_PROPS on the input/textarea and add SECRET_INPUT_CLASS
 *    to it and its container. They turn off browser
 *    spell-check (Chrome's enhanced spell-check sends text to Google),
 *    autocomplete, autocorrect, Grammarly and password managers, and mark the
 *    field so PostHog never records or captures it.
 * 2. Keep the field UNCONTROLLED (a ref, no React state, no form library):
 *    read it once on submit, pass it to importSeedPhrase(), then call
 *    clearSecretInput(). Never put it in state, context, URL, storage, logs,
 *    analytics events, error messages or our API.
 * 3. Never console.log anything near it.
 * 4. Show it masked by default (SECRET_MASK_STYLE), with a press-to-reveal.
 */
import type { CSSProperties } from "react";
import { english } from "viem/accounts";

export const SECRET_INPUT_PROPS = {
  autoComplete: "off",
  autoCorrect: "off",
  autoCapitalize: "off",
  spellCheck: false,
  "data-gramm": "false",
  "data-gramm_editor": "false",
  "data-enable-grammarly": "false",
  "data-lpignore": "true",
  "data-1p-ignore": "true",
  "data-bwignore": "true",
  "data-form-type": "other",
} as const;

/**
 * Add this class to the field AND to its container (combine with your own
 * classes): PostHog never autocaptures or records elements with it (see
 * instrumentation-client.ts).
 */
export const SECRET_INPUT_CLASS = "ph-no-capture";

/** Masks the typed words (Chromium/WebKit; Firefox shows a disc font fallback). */
export const SECRET_MASK_STYLE: CSSProperties = { WebkitTextSecurity: "disc" } as CSSProperties;

/** Overwrites and empties the field after use. */
export function clearSecretInput(el: HTMLInputElement | HTMLTextAreaElement | null): void {
  if (!el) return;
  el.value = " ".repeat(Math.min(el.value.length, 512));
  el.value = "";
}

const WORDS = new Set(english);
export const SEED_WORD_COUNTS = [12, 15, 18, 21, 24] as const;

export type SeedPhraseProblem = "empty" | "word_count" | "unknown_word";

/**
 * Normalizes spacing and case, and checks word count and that every word is a
 * BIP-39 English word. Privy checks the checksum on import. Returns the
 * cleaned phrase, or the problem (never which word, so nothing secret is
 * shown back on screen or in an error).
 */
export function checkSeedPhrase(raw: string): { ok: true; phrase: string } | { ok: false; problem: SeedPhraseProblem } {
  const words = raw.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return { ok: false, problem: "empty" };
  if (!(SEED_WORD_COUNTS as readonly number[]).includes(words.length)) return { ok: false, problem: "word_count" };
  if (!words.every((w) => WORDS.has(w))) return { ok: false, problem: "unknown_word" };
  return { ok: true, phrase: words.join(" ") };
}

/** A private key as Privy takes it (0x + 64 hex), or null when it isn't one. */
export function checkPrivateKey(raw: string): `0x${string}` | null {
  const hex = raw.trim().replace(/^0x/i, "");
  return /^[0-9a-fA-F]{64}$/.test(hex) ? `0x${hex.toLowerCase()}` : null;
}

export const SEED_PROBLEM_MESSAGES: Record<SeedPhraseProblem, string> = {
  empty: "Enter your seed phrase.",
  word_count: "A seed phrase has 12, 15, 18, 21 or 24 words.",
  unknown_word: "One or more words aren't valid seed-phrase words. Check the spelling.",
};
