/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./templates/**/*.html",
    "./static/js/**/*.js"
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // Base colors matching existing design
        'brand': {
          DEFAULT: '#105d49',
          strong: '#083f33',
          light: 'rgba(16, 93, 73, 0.08)',
        },
        'bg': {
          DEFAULT: '#f2efe8',
          accent: '#e2d6c7',
        },
        'panel': {
          DEFAULT: 'rgba(255, 252, 245, 0.88)',
          strong: '#fff7ea',
        },
        'ink': '#1e2b26',
        'muted': '#64736d',
        'line': 'rgba(30, 43, 38, 0.12)',
        'warn': '#a04d1c',
        'danger': '#a3333d',
      },
      fontFamily: {
        sans: ['"Avenir Next"', '"Segoe UI"', '"Trebuchet MS"', 'sans-serif'],
        mono: ['"SFMono-Regular"', 'Menlo', 'Consolas', 'monospace'],
      },
      borderRadius: {
        'xl': '24px',
        '2xl': '18px',
        'full': '999px',
      },
      boxShadow: {
        'panel': '0 24px 60px rgba(36, 29, 24, 0.12)',
      },
    },
  },
  plugins: [],
}
