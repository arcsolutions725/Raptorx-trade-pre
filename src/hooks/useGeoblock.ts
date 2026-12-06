import { useState, useEffect, useCallback } from "react";
import { GEOBLOCK_API_URL } from "@/constants/api";

export type GeoblockStatus = {
  blocked: boolean;
  ip: string;
  country: string;
  region: string;
};

/** OFAC: no new orders and no closing either (docs.polymarket.com/api-reference/geoblock, "Block completely"). */
const FULLY_BLOCKED = new Set(["IR", "SY", "CU", "KP", "UA-43", "UA-14", "UA-09"]);

/**
 * Polymarket's geoblock answer in two levels. `blocked` covers both groups: the OFAC ones are blocked completely,
 * every other blocked place is close-only ("users can close existing positions but cannot open new ones": US, GB,
 * SG, FR, DE and more), so selling and redeeming stay allowed there.
 */
export function classifyGeoblock(status: GeoblockStatus | null): { fullyBlocked: boolean; closeOnly: boolean } {
  if (!status?.blocked) return { fullyBlocked: false, closeOnly: false };
  const country = String(status.country ?? "").toUpperCase();
  const region = String(status.region ?? "").toUpperCase();
  const fully = FULLY_BLOCKED.has(country) || FULLY_BLOCKED.has(`${country}-${region}`) || FULLY_BLOCKED.has(region);
  return { fullyBlocked: fully, closeOnly: !fully };
}

type UseGeoblockReturn = {
  /** No new positions (buys) here: blocked completely or close-only. */
  isBlocked: boolean;
  /** Nothing at all, not even selling (OFAC). */
  isFullyBlocked: boolean;
  /** Selling and redeeming allowed, buying not. */
  isCloseOnly: boolean;
  isLoading: boolean;
  error: Error | null;
  geoblockStatus: GeoblockStatus | null;
  recheckGeoblock: () => Promise<void>;
};

// This hook checks if the user is geoblocked from using Polymarket
// Integrators should use this to enforce the same geoblocking rules as Polymarket.com

export default function useGeoblock(): UseGeoblockReturn {
  const [isBlocked, setIsBlocked] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [geoblockStatus, setGeoblockStatus] = useState<GeoblockStatus | null>(
    null
  );

  const checkGeoblock = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      const response = await fetch(GEOBLOCK_API_URL, {
        method: "GET",
        headers: {
          Accept: "application/json",
        },
      });

      if (!response.ok) {
        throw new Error(`Geoblock API error: ${response.status}`);
      }

      const data: GeoblockStatus = await response.json();

      setGeoblockStatus(data);
      setIsBlocked(data.blocked);
    } catch (err) {
      const error =
        err instanceof Error ? err : new Error("Failed to check geoblock");
      setError(error);
      console.error("Geoblock check failed:", error);

      // On error, default to not blocked to avoid false positives
      // In production, you may want to block by default for safety
      setIsBlocked(false);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Check geoblock on mount
  useEffect(() => {
    checkGeoblock();
  }, [checkGeoblock]);

  const { fullyBlocked, closeOnly } = classifyGeoblock(isBlocked ? geoblockStatus : null);
  return {
    isBlocked,
    isFullyBlocked: fullyBlocked,
    isCloseOnly: closeOnly,
    isLoading,
    error,
    geoblockStatus,
    recheckGeoblock: checkGeoblock,
  };
}
