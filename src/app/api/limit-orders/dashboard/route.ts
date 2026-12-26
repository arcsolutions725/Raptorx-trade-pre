/**
 * GET (cron): HTML monitoring dashboard for limit orders.
 * Needs Authorization: Bearer <CRON_SECRET>.
 */
import { handle } from "@/lib/http/apiError";
import { requireCron } from "@/lib/http/cron";
import { limitOrderMetrics } from "@/lib/limitOrders/metrics";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return handle(async () => {
    requireCron(request);
    const metrics = await limitOrderMetrics();
    const rows = Object.entries(metrics.byStatus)
      .map(([status, count]) => `<tr><td>${status}</td><td>${count}</td></tr>`)
      .join("");
    const reasons = Object.entries(metrics.coverage?.reasons ?? {})
      .map(([reason, count]) => `<tr><td>${escapeHtml(reason)}</td><td>${count}</td></tr>`)
      .join("");
    const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Limit order monitoring</title>
<style>
body{font-family:sans-serif;background:#1d1c1b;color:#f5f3f0;padding:24px}
table{border-collapse:collapse;margin:12px 0 24px}
td,th{border:1px solid #3a3836;padding:6px 10px;text-align:left}
</style></head><body>
<h1>Limit order monitoring</h1>
<p>Enabled ${metrics.enabled}. Shadow ${metrics.shadow}. Paused ${metrics.paused}.</p>
<p>Open ${metrics.open}. Filled ${metrics.filled}. Failed ${metrics.failed}. Reverts ${metrics.reverts}. Reconciliation gaps ${metrics.reconciliationGaps}.</p>
<p>Stale inputs ${metrics.staleInputs}. Fill gas ${metrics.fillGasWei} wei. Average submit-to-fill ${metrics.triggerToSubmitMs ?? "—"} ms.</p>
<h2>Status</h2>
<table><thead><tr><th>Status</th><th>Count</th></tr></thead><tbody>${rows}</tbody></table>
<h2>Coverage</h2>
<p>Checked ${metrics.coverage?.checked ?? 0}. Price ${metrics.coverage?.priceOrders ?? 0}. Cap ${metrics.coverage?.capOrders ?? 0}. Neither ${metrics.coverage?.neither ?? 0}.</p>
<table><thead><tr><th>Reason</th><th>Count</th></tr></thead><tbody>${reasons}</tbody></table>
</body></html>`;
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
  });
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
}
