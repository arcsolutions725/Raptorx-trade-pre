/* eslint-disable @next/next/no-img-element */
"use client";

import { useId, useState, type ReactNode } from "react";
import {
  WhatsNewModal,
  type WhatsNewActions,
  type WhatsNewFacts,
} from "@/components/ui/modal/WhatsNewModal";
import { WhatsNewContent, WHATS_NEW_MASCOT } from "@/components/ui/modal/WhatsNewContent";
import { requestShellAction } from "@/components/ui/layout/shellActions";
import { useExchangeWhatsNew, type ExchangeUser, type WhatsNewToken } from "./exchangeData";

const IconExpand = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
    <path
      d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

function Skeleton() {
  return (
    <div className="ex-wn-skel" aria-hidden="true">
      <span className="rx-skel" />
      <span className="rx-skel" />
      <span className="rx-skel ex-wn-skel__card" />
      <span className="rx-skel ex-wn-skel__card" />
      <span className="rx-skel ex-wn-skel__card" />
    </div>
  );
}

/**
 * What's New column (design exchange.html .ex-act): the What's New mini-report for the token in the
 * swap's "To" field, the same read as the What's New popup. It needs an account (the API reads the
 * user id); the expand button opens the popup with the same read plus Key facts and actions.
 */
export function ExchangeWhatsNew({
  token,
  tokenPending,
  notFound = false,
  user,
  facts,
  actions,
}: {
  token: WhatsNewToken | null;
  /** The selected token is still being looked up. */
  tokenPending: boolean;
  /** A linked token (`?to=`) the list doesn't know: the swap has it, but there's no ticker to read. */
  notFound?: boolean;
  user: ExchangeUser;
  facts?: WhatsNewFacts | null;
  actions?: WhatsNewActions | null;
}) {
  const titleId = useId();
  const [expanded, setExpanded] = useState(false);
  const userId = user.status === "ready" ? user.id : null;
  const { result, loading, error, retry } = useExchangeWhatsNew(userId, token);
  const sym = (token?.symbol || "").replace(/^\$/, "");
  const meta = result?.metadata;
  const ticker = (meta?.ticker || sym).replace(/^\$/, "");
  const projectName = meta?.projectName || token?.name || "";

  let body: ReactNode;
  if (!token) {
    body = tokenPending ? (
      <Skeleton />
    ) : notFound ? (
      <div className="empty">
        <b>No What&apos;s New for this token</b>
        <p>It isn&apos;t in the RexScreener list, so there&apos;s no ticker to read. Pick a token from Markets.</p>
      </div>
    ) : (
      <div className="empty">
        <b>No token selected</b>
        <p>Pick a token from Markets to see what&apos;s new for it.</p>
      </div>
    );
  } else if (user.status === "checking" || user.status === "loading") {
    body = <Skeleton />;
  } else if (user.status === "signed-out") {
    body = (
      <div className="ex-wn-gate">
        <img src={WHATS_NEW_MASCOT} alt="" width={64} height={68} />
        <b>Log in to read What&apos;s New</b>
        <p>See what the top posts on X say about {sym} before you buy.</p>
        <button
          type="button"
          className="rx-btn rx-btn--primary"
          onClick={() => requestShellAction("account")}
        >
          Log in
        </button>
      </div>
    );
  } else if (user.status === "error") {
    body = (
      <div className="rx-wn__error" role="alert">
        Couldn&apos;t load your account. Reload the page to try again.
      </div>
    );
  } else {
    body = (
      <WhatsNewContent
        loading={loading}
        error={error}
        result={result}
        ticker={ticker}
        projectName={projectName}
        links={meta?.links}
        marketFacts={facts}
        afterLead={
          error ? (
            <button type="button" className="rx-btn rx-btn--secondary rx-btn--s ex-wn-retry" onClick={retry}>
              Try again
            </button>
          ) : null
        }
      />
    );
  }

  return (
    <section className="rx-raised panel ex-act" aria-labelledby={titleId} aria-busy={loading || undefined}>
      <div className="panel__head">
        <div className="panel__title">
          <b id={titleId}>
            <img className="rx-emo rx-emo--hand" src="/images/whats-new/hand.webp" alt="" width={18} height={14} />
            What&apos;s New
            {sym ? (
              <>
                {" · "}
                <span className="ex-act__sym">{sym}</span>
              </>
            ) : null}
          </b>
          <span>Live mini-report for the token you&apos;re buying</span>
        </div>
        {token && userId ? (
          <button
            type="button"
            className="rx-icon-btn rx-icon-btn--s ex-act__expand"
            onClick={() => setExpanded(true)}
            aria-label={`Open What's New for ${sym} in a larger view`}
            title="Open larger view"
          >
            <IconExpand />
          </button>
        ) : null}
      </div>
      <div className="panel__body">
        <div className="rx-wn__main ex-wn">{body}</div>
      </div>

      {token && userId ? (
        <WhatsNewModal
          open={expanded}
          onClose={() => setExpanded(false)}
          loading={loading}
          error={error}
          result={result}
          symbol={sym}
          imageUrl={token.logo}
          facts={facts}
          actions={actions}
        />
      ) : null}
    </section>
  );
}
