import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { HelpCircle } from 'lucide-react';

interface InfoTooltipProps {
  label?: ReactNode;
  title?: string;
  description: string;
  align?: 'left' | 'right' | 'center';
  className?: string;
}

/**
 * Portal-rendered hover/focus tooltip that never gets clipped inside
 * overflow-x-auto tables or panels.
 */
export function InfoTooltip({
  label,
  title,
  description,
  align = 'left',
  className = '',
}: InfoTooltipProps) {
  const triggerRef = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; placement: 'top' | 'bottom' } | null>(
    null
  );

  const updatePosition = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const tooltipWidth = 280;
    const margin = 12;
    const showBelow = rect.top < 140;
    let left = rect.left + rect.width / 2 - tooltipWidth / 2;
    left = Math.max(margin, Math.min(window.innerWidth - tooltipWidth - margin, left));
    const top = showBelow ? rect.bottom + 8 : rect.top - 8;
    setCoords({ top, left, placement: showBelow ? 'bottom' : 'top' });
  };

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const handleScrollOrResize = () => updatePosition();
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [open]);

  const justifyClass =
    align === 'right' ? 'justify-end' : align === 'center' ? 'justify-center' : 'justify-start';

  return (
    <span
      ref={triggerRef}
      tabIndex={0}
      onMouseEnter={() => {
        updatePosition();
        setOpen(true);
      }}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => {
        updatePosition();
        setOpen(true);
      }}
      onBlur={() => setOpen(false)}
      className={`inline-flex items-center gap-1 cursor-help focus:outline-none ${justifyClass} ${className}`}
    >
      {label}
      <HelpCircle
        className="h-3.5 w-3.5 shrink-0 text-[#7E8594] transition-colors hover:text-[#FACC15]"
        aria-hidden="true"
      />
      {open &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="tooltip"
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              width: 280,
              transform: coords.placement === 'top' ? 'translateY(-100%)' : 'translateY(0)',
              zIndex: 9999,
            }}
            className="pointer-events-none rounded border border-white/18 bg-[#0C0F16]/98 px-3.5 py-2.5 text-left normal-case tracking-normal shadow-2xl"
          >
            {title && (
              <div className="mb-1 text-[11px] font-bold uppercase tracking-[0.12em] text-[#FACC15]">
                {title}
              </div>
            )}
            <p className="text-xs font-normal leading-relaxed text-[#D8DCE5]">{description}</p>
          </div>,
          document.body
        )}
    </span>
  );
}
