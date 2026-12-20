/** @type {import('tailwindcss').Config} */
import defaultTheme from "tailwindcss/defaultTheme";

export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  // Always dark — no class toggling needed
  darkMode: "media",
  theme: {
    extend: {
      screens: {
        ultra: "2200px",
      },
      colors: {
        // Backgrounds (Zinc scale - zero blue hue)
        base:     "rgb(var(--base) / <alpha-value>)",
        surface:  "rgb(var(--surface) / <alpha-value>)",
        elevated: "rgb(var(--elevated) / <alpha-value>)",
        card: {
          DEFAULT: "rgb(var(--card) / <alpha-value>)",
          hover:   "#27272a",  // Zinc-800: hover state
        },

        // Semantic foregrounds and status
        foreground:         "rgb(var(--foreground) / <alpha-value>)",
        "muted-foreground": "rgb(var(--muted-foreground) / <alpha-value>)",
        success:            "rgb(var(--success) / <alpha-value>)",
        warning:            "rgb(var(--warning) / <alpha-value>)",
        destructive:        "rgb(var(--destructive) / <alpha-value>)",
        info:               "rgb(var(--info) / <alpha-value>)",
        ring:               "rgb(var(--ring) / <alpha-value>)",

        // Accent - orange iris from the logo
        accent: {
          DEFAULT:    "rgb(var(--accent) / <alpha-value>)",
          foreground: "rgb(var(--accent-foreground) / <alpha-value>)",
          hover:      "#fb923c",                   // Orange-400
          dim:        "rgb(var(--accent) / 0.12)", // subtle tint for selections
        },

        // Fire - danger / destructive alias
        fire: {
          DEFAULT: "rgb(var(--destructive) / <alpha-value>)",
          dim:     "rgb(var(--destructive) / 0.15)",
        },

        // Borders
        border: {
          DEFAULT: "rgb(var(--border) / <alpha-value>)",
          subtle:  "rgb(var(--border) / 0.45)",
          medium:  "rgb(var(--border) / 0.70)",
          accent:  "rgb(var(--accent) / 0.35)",
          fire:    "rgb(var(--destructive) / 0.40)",
        },

        // Text (Zinc - warm-neutral, no blue tint)
        text: {
          primary:   "rgb(var(--foreground) / <alpha-value>)",
          secondary: "rgb(var(--muted-foreground) / <alpha-value>)",
          muted:     "rgb(var(--muted-foreground) / <alpha-value>)",
        },
      },
      borderRadius: {
        sm: "5px",
        md: "9px",
        lg: "13px",
      },
      height: {
        header: "50px",
      },
      width: {
        list: "310px",
      },
      fontFamily: {
        poppins: ["Poppins", ...defaultTheme.fontFamily.sans],
        inter: ["Inter", ...defaultTheme.fontFamily.sans],
        montserrat: ["Montserrat", ...defaultTheme.fontFamily.sans],
        "titillium-web": ["Titillium Web", ...defaultTheme.fontFamily.sans],
        helvetica: ["Helvetica Neue", ...defaultTheme.fontFamily.sans],
        sans: ["Inter", "Segoe UI", "system-ui", "sans-serif"],
        mono: ["Consolas", "Monaco", "monospace"],
      },
      animation: {
        shimmer: "shimmer 1.4s infinite",
        slideDown: "slideDown 0.15s ease-out",
        slideUp: "slideUp 0.2s ease-out",
        fadeIn: "fadeIn 0.18s ease-out",
        "badge-bump": "badgeBump 0.35s cubic-bezier(0.36, 0.07, 0.19, 0.97) both",
        "badge-glow": "badgeGlow 1.5s ease-in-out infinite",
        "progress-slide": "progressSlide 1.2s ease-in-out infinite",
        "spin-slow": "spin 2s linear infinite",
      },
      keyframes: {
        shimmer: {
          "0%": { backgroundPosition: "200% 0" },
          "100%": { backgroundPosition: "-200% 0" },
        },
        slideDown: {
          "0%": { opacity: "0", transform: "translateY(-8px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        slideUp: {
          "0%": { opacity: "0", transform: "translateY(10px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        fadeIn: {
          "0%": { opacity: "0" },
          "100%": { opacity: "1" },
        },
        badgeBump: {
          "0%":   { transform: "scale(1)" },
          "30%":  { transform: "scale(1.5)" },
          "60%":  { transform: "scale(0.9)" },
          "100%": { transform: "scale(1)" },
        },
        badgeGlow: {
          "0%, 100%": { boxShadow: "0 0 4px 0px rgba(249,115,22,0.6)" },
          "50%":       { boxShadow: "0 0 10px 2px rgba(249,115,22,0.9)" },
        },
        progressSlide: {
          "0%":   { transform: "translateX(-100%)" },
          "100%": { transform: "translateX(400%)" },
        },
      },
    },
  },
  plugins: [],
};
