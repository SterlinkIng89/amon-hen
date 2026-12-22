export interface TooltipPosition {
  readonly x: number;
  readonly y: number;
  readonly transform: string;
}

export function computeTooltipPosition(
  rect: DOMRect,
  hasRichDetails: boolean,
  viewportWidth: number,
  viewportHeight: number,
): TooltipPosition {
  const approxWidth = hasRichDetails ? 240 : 185;
  const padding = 10;
  let tooltipX = rect.right + padding;
  let transform = "translateY(-50%)";

  if (rect.right + approxWidth + padding > viewportWidth) {
    const flippedLeft = rect.left - padding;
    if (flippedLeft - approxWidth >= padding) {
      tooltipX = flippedLeft;
      transform = "translate(-100%, -50%)";
    } else {
      tooltipX = Math.max(padding, viewportWidth - approxWidth - padding);
      transform = "translateY(-50%)";
    }
  } else {
    tooltipX = Math.max(padding, tooltipX);
  }

  const rawY = rect.top + rect.height / 2;
  const clampedY = Math.min(Math.max(rawY, 80), Math.max(80, viewportHeight - 80));

  return { x: tooltipX, y: clampedY, transform };
}
