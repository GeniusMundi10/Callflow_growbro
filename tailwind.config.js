/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        navy: {
          950: "#0A0F1E",
          900: "#0F1526",
          800: "#161D33",
          700: "#212B47",
        },
        ink: "rgb(var(--foreground) / <alpha-value>)",
        canvas: "rgb(var(--canvas) / <alpha-value>)",
        panel: "rgb(var(--panel) / <alpha-value>)",
        subtle: "rgb(var(--subtle) / <alpha-value>)",
        raised: "rgb(var(--raised) / <alpha-value>)",
        primary: "rgb(var(--foreground) / <alpha-value>)",
        secondary: "rgb(var(--secondary) / <alpha-value>)",
        muted: "rgb(var(--muted) / <alpha-value>)",
        faint: "rgb(var(--faint) / <alpha-value>)",
        line: "rgb(var(--line) / <alpha-value>)",
        soft: "rgb(var(--soft) / <alpha-value>)",
        brand: "rgb(var(--brand) / <alpha-value>)",
        action: "rgb(var(--action) / <alpha-value>)",
        success: "rgb(var(--success) / <alpha-value>)",
        "success-soft": "rgb(var(--success-soft) / <alpha-value>)",
        warning: "rgb(var(--warning) / <alpha-value>)",
        "warning-soft": "rgb(var(--warning-soft) / <alpha-value>)",
        danger: "rgb(var(--danger) / <alpha-value>)",
        "danger-soft": "rgb(var(--danger-soft) / <alpha-value>)",
        insight: "rgb(var(--insight) / <alpha-value>)",
        "insight-soft": "rgb(var(--insight-soft) / <alpha-value>)",
        info: "rgb(var(--info) / <alpha-value>)",
        "info-soft": "rgb(var(--info-soft) / <alpha-value>)",
        accent: {
          DEFAULT: "#3DDC97",
          dark: "rgb(var(--success) / <alpha-value>)",
        },
        cobalt: {
          DEFAULT: "rgb(var(--brand-fill) / <alpha-value>)",
          dark: "rgb(var(--brand-hover) / <alpha-value>)",
        },
        surface: "rgb(var(--subtle) / <alpha-value>)",
      },
      fontFamily: {
        sans: ["Geist", "system-ui", "sans-serif"],
        mono: ["Geist Mono", "ui-monospace", "monospace"],
      },
    },
  },
  plugins: [],
}

