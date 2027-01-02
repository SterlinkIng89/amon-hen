import type { TierLevel } from "../../utils/steamInsightsUtils";
import { getGameInitials } from "./RankedGameTile";
import type { PortraitArt } from "./steamPortraitArtwork";
import type {
  PortraitFormat,
  PortraitGame,
  PortraitOptions,
  PortraitPage,
  PortraitRow,
} from "./steamPortraitLayout";
import { formatHours } from "./steamTierBoardUtils";

const CANVAS_WIDTH = 1080;
const ROW_X = 48;
const ROW_WIDTH = 984;
const ROW_RADIUS = 12;
const LETTER_PANEL_WIDTH = 84;
const FIRST_COVER_X = 144;
const COVER_GAP_X = 6;
const ROW_GAP_Y = 10;
const COVER_RADIUS = 8;
const SUMMARY_RESERVE_PX = 64;

const CLASSIC_BG = "#09090b";
const EDITORIAL_BG = "#111113";
const ROW_BG = "#18181b";
const FALLBACK_BG = "#27272a";
const ACCENT_ORANGE = "#f97316";
const TEXT_PRIMARY = "#f4f4f5";
const TEXT_MUTED = "#a1a1aa";
const PNG_DATA_URL_PREFIX = "data:image/png;base64,";

const FONT_FAMILY = '"Segoe UI", system-ui, sans-serif';

const FORMAT_DIMENSIONS: Readonly<
  Record<PortraitFormat, { readonly height: number; readonly bandHeight: number }>
> = {
  story: { height: 1920, bandHeight: 1600 },
  post: { height: 1350, bandHeight: 1230 },
};

const TIER_COLORS: Readonly<
  Record<TierLevel, { readonly text: string; readonly tint: string }>
> = {
  S: { text: "#fbbf24", tint: "rgba(251, 191, 36, 0.125)" },
  A: { text: "#f97316", tint: "rgba(249, 115, 22, 0.125)" },
  B: { text: "#38bdf8", tint: "rgba(56, 189, 248, 0.125)" },
  C: { text: "#34d399", tint: "rgba(52, 211, 153, 0.125)" },
  D: { text: "#a1a1aa", tint: "rgba(161, 161, 170, 0.125)" },
};

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, width, height, r);
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.arcTo(x + width, y, x + width, y + r, r);
  ctx.lineTo(x + width, y + height - r);
  ctx.arcTo(x + width, y + height, x + width - r, y + height, r);
  ctx.lineTo(x + r, y + height);
  ctx.arcTo(x, y + height, x, y + height - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

function fillRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  fillStyle: string
): void {
  ctx.fillStyle = fillStyle;
  traceRoundedRect(ctx, x, y, width, height, radius);
  ctx.fill();
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number
): void {
  const iw = img.naturalWidth > 0 ? img.naturalWidth : dw;
  const ih = img.naturalHeight > 0 ? img.naturalHeight : dh;
  const imgRatio = iw / ih;
  const dstRatio = dw / dh;

  let sx = 0;
  let sy = 0;
  let sw = iw;
  let sh = ih;

  if (imgRatio > dstRatio) {
    sw = ih * dstRatio;
    sx = (iw - sw) / 2;
  } else if (imgRatio < dstRatio) {
    sh = iw / dstRatio;
    sy = (ih - sh) / 2;
  }

  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

function findFirstVisiblePoster(
  page: PortraitPage,
  art: PortraitArt
): HTMLImageElement | null {
  for (const row of page.rows) {
    for (const game of row.games) {
      const img = art.get(game.appid);
      if (img) {
        return img;
      }
    }
  }
  return null;
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  page: PortraitPage,
  art: PortraitArt,
  canvasHeight: number,
  stackTop: number,
  stackHeight: number
): void {
  if (page.options.style === "editorial") {
    ctx.fillStyle = EDITORIAL_BG;
    ctx.fillRect(0, 0, CANVAS_WIDTH, canvasHeight);

    const ruleHeight = 2;
    const ruleGap = 16;
    ctx.fillStyle = ACCENT_ORANGE;
    ctx.fillRect(ROW_X, Math.max(0, stackTop - ruleGap - ruleHeight), ROW_WIDTH, ruleHeight);
    ctx.fillRect(
      ROW_X,
      Math.min(canvasHeight - ruleHeight, stackTop + stackHeight + ruleGap),
      ROW_WIDTH,
      ruleHeight
    );
    return;
  }

  ctx.fillStyle = CLASSIC_BG;
  ctx.fillRect(0, 0, CANVAS_WIDTH, canvasHeight);

  if (page.options.style !== "blurred") {
    return;
  }

  const poster = findFirstVisiblePoster(page, art);
  if (!poster) {
    return;
  }

  const bleed = 96;
  ctx.save();
  ctx.filter = "blur(48px)";
  drawCoverImage(
    ctx,
    poster,
    -bleed,
    -bleed,
    CANVAS_WIDTH + bleed * 2,
    canvasHeight + bleed * 2
  );
  ctx.filter = "none";
  ctx.restore();

  ctx.fillStyle = "rgba(0, 0, 0, 0.75)";
  ctx.fillRect(0, 0, CANVAS_WIDTH, canvasHeight);
}

function truncateCodePoints(
  ctx: CanvasRenderingContext2D,
  chars: readonly string[],
  maxWidth: number
): string {
  const ellipsis = "…";
  let length = chars.length;
  while (length > 0) {
    const candidate = `${chars.slice(0, length).join("").trimEnd()}${ellipsis}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      return candidate;
    }
    length -= 1;
  }
  return ellipsis;
}

function wrapTwoLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const trimmed = text.trim();
  if (!trimmed) {
    return [];
  }
  if (ctx.measureText(trimmed).width <= maxWidth) {
    return [trimmed];
  }

  const words = trimmed.split(/\s+/);
  let line1 = "";
  let nextWord = 0;

  while (nextWord < words.length) {
    const candidate = line1 ? `${line1} ${words[nextWord]}` : words[nextWord];
    if (ctx.measureText(candidate).width <= maxWidth) {
      line1 = candidate;
      nextWord += 1;
      continue;
    }
    break;
  }

  let rest: string;
  if (line1) {
    rest = words.slice(nextWord).join(" ");
  } else {
    const wordChars = Array.from(words[0]);
    let fitCount = 1;
    while (
      fitCount < wordChars.length &&
      ctx.measureText(wordChars.slice(0, fitCount + 1).join("")).width <= maxWidth
    ) {
      fitCount += 1;
    }
    line1 = wordChars.slice(0, fitCount).join("");
    rest = [wordChars.slice(fitCount).join(""), ...words.slice(1)]
      .filter(Boolean)
      .join(" ");
  }

  if (!rest) {
    return [line1];
  }

  const line2 =
    ctx.measureText(rest).width <= maxWidth
      ? rest
      : truncateCodePoints(ctx, Array.from(rest), maxWidth);
  return [line1, line2];
}

function drawFallbackCover(
  ctx: CanvasRenderingContext2D,
  game: PortraitGame,
  x: number,
  y: number,
  width: number,
  height: number
): void {
  ctx.fillStyle = FALLBACK_BG;
  ctx.fillRect(x, y, width, height);

  const initials = getGameInitials(game.name);
  const initialsSize = Math.max(12, Math.min(36, Math.floor(width * 0.28)));
  ctx.font = `700 ${initialsSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = TEXT_PRIMARY;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(initials, x + width / 2, y + height * 0.42);

  const maxTextWidth = Math.max(8, width - 12);
  const labelSize = Math.max(8, Math.min(14, Math.floor(width * 0.095)));
  ctx.font = `500 ${labelSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = TEXT_MUTED;
  ctx.textBaseline = "top";

  const lines = wrapTwoLines(ctx, game.name, maxTextWidth);
  const lineHeight = labelSize + 3;
  const startY = y + height * 0.58;
  for (let i = 0; i < lines.length; i += 1) {
    ctx.fillText(lines[i], x + width / 2, startY + i * lineHeight);
  }
}

function fitStripFontSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  preferred: number
): number {
  let size = preferred;
  const minSize = 8;
  while (size > minSize) {
    ctx.font = `600 ${size}px ${FONT_FAMILY}`;
    if (ctx.measureText(text).width <= maxWidth) {
      return size;
    }
    size -= 1;
  }
  return minSize;
}

function drawOverlayStrips(
  ctx: CanvasRenderingContext2D,
  game: PortraitGame,
  x: number,
  y: number,
  width: number,
  height: number,
  options: PortraitOptions
): void {
  const strips: string[] = [];
  if (options.hours && game.hours !== undefined) {
    strips.push(formatHours(game.hours));
  }
  if (options.scores && game.score !== undefined) {
    strips.push(`${game.score}/10`);
  }
  if (strips.length === 0) {
    return;
  }

  const stripGap = 2;
  const preferredFont = Math.max(9, Math.min(16, Math.floor(width * 0.11)));
  const stripHeight = Math.max(14, Math.min(26, Math.floor(height * 0.12)));

  let bottomY = y + height;
  for (let i = strips.length - 1; i >= 0; i -= 1) {
    const label = strips[i];
    const topY = bottomY - stripHeight;
    ctx.fillStyle = "rgba(9, 9, 11, 0.86)";
    ctx.fillRect(x, topY, width, stripHeight);

    const fontSize = fitStripFontSize(ctx, label, Math.max(8, width - 8), preferredFont);
    ctx.font = `600 ${fontSize}px ${FONT_FAMILY}`;
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, x + width / 2, topY + stripHeight / 2);

    bottomY = topY - stripGap;
  }
}

interface TierGroup {
  readonly tier: TierLevel;
  readonly startIndex: number;
  readonly rowCount: number;
}

function groupAdjacentRows(rows: readonly PortraitRow[]): TierGroup[] {
  const groups: TierGroup[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const prev = groups[groups.length - 1];
    if (prev && prev.tier === row.tier) {
      groups[groups.length - 1] = {
        tier: prev.tier,
        startIndex: prev.startIndex,
        rowCount: prev.rowCount + 1,
      };
    } else {
      groups.push({ tier: row.tier, startIndex: i, rowCount: 1 });
    }
  }
  return groups;
}

function buildSummaryLine(page: PortraitPage): string {
  const countLabel = page.count === 1 ? "1 game" : `${page.count} games`;
  const parts: string[] = [countLabel];

  if (page.totalHours !== undefined) {
    parts.push(`${formatHours(page.totalHours)} lifetime`);
  }
  if (page.meanScore !== undefined) {
    parts.push(`${page.meanScore.toFixed(1)}/10 avg`);
  }

  return parts.join(" - ");
}

export function drawPortrait(
  canvas: HTMLCanvasElement,
  page: PortraitPage,
  art: PortraitArt
): void {
  const { height: canvasHeight, bandHeight } = FORMAT_DIMENSIONS[page.format];
  canvas.width = CANVAS_WIDTH;
  canvas.height = canvasHeight;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Unable to acquire 2D canvas rendering context.");
  }

  const coverWidth = page.width;
  const coverHeight = 1.5 * coverWidth;
  const rowCount = page.rows.length;
  const stackHeight =
    rowCount > 0 ? rowCount * coverHeight + (rowCount - 1) * ROW_GAP_Y : 0;

  const summaryActive = page.options.summary;
  const contentHeight = stackHeight + (summaryActive ? SUMMARY_RESERVE_PX : 0);
  const bandTop = Math.round((canvasHeight - bandHeight) / 2);
  const stackTop = bandTop + Math.round((bandHeight - contentHeight) / 2);

  drawBackground(ctx, page, art, canvasHeight, stackTop, stackHeight);

  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    const row = page.rows[rowIndex];
    const rowY = stackTop + rowIndex * (coverHeight + ROW_GAP_Y);

    fillRoundedRect(ctx, ROW_X, rowY, ROW_WIDTH, coverHeight, ROW_RADIUS, ROW_BG);

    for (let col = 0; col < row.games.length; col += 1) {
      const game = row.games[col];
      const coverX = FIRST_COVER_X + col * (coverWidth + COVER_GAP_X);
      const img = art.get(game.appid) ?? null;

      ctx.save();
      traceRoundedRect(ctx, coverX, rowY, coverWidth, coverHeight, COVER_RADIUS);
      ctx.clip();

      if (img) {
        drawCoverImage(ctx, img, coverX, rowY, coverWidth, coverHeight);
      } else {
        drawFallbackCover(ctx, game, coverX, rowY, coverWidth, coverHeight);
      }

      drawOverlayStrips(
        ctx,
        game,
        coverX,
        rowY,
        coverWidth,
        coverHeight,
        page.options
      );

      ctx.restore();
    }
  }

  const groups = groupAdjacentRows(page.rows);
  for (const group of groups) {
    const palette = TIER_COLORS[group.tier];
    const panelY = stackTop + group.startIndex * (coverHeight + ROW_GAP_Y);
    const panelHeight =
      group.rowCount * coverHeight + (group.rowCount - 1) * ROW_GAP_Y;

    fillRoundedRect(
      ctx,
      ROW_X,
      panelY,
      LETTER_PANEL_WIDTH,
      panelHeight,
      ROW_RADIUS,
      palette.tint
    );

    ctx.font = `700 64px ${FONT_FAMILY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(group.tier, ROW_X + LETTER_PANEL_WIDTH / 2, panelY + panelHeight / 2);
  }

  if (summaryActive) {
    const summaryText = buildSummaryLine(page);
    const summaryY = stackTop + stackHeight + SUMMARY_RESERVE_PX / 2;
    let fontSize = 30;
    while (fontSize > 16) {
      ctx.font = `600 ${fontSize}px ${FONT_FAMILY}`;
      if (ctx.measureText(summaryText).width <= ROW_WIDTH) {
        break;
      }
      fontSize -= 1;
    }
    ctx.fillStyle = TEXT_PRIMARY;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(summaryText, CANVAS_WIDTH / 2, summaryY);
  }
}

export function encodePortrait(canvas: HTMLCanvasElement): string {
  const dataUrl = canvas.toDataURL("image/png");
  if (!dataUrl.startsWith(PNG_DATA_URL_PREFIX)) {
    throw new Error("Canvas did not produce a valid PNG data URL.");
  }
  const base64 = dataUrl.slice(PNG_DATA_URL_PREFIX.length);
  if (!base64) {
    throw new Error("Encoded PNG payload is empty.");
  }
  return base64;
}
