# Desktop Layout & Shared Gutter Contract

This document defines the opt-in horizontal framing contract for desktop views in Amon-Hen. It aligns page edges across viewport sizes from compact desktop windows through 3440x1440 ultrawide monitors without forcing a fixed global `max-width` or altering root scrolling.

## 1. Frame Contract

Defined in `frontend/src/style.css`:

```css
:root {
  --desktop-gutter: 16px;
}

@media (min-width: 1280px) {
  :root {
    --desktop-gutter: 24px;
  }
}

@media (min-width: 2200px) {
  :root {
    --desktop-gutter: 32px;
  }
}

.desktop-frame {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  padding-inline: var(--desktop-gutter);
}

.desktop-frame .desktop-frame {
  padding-inline: 0;
}
```

### Rules

- **Single-owner inset**: Apply `.desktop-frame` once per horizontal band or view container. A nested `.desktop-frame` automatically resets `padding-inline: 0` so gutters never stack.
- **Full-bleed backgrounds allowed**: Put surface backgrounds and borders on the full-width wrapper outside or on `.desktop-frame` so backgrounds span the viewport while aligned content starts at `--desktop-gutter`.
- **Local vertical spacing**: `.desktop-frame` controls only `padding-inline`. Keep `padding-block` / `py-*` local to each header, toolbar, or content section.
- **Preserve shared UI scale**: Do not change icon sizes, font sizes, density settings, focus styling, colors, or the 32px / 28px control heights when adopting `.desktop-frame`.
- **Window space over monitor specs**: Layout reacts strictly to actual window/container CSS pixels. A restored 1920px-wide window on a 3440x1440 monitor uses the exact same `24px` gutter as a 1920px-wide window on a 1080p monitor.

## 2. Threshold Alignment

The `2200px` ultrawide threshold is kept synchronized across:

| Source | Definition |
|---|---|
| `frontend/src/hooks/useLayoutMode.ts` | `ULTRAWIDE_MEDIA_QUERY = "(min-width: 2200px)"` |
| `frontend/tailwind.config.js` | `theme.extend.screens.ultra = "2200px"` |
| `frontend/src/style.css` | `@media (min-width: 2200px)` sets `--desktop-gutter: 32px` |

Covered by automated contract checks in `frontend/src/hooks/__tests__/useLayoutMode.test.ts`.

## 3. Scrollbar Compensation & Edge Tolerance

- Root scrolling stays locked on `html`, `body`, `#root`, and `#App` (`overflow-hidden`), with individual panels owning vertical scroll.
- Custom WebKit scrollbars are `6px` wide (`4px` for `.custom-scrollbar`).
- Because `.desktop-frame` uses `box-sizing: border-box` and `width: 100%`, horizontal padding stays inside the container's client width (`element.clientWidth`) and does not introduce horizontal overflow when a vertical scrollbar appears.
- Media queries evaluate against the CSS viewport width (`window.innerWidth`), not the inner scroll container width. Record actual `document.documentElement.clientWidth` and `clientHeight` when verifying restored or scaled windows.
- **Expected alignment tolerance**: `1 CSS pixel` between corresponding left or right edges across sibling `.desktop-frame` bands (to allow for subpixel rounding at 125% and 150% Windows DPI scaling).

## 4. Acceptance Matrix for New Screens

Verify layouts against actual CSS client dimensions (including restored windows and Windows DPI scaling):

| Scenario | Physical / Scale | Effective CSS Viewport | Layout Mode | Expected `--desktop-gutter` | Key Checks |
|---|---|---|---|---|---|
| Classic compact | 1024x768 @ 100% | 1024 x 768 | `standard` | `16px` | No horizontal overflow, readable controls, focus rings unclipped |
| Reduced desktop / Laptop | 1280x720 @ 100% | 1280 x 720 | `standard` | `24px` | Primary actions reachable, no clipped toolbars |
| 1080p @ 125% Windows scale | 1920x1080 @ 125% | 1536 x 864 | `standard` | `24px` | Edges align within 1 CSS px, no subpixel overflow |
| 1080p @ 150% Windows scale | 1920x1080 @ 150% | 1280 x 720 | `standard` | `24px` | Same gutter as native 1280x720, no wrapped/clipped actions |
| Standard desktop | 1920x1080 @ 100% | 1920 x 1080 | `standard` | `24px` | Left/right frame inset measured at 24px |
| Restored window on ultrawide | 1920px wide on 3440x1440 | 1920 x ~1080 | `standard` | `24px` | Matches 1920px window on standard monitor |
| Threshold below | Resized window | 2199 x any | `standard` | `24px` | `useLayoutMode()` returns `"standard"` |
| Threshold at/above | Resized window | 2200 x any | `ultrawide` | `32px` | `useLayoutMode()` switches to `"ultrawide"` live |
| QHD desktop | 2560x1440 @ 100% | 2560 x 1440 | `ultrawide` | `32px` | Frame inset 32px, bounded line lengths preserved |
| Ultrawide @ 125% Windows scale | 3440x1440 @ 125% | 2752 x 1152 | `ultrawide` | `32px` | Frame inset 32px, no stretched media or clipped focus |
| Ultrawide @ 150% Windows scale | 3440x1440 @ 150% | 2293 x 960 | `ultrawide` | `32px` | Frame inset 32px, actions remain near content |
| Ultrawide desktop | 3440x1440 @ 100% | 3440 x 1440 | `ultrawide` | `32px` | Left/right frame inset measured at 32px |
| Tall classic monitor | 1280x1024 or 1080x1920 | 1280 x 1024 / 1080 x 1920 | `standard` | `24px` / `16px` | Scrollable regions use extra height; no awkward vertical gaps |
| Short wide window | Custom restored window | 2560 x 640 / 3440 x 720 | `ultrawide` | `32px` | Vertical scroll works cleanly; headers/footers do not crowd content |

### Interactive Resize & Monitor Move Checklist

- Resize a single window continuously across `2199px` and `2200px` in both directions without reloading or losing user state (filters, scroll position, selection).
- Confirm `.desktop-frame` inset updates between `24px` and `32px` without stacking on nested elements.
- Move the live window between a standard monitor and an ultrawide monitor (or switch DPR scale) and confirm no horizontal scrollbar, clipped focus ring, or unreachable control appears.
- Record measured `clientWidth`, `clientHeight`, `devicePixelRatio`, and computed `padding-inline` for both `1920x1080` and `3440x1440` target viewports during QA.

## 5. Out of Scope

- No sweeping migration of existing pages (`AppHeader`, `StatsBar`, `LibrarySubHeader`, `VideoGrid`) in this contract definition.
- No fixed global `max-width` or global UI zoom/scaling.
- No user-selected monitor mode toggle.
