/** Shared by the PnL card's server image and the share dialog's canvas preview. Pure. */

/** Portrait 4:5: X and Instagram show it whole in a post. */
export const CARD_W = 1080;
export const CARD_H = 1350;

/** Font size that keeps the big percentage on one line inside the card (Archivo ExtraBold). */
export function fitPctSize(text: string): number {
  return Math.max(96, Math.min(200, Math.floor((CARD_W - 152) / (text.length * 0.64))));
}

/** The raptor on the card: crowned for a 100%+ win, suited for a win, hatching for a loss. File under public/images. */
export function cardMascot(up: boolean, pnlPct: number): string {
  return up ? (pnlPct >= 100 ? "king.png" : "alpha.png") : "hatchling.png";
}