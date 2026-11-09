import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './pages/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
    './app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        background: 'var(--bg)',
        surface: 'var(--surface)',
        'surface-raised': 'var(--surface-raised)',
        'card-hover': 'var(--card-hover)',
        'card-border': 'var(--border)',
        border: 'var(--border)',
        'border-subtle': 'var(--border-subtle)',
        primary: {
          DEFAULT: 'var(--accent)',
          hover: 'var(--accent-hover)',
          muted: 'var(--accent-muted)',
          foreground: 'var(--on-accent)',
        },
        'text-primary': 'var(--text-primary)',
        'text-secondary': 'var(--text-secondary)',
        'text-tertiary': 'var(--text-tertiary)',
        success: 'var(--success)',
        'success-muted': 'var(--success-muted)',
        warning: 'var(--warning)',
        'warning-muted': 'var(--warning-muted)',
        danger: 'var(--danger)',
        'danger-muted': 'var(--danger-muted)',
        teal: 'var(--accent)',
        'teal-muted': 'var(--accent-muted)',
        // Semantic aliases used across inner app pages
        card: 'var(--surface)',
        'border-default': 'var(--border)',
        // LinkedIn brand colour — legitimate use on LinkedIn-specific CTAs
        linkedin: '#0A66C2',
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'Inter', 'system-ui', 'sans-serif'],
        serif: ['var(--font-serif)', 'Poppins', 'system-ui', 'sans-serif'],
        'noto-thai': ['var(--font-noto-thai)', 'sans-serif'],
      },
      fontSize: {
        xs: ['12px', '18px'],
        sm: ['13px', '20px'],
        base: ['15px', '24px'],
        lg: ['16px', '26px'],
        xl: ['20px', '30px'],
        '2xl': ['24px', '32px'],
        '3xl': ['32px', '40px'],
        '4xl': ['40px', '48px'],
        'display-sm': ['clamp(1.75rem, 3vw, 2.25rem)', '1.15'],
        'display-md': ['clamp(2.25rem, 4vw, 3rem)',     '1.1'],
      },
      spacing: {
        px: '1px',
        0: '0px',
        0.5: '2px',
        1: '4px',
        1.5: '6px',
        2: '8px',
        2.5: '10px',
        3: '12px',
        4: '16px',
        5: '20px',
        6: '24px',
        7: '28px',
        8: '32px',
        9: '36px',
        10: '40px',
        11: '44px',
        12: '48px',
        14: '56px',
        16: '64px',
        20: '80px',
        24: '96px',
        28: '112px',
        32: '128px',
      },
      borderRadius: {
        none: '0px',
        sm: '4px',
        DEFAULT: '8px',
        md: '12px',
        lg: '16px',
        xl: '20px',
        '2xl': '24px',
        '3xl': '32px',
        full: '9999px',
      },
      boxShadow: {
        'card':           'var(--shadow-card)',
        'card-hover':     'var(--shadow-card-hover)',
        'raised':         'var(--shadow-raised)',
        'floating':       'var(--shadow-float)',
        'floating-hover': 'var(--shadow-float)',
      },
      backgroundImage: {
        'gradient-accent': 'var(--gradient-accent)',
      },
      transitionTimingFunction: {
        'ease-out-expo': 'cubic-bezier(0.16, 1, 0.3, 1)',
        'ease-spring':   'cubic-bezier(0.34, 1.56, 0.64, 1)',
      },
      transitionDuration: {
        '150': '150ms',
        '200': '200ms',
        '300': '300ms',
      },
      animation: {
        'shimmer': 'shimmer 2s linear infinite',
        'fade-in': 'fadeIn 200ms ease-out',
        'slide-up': 'slideUp 200ms ease-out',
        'slide-in-right': 'slideInRight 250ms cubic-bezier(0.16, 1, 0.3, 1)',
        'slide-in-left': 'slideInLeft 250ms cubic-bezier(0.16, 1, 0.3, 1)',
        'pulse-slow': 'pulse 3s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'glow-pulse': 'glowPulse 8s ease-in-out infinite',
        'flicker': 'flicker 4s infinite normal',
        'radar-sweep': 'radarSweep 2.6s linear infinite',
        'radar-blip': 'radarBlip 2.6s ease-out infinite',
        'radar-ring': 'radarRing 2.6s ease-out infinite',
      },
      keyframes: {
        shimmer: {
          '100%': { transform: 'translateX(200%)' },
        },
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        slideUp: {
          '0%': { opacity: '0', transform: 'translateY(8px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        slideInRight: {
          '0%': { opacity: '0', transform: 'translateX(100%)' },
          '100%': { opacity: '1', transform: 'translateX(0)' },
        },
        slideInLeft: {
          '0%': { opacity: '0', transform: 'translateX(-100%)' },
          '100%': { opacity: '1', transform: 'translateX(0)' },
        },
        glowPulse: {
          '0%, 100%': { boxShadow: 'var(--glow-accent)' },
          '50%':       { boxShadow: 'none' },
        },
        flicker: {
          '0%, 19.999%, 22%, 62.999%, 64%, 64.999%, 70%, 100%': {
            opacity: '1',
            filter: 'drop-shadow(0 0 6px rgba(16, 185, 129, 0.6))',
          },
          '20%, 21.999%, 63%, 63.999%, 65%, 69.999%': {
            opacity: '0.3',
            filter: 'none',
          },
        },
        radarSweep: {
          '0%':   { transform: 'rotate(0deg)' },
          '100%': { transform: 'rotate(360deg)' },
        },
        radarBlip: {
          '0%, 100%': { opacity: '0.25', transform: 'scale(0.85)' },
          '8%':       { opacity: '1', transform: 'scale(1.35)' },
          '40%':      { opacity: '0.55', transform: 'scale(1)' },
        },
        radarRing: {
          '0%':   { transform: 'scale(0.35)', opacity: '0.55' },
          '80%':  { opacity: '0' },
          '100%': { transform: 'scale(1)', opacity: '0' },
        },
      },
      maxWidth: {
        'dashboard': '1200px',
      },
    },
  },
  plugins: [
    require('@tailwindcss/typography'),
  ],
};

export default config;
