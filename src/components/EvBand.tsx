import type { ReactNode } from 'react';

export type EvBandVariant = 'coral' | 'charcoal' | 'obsidian' | 'footer';

interface EvBandProps {
  id?: string;
  title: string;
  variant: EvBandVariant;
  children: ReactNode;
  className?: string;
}

const BAND_CLASS: Record<EvBandVariant, string> = {
  coral: 'ev-band-coral',
  charcoal: 'ev-band-charcoal',
  obsidian: 'ev-band-obsidian',
  footer: 'ev-band-footer',
};

const RIBBON_CLASS: Record<EvBandVariant, string> = {
  coral: 'ev-ribbon-coral',
  charcoal: 'ev-ribbon-charcoal',
  obsidian: 'ev-ribbon-obsidian',
  footer: 'ev-ribbon-footer',
};

export function EvBand({ id, title, variant, children, className = '' }: EvBandProps) {
  return (
    <section id={id} className={`ev-band ${BAND_CLASS[variant]} ${className}`}>
      <div className={`ev-ribbon ${RIBBON_CLASS[variant]}`}>{title}</div>
      <div className="ev-container">{children}</div>
    </section>
  );
}
