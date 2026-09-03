/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        navy: {
          950: "#0A0F1E",
          900: "#0F1526",
          800: "#161D33",
          700: "#212B47",
        },
        ink: "#0F1526",
        accent: {
          DEFAULT: "#3DDC97",
          dark: "#26B87B",
        },
        cobalt: {
          DEFAULT: "#4E6BFF",
          dark: "#3950D6",
        },
        surface: "#F6F7FB",
      },
      fontFamily: {
        sans: ["Inter", "-apple-system", "Segoe UI", "sans-serif"],
      },
    },
  },
  plugins: [],
}

