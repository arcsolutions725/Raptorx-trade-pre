"use client";

import { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { useMarketDetails } from "@/hooks/useMarketDetails";
import TradingHeader from "../PolymarketTradingInterface/components/Header/TradingHeader";
import {
  FeedTabs,
  MarketPageLoading,
  MarketPageMessage,
  RangeSeg,
  TicketGutter,
} from "../shared/marketUi";
import "@/styles/pages/market-venues-a.css";

/** Limitless market-details API returns these in addition to base MarketDetails */
type LimitlessMarketDetails = {
  symbol_image_url?: string | null;
  image?: string | null;
  icon?: string | null;
  yesPrice?: number | string;
  noPrice?: number | string;
  prices?: (number | string)[];
  description?: string;
  liquidity?: number;
  markets?: unknown[];
  /** Set by /api/limitless/market-details from API venue + tokens.yes/no */
  venue?: LimitlessVenue | null;
  positionIds?: string[] | null;
  /** Category id for chart interval options (Crypto/Finance: 1H, ALL; Other: 1H, 6H, 1D, 1W, 1M, ALL) */
  categoryId?: string | null;
  [key: string]: unknown;
};

/** Crypto and Finance category IDs (from navigation) – chart only supports 1H, ALL */
const LIMITLESS_CRYPTO_CATEGORY_ID = "5e76699e-8763-4c91-85de-3efeb064efec";
const LIMITLESS_FINANCE_CATEGORY_ID = "4962ba38-2482-4e33-beff-2d3eb49f15bb";

const CHART_INTERVALS_CRYPTO_FINANCE = ["1H", "ALL"];
const CHART_INTERVALS_OTHER = ["1H", "6H", "1D", "1W", "1M", "ALL"];
import LimitlessOrderBook from "./components/OrderBook/OrderBook";
import LimitlessPriceChart from "./components/Chart/PriceChart";
import BuySellWidget from "./components/BuySellWidget/BuySellWidget";
import BuySellModal from "./components/BuySellModal/BuySellModal";
import TopHolders from "./components/TopHolders/TopHolders";
import { useWallet } from "@/contexts/WalletContext";
import { useBaseBalance } from "@/hooks/useBaseBalance";
import { useLimitlessHistoricalPrice } from "@/hooks/useLimitlessHistoricalPrice";
import { useLimitlessOrderBook } from "@/hooks/useLimitlessOrderBook";
import { useLimitlessPortfolioPositions } from "@/hooks/useLimitlessPortfolio";
import type { LimitlessVenue } from "@/lib/limitless/order";
import { sharesInMarket } from "@/lib/limitless/positions";
import { useGenerateMarketReport } from "@/hooks/useGenerateMarketReport";

import { useReportGenStatus } from "@/lib/storage/reportGenStore";
import { usePrivy } from "@privy-io/react-auth";
import { PaywallModal } from "@/components/ui/modal/PaywallModal";
import { useRexMarketsGenerateReportOptional } from "@/app/rexmarkets/_components/RexMarketsGenerateReportContext";

type TabId = "holders";

/** One market option for BuySellWidget / OrderBook (event can have multiple) */
type LimitlessMarketOption = {
  slug: string;
  title: string;
  yesPrice: number;
  noPrice: number;
  /** exchange, NegRisk adapter, and on new venues the fee module (all from the market's own venue) */
  venue: LimitlessVenue | null;
  positionIds: string[] | null;
  /** metadata.fee */
  feeEnabled: boolean;
};

type RawVenue = { exchange?: string; adapter?: string | null; feeModule?: string | null; feeModuleType?: string | null };
/** A market's venue as the order code needs it (feeModule / feeModuleType only on new trading venues). */
function toVenue(v: RawVenue | null | undefined): LimitlessVenue | null {
  if (!v?.exchange) return null;
  return {
    exchange: v.exchange,
    ...(v.adapter ? { adapter: v.adapter } : {}),
    ...(v.feeModule ? { feeModule: v.feeModule } : {}),
    ...(v.feeModuleType ? { feeModuleType: v.feeModuleType } : {}),
  };
}

type LimitlessTradingInterfaceProps = {
  eventTicker?: string | null;
  marketTitle?: string | null;
  totalVolume?: number;
  eventId?: string | null;
  onBack?: () => void;
  onReportGenerated?: (report: any) => void;
  userId?: string | null;
  sessionSavedReportId?: string | null;
  /** Claw AI 5.0 button in the market head: opens / closes the Rex Pilot sidebar */
  onPilotToggle?: () => void;
  pilotOpen?: boolean;
  /** id of the Rex Pilot sidebar element (aria-controls) */
  pilotControlsId?: string;
};

export default function LimitlessTradingInterface({
  eventTicker,
  marketTitle,
  totalVolume,
  eventId,
  onBack,
  onReportGenerated,
  userId,
  sessionSavedReportId,
  onPilotToggle,
  pilotOpen,
  pilotControlsId,
}: LimitlessTradingInterfaceProps) {
  const { marketDetails, isLoading: isLoadingDetails } = useMarketDetails(
    eventTicker || null,
    eventId || null,
    eventTicker || null // Use ticker as slug for Limitless
  );

  // Generate report functionality
  const { generateFromMarket } = useGenerateMarketReport({
    onReportGenerated: (r) => {
      onReportGenerated?.(r);
    },
    userId: userId || undefined,
  });

  const { eoaAddress } = useWallet();
  const {
    usdcBalance: baseUsdcBalance,
    usdcBalanceFormatted: baseUsdcFormatted,
    ethBalanceFormatted: baseEthFormatted,
  } = useBaseBalance(eoaAddress);

  const { authenticated, ready, login } = usePrivy();
  const { isGenerating, startedAt } = useReportGenStatus(
    eventTicker || undefined,
  );
  const [hasGenerated, setHasGenerated] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [showPaywall, setShowPaywall] = useState(false);

  useEffect(() => {
    if (!sessionSavedReportId) setHasGenerated(false);
  }, [sessionSavedReportId]);

  // Initialize countdown when generation starts
  useEffect(() => {
    if (isGenerating && countdown === null) {
      if (startedAt) {
        const elapsed = Math.floor((Date.now() - startedAt) / 1000);
        const remaining = 100 - (elapsed % 100);
        setCountdown(Math.max(1, remaining));
      } else {
        setCountdown(100);
      }
    } else if (!isGenerating && countdown !== null) {
      setCountdown(null);
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
      setHasGenerated(true);
    }
  }, [isGenerating, startedAt, countdown]);

  // Countdown timer interval
  useEffect(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }

    if (countdown !== null && countdown > 0 && isGenerating && eventTicker) {
      intervalRef.current = setInterval(() => {
        setCountdown((prev) => {
          if (prev === null) return null;
          if (prev <= 1) return 100;
          return prev - 1;
        });
      }, 1000);
      return () => {
        if (intervalRef.current) {
          clearInterval(intervalRef.current);
          intervalRef.current = null;
        }
      };
    }
  }, [countdown, isGenerating, eventTicker]);

  // Build market object for generation
  const marketForGeneration = useMemo(() => {
    if (!marketDetails || !eventTicker || !marketTitle) return null;
    const d = marketDetails as LimitlessMarketDetails;
    return {
      ticker: eventTicker,
      title: marketTitle,
      rawEventData: marketDetails,
      image: d.symbol_image_url || d.image,
      icon: d.symbol_image_url || d.icon,
    };
  }, [marketDetails, eventTicker, marketTitle]);

  const handleGenerateClick = useCallback(async () => {
    if (!authenticated) {
      await login();
      return;
    }

    if (!marketForGeneration || !ready) return;

    try {
      await generateFromMarket(marketForGeneration as any);
      setHasGenerated(true);
    } catch (err: any) {
      if (err?.status === 402) {
        setShowPaywall(true);
      }
      setCountdown(null);
      setHasGenerated(false);
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    }
  }, [authenticated, login, marketForGeneration, ready, generateFromMarket]);

  const generateReportSidebar = useRexMarketsGenerateReportOptional();
  useEffect(() => {
    if (!generateReportSidebar) return;
    generateReportSidebar.registerGenerateHandler(() => handleGenerateClick());
    return () => generateReportSidebar.registerGenerateHandler(null);
  }, [generateReportSidebar, handleGenerateClick]);

  // Yes/No prices in 0-1 form (API may return cents 0-100, 0-1, or "—" for group events)
  const yesPrice = useMemo(() => {
    const d = marketDetails as LimitlessMarketDetails | null;
    const p = d?.yesPrice ?? d?.prices?.[0];
    if (typeof p === "number" && Number.isFinite(p)) return p > 1 ? p / 100 : p;
    if (typeof p === "string" && p !== "" && p !== "—") {
      const n = parseFloat(p);
      if (Number.isFinite(n)) return n > 1 ? n / 100 : n;
    }
    return 0.5;
  }, [marketDetails]);
  const noPrice = useMemo(() => {
    const d = marketDetails as LimitlessMarketDetails | null;
    const p = d?.noPrice ?? d?.prices?.[1];
    if (typeof p === "number" && Number.isFinite(p)) return p > 1 ? p / 100 : p;
    if (typeof p === "string" && p !== "" && p !== "—") {
      const n = parseFloat(p);
      if (Number.isFinite(n)) return n > 1 ? n / 100 : n;
    }
    return 0.5;
  }, [marketDetails]);
  const [selectedOrderBookOutcome, setSelectedOrderBookOutcome] = useState<"Yes" | "No">("Yes");
  const [mobileOrderBookDepthExpanded, setMobileOrderBookDepthExpanded] =
    useState(true);
  const [selectedChartInterval, setSelectedChartInterval] = useState("1W");
  const [selectedMarketIndex, setSelectedMarketIndex] = useState(0);
  const [isBuySellModalOpen, setIsBuySellModalOpen] = useState(false);
  const [modalInitialOutcome, setModalInitialOutcome] = useState<"Yes" | "No">("Yes");

  // Live orderbook-derived prices (follow Limitless: best ask = buy YES price, 1 - best bid ≈ buy NO price;
  // selling: best bid = sell YES price, 1 - best ask = sell NO price). The selected market's own book: a group's
  // slug has none, each of its markets does (same slug rule as marketsForTrading below).
  const selectedMarketSlug = useMemo(() => {
    if (!marketDetails) return eventTicker ?? null;
    const d = marketDetails as LimitlessMarketDetails;
    const subs = (d.rawEventData as { markets?: { slug?: string; title?: string }[] } | undefined)?.markets;
    if (Array.isArray(subs) && subs.length > 0) {
      const m = subs[Math.max(0, Math.min(selectedMarketIndex, subs.length - 1))];
      return (m?.slug ?? String(m?.title ?? "")) || null;
    }
    return ((d.slug as string | undefined) ?? eventTicker ?? null) as string | null;
  }, [marketDetails, eventTicker, selectedMarketIndex]);
  const { data: orderBookData } = useLimitlessOrderBook(selectedMarketSlug);
  const { yesFromOrderBook, noFromOrderBook, yesSellFromOrderBook, noSellFromOrderBook } = useMemo(() => {
    if (!orderBookData || !orderBookData.asks?.length || !orderBookData.bids?.length) {
      return { yesFromOrderBook: undefined, noFromOrderBook: undefined, yesSellFromOrderBook: undefined, noSellFromOrderBook: undefined };
    }
    const bestAsk = [...orderBookData.asks].sort((a, b) => a.price - b.price)[0]?.price ?? 0;
    const bestBid = [...orderBookData.bids].sort((a, b) => b.price - a.price)[0]?.price ?? 0;
    const clamp = (p: number) => (Number.isFinite(p) ? Math.max(0, Math.min(1, p)) : undefined);
    return {
      yesFromOrderBook: bestAsk ? clamp(bestAsk) : undefined,
      noFromOrderBook: bestBid ? clamp(1 - bestBid) : undefined,
      yesSellFromOrderBook: bestBid ? clamp(bestBid) : undefined,
      noSellFromOrderBook: bestAsk ? clamp(1 - bestAsk) : undefined,
    };
  }, [orderBookData]);

  const handleOrderBookBuyClick = useCallback((outcome: "Yes" | "No") => {
    setSelectedOrderBookOutcome(outcome);
    setModalInitialOutcome(outcome);
    setIsBuySellModalOpen(true);
  }, []);

  const { data: historicalData, isLoading: isLoadingChart } = useLimitlessHistoricalPrice({
    slug: eventTicker || null,
    interval: selectedChartInterval,
  });
  const chartHistory = historicalData?.history ?? [];
  const historyByMarket = historicalData?.markets ?? [];

  // Build multi-market chart: top markets by best (top 3) latest price, merge history (Polymarket/Kalshi style)
  const { chartData: limitlessChartData, marketKeys: limitlessMarketKeys } = useMemo(() => {
    const rawData = marketDetails as LimitlessMarketDetails | null;
    const eventMarkets = (rawData?.rawEventData as { markets?: { id?: number; title?: string; slug?: string; prices?: number[] }[] } | undefined)?.markets ?? [];
    if (eventMarkets.length === 0 || historyByMarket.length === 0) {
      return { chartData: [], marketKeys: [] };
    }

    const MARKET_COLORS = ["#8B5CF6", "#00ff88", "#00a8ff", "#ff6b6b", "#ffc000", "#9b59b6", "#1abc9c", "#e74c3c"];

    const byTitle = new Map<string, { title: string; slug?: string; history: { ts: number; price: number }[] }>();
    for (const m of historyByMarket) {
      const t = (m.title ?? "").trim();
      if (t) byTitle.set(t, { title: m.title, slug: m.slug, history: m.history ?? [] });
    }
    const bySlug = new Map<string, typeof historyByMarket[0]>();
    for (const m of historyByMarket) {
      if (m.slug) bySlug.set(m.slug, m);
    }

    type MarketWithLatest = {
      title: string;
      slug?: string;
      latestPrice: number;
      history: { ts: number; price: number }[];
    };
    const withLatest: MarketWithLatest[] = eventMarkets.map((m) => {
      const title = (m.title ?? "").trim();
      const slug = m.slug;
      const fromApi = byTitle.get(title) ?? (slug ? bySlug.get(slug) : null);
      const history = fromApi?.history ?? [];
      const currentYes = Array.isArray(m.prices) && typeof m.prices[0] === "number" ? m.prices[0] : 0.5;
      const latestPrice = history.length > 0
        ? (typeof history[history.length - 1].price === "number" ? history[history.length - 1].price : currentYes)
        : currentYes;
      const pct = latestPrice <= 1 ? latestPrice * 100 : latestPrice;
      return { title, slug, latestPrice: pct, history };
    });

    const topMarkets = [...withLatest]
      .sort((a, b) => b.latestPrice - a.latestPrice)
      .slice(0, 4);

    const allDataPoints = new Map<number, { time: number; timestamp: number; [key: string]: number | undefined }>();
    for (const market of topMarkets) {
      const marketKey = market.title.replace(/[^a-zA-Z0-9]/g, "_");
      for (const { ts, price } of market.history) {
        const timeMs = ts * 1000;
        const pricePct = typeof price === "number" ? (price <= 1 ? price * 100 : price) : 0;
        if (!allDataPoints.has(ts)) {
          allDataPoints.set(ts, { time: timeMs, timestamp: ts });
        }
        allDataPoints.get(ts)![marketKey] = pricePct;
      }
    }
    const chartData = Array.from(allDataPoints.values()).sort((a, b) => a.timestamp - b.timestamp);
    const marketKeys = topMarkets.map((m, idx) => ({
      key: m.title.replace(/[^a-zA-Z0-9]/g, "_"),
      title: m.title,
      color: MARKET_COLORS[idx % MARKET_COLORS.length],
    }));
    return { chartData, marketKeys };
  }, [marketDetails, historyByMarket]);

  // Build list of markets for BuySellWidget / OrderBook (one event can have multiple markets)
  const marketsForTrading = useMemo((): LimitlessMarketOption[] => {
    const d = marketDetails as LimitlessMarketDetails | null;
    if (!d) return [];
    const raw = d.rawEventData as {
      markets?: Array<{
        slug?: string;
        title?: string;
        prices?: number[];
        tokens?: { yes?: string; no?: string };
        venue?: RawVenue;
        metadata?: { fee?: boolean };
      }>;
      venue?: RawVenue;
      metadata?: { fee?: boolean };
    } | undefined;
    const eventVenue = toVenue(d.venue) ?? toVenue(raw?.venue);
    const eventFee = raw?.metadata?.fee === true;
    const eventPositionIds =
      Array.isArray(d.positionIds) && d.positionIds.length >= 2
        ? d.positionIds
        : null;
    const eventYes = (() => {
      const p = d.yesPrice ?? d.prices?.[0];
      if (typeof p === "number") return p > 1 ? p / 100 : p;
      if (typeof p === "string" && p !== "") return parseFloat(p) / 100;
      return 0.5;
    })();
    const eventNo = (() => {
      const p = d.noPrice ?? d.prices?.[1];
      if (typeof p === "number") return p > 1 ? p / 100 : p;
      if (typeof p === "string" && p !== "") return parseFloat(p) / 100;
      return 0.5;
    })();
    const subMarkets = raw?.markets ?? [];
    if (subMarkets.length > 0) {
      return subMarkets.map((m) => {
        const yes = Array.isArray(m.prices) && typeof m.prices[0] === "number" ? (m.prices[0] > 1 ? m.prices[0] / 100 : m.prices[0]) : 0.5;
        const no = Array.isArray(m.prices) && typeof m.prices[1] === "number" ? (m.prices[1] > 1 ? m.prices[1] / 100 : m.prices[1]) : 0.5;
        const venue = toVenue(m.venue) ?? eventVenue;
        const positionIds =
          m.tokens?.yes != null && m.tokens?.no != null
            ? [String(m.tokens.yes), String(m.tokens.no)]
            : eventPositionIds;
        return {
          slug: m.slug ?? String(m.title ?? ""),
          title: (m.title ?? "Market").trim(),
          yesPrice: yes,
          noPrice: no,
          venue,
          positionIds,
          feeEnabled: m.metadata?.fee === true || (m.metadata?.fee === undefined && eventFee),
        };
      });
    }
    return [
      {
        slug: String(d.slug ?? d.ticker ?? eventTicker ?? ""),
        title: String((typeof marketTitle === "string" ? marketTitle : d.title) ?? "Market"),
        yesPrice: eventYes,
        noPrice: eventNo,
        venue: eventVenue,
        positionIds: eventPositionIds,
        feeEnabled: eventFee,
      },
    ];
  }, [marketDetails, eventTicker, marketTitle]);

  const selectedMarket = useMemo((): LimitlessMarketOption | null => {
    if (marketsForTrading.length === 0) return null;
    const idx = Math.max(0, Math.min(selectedMarketIndex, marketsForTrading.length - 1));
    return marketsForTrading[idx] ?? marketsForTrading[0];
  }, [marketsForTrading, selectedMarketIndex]);

  const effectiveYesPrice = yesFromOrderBook ?? selectedMarket?.yesPrice ?? yesPrice;
  const effectiveNoPrice = noFromOrderBook ?? selectedMarket?.noPrice ?? noPrice;

  const { data: portfolioPositions = [] } = useLimitlessPortfolioPositions();
  const marketSlugForPositions = selectedMarket?.slug ?? eventTicker ?? "";
  // shares held come from the positions' tokensBalance (lib/limitless/positions), not their USDC cost
  const { availableYesShares, availableNoShares } = useMemo(() => {
    const { yes, no } = sharesInMarket(portfolioPositions, marketSlugForPositions);
    return { availableYesShares: yes, availableNoShares: no };
  }, [portfolioPositions, marketSlugForPositions]);

  const [bottomTab, setBottomTab] = useState<TabId>("holders");
  const tabs: { id: TabId; label: string }[] = [
    { id: "holders", label: "Top holders" },
  ];

  // Chart intervals: Crypto & Finance = 1H, ALL; Other = 1H, 6H, 1D, 1W, 1M, ALL
  const chartIntervals = useMemo(() => {
    const d = marketDetails as LimitlessMarketDetails | null;
    const categoryId = d?.categoryId?.trim();
    if (
      categoryId === LIMITLESS_CRYPTO_CATEGORY_ID ||
      categoryId === LIMITLESS_FINANCE_CATEGORY_ID
    ) {
      return CHART_INTERVALS_CRYPTO_FINANCE;
    }
    return CHART_INTERVALS_OTHER;
  }, [marketDetails]);

  // Keep selected interval in sync with available options
  useEffect(() => {
    if (chartIntervals.length > 0 && !chartIntervals.includes(selectedChartInterval)) {
      setSelectedChartInterval(chartIntervals[0]);
    }
  }, [chartIntervals, selectedChartInterval]);

  // Keep selected market index in bounds when markets list changes
  useEffect(() => {
    if (marketsForTrading.length > 0 && selectedMarketIndex >= marketsForTrading.length) {
      setSelectedMarketIndex(0);
    }
  }, [marketsForTrading.length, selectedMarketIndex]);

  // Loading and error states
  if (isLoadingDetails) {
    return (
      <div className="rx-mk">
        <MarketPageLoading />
      </div>
    );
  }

  if (!marketDetails || !eventTicker) {
    return (
      <div className="rx-mk">
        <MarketPageMessage title="No market data available" />
      </div>
    );
  }

  const details = marketDetails as LimitlessMarketDetails;
  // Prefer top-level venue/positionIds from API; fallback to rawEventData (tokens.yes/no)
  const rawEventData = details.rawEventData as
    | { venue?: RawVenue; positionIds?: string[]; tokens?: { yes?: string; no?: string } }
    | undefined;
  const venue = toVenue(details.venue) ?? toVenue(rawEventData?.venue);
  const positionIds =
    Array.isArray(details.positionIds) && details.positionIds.length >= 2
      ? details.positionIds
      : Array.isArray(rawEventData?.positionIds) && rawEventData.positionIds.length >= 2
        ? rawEventData.positionIds
        : rawEventData?.tokens?.yes != null && rawEventData?.tokens?.no != null
          ? [String(rawEventData.tokens.yes), String(rawEventData.tokens.no)]
          : null;

  const rawWithVolume = rawEventData as { volume?: number | string; volumeFormatted?: string } | undefined;
  const displayVolume = (() => {
    if (typeof rawWithVolume?.volumeFormatted === "string") {
      const v = parseFloat(rawWithVolume.volumeFormatted);
      if (Number.isFinite(v)) return v;
    }
    if (typeof totalVolume === "number" && Number.isFinite(totalVolume) && totalVolume >= 0) {
      return totalVolume;
    }
    if (typeof rawWithVolume?.volume === "number" && Number.isFinite(rawWithVolume.volume)) {
      return rawWithVolume.volume;
    }
    if (typeof rawWithVolume?.volume === "string") {
      const v = parseFloat(rawWithVolume.volume);
      if (Number.isFinite(v)) return v;
    }
    return 0;
  })();

  const symbolImageUrl =
    typeof details.symbol_image_url === "string"
      ? details.symbol_image_url
      : typeof details.image === "string"
        ? details.image
        : undefined;
  // Breadcrumb category: the venue's first category (e.g. "Sports", "Crypto")
  const rawCategories = (rawEventData as { categories?: unknown } | undefined)?.categories;
  const category =
    Array.isArray(rawCategories) && typeof rawCategories[0] === "string" && rawCategories[0].trim()
      ? rawCategories[0].trim()
      : null;
  const ticketMarketTitle =
    selectedMarket?.title ?? (typeof marketTitle === "string" ? marketTitle : undefined);

  return (
    <div className="rx-mk">
      <div className="mk-frame">
        <TradingHeader
          marketTitle={typeof marketTitle === "string" ? marketTitle : null}
          symbolImageUrl={symbolImageUrl}
          currentYesPrice={Number.isFinite(effectiveYesPrice) ? effectiveYesPrice : 0.5}
          totalVolume={displayVolume}
          volumePrefix="$"
          category={category}
          venue="limitless"
          onBack={onBack}
          onGenerateClick={handleGenerateClick}
          isGenerating={isGenerating}
          countdown={countdown}
          hasGenerated={hasGenerated}
          ready={ready}
          canGenerate={!!marketForGeneration}
          onPilotToggle={onPilotToggle}
          pilotOpen={pilotOpen}
          pilotControlsId={pilotControlsId}
        />

        {/* Everything under the market head scrolls */}
        <div className="mk-scroll">
          {/* Chart + trade ticket: side by side on wide screens (filling the view), stacked on narrow ones */}
          <div className="mk-main">
            <section className="mk-chart" aria-label="Odds over time">
              <div className="mk-chart__head">
                <span className="rx-eyebrow">Odds over time</span>
                <RangeSeg
                  ranges={chartIntervals}
                  value={selectedChartInterval}
                  onChange={setSelectedChartInterval}
                />
              </div>
              {isLoadingChart ? (
                <div className="mk-chart__plot mk-chart__empty" role="status">
                  Loading chart...
                </div>
              ) : limitlessChartData.length > 0 && limitlessMarketKeys.length > 0 ? (
                <LimitlessPriceChart
                  chartData={limitlessChartData}
                  marketKeys={limitlessMarketKeys}
                  variant="market"
                />
              ) : (
                <LimitlessPriceChart history={chartHistory} lineName="Yes" variant="market" />
              )}
            </section>

            {/* line between chart and ticket: drag (or arrow keys) to resize the ticket */}
            <TicketGutter />

            <section className="mk-side" aria-label="Trade">
              <BuySellWidget
                currentYesPrice={effectiveYesPrice}
                currentNoPrice={effectiveNoPrice}
                sellYesPrice={yesSellFromOrderBook}
                sellNoPrice={noSellFromOrderBook}
                feeEnabled={selectedMarket?.feeEnabled ?? false}
                availableYesShares={availableYesShares}
                availableNoShares={availableNoShares}
                symbolImageUrl={symbolImageUrl}
                marketTitle={ticketMarketTitle}
                marketSlug={selectedMarket?.slug ?? eventTicker}
                venue={selectedMarket?.venue ?? venue}
                positionIds={selectedMarket?.positionIds ?? positionIds}
                marketsForTrading={marketsForTrading}
                selectedMarketIndex={selectedMarketIndex}
                onMarketIndexChange={setSelectedMarketIndex}
                usdcBalance={baseUsdcBalance}
                usdcBalanceFormatted={baseUsdcFormatted}
                nativeBalanceFormatted={baseEthFormatted}
                nativeLabel="Base"
              />
            </section>
          </div>

          {/* Phones and tablets: order book under the ticket */}
          <section className="mk-book mk-book--stack" aria-label="Order book">
            <div className="mk-sec-head">
              <span className="rx-eyebrow">Order book</span>
            </div>
            <div
              className={
                mobileOrderBookDepthExpanded ? "mk-book__fill is-open" : "mk-book__fill"
              }
            >
              <LimitlessOrderBook
                marketSlug={selectedMarket?.slug ?? eventTicker}
                yesPrice={effectiveYesPrice}
                noPrice={effectiveNoPrice}
                onBuyClick={handleOrderBookBuyClick}
                selectedOutcome={selectedOrderBookOutcome}
                onDepthExpandedChange={setMobileOrderBookDepthExpanded}
              />
            </div>
          </section>

          {/* Top holders, and the order book beside them on desktop (Comments/Activity removed for Limitless) */}
          <div className="mk-lower">
            <section className="mk-feed" aria-label="Top holders">
              <FeedTabs
                tabs={tabs.map(({ id, label }) => ({ key: id, label }))}
                active={bottomTab}
                onChange={setBottomTab}
              />
              <div className="mk-feed__body" role="tabpanel">
                <TopHolders marketSlug={selectedMarket?.slug ?? eventTicker} />
              </div>
            </section>

            <section className="mk-book mk-book--side" aria-label="Order book">
              <div className="mk-sec-head">
                <span className="rx-eyebrow">Order book</span>
              </div>
              <LimitlessOrderBook
                marketSlug={selectedMarket?.slug ?? eventTicker}
                yesPrice={effectiveYesPrice}
                noPrice={effectiveNoPrice}
                onBuyClick={setSelectedOrderBookOutcome}
                selectedOutcome={selectedOrderBookOutcome}
                showDepthToggle={false}
              />
            </section>
          </div>
        </div>
      </div>

      {/* Buy/Sell sheet - phones only (opened from the order book) */}
      <BuySellModal
        isOpen={isBuySellModalOpen}
        onClose={() => setIsBuySellModalOpen(false)}
        currentYesPrice={effectiveYesPrice}
        currentNoPrice={effectiveNoPrice}
        sellYesPrice={yesSellFromOrderBook}
        sellNoPrice={noSellFromOrderBook}
        feeEnabled={selectedMarket?.feeEnabled ?? false}
        availableYesShares={availableYesShares}
        availableNoShares={availableNoShares}
        onBuyClick={() => setIsBuySellModalOpen(false)}
        onSellClick={() => setIsBuySellModalOpen(false)}
        symbolImageUrl={symbolImageUrl}
        marketTitle={ticketMarketTitle}
        marketSlug={selectedMarket?.slug ?? eventTicker}
        venue={selectedMarket?.venue ?? venue}
        positionIds={selectedMarket?.positionIds ?? positionIds}
        usdcBalance={baseUsdcBalance}
        usdcBalanceFormatted={baseUsdcFormatted}
        nativeBalanceFormatted={baseEthFormatted}
        nativeLabel="Base"
        initialOutcome={modalInitialOutcome}
      />
      <PaywallModal
        open={showPaywall}
        onClose={() => setShowPaywall(false)}
        context="rexmarkets"
        paymentMetadata={userId ? { userId } : undefined}
      />
    </div>
  );
}
