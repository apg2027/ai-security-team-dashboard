'use client';

import React from 'react';
import { Reveal } from './Reveal';
import { cn } from '@/lib/utils';

interface StaggerProps {
  children: React.ReactNode;
  className?: string;
  step?: number;
  y?: number;
}

export function Stagger({ children, className, step = 0.08, y = 14 }: StaggerProps) {
  const items = React.Children.toArray(children);

  return (
    <div className={cn(className)}>
      {items.map((child, index) => (
        <Reveal key={index} delay={index * step} y={y}>
          {child}
        </Reveal>
      ))}
    </div>
  );
}
