'use client';

import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { buttonClasses, type MarketingButtonSize, type MarketingButtonVariant } from './buttonClasses';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: MarketingButtonVariant;
  size?: MarketingButtonSize;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant = 'primary', size = 'md', children, ...props },
  ref,
) {
  return (
    <button ref={ref} className={buttonClasses(variant, size, className)} {...props}>
      {children}
    </button>
  );
});
