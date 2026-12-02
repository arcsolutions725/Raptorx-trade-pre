/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import { useState, useCallback, useEffect, useId, useRef, type Ref } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { Search, X } from "lucide-react";
import type { TrendingToken } from "@/hooks/useTrendingTokens";
import { hrefForScreenerToken } from "@/lib/rexscreenerRoutes";
import {
  TokenRowBody,
  searchTokens,
  tokenKey,
  tokenQueryOf,
  tokenSearchKey,
} from "@/components/ui/layout/tokenSearch";
import "@/styles/pages/universal-search.css";

/** Token preview (owner, 2026-12-02: "show the token preview when the ticker or contract address is pasted",
 * as the header search does): up to this many tokens, after this pause in typing. */
const PREVIEW_MAX = 5;
const PREVIEW_DEBOUNCE_MS = 250;

interface TokenSearchBarProps {
  onSearch: (query: string, type: "ticker" | "address") => void;
  onClear: () => void;
  className?: string;
  /**
   * `search` (default): Enter runs the screener search (`onSearch`).
   * `filter`: the text filters a list in place as you type (Golden / Pump Reports view). Enter does
   * not search and the ↵ key is hidden; the clear button shows whenever there is text.
   */
  mode?: "search" | "filter";
  /** Every edit of the text (typing, clear, Escape). */
  onValueChange?: (value: string) => void;
  /** Text to start with (e.g. a filter that outlived a remount). Remount (`key`) to reset. */
  defaultValue?: string;
  placeholder?: string;
  /** Screen-reader label for the input. */
  label?: string;
  inputRef?: Ref<HTMLInputElement>;
  /**
   * Search mode: a token picked in the preview (opens it like a click on its row). Without it the
   * preview links to the token's page.
   */
  onPreviewPick?: (token: TrendingToken) => void;
}

export function TokenSearchBar({
  onSearch,
  onClear,
  className = "",
  mode = "search",
  onValueChange,
  defaultValue = "",
  placeholder = "Filter by name, ticker or CA",
  label = "Search tokens by name, ticker or contract address",
  inputRef,
  onPreviewPick,
}: TokenSearchBarProps) {
  const [searchInput, setSearchInput] = useState(defaultValue);
  const [hasActiveSearch, setHasActiveSearch] = useState(false);
  const inputId = useId();
  const filterMode = mode === "filter";

  /* ---------- token preview (search mode): the header search's token results, under the box ---------- */
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [debounced, setDebounced] = useState(searchInput.trim());
  const [active, setActive] = useState(-1);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const typed = searchInput.trim();
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(typed), PREVIEW_DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [typed]);
  const planNow = filterMode ? null : tokenQueryOf(typed);
  const plan = filterMode ? null : tokenQueryOf(debounced);
  const showPreview = previewOpen && !!planNow;
  const preview = useQuery({
    queryKey: tokenSearchKey(plan?.type ?? null, plan?.query ?? ""),
    queryFn: ({ signal }) => searchTokens(plan!.type, plan!.query, signal),
    enabled: showPreview && !!plan,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    retry: false,
  });
  const settled = typed === debounced;
  const loading = !settled || preview.status === "pending";
  const rows = !loading && preview.status === "success" ? preview.data.slice(0, PREVIEW_MAX) : [];
  const listId = `${inputId}-preview`;
  const optionId = (i: number) => `${inputId}-preview-${i}`;
  useEffect(() => setActive(-1), [debounced]);

  // under the box, in the page's own coordinates (fixed: no list or toolbar can clip it)
  useEffect(() => {
    if (!showPreview) return;
    let raf = 0;
    const place = () => {
      raf = 0;
      const r = formRef.current?.getBoundingClientRect();
      if (!r) return;
      const vw = document.documentElement.clientWidth;
      const width = Math.min(Math.max(r.width, 360), vw - 24);
      const left = Math.min(Math.max(12, r.left), vw - 12 - width);
      setPos((p) => (p && p.top === r.bottom + 6 && p.left === left && p.width === width ? p : { top: r.bottom + 6, left, width }));
    };
    const later = () => {
      if (!raf) raf = window.requestAnimationFrame(place);
    };
    place();
    window.addEventListener("resize", later);
    window.addEventListener("scroll", later, true);
    return () => {
      window.removeEventListener("resize", later);
      window.removeEventListener("scroll", later, true);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [showPreview]);

  // a press anywhere else closes it
  useEffect(() => {
    if (!showPreview) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (formRef.current?.contains(t) || panelRef.current?.contains(t)) return;
      setPreviewOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [showPreview]);

  const pickToken = (t: TrendingToken) => {
    setPreviewOpen(false);
    setSearchInput("");
    setHasActiveSearch(false);
    onValueChange?.("");
    if (onPreviewPick) onPreviewPick(t);
    else router.push(hrefForScreenerToken("base", t.tokenAddress));
  };

  const validateInput = (
    input: string
  ): {
    isValid: boolean;
    type: "ticker" | "address" | null;
    error?: string;
  } => {
    const trimmed = input.trim();

    if (!trimmed) {
      return {
        isValid: false,
        type: null,
        error: "Please enter a ticker or contract address",
      };
    }

    // A Base contract address (0x, 42 chars)
    if (/^0x[a-fA-F0-9]{40}$/.test(trimmed)) {
      return { isValid: true, type: "address" };
    }

    // Keyword / ticker / partial name (RexScreener uses Birdeye v3 search — allow longer phrases)
    const keywordPattern = /^\$?[A-Za-z0-9][A-Za-z0-9\s\-_.]{0,78}$/;
    if (keywordPattern.test(trimmed) && trimmed.replace(/^\$/, "").trim().length >= 2) {
      return { isValid: true, type: "ticker" };
    }

    return {
      isValid: false,
      type: null,
      error:
        "Please enter a valid name/ticker (e.g. core, USDC) or a full contract address",
    };
  };

  const performSearch = useCallback(
    (input: string) => {
      const validation = validateInput(input);

      if (!validation.isValid || !validation.type) {
        return;
      }

      const cleanedInput =
        validation.type === "ticker"
          ? input.trim().replace(/^\$/, "")
          : input.trim();

      onSearch(cleanedInput, validation.type);
      setHasActiveSearch(true);
    },
    [onSearch]
  );

  const handleClear = useCallback(() => {
    setSearchInput("");
    setHasActiveSearch(false);
    onValueChange?.("");
    onClear();
  }, [onClear, onValueChange]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    // Filter mode already applies the text as it is typed.
    if (filterMode) return;
    setPreviewOpen(false);
    if (searchInput.trim()) {
      performSearch(searchInput);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // the preview: arrows pick a token, Enter opens it; Enter with none picked still searches the list
    if (showPreview && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      if (!rows.length) return;
      setActive((i) => (e.key === "ArrowDown" ? Math.min(rows.length - 1, i + 1) : Math.max(-1, i - 1)));
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (showPreview && active >= 0 && rows[active]) {
        pickToken(rows[active]);
        return;
      }
      handleSubmit(e as any);
    }
    if (e.key === "Escape") {
      // first Escape closes the preview, the next clears the box
      if (showPreview) {
        setPreviewOpen(false);
        return;
      }
      handleClear();
    }
  };

  const showClear = filterMode ? searchInput.length > 0 : hasActiveSearch;

  return (
    <form
      ref={formRef}
      role="search"
      onSubmit={handleSubmit}
      className={`rx-input h-[38px] w-full gap-2.5 pr-1.5 ${className}`}
    >
      <Search className="size-[15px] shrink-0 text-rx-text-3" aria-hidden />
      <label htmlFor={inputId} className="sr-only">
        {label}
      </label>
      <input
        ref={inputRef}
        id={inputId}
        type="text"
        value={searchInput}
        onChange={(e) => {
          setSearchInput(e.target.value);
          onValueChange?.(e.target.value);
          if (!filterMode) setPreviewOpen(true);
        }}
        onFocus={() => {
          // back in the box: the preview again, unless the list already shows this search
          if (!filterMode && !hasActiveSearch && tokenQueryOf(searchInput)) setPreviewOpen(true);
        }}
        onKeyDown={handleKeyDown}
        role={filterMode ? undefined : "combobox"}
        aria-autocomplete={filterMode ? undefined : "list"}
        aria-expanded={filterMode ? undefined : showPreview}
        aria-controls={filterMode ? undefined : listId}
        aria-activedescendant={showPreview && active >= 0 && rows[active] ? optionId(active) : undefined}
        placeholder={placeholder}
        title="Filter by name or ticker, or paste a contract address"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        className="text-base sm:text-sm"
      />
      {showClear && (
        <button
          type="button"
          onClick={handleClear}
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-rx-text-3 transition-colors hover:bg-white/[0.06] hover:text-rx-text focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-rx-gold-hi"
          title="Clear search"
          aria-label="Clear search"
        >
          <X className="size-4" aria-hidden />
        </button>
      )}
      {filterMode ? null : (
        <button
          type="submit"
          disabled={!searchInput.trim()}
          className="rx-kbd shrink-0 cursor-pointer transition-colors hover:border-rx-gold-line hover:text-rx-text disabled:cursor-default disabled:opacity-0"
          title="Search"
          aria-label="Search"
        >
          ↵
        </button>
      )}
      {showPreview && pos
        ? createPortal(
            <div
              ref={panelRef}
              className="rx-us-panel rx-tsb-preview"
              style={{ top: pos.top, left: pos.left, width: pos.width }}
            >
              <div className="rx-us-group">
                <div className="rx-us-label">Tokens</div>
                {loading ? (
                  <div aria-hidden="true">
                    {[0, 1].map((i) => (
                      <div key={i} className="rx-us-skel">
                        <i className="rx-us-skel__ava" />
                        <span className="rx-us-skel__main">
                          <i />
                          <i />
                        </span>
                        <i className="rx-us-skel__meta" />
                      </div>
                    ))}
                  </div>
                ) : preview.status === "error" ? (
                  <p className="rx-us-note">Token preview isn&apos;t available right now. Press Enter to search the list.</p>
                ) : rows.length ? (
                  <div id={listId} role="listbox" aria-label="Token preview">
                    {rows.map((t, i) => (
                      <a
                        key={tokenKey(t)}
                        id={optionId(i)}
                        role="option"
                        aria-selected={i === active}
                        tabIndex={-1}
                        href={hrefForScreenerToken("base", t.tokenAddress)}
                        className={clsx("rx-us-row", i === active && "is-active")}
                        onMouseMove={() => {
                          if (i !== active) setActive(i);
                        }}
                        onClick={(e) => {
                          // new tab / window keeps the browser's own behaviour (the href is a real URL)
                          if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                          e.preventDefault();
                          pickToken(t);
                        }}
                      >
                        <TokenRowBody token={t} q={typed.toLowerCase()} />
                      </a>
                    ))}
                  </div>
                ) : (
                  <div className="rx-us-empty">
                    <b>No tokens match “{typed}”</b>
                    <span>
                      {planNow?.type === "address"
                        ? "That looks like a contract address. It may not be listed on RexScreener yet."
                        : "Check the ticker, or paste the contract address."}
                    </span>
                  </div>
                )}
              </div>
              <span className="sr-only" role="status" aria-live="polite">
                {loading ? "Searching…" : rows.length ? `${rows.length} token${rows.length === 1 ? "" : "s"}` : "No matches"}
              </span>
            </div>,
            document.body,
          )
        : null}
    </form>
  );
}
