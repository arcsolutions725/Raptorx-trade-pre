/** Writing rules every report prompt ends with, so new reports come out the way lib/reportClean.ts shows old ones. */
export const REPORT_STYLE_RULES = `

### Writing style (follow strictly):
- Plain, clean sentences. Do not use em dashes or double hyphens; use commas, colons or full stops.
- No horizontal rules (---, ***, ===), no +++ or other decorative signs, no block quotes, no code fences.
- Do not wrap words, addresses, handles or websites in backticks or quotation marks.
- Write every website, social profile and community as a markdown link with a short label, for example [cashcat.cc](https://cashcat.cc) or [@handle](https://x.com/handle).
- Write dates as dates ("18 June 2026"), never as raw timestamps, and never print null or undefined: say the data is not available.
- Write "about $41.1M", not "~$41.1M".`;
