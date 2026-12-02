/**
 * Report text as people read it (owner, 2026-12-02): the model's leftovers go (--- lines, backticks, quote marks,
 * +++ and other stray signs, raw timestamps, "null"), dashes become ordinary punctuation, and every website,
 * handle and community in it becomes a clean markdown link. Markdown in, markdown out; running it again changes
 * nothing. Pure text, no React: used by the report views, "Copy report" and the Claw reports.
 */

const DOMAIN =
  "(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+(?:com|org|net|io|cc|fun|xyz|ai|app|finance|co|me|gg|dev|info|network|exchange|markets?|trade|lol|wtf|tech|world|space|site|online|money|land|club|live|pro|vip|social|page|link|wiki|news|games?|capital|fund|foundation|zone|art|chat|cash|meme|academy|studio|digital|global|cloud|bot|run|sh|to|so|fi|tv|is|eu|uk|us|ch|de|fr|nl|in|id|pe)";
const DOMAIN_RE = new RegExp(`^(?:https?:\\/\\/)?${DOMAIN}(?:[/?#][^\\s]*)?$`, "i");
/** A site named in the text without https:// (not part of an email, a path or a longer word). */
const BARE_DOMAIN_RE = new RegExp(`(^|[\\s(])(${DOMAIN}(?:\\/[^\\s<>()"'\`|,]*)?)(?=$|[\\s),.;:!?])`, "gi");
const URL_RE = /https?:\/\/[^\s<>"'`|)\]]+/gi;
const HANDLE_RE = /(^|[\s(])@([A-Za-z0-9_]{2,32})\b/g;
const SUBREDDIT_RE = /(^|[\s(])r\/([A-Za-z0-9_]{3,21})\b/g;

/** "https://www.cashcat.cc/" → "cashcat.cc"; long paths are cut. */
export function cleanUrlLabel(url: string): string {
  const s = url
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "");
  if (s.length <= 42) return s;
  const host = s.split("/")[0];
  return host.length <= 40 ? `${host}/…` : `${s.slice(0, 40)}…`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 1781812885000 / 1781812885 → "18 Jun 2026"; null when it is not a date of this century. */
function epochDate(digits: string): string | null {
  const n = Number(digits);
  if (!Number.isFinite(n)) return null;
  const d = new Date(digits.length >= 13 ? n : n * 1000);
  const y = d.getUTCFullYear();
  if (Number.isNaN(y) || y < 2015 || y > 2100) return null;
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${y}`;
}

const isTableLine = (line: string) => {
  const t = line.trim();
  return t.startsWith("|") && t.endsWith("|") && t.length > 1;
};
const isTableRule = (line: string) =>
  line.includes("|") && /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(line.trim());
/** ---, ***, ___, ===, +++, — — — on a line of its own. */
const isDivider = (line: string) => /^\s*(?:[-–—―_*=+~]\s*){3,}$/.test(line);

const ENTITIES: Record<string, string> = {
  "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&apos;": "'", "&nbsp;": " ",
};

function inline(text: string): string {
  let s = text.replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp);/g, (m) => ENTITIES[m] ?? m);

  // what must stay as it is while the prose around it is cleaned
  const kept: string[] = [];
  const keep = (v: string) => `\u0001${kept.push(v) - 1}\u0002`;
  const link = (label: string, url: string) => keep(`[${label}](${url})`);
  const site = (raw: string) => {
    const m = /^(.*?)([.,;:!?]*)$/.exec(raw);
    const url = m ? m[1] : raw;
    return link(cleanUrlLabel(url), /^https?:\/\//i.test(url) ? url : `https://${url}`) + (m ? m[2] : "");
  };
  /** The words before say whose @name it is; X unless they say Telegram. */
  const handle = (name: string, before: string) => {
    const b = before.slice(-60).toLowerCase();
    const telegram = b.lastIndexOf("telegram");
    const x = Math.max(b.lastIndexOf("twitter"), b.search(/\bon x\b[^]*$/));
    return link(`@${name}`, telegram > x ? `https://t.me/${name}` : `https://x.com/${name}`);
  };

  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, (m) => keep(m));
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\)/gi, (_m, label: string, url: string) => {
    const l = label.replace(/[`"“”]/g, "").trim();
    return link(DOMAIN_RE.test(l) ? cleanUrlLabel(l) : l, url);
  });
  s = s.replace(/<(https?:\/\/[^>\s]+)>/gi, (_m, url: string) => site(url));
  s = s.replace(/(`{1,2})([^`]+?)\1/g, (_m, _t: string, code: string, at: number, whole: string) => {
    const c = code.trim().replace(/^["'“”]+|["'“”]+$/g, "");
    if (DOMAIN_RE.test(c)) return site(c);
    const h = /^@([A-Za-z0-9_]{2,32})$/.exec(c);
    if (h) return handle(h[1], whole.slice(0, at));
    const r = /^\/?r\/([A-Za-z0-9_]{3,21})$/.exec(c);
    if (r) return link(`r/${r[1]}`, `https://www.reddit.com/r/${r[1]}`);
    return c;
  });
  s = s.replace(URL_RE, (url) => site(url));
  s = s.replace(BARE_DOMAIN_RE, (_m, pre: string, url: string) => pre + site(url));
  s = s.replace(SUBREDDIT_RE, (_m, pre: string, name: string) => pre + link(`r/${name}`, `https://www.reddit.com/r/${name}`));
  s = s.replace(HANDLE_RE, (_m, pre: string, name: string, at: number, whole: string) => pre + handle(name, whole.slice(0, at)));

  // values a person would not write
  s = s.replace(/\(\s*(?:null|undefined|none|n\/a|nan)\s*\)/gi, "");
  s = s.replace(/\b(?:null|undefined|NaN)\b/g, "not available");
  s = s.replace(/\b(at|on|from)?\s*(?:unix\s+)?timestamp:?\s+(1[4-9]\d{8}(?:\d{3})?|2\d{9}(?:\d{3})?)\b/gi, (m, prep: string | undefined, n: string) => {
    const d = epochDate(n);
    return d ? ` ${prep && prep.toLowerCase() === "from" ? "from" : "on"} ${d}` : m;
  });
  s = s.replace(/\b(1[4-9]\d{11})\b/g, (m) => epochDate(m) ?? m);
  s = s.replace(/\s*\((?:see|refer to)\s+(?:the\s+)?coin-o-metry[^)]*\)/gi, "");

  // signs
  s = s.replace(/<br\s*\/?>/gi, " ");
  s = s.replace(/\\([\\`*_{}[\]()#+\-.!$~|>])/g, "$1");
  s = s.replace(/`+/g, "");
  s = s.replace(/["“”„‟«»]/g, "");
  s = s.replace(/(^|[\s(])[‘'](?=[^\s'’])([^'’\n]{2,60}?)[’'](?=[\s.,;:!?)]|$)/g, "$1$2");
  s = s.replace(/~~([^~]+)~~/g, "$1").replace(/==([^=]+)==/g, "$1");
  s = s.replace(/(^|[\s(*])[~≈]\s?(?=[$€£]?\d)/g, "$1about ");
  s = s.replace(/(^|\s)(?:\+{2,}|={2,}|~{2,}|_{3,}|\*{4,}|#{2,}|\^{2,}|\|{2,})(?=\s|$)/g, "$1");

  // dashes: a label gets a colon, the rest a comma; number ranges and hyphenated words keep their hyphen
  s = s.replace(/^(\s*\*\*[^*]+?):?\*\*:?\s*(?:[—―–]|-{1,3})\s+/, "$1:** ");
  s = s.replace(/^\s*(?:[—―–]|-{2,})\s*/, "");
  s = s.replace(/\s*(?:[—―–]|-{2,})\s*$/, "");
  s = s.replace(/(\d[\d.,]*[%KMBTkmbt]?)\s?[–—]\s?(?=[$€£]?\d)/g, "$1-");
  s = s.replace(/([A-Za-z])–(?=[A-Za-z])/g, "$1-");
  s = s.replace(/\s*[—―]\s*|\s+–\s+|\s+-{2,}\s+/g, ", ");
  s = s.replace(/-{2,}/g, "");

  // what that leaves behind
  s = s.replace(/\(\s+/g, "(").replace(/\s+\)/g, ")").replace(/\(\s*[,;.]?\s*\)/g, "");
  s = s.replace(/\s+([,.;:!?])(?=\s|$)/g, "$1").replace(/,\s*(?=[,.;:])/g, "");
  s = s.replace(/(\S)[ \t]{2,}/g, "$1 ").replace(/[ \t]+$/, "").replace(/^[ \t]+/, "");

  // a kept piece can hold another one (a link inside a code span)
  for (let i = 0; i < 3 && s.includes("\u0001"); i++) {
    s = s.replace(/\u0001(\d+)\u0002/g, (_m, n: string) => kept[Number(n)] ?? "");
  }
  return s;
}

/** One heading: no marks, no quotes; a dash before its second half becomes a colon (nothing in a report's title). */
export function cleanReportHeading(raw: string): string {
  const s = raw
    .replace(/\s+#+\s*$/, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/["“”„«»]/g, "")
    .trim();
  const parts = s.split(/\s+(?:[—―–]|-{1,3})\s+|\s*[—―]\s*/).filter(Boolean);
  if (parts.length < 2) return s.replace(/-{2,}/g, "").trim();
  return /\breport\s*$/i.test(s) ? parts.join(" ") : `${parts[0].replace(/:$/, "")}: ${parts.slice(1).join(", ")}`;
}

export function cleanReportMarkdown(md: string): string {
  if (!md || !md.trim()) return md ?? "";
  const out: string[] = [];
  for (const raw of md.replace(/\r\n?/g, "\n").replace(/[\u200b\ufeff]/g, "").replace(/\u00a0/g, " ").split("\n")) {
    if (/^\s*(?:```|~~~)/.test(raw)) continue;
    if (isTableLine(raw)) {
      out.push(
        isTableRule(raw)
          ? raw
          : `| ${raw
              .trim()
              .replace(/^\|/, "")
              .replace(/\|$/, "")
              .split("|")
              .map((c) => inline(c.trim()) || "-")
              .join(" | ")} |`,
      );
      continue;
    }
    if (isDivider(raw)) {
      out.push("");
      continue;
    }
    const line = raw.replace(/^(\s*)(?:>\s?)+/, "$1");
    const h = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      out.push(`${"#".repeat(Math.min(3, h[1].length))} ${cleanReportHeading(h[2])}`);
      continue;
    }
    const b = /^(\s*)(?:[+•▪◦‣·●○■□–—]|\*(?!\*)|-)\s+(.*)$/.exec(line);
    if (b) {
      const item = inline(b[2].replace(/^(?:[+•▪◦‣·●○■□–—-]\s+)+/, ""));
      if (item) out.push(`${b[1]}- ${item}`);
      continue;
    }
    const n = /^(\s*)(\d+)[.)]\s+(.*)$/.exec(line);
    if (n) {
      out.push(`${n[1]}${n[2]}. ${inline(n[3])}`);
      continue;
    }
    const indent = /^\s*/.exec(line)?.[0] ?? "";
    out.push(line.trim() ? indent + inline(line.slice(indent.length)) : "");
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n");
}
