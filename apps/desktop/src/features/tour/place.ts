export interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}
interface Size {
  width: number;
  height: number;
}

const GAP = 14;
const MARGIN = 16;
const PADDING = 6;

/** O destaque: um pouco maior que o elemento e sem passar da janela. null quando ele não aparece. */
export function spotlight(target: Box, view: Size): Box | null {
  const top = Math.max(PADDING, target.top - PADDING);
  const left = Math.max(PADDING, target.left - PADDING);
  const bottom = Math.min(view.height - PADDING, target.top + target.height + PADDING);
  const right = Math.min(view.width - PADDING, target.left + target.width + PADDING);
  if (bottom - top < 8 || right - left < 8) return null;
  return { top, left, width: right - left, height: bottom - top };
}

const clamp = (value: number, max: number) => Math.max(MARGIN, Math.min(value, max));

/** O cartão ao lado do destaque, onde couber inteiro; sem espaço em volta, no canto de baixo. */
export function place(spot: Box | null, card: Size, view: Size): { top: number; left: number } {
  const maxTop = view.height - card.height - MARGIN;
  const maxLeft = view.width - card.width - MARGIN;
  if (!spot) return { top: clamp(maxTop / 2, maxTop), left: clamp(maxLeft / 2, maxLeft) };

  const besideTop = clamp(spot.top + (spot.height - card.height) / 2, maxTop);
  const alignedLeft = clamp(spot.left + (spot.width - card.width) / 2, maxLeft);
  const right = spot.left + spot.width + GAP;
  if (right <= maxLeft) return { top: besideTop, left: right };
  const below = spot.top + spot.height + GAP;
  if (below <= maxTop) return { top: below, left: alignedLeft };
  const left = spot.left - GAP - card.width;
  if (left >= MARGIN) return { top: besideTop, left };
  const above = spot.top - GAP - card.height;
  if (above >= MARGIN) return { top: above, left: alignedLeft };
  return { top: clamp(maxTop, maxTop), left: clamp(maxLeft, maxLeft) };
}
