import Image from "next/image";
import clsx from "clsx";
import { Globe } from "lucide-react";

/** Every source Claw can be pointed at: venues, chains and the two category levels. */
export type SourceLogoKind =
  | "internet"
  | "crypto"
  | "prediction"
  | "solana"
  | "ethereum"
  | "base"
  | "bnb"
  | "monad"
  | "polymarket"
  | "kalshi"
  | "limitless"
  | "myriad"
  | "predictfun";

/** Real venue / chain logos (hosted prototype: "real venue / chain logos in menus"). */
/** `wide`: not a square logo (the up/down arrows), so it is fitted whole, never cropped to a circle. */
const LOGOS: Record<Exclude<SourceLogoKind, "internet">, { src: string; bg?: string; pad?: boolean; wide?: boolean }> = {
  crypto: { src: "/images/crypto.webp" },
  prediction: { src: "/images/predection-markets.png", wide: true },
  solana: { src: "/images/solana.png" },
  ethereum: { src: "/images/ETH_light_logo.webp" },
  base: { src: "/images/brands/base.webp" },
  bnb: { src: "/images/bnbchain.png" },
  monad: { src: "/images/monad.png" },
  polymarket: { src: "/images/brands/polymarket.webp" },
  kalshi: { src: "/images/brands/kalshi.webp" },
  limitless: { src: "/images/limitless-logo-new.webp", bg: "#c3ff01", pad: true },
  myriad: { src: "/images/myriad.webp" },
  predictfun: { src: "/images/predict-fun.webp" },
};

/**
 * Logo tile used in the composer's source menu, on the source button and next to the
 * prediction-card groups. Styles: `.menu__ico` in styles/pages/claw.css.
 * `onButton`: the tile on the source button (Internet Markets: the gold globe tile, as in the menu).
 */
export default function SourceLogo({
  kind,
  onButton = false,
}: {
  kind: SourceLogoKind;
  onButton?: boolean;
}) {
  if (kind === "internet") {
    // the same gold globe tile on the button as in the menu (owner, 2026-12-02)
    return (
      <span
        className={clsx("menu__ico", onButton && "menu__ico--btn")}
        style={{ background: "var(--rx-gold)", color: "var(--rx-gold-ink)" }}
        aria-hidden="true"
      >
        <Globe className="size-3" />
      </span>
    );
  }
  const it = LOGOS[kind];
  return (
    <span
      className={clsx("menu__ico menu__ico--logo", it.pad && "menu__ico--pad", it.wide && "menu__ico--wide")}
      style={it.bg ? { background: it.bg } : undefined}
      aria-hidden="true"
    >
      <Image src={it.src} alt="" width={20} height={20} />
    </span>
  );
}
