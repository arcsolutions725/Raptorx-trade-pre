import {
  extractPredictFunTimeseriesSeries,
  getPredictFunTimeseriesRange,
  type PredictFunChartTimeframeKey,
  type PredictFunTimeseriesPoint,
  type PredictFunTimeseriesResolution,
} from "@/lib/predictfun/parsePriceChart";

const FALLBACK_RESOLUTIONS: PredictFunTimeseriesResolution[] = ["1h", "5m", "1m"];

function usablePointCount(series: PredictFunTimeseriesPoint[]): number {
  const seen = new Set<number>();
  for (const point of series) {
    const rawX = Number(point?.x);
    const y = Number(point?.y);
    if (!Number.isFinite(rawX) || !Number.isFinite(y) || rawX <= 0) continue;
    const x = rawX > 1e12 ? Math.floor(rawX / 1000) : Math.floor(rawX);
    if (x > 0) seen.add(x);
  }
  return seen.size;
}

async function fetchSeries(
  marketId: string,
  resolution: PredictFunTimeseriesResolution,
  fromSec: number,
  toSec: number,
  limit: number,
): Promise<PredictFunTimeseriesPoint[]> {
  const params = new URLSearchParams({
    id: marketId,
    metric: "chance",
    resolution,
    from: String(fromSec),
    to: String(toSec),
    limit: String(limit),
  });
  const res = await fetch(`/api/predictfun/timeseries?${params}`, { cache: "no-store" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || "Timeseries fetch failed");
  }
  const json = await res.json();
  return extractPredictFunTimeseriesSeries(json);
}

/**
 * Predict.fun `1d` / `1w` / `1M` buckets sometimes return a single point, which draws a flat chart.
 * When that happens, retry with a finer bucket so ALL and 1M still show the odds path.
 */
export async function fetchPredictFunTimeseriesSeries(
  marketId: string,
  timeframe: PredictFunChartTimeframeKey,
): Promise<PredictFunTimeseriesPoint[]> {
  const { resolution, fromSec, toSec, limit } = getPredictFunTimeseriesRange(timeframe);
  let series = await fetchSeries(marketId, resolution, fromSec, toSec, limit);
  if (usablePointCount(series) >= 2) return series;

  for (const next of FALLBACK_RESOLUTIONS) {
    if (next === resolution) continue;
    try {
      const finer = await fetchSeries(marketId, next, fromSec, toSec, Math.max(limit, 500));
      if (usablePointCount(finer) > usablePointCount(series)) series = finer;
      if (usablePointCount(series) >= 2) return series;
    } catch {
      // Keep the best series we already have if a finer bucket fails.
    }
  }
  return series;
}
