/**
 * The report's TL;DR, shown in the "In short" box at the top of the report (fullReportUi reportInShort).
 * Token report prompts put it as the first line of "What It Is".
 */
export const REPORT_IN_SHORT_RULE = `Start this section with one line that begins exactly with "**In short:**", followed by 1-2 sentences (at most 45 words) that a trader could not get from the ticker alone:
  - what makes this token distinct (its actual product, narrative or community angle, from the data),
  - where it stands right now, with 1-2 concrete numbers (market cap, 24h move, volume or liquidity),
  - and the single biggest signal or risk (for example thin liquidity, a fresh launch, heavy selling, a strong community push).
  Never write filler like "is a cryptocurrency project", "running on the Base blockchain", "trading under the ticker" or "a token on Base", and never the contract address. Example of the shape only (the token and numbers are made up; use the real data): "**In short:** ZAP is the token of a Base AI-agent launchpad that ran 40% this week to a $3.6M market cap, but its $300K of liquidity means a few large sells can move it hard."`;

/** An "In short" that says nothing: what the chain, ticker or contract is. */
export const IN_SHORT_FILLER =
  /\b(cryptocurrency|crypto|blockchain|digital asset) (project|token|asset)\b|\btrading under the (ticker|symbol)\b|\b(running|deployed|launched|built|operating) on (the )?base( blockchain| network| chain)?\b|\bcontract address\b|\b0x[a-f0-9]{40}\b/i;

/** Writing rules every report prompt ends with, so new reports come out the way lib/reportClean.ts shows old ones. */
export const REPORT_STYLE_RULES = `

### Writing style (follow strictly):
- Plain, clean sentences. Do not use em dashes or double hyphens; use commas, colons or full stops.
- No horizontal rules (---, ***, ===), no +++ or other decorative signs, no block quotes, no code fences.
- Do not wrap words, addresses, handles or websites in backticks or quotation marks.
- Write every website, social profile and community as a markdown link with a short label, for example [cashcat.cc](https://cashcat.cc) or [@handle](https://x.com/handle).
- Write dates as dates ("18 June 2026"), never as raw timestamps, and never print null or undefined: say the data is not available.
- Write "about $41.1M", not "~$41.1M".`;
