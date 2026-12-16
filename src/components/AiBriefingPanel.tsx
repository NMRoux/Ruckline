import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { ExternalLink, FileText, Loader2, RefreshCw } from 'lucide-react';
import { optionalAuthFetch } from '../lib/firebase.ts';
import type { AiBriefingResult } from '../types/rugby.ts';

interface AiBriefingPanelProps {
  entityType: 'category' | 'team' | 'competition' | 'player' | 'match';
  entityKey: string;
  entityLabel: string;
  statsContext: string;
  compact?: boolean;
}

export function AiBriefingPanel({
  entityType,
  entityKey,
  entityLabel,
  statsContext,
  compact = false,
}: AiBriefingPanelProps) {
  const [briefing, setBriefing] = useState<AiBriefingResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setError(null);
    setBriefing(null);

    fetch(`/api/briefings/${encodeURIComponent(entityType)}/${encodeURIComponent(entityKey)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data?.briefing) {
          setBriefing(data.briefing);
        }
      })
      .catch(() => {
        // Ignore silent cache lookup failure
      });

    return () => {
      active = false;
    };
  }, [entityType, entityKey]);

  const handleAnalyze = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await optionalAuthFetch('/api/briefings/analyze', {
        method: 'POST',
        body: JSON.stringify({
          entityType,
          entityKey,
          entityLabel,
          statsContext,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to generate analysis.');
      }
      setBriefing(data.briefing);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run news & commentary analysis.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="ev-panel p-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
        <div className="min-w-0">
          <h3 className="text-base font-bold tracking-wide text-white">
            News, Analytics & Commentary Brief
          </h3>
          <p className="mt-0.5 text-xs text-[#9DA4B2]">
            <span className="font-semibold text-[#E05A53]">{entityLabel}</span> · On-request live
            journalism & pgvector retrieval
          </p>
        </div>

        <button
          type="button"
          onClick={handleAnalyze}
          disabled={loading}
          className="ev-btn ev-btn-style1 px-5 py-2.5 text-[11px] shrink-0"
        >
          {loading ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Analyzing Sources
            </>
          ) : briefing ? (
            <>
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh Analysis
            </>
          ) : (
            <>
              <FileText className="h-3.5 w-3.5" />
              Analyze News & Commentary
            </>
          )}
        </button>
      </div>

      {error && (
        <div className="mt-4 rounded border border-[#E05A53]/50 bg-[#E05A53]/15 px-4 py-3 text-xs font-medium text-red-100">
          {error}
        </div>
      )}

      {!briefing && !loading && !error && (
        <p className="mt-4 text-sm leading-relaxed text-[#A0A6B2]">
          Click <span className="font-bold text-white">Analyze News & Commentary</span> to query
          indexed rugby articles in PostgreSQL and live sports journalism for a concise tactical
          briefing on <span className="font-semibold text-[#FACC15]">{entityLabel}</span>.
        </p>
      )}

      {loading && (
        <div className="mt-4 space-y-2.5">
          <div className="h-3.5 w-3/4 animate-pulse rounded bg-white/10" />
          <div className="h-3.5 w-full animate-pulse rounded bg-white/10" />
          <div className="h-3.5 w-5/6 animate-pulse rounded bg-white/10" />
        </div>
      )}

      {briefing && !loading && (
        <div className="mt-5 space-y-4">
          <div
            className={`prose prose-invert max-w-none leading-relaxed text-[#D7DCE5] [&_h3]:mt-4 [&_h3]:mb-1.5 [&_h3]:text-sm [&_h3]:font-bold [&_h3]:tracking-wide [&_h3]:text-[#E05A53] [&_strong]:text-white [&_p]:mb-2.5 [&_ul]:list-disc [&_ul]:pl-5 [&_li]:mb-1.5 ${
              compact ? 'text-[13px]' : 'text-sm'
            }`}
          >
            <ReactMarkdown>{briefing.contentMarkdown}</ReactMarkdown>
          </div>

          <div className="border-t border-white/10 pt-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#8E95A4]">
              <span>
                Grounded with{' '}
                <span className="font-bold text-[#60A5FA]">{briefing.vectorMatchesCount}</span>{' '}
                semantic vector article{briefing.vectorMatchesCount === 1 ? '' : 's'} & live search
              </span>
              <span className="tabular-data">
                Updated {new Date(briefing.createdAt).toLocaleString()}
              </span>
            </div>

            {briefing.citations && briefing.citations.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
                {briefing.citations.map((c, idx) => (
                  <a
                    key={`${c.url}-${idx}`}
                    href={c.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#60A5FA] transition-colors hover:text-[#E05A53]"
                  >
                    <ExternalLink className="h-3 w-3 shrink-0" />
                    <span className="max-w-[260px] truncate">{c.title}</span>
                    {c.source && <span className="text-[#7E8594]">· {c.source}</span>}
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
