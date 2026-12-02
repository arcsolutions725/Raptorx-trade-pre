import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanReportMarkdown, cleanReportHeading, cleanUrlLabel } from "./reportClean.ts";
import { parseRexScreenerReportSections } from "./reportToc.ts";

const ADDR = "0x020bfC650A365f8BB26819deAAbF3E21291018b4";

test("the owner's example: title, contract, divider", () => {
  const md = cleanReportMarkdown(
    `# Cash Cat ($CASHCAT) — Technical Research Report\n\n**Chain:** Robinhood Chain · **DEX:** Uniswap (v3) · **Contract:** \`${ADDR}\`\n\n---\n\n## Team Updates`,
  );
  assert.equal(
    md,
    `# Cash Cat ($CASHCAT) Technical Research Report\n\n**Chain:** Robinhood Chain · **DEX:** Uniswap (v3) · **Contract:** ${ADDR}\n\n## Team Updates`,
  );
});

test("the owner's example: websites, subreddit, handle and Telegram become links", () => {
  const md = cleanReportMarkdown(
    'evidenced by its branding ("Cash Cat"), its dedicated website (`cashcat.cc`), a launch-related site (`letscash.fun`), a subreddit (`r/cashcattoken`), and an active presence on X (`@cashcat_token`) and Telegram (`t.me/cashcat_robinhood`). It carries **liquidity of ~$775.3K**.',
  );
  assert.equal(
    md,
    "evidenced by its branding (Cash Cat), its dedicated website ([cashcat.cc](https://cashcat.cc)), a launch-related site ([letscash.fun](https://letscash.fun)), a subreddit ([r/cashcattoken](https://www.reddit.com/r/cashcattoken)), and an active presence on X ([@cashcat_token](https://x.com/cashcat_token)) and Telegram ([t.me/cashcat_robinhood](https://t.me/cashcat_robinhood)). It carries **liquidity of about $775.3K**.",
  );
});

test("the owner's example: timestamps, null, quote marker, quoted words", () => {
  assert.equal(
    cleanReportMarkdown("- **Pair age:** Pair created at timestamp `1781812885000` (see Coin-O-Metry for age interpretation)."),
    "- **Pair age:** Pair created on 18 Jun 2026.",
  );
  assert.equal(
    cleanReportMarkdown('> **Note on data scope:** CoinGecko data was not provided (`null`), and no Twitter/tweet data was supplied. Sections are marked **"Data not available"** and are not fabricated.'),
    "**Note on data scope:** CoinGecko data was not provided, and no Twitter/tweet data was supplied. Sections are marked **Data not available** and are not fabricated.",
  );
});

test("dividers, plus signs, fences and stray marks go", () => {
  assert.equal(cleanReportMarkdown("a\n\n***\n\n+++\n\n- - -\n\n— — —\n\nb"), "a\n\nb");
  assert.equal(cleanReportMarkdown("+++ People like it +++"), "People like it");
  assert.equal(cleanReportMarkdown("```json\nhello\n```"), "hello");
  assert.equal(cleanReportMarkdown("~~old~~ new =="), "old new");
  assert.equal(cleanReportMarkdown("#### Sub — part"), "### Sub: part");
});

test("bullets of every kind, numbers kept", () => {
  assert.equal(cleanReportMarkdown("* one — two\n+ three\n• four\n– five\n2) six"), "- one, two\n- three\n- four\n- five\n2. six");
  assert.equal(cleanReportMarkdown("- **Risk** — high\n- **Team** - doxxed"), "- **Risk:** high\n- **Team:** doxxed");
});

test("numbers, ranges, hyphens and signs people use stay", () => {
  for (const s of ["Up +5.2% and -3% today", "well-known risk/reward", "**bold** and 1.5x", "$0.0₅1234", "It's the team's call", "A 24-hour volume of $38.9K", "Node at 3:30 (UTC)", "price * volume"]) {
    assert.equal(cleanReportMarkdown(s), s);
  }
  assert.equal(cleanReportMarkdown("between $1–$2 and 10–20%"), "between $1-$2 and 10-20%");
});

test("URLs: bare, in angle brackets, as markdown links, with trailing punctuation", () => {
  assert.equal(cleanReportMarkdown("See https://www.example.com/path?x=1."), "See [example.com/path](https://www.example.com/path?x=1).");
  assert.equal(cleanReportMarkdown("<https://base.org/>"), "[base.org](https://base.org/)");
  assert.equal(cleanReportMarkdown("[Website](https://a.xyz) and [https://www.b.io/](https://www.b.io/)"), "[Website](https://a.xyz) and [b.io](https://www.b.io/)");
  assert.equal(cleanReportMarkdown("Site: cashcat.cc, docs.cashcat.cc/start."), "Site: [cashcat.cc](https://cashcat.cc), [docs.cashcat.cc/start](https://docs.cashcat.cc/start).");
  assert.equal(cleanUrlLabel("https://www.x.com/"), "x.com");
  assert.ok(cleanUrlLabel("https://example.com/" + "a".repeat(80)).length < 42);
});

test("handles: X by default, Telegram when the words before say so; emails are left alone", () => {
  assert.equal(cleanReportMarkdown("by @whale_1 today"), "by [@whale_1](https://x.com/whale_1) today");
  assert.equal(cleanReportMarkdown("Telegram group (@cats_chat)"), "Telegram group ([@cats_chat](https://t.me/cats_chat))");
  assert.equal(cleanReportMarkdown("mail team@cashcat.cc now"), "mail team@cashcat.cc now");
});

test("tables keep their shape", () => {
  assert.equal(
    cleanReportMarkdown("| Metric | Value |\n|---|---|\n| Price | `$0.04` |\n| Note | \"ok\" — fine |"),
    "| Metric | Value |\n|---|---|\n| Price | $0.04 |\n| Note | ok, fine |",
  );
});

test("cleaning twice changes nothing more", () => {
  const md = '# A ($A) — Research Report\n\n**Chain:** Base · **Contract:** `' + ADDR + '`\n\n---\n\n## 1. What It Is\n\n"Quoted" — see `a.xyz`, @bob and ~$4 (null).\n\n> note\n\n+++\n\n* x';
  const once = cleanReportMarkdown(md);
  assert.equal(cleanReportMarkdown(once), once);
});

test("headings", () => {
  assert.equal(cleanReportHeading("**What It Is**"), "What It Is");
  assert.equal(cleanReportHeading("Risks — the short list"), "Risks: the short list");
  assert.equal(cleanReportHeading("Coin-O-Metry"), "Coin-O-Metry");
});

test("the report's own title is marked, so the menus leave it out", () => {
  const s = parseRexScreenerReportSections("# Cash Cat ($CASHCAT) — Technical Research Report\n\n**Chain:** Base\n\n## Team Updates\n\nx\n\n## 1. What It Is\n\ny", false);
  assert.deepEqual(s.map((x) => [x.title, !!x.isReportTitle]), [
    ["Cash Cat ($CASHCAT) Technical Research Report", true],
    ["Team Updates", false],
    ["What It Is", false],
  ]);
  // reports whose sections are all level one keep them all, but for a title
  const t = parseRexScreenerReportSections("# What It Is\n\na\n\n# Community Chatter\n\nb", false);
  assert.deepEqual(t.map((x) => !!x.isReportTitle), [false, false]);
  const u = parseRexScreenerReportSections("## Aerodrome Technical Research Report\n\na\n\n## What It Is\n\nb", false);
  assert.deepEqual(u.map((x) => !!x.isReportTitle), [true, false]);
});
