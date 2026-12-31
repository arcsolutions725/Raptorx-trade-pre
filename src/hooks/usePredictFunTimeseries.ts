"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchPredictFunTimeseriesSeries } from "@/lib/predictfun/fetchTimeseries";
import {
  getPredictFunTimeseriesRange,
  type PredictFunChartTimeframeKey,
  type PredictFunTimeseriesPoint,
} from "@/lib/predictfun/parsePriceChart";

export function usePredictFunTimeseries(
  marketId: string | null,
  timeframe: PredictFunChartTimeframeKey,
  enabled = true
) {
  const { resolution } = getPredictFunTimeseriesRange(timeframe);

  const query = useQuery({
    queryKey: ["predictfun-timeseries", marketId, timeframe, resolution],
    enabled: enabled && !!marketId,
    queryFn: (): Promise<PredictFunTimeseriesPoint[]> => fetchPredictFunTimeseriesSeries(marketId!, timeframe),
    staleTime: 30_000,
  });

  return {
    series: query.data ?? [],
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    isError: query.isError,
    error: query.error as Error | null,
  };
}
