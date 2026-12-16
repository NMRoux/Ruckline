import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Loader2, Search, X } from 'lucide-react';

export interface SearchableOption {
  value: string | number;
  label: string;
  sublabel?: string;
  metric?: string;
  metricTone?: 'blue' | 'yellow' | 'red' | 'white';
  keywords?: string;
}

interface SearchableSelectProps {
  label?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  options: SearchableOption[];
  value: string | number | null;
  onChange: (value: string | number) => void;
  onSearchChange?: (query: string) => void;
  loading?: boolean;
  emptyMessage?: string;
  accent?: 'blue' | 'red' | 'yellow';
  className?: string;
}

export function SearchableSelect({
  label,
  placeholder = 'Select an option...',
  searchPlaceholder = 'Type to search...',
  options,
  value,
  onChange,
  onSearchChange,
  loading = false,
  emptyMessage = 'No matching items found.',
  accent = 'red',
  className = '',
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  const handleQueryChange = (next: string) => {
    setQuery(next);
    if (onSearchChange) onSearchChange(next);
  };

  const selectedOption = useMemo(
    () => options.find((o) => String(o.value) === String(value)) || null,
    [options, value]
  );

  const filtered = useMemo(() => {
    if (onSearchChange) return options;
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.sublabel && o.sublabel.toLowerCase().includes(q)) ||
        (o.keywords && o.keywords.toLowerCase().includes(q))
    );
  }, [options, query, onSearchChange]);

  const activeBorder =
    accent === 'blue'
      ? 'border-[#3B82F6]'
      : accent === 'yellow'
      ? 'border-[#FACC15]'
      : 'border-[#E05A53]';

  const metricClass = (tone?: SearchableOption['metricTone']) => {
    if (tone === 'yellow') return 'text-[#FACC15]';
    if (tone === 'red') return 'text-[#EE6C65]';
    if (tone === 'blue') return 'text-[#60A5FA]';
    return 'text-[#F4F5F7]';
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {label && (
        <label className="mb-2 block text-xs font-bold tracking-[0.14em] uppercase text-[#C4CAD6]">
          {label}
        </label>
      )}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`ev-input flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors cursor-pointer ${
          open ? activeBorder : 'hover:border-white/30'
        }`}
      >
        <div className="min-w-0 flex-1">
          {selectedOption ? (
            <div className="flex items-baseline justify-between gap-3">
              <div className="min-w-0 truncate text-sm font-bold text-white">
                {selectedOption.label}
                {selectedOption.sublabel && (
                  <span className="ml-2 text-xs font-normal text-[#9DA4B2]">
                    · {selectedOption.sublabel}
                  </span>
                )}
              </div>
              {selectedOption.metric && (
                <span
                  className={`tabular-data text-xs font-bold shrink-0 ${metricClass(
                    selectedOption.metricTone
                  )}`}
                >
                  {selectedOption.metric}
                </span>
              )}
            </div>
          ) : (
            <span className="text-sm text-[#7E8594]">{placeholder}</span>
          )}
        </div>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[#9DA4B2] transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div className="absolute right-0 left-0 z-50 mt-1.5 overflow-hidden rounded-md border border-white/15 bg-[#151923] shadow-2xl">
          <div className="border-b border-white/10 bg-[#10131B] p-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#8E95A4]" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => handleQueryChange(e.target.value)}
                placeholder={searchPlaceholder}
                className="ev-input w-full py-2 pr-8 pl-9 text-xs text-white placeholder:text-[#7E8594]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => handleQueryChange('')}
                  className="absolute top-2 right-2.5 p-0.5 text-[#8E95A4] hover:text-white cursor-pointer"
                  aria-label="Clear search"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto divide-y divide-white/5 bg-[#151923]">
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#9DA4B2]">
                <Loader2 className="h-4 w-4 animate-spin text-[#E05A53]" />
                Searching database...
              </div>
            ) : filtered.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#8E95A4]">{emptyMessage}</div>
            ) : (
              filtered.map((opt) => {
                const isSelected = String(opt.value) === String(value);
                return (
                  <button
                    key={String(opt.value)}
                    type="button"
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors cursor-pointer ${
                      isSelected ? 'bg-[#E05A53]/20 text-white' : 'hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-[#E05A53]" />}
                        <span className="truncate text-sm font-semibold text-white">
                          {opt.label}
                        </span>
                      </div>
                      {opt.sublabel && (
                        <div className="mt-0.5 truncate text-[11px] text-[#9DA4B2]">
                          {opt.sublabel}
                        </div>
                      )}
                    </div>
                    {opt.metric && (
                      <span
                        className={`tabular-data text-xs font-bold shrink-0 ${metricClass(
                          opt.metricTone
                        )}`}
                      >
                        {opt.metric}
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
