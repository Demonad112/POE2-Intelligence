/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        graphite: {
          950: '#0b0d11',
          900: '#101319',
          850: '#151922',
          800: '#1c212d',
          700: '#272e3e',
          600: '#394256',
        },
        brass: {
          300: '#ebd08d',
          400: '#d8b25c',
          500: '#c2983f',
          600: '#9e782b',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
    },
  },
  plugins: [],
};
