/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#FAF6EE',
        ink: '#14202E',
        sky: '#F3EDE0',
        ticket: '#FFB703',
        coral: '#E4572E',
        lagoon: '#12806F',
        mist: '#E4DAC6',
      },
      fontFamily: {
        display: ['"Bricolage Grotesque"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        sans: ['Figtree', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
      },
      keyframes: {
        'slide-in': {
          from: { transform: 'translateX(24px)', opacity: '0' },
          to: { transform: 'translateX(0)', opacity: '1' },
        },
        'pop-in': {
          from: { transform: 'scale(0.92) translateY(8px)', opacity: '0' },
          to: { transform: 'scale(1) translateY(0)', opacity: '1' },
        },
        'drop-in': {
          from: { transform: 'translateY(-12px)', opacity: '0' },
          to: { transform: 'translateY(0)', opacity: '1' },
        },
      },
      animation: {
        'slide-in': 'slide-in 180ms ease-out',
        'drop-in': 'drop-in 200ms ease-out',
        'pop-in': 'pop-in 260ms cubic-bezier(.2,.9,.3,1.2)',
      },
    },
  },
  plugins: [],
}
