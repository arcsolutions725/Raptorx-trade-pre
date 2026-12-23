/** Shared by the PnL card's server image and the share dialog's canvas preview. Pure. */

/** Designer PR #9: vertical spot card. The jungle art fills the left; the numbers sit on the right. */
export const CARD_W = 1320;
export const CARD_H = 1600;

/** Column the card's text is centred in, and its left and right edges (design/js/universal.js RXPnlCard). */
export const CARD_TEXT_X = 950;
export const CARD_TEXT_L = 640;
export const CARD_TEXT_R = 1260;
export const CARD_TEXT_W = CARD_TEXT_R - CARD_TEXT_L;

export const CARD_GOLD = "#E9C46A";

/** Font size that keeps `text` inside `max` px, stepping down from `px` (Instrument Sans, the card's one font). */
export function fitCardText(text: string, px: number, max: number, weight = 700): number {
  // Instrument Sans average glyph width, as a share of the font size. Close enough to pick a size;
  // the canvas preview measures exactly, the server image uses this.
  const per = weight >= 700 ? 0.58 : 0.54;
  let s = px;
  while (text.length * s * per > max && s > 20) s -= 2;
  return s;
}
