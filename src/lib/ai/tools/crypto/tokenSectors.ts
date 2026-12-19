/**
 * What kind of token each RexScreener row is (meme, AI agent, major, stablecoin, tokenized stock, DeFi),
 * so Claw can answer "what memes moved today" from the screener list. The list itself has no category.
 *
 * First match wins:
 *   1. Rules: known Base protocol tokens by address; stablecoins, majors and their wrapped / bridged /
 *      staked forms, and tokenized stocks / ETFs / indexes by symbol and name. BTC or ETH never ends up
 *      a meme.
 *   2. CoinGecko categories "AI Agents" and "Base Meme", by Base contract address: the snapshot in
 *      sectorSeed.json, plus a refresh at most every 6 hours (keyless works; COINGECKO_API_KEY helps).
 *   3. DeepSeek, for what is left; one label per contract address, kept in memory.
 * Anything still unclear is "other".
 */
import { unstable_cache } from "next/cache";
import { getDeepseekClient, DEEPSEEK_CHAT_MODEL } from "@/lib/ai/deepseekClient";
import sectorSeed from "./sectorSeed.json";

export type TokenSector = "meme" | "ai_agent" | "major" | "stablecoin" | "rwa" | "defi" | "other";

export const SECTOR_LABEL: Record<TokenSector, string> = {
  meme: "Meme",
  ai_agent: "AI agent",
  major: "Major",
  stablecoin: "Stablecoin",
  rwa: "Tokenized stock / RWA",
  defi: "DeFi / utility",
  other: "Other",
};

export type SectorInput = {
  tokenAddress: string;
  symbol: string;
  name: string;
  ageDays?: number;
  marketCap?: number;
};

/** Established Base tokens that are not memes (addresses from CoinGecko's Base platform list). */
const KNOWN: Record<string, TokenSector> = {
  "0x940181a94a35a4569e4529a3cdfb74e38fd98631": "defi", // AERO
  "0xa88594d404727625a9437c3f886c7643872296ae": "defi", // WELL (Moonwell)
  "0xbaa5cc21fd487b8fcc2f632f3f4e8d37262a0842": "defi", // MORPHO
  "0x1111111111166b7fe7bd91427724b487980afc69": "defi", // ZORA
  "0x88fb150bdc53a65fe94dea0c9ba0a6daf8c6e196": "defi", // LINK
  "0xc3de830ea07524a0761646a6a4e4be0e114a3c83": "defi", // UNI
  "0x63706e401c06ac8513145b7687a14804d17f814b": "defi", // AAVE
  "0x9e1028f5f1d5ede59748ffcee5532509976840e0": "defi", // COMP
  "0x1c7a460413dd4e964f96d8dfc56e7223ce88cd85": "defi", // SEAM
  "0x2dad3a13ef0c6366220f989157009e501e7938f8": "defi", // EXTRA
  "0x0b3e328455c4059eeb9e3f84b5543f74e24e7e1b": "ai_agent", // VIRTUAL
  "0x96419929d7949d6a801a6909c145c8eef6a40431": "ai_agent", // SPEC
  "0x4200000000000000000000000000000000000006": "major", // WETH
  "0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf": "major", // cbBTC
  "0x2ae3f1ec7f1f5012cfeab0185bfc7aa3cf0dec22": "major", // cbETH
  "0x04c0599ae5a44757c0af6f9ec3b93da8976c150a": "major", // weETH
  "0xb6fe221fe9eef5aba221c348ba20a1bf5e73624c": "major", // rETH
  "0x0555e30da8f98308edb960aa94c0db47230d2b9c": "major", // WBTC
  "0xecac9c5f704e954931349da37f60e39f515c11c1": "major", // LBTC
  "0x236aa50979d5f3de3bd1eeb40e81137f22ab794b": "major", // tBTC
  "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913": "stablecoin", // USDC
  "0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca": "stablecoin", // USDbC
  "0x60a3e35cc302bfa44cb288bc5a4f316fdb1adb42": "stablecoin", // EURC
  "0x820c137fa70c8691f0e44dc420a5e53c168921dc": "stablecoin", // USDS
  "0x5d3a1ff2b6bab83b63cd9ad0787074081a52ef34": "stablecoin", // USDe
};

/** Top non-meme L1/L2 coins. DOGE, SHIB, PEPE and the like stay out: they are memes. */
const MAJORS = new Set([
  "BTC", "ETH", "SOL", "XRP", "BNB", "ADA", "AVAX", "SUI", "TRX", "TON", "DOT", "LTC", "BCH", "XLM",
  "HYPE", "ZEC", "TAO", "NEAR", "APT", "ATOM", "HBAR", "XMR", "ETC", "FIL", "ICP", "ARB", "OP", "POL",
  "MATIC", "SEI", "TIA", "INJ", "S", "KAS", "ALGO", "XTZ", "EOS", "STX", "MNT",
]);
/** Majors that get wrapped / bridged / staked on Base, and the prefixes in front of them (cbBTC, wstETH, jitoSOL…). */
const WRAPPABLE = new Set(["BTC", "ETH", "SOL", "XRP", "HYPE", "LTC", "ZEC", "TAO", "BNB", "AVAX", "SUI", "ADA"]);
const WRAP_PREFIX = /^(cb|w|st|we|r|s|m|jito|b|l|t|e|os|a|c)/i;

/** cbBTC → BTC, wstETH → stETH → ETH, weETH → eETH → ETH. null when it isn't a wrapped major. */
function unwrapMajor(sym: string): string | null {
  let s = sym;
  for (let i = 0; i < 3 && s.length > 3; i++) {
    const next = s.replace(WRAP_PREFIX, "");
    if (next === s) break;
    s = next;
    if (WRAPPABLE.has(s)) return s;
  }
  return null;
}

const STABLE_SYMBOL = /usd|eur|sgd|gbp|jpy|chf|brl|cad|aud|cnh|mxn|idr|krw/i;
const STABLE_NAME = /stable ?coin|\bus ?dollar\b|\busd\b|\beuro\b/i;
const RWA_NAME =
  /tokeni[sz]ed stock|\betf\b|\bindex\b|\binc\b\.?|\bcorp(oration)?\b|&\s*co\b|\bplc\b|\bholdings\b|\bgold\b|\bsilver\b|\btreasur(y|ies)\b|\bt-?bills?\b|\bstock\b/i;
const WRAP_NAME = /\b(wrapped|bridged|staked|restaked|liquid staked)\b/i;

function baseSymbol(symbol: string): string {
  return symbol.toUpperCase().replace(/\.(BASE|E)$/, "");
}

/** Step 1, no network. null when the rules can't tell. */
export function ruleSector(t: SectorInput): TokenSector | null {
  const addr = t.tokenAddress.toLowerCase();
  if (KNOWN[addr]) return KNOWN[addr];
  const sym = baseSymbol(t.symbol);
  const name = t.name || "";
  if (MAJORS.has(sym) || unwrapMajor(sym)) return "major";
  if (WRAP_NAME.test(name) && [...WRAPPABLE].some((m) => new RegExp(`\\b${m}\\b`, "i").test(name))) return "major";
  if (STABLE_SYMBOL.test(sym) && (STABLE_NAME.test(name) || /usd|eur/i.test(name) || sym.length <= 6)) return "stablecoin";
  if (RWA_NAME.test(name)) return "rwa";
  return null;
}

/* ---------- step 2: CoinGecko categories ---------- */

const CG_TIMEOUT_MS = 15_000;

/** Same keys as /api/crypto/top: a pro key uses the pro host, a demo key the public one; none works too. */
function cgConfig(): { base: string; headers: Record<string, string> } {
  const pro = process.env.COINGECKO_PRO_API_KEY?.trim();
  const demo = process.env.COINGECKO_API_KEY?.trim();
  if (pro) return { base: "https://pro-api.coingecko.com/api/v3", headers: { accept: "application/json", "x-cg-pro-api-key": pro } };
  return {
    base: "https://api.coingecko.com/api/v3",
    headers: demo ? { accept: "application/json", "x-cg-demo-api-key": demo } : { accept: "application/json" },
  };
}

async function cgJson(path: string): Promise<unknown> {
  const { base, headers } = cgConfig();
  const res = await fetch(`${base}${path}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(CG_TIMEOUT_MS),
    headers,
  });
  if (!res.ok) throw new Error(`CoinGecko ${path}: HTTP ${res.status}`);
  return res.json();
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

type CgSectors = { meme: string[]; ai_agent: string[] };

/**
 * Base contract addresses in CoinGecko's "Base Meme" and "AI Agents" categories. Three keyless calls,
 * spaced out (the free API allows only a few a minute); a failed call throws so nothing partial is cached.
 */
const loadCgSectors = unstable_cache(
  async (): Promise<CgSectors> => {
    const list = (await cgJson("/coins/list?include_platform=true")) as {
      id: string;
      platforms?: Record<string, string | null>;
    }[];
    const baseAddr = new Map<string, string>();
    for (const c of list) {
      const a = c.platforms?.base;
      if (a) baseAddr.set(c.id, a.toLowerCase());
    }
    const ids = async (category: string) => {
      const rows = (await cgJson(
        `/coins/markets?vs_currency=usd&category=${category}&per_page=250&page=1`,
      )) as { id: string }[];
      return rows.map((r) => baseAddr.get(r.id)).filter((a): a is string => !!a);
    };
    await pause(1000);
    const meme = await ids("base-meme-coins");
    await pause(1000);
    const ai_agent = await ids("ai-agents");
    return { meme, ai_agent };
  },
  ["cg-base-sectors-v1"],
  { revalidate: 86_400 },
);

/**
 * Starts from the snapshot shipped in sectorSeed.json (CoinGecko's lists when it was made), so labels work
 * when CoinGecko is rate-limited; a daily load adds the tokens listed since.
 */
let cgMemo: { at: number; meme: Set<string>; ai: Set<string> } = {
  at: 0,
  meme: new Set(sectorSeed.meme),
  ai: new Set(sectorSeed.ai_agent),
};
let cgLoading: Promise<void> | null = null;
let cgFailedAt = 0;
const CG_MEMO_MS = 6 * 3_600_000;
const CG_RETRY_MS = 10 * 60_000;

/** The category sets, waiting at most `waitMs` for a fresh load (a slow load finishes in the background). */
async function cgSectors(waitMs: number): Promise<{ meme: Set<string>; ai: Set<string> }> {
  const now = Date.now();
  if (now - cgMemo.at < CG_MEMO_MS || now - cgFailedAt < CG_RETRY_MS) return cgMemo;
  if (!cgLoading) {
    cgLoading = loadCgSectors()
      .then((s) => {
        cgMemo = {
          at: Date.now(),
          meme: new Set([...sectorSeed.meme, ...s.meme]),
          ai: new Set([...sectorSeed.ai_agent, ...s.ai_agent]),
        };
      })
      .catch((err) => {
        cgFailedAt = Date.now();
        console.error("token sectors: CoinGecko categories failed, using the shipped list:", err);
      })
      .finally(() => {
        cgLoading = null;
      });
  }
  await Promise.race([cgLoading, pause(waitMs)]);
  return cgMemo;
}

/** Starts loading the CoinGecko categories now, without waiting (call before slower work). */
export function warmTokenSectors(): void {
  void cgSectors(0);
}

/* ---------- step 3: DeepSeek ---------- */

const aiMemo = new Map<string, { sector: TokenSector; at: number }>();
const AI_MEMO_MS = 7 * 86_400_000;
const AI_BATCH = 80;
const AI_TIMEOUT_MS = 15_000;
const AI_SECTORS: TokenSector[] = ["meme", "ai_agent", "major", "stablecoin", "rwa", "defi", "other"];

const AI_PROMPT = `You label crypto tokens trading on Base. For each token give exactly one label:
- meme: a token whose value is community, culture or attention, with no product behind it: animal / character / joke coins, coins named after a person, post, meme, GitHub repo or piece of content (Zora, Clanker and other creator / content coins), "reserve" or "mini" knock-offs of famous coins, and fan or community coins.
- ai_agent: a token of an AI agent or an AI-agent platform (Virtuals agents, agent launchpads, AI agent frameworks).
- major: a top L1/L2 coin or a wrapped, bridged or staked form of one.
- stablecoin: pegged to a currency.
- rwa: a tokenized stock, ETF, index, commodity or treasury.
- defi: a protocol, exchange, infrastructure, gaming or other utility token with a product.
- other: you really can't tell.
Use what you know about the token; the name and symbol are the main clues. Reply with JSON only: {"labels":{"<id>":"<label>"}}`;

async function aiSectors(tokens: SectorInput[]): Promise<Map<string, TokenSector>> {
  const out = new Map<string, TokenSector>();
  const now = Date.now();
  const todo: SectorInput[] = [];
  for (const t of tokens) {
    const hit = aiMemo.get(t.tokenAddress.toLowerCase());
    if (hit && now - hit.at < AI_MEMO_MS) out.set(t.tokenAddress.toLowerCase(), hit.sector);
    else todo.push(t);
  }
  if (!todo.length || !process.env.DEEPSEEK_API_KEY) return out;

  const batches: SectorInput[][] = [];
  for (let i = 0; i < todo.length; i += AI_BATCH) batches.push(todo.slice(i, i + AI_BATCH));
  await Promise.all(
    batches.map(async (batch) => {
      const items = batch.map((t, i) => ({
        id: String(i),
        symbol: t.symbol,
        name: t.name,
        ageDays: t.ageDays,
        marketCapUsd: t.marketCap ? Math.round(t.marketCap) : undefined,
      }));
      try {
        const res = await getDeepseekClient().chat.completions.create(
          {
            model: DEEPSEEK_CHAT_MODEL,
            temperature: 0,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: AI_PROMPT },
              { role: "user", content: JSON.stringify(items) },
            ],
          },
          { timeout: AI_TIMEOUT_MS },
        );
        const parsed = JSON.parse(res.choices[0]?.message?.content || "{}") as { labels?: Record<string, string> };
        batch.forEach((t, i) => {
          const label = parsed.labels?.[String(i)] as TokenSector | undefined;
          if (!label || !AI_SECTORS.includes(label)) return;
          const addr = t.tokenAddress.toLowerCase();
          aiMemo.set(addr, { sector: label, at: Date.now() });
          out.set(addr, label);
        });
      } catch (err) {
        console.error("token sectors: DeepSeek labels failed:", err);
      }
    }),
  );
  return out;
}

/**
 * One sector per token, keyed by lower-case address. `useAi: false` skips DeepSeek (rules and CoinGecko
 * only) for answers that just mention sectors on the side.
 */
export async function classifyTokenSectors(
  tokens: SectorInput[],
  opts: { useAi?: boolean; cgWaitMs?: number } = {},
): Promise<Map<string, TokenSector>> {
  const out = new Map<string, TokenSector>();
  const rest: SectorInput[] = [];
  for (const t of tokens) {
    const s = ruleSector(t);
    if (s) out.set(t.tokenAddress.toLowerCase(), s);
    else rest.push(t);
  }
  if (!rest.length) return out;

  const cg = await cgSectors(opts.cgWaitMs ?? 4_000);
  const unknown: SectorInput[] = [];
  for (const t of rest) {
    const addr = t.tokenAddress.toLowerCase();
    if (cg.ai.has(addr)) out.set(addr, "ai_agent");
    else if (cg.meme.has(addr)) out.set(addr, "meme");
    else unknown.push(t);
  }

  if (opts.useAi !== false && unknown.length) {
    const ai = await aiSectors(unknown);
    for (const [addr, s] of ai) out.set(addr, s);
  }
  for (const t of unknown) {
    const addr = t.tokenAddress.toLowerCase();
    if (!out.has(addr)) out.set(addr, "other");
  }
  return out;
}
