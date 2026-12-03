/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Owlio 2.0 Adaptive Semantic Surface System (switches seamlessly between Obsidian Dark & macOS Alabaster Light)
        obsidian: {
          950: 'rgb(var(--rm-950) / <alpha-value>)',
          900: 'rgb(var(--rm-900) / <alpha-value>)',
          850: 'rgb(var(--rm-850) / <alpha-value>)',
          800: 'rgb(var(--rm-800) / <alpha-value>)',
          700: 'rgb(var(--rm-700) / <alpha-value>)',
          600: 'rgb(var(--rm-600) / <alpha-value>)',
        },
        ambercore: {
          300: 'rgb(var(--rm-accent-300) / <alpha-value>)',
          400: 'rgb(var(--rm-accent-400) / <alpha-value>)',
          500: 'rgb(var(--rm-accent-500) / <alpha-value>)',
          600: 'rgb(var(--rm-accent-600) / <alpha-value>)',
        },
        signal: {
          red: '#EF4444',
          emerald: '#22C55E',
          amber: '#F59E0B',
          cyan: '#0EA5E9',
          violet: '#8B6EFF',
        },
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', '"Inter"', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        studio: 'var(--rm-shadow-studio)',
        amberGlow: 'var(--rm-shadow-accent)',
        panel: 'var(--rm-shadow-panel)',
      },
    },
  },
  plugins: [],
};
