import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Loader2, Radio } from 'lucide-react';
import type {
  MatchSummary,
  ModelMatchPrediction,
  RugbyScope,
  TeamSummary,
} from '../types/rugby.ts';
import { AiBriefingPanel } from './AiBriefingPanel.tsx';
import { EvBand } from './EvBand.tsx';
import { SearchableSelect, type SearchableOption } from './SearchableSelect.tsx';

interface MatchAnalysisResponse {
  match: MatchSummary;
  homeTeam: TeamSummary | null;
  awayTeam: TeamSummary | null;
  predictions: ModelMatchPrediction[];
  headToHead: {
    totalMeetings: number;
    homeWins: number;
    draws: number;
    awayWins: number;
    avgHomePoints: number;
    avgAwayPoints: number;
    recentMeetings: MatchSummary[];
  };
}

interface UpcomingMatchesViewProps {
  scope: RugbyScope;
}

const MATCH_BACKDROP_IMG = '/src/assets/images/rugby_match_backdrop_1797455013929.jpg';

export function UpcomingMatchesView({ scope }: UpcomingMatchesViewProps) {
  const [fixtures, setFixtures] = useState<MatchSummary[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [analysis, setAnalysis] = useState<MatchAnalysisResponse | null>(null);
  const [selectedModelIds, setSelectedModelIds] = useState<number[]>([]);
  const [liveOnly, setLiveOnly] = useState(false);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingAnalysis, setLoadingAnalysis] = useState(false);
  const [backdropFailed, setBackdropFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setLoadingList(true);
    fetch(`/api/matches/upcoming?scope=${encodeURIComponent(scope)}`)
      .then((r) => r.json())
      .then((json) => {
        if (!active) return;
        const list: MatchSummary[] = json.matches || [];
        setFixtures(list);
        if (!selectedId || !list.some((m) => m.id === selectedId)) {
          setSelectedId(list[0]?.id ?? null);
        }
      })
      .finally(() => {
        if (active) setLoadingList(false);
      });
    return () => {
      active = false;
    };
  }, [scope]);

  useEffect(() => {
    if (!selectedId) {
      setAnalysis(null);
      return;
    }
    let active = true;
    setLoadingAnalysis(true);
    fetch(`/api/matches/upcoming/${selectedId}/analysis`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json: MatchAnalysisResponse | null) => {
        if (!active || !json) return;
        setAnalysis(json);
        setSelectedModelIds((prev) => {
          const available = json.predictions.map((p) => p.model_id);
          const kept = prev.filter((id) => available.includes(id));
          return kept.length > 0 ? kept : available;
        });
      })
      .finally(() => {
        if (active) setLoadingAnalysis(false);
      });
    return () => {
      active = false;
    };
  }, [selectedId]);

  const displayedFixtures = useMemo(
    () => (liveOnly ? fixtures.filter((f) => f.status === 'live') : fixtures),
    [fixtures, liveOnly]
  );

  const fixtureOptions: SearchableOption[] = useMemo(
    () =>
      displayedFixtures.map((fx) => ({
        value: fx.id,
        label: `${fx.homeTeamName} vs ${fx.awayTeamName}`,
        sublabel: `${fx.competitionName} · ${
          fx.status === 'live' ? `LIVE ${fx.liveClock || 'In Play'}` : fx.matchDate
        }`,
        metric:
          fx.status === 'live'
            ? `${fx.homeScore ?? 0}–${fx.awayScore ?? 0}`
            : fx.marketOddsHome && fx.marketOddsAway
            ? `H ${fx.marketOddsHome.toFixed(2)} · A ${fx.marketOddsAway.toFixed(2)}`
            : fx.matchDate,
        metricTone: fx.status === 'live' ? 'red' : 'yellow',
        keywords: `${fx.competitionName} ${fx.venueName || ''} ${fx.homeShortName} ${fx.awayShortName}`,
      })),
    [displayedFixtures]
  );

  const toggleModel = (modelId: number) => {
    setSelectedModelIds((prev) => {
      if (prev.includes(modelId)) {
        return prev.length > 1 ? prev.filter((id) => id !== modelId) : prev;
      }
      return [...prev, modelId];
    });
  };

  const activePredictions = (analysis?.predictions || []).filter((p) =>
    selectedModelIds.includes(p.model_id)
  );

  const consensus =
    activePredictions.length > 0
      ? {
          homeProb:
            activePredictions.reduce((s, p) => s + p.home_win_prob, 0) / activePredictions.length,
          drawProb:
            activePredictions.reduce((s, p) => s + p.draw_prob, 0) / activePredictions.length,
          awayProb:
            activePredictions.reduce((s, p) => s + p.away_win_prob, 0) / activePredictions.length,
          homeScore: Math.round(
            activePredictions.reduce((s, p) => s + p.predicted_home_score, 0) /
              activePredictions.length
          ),
          awayScore: Math.round(
            activePredictions.reduce((s, p) => s + p.predicted_away_score, 0) /
              activePredictions.length
          ),
          confidence:
            activePredictions.reduce((s, p) => s + p.confidence_score, 0) /
            activePredictions.length,
        }
      : null;

  const comparisonChartData = activePredictions.map((p) => ({
    model: p.model_name.length > 18 ? `${p.model_name.slice(0, 17)}…` : p.model_name,
    Home: Number((p.home_win_prob * 100).toFixed(1)),
    Draw: Number((p.draw_prob * 100).toFixed(1)),
    Away: Number((p.away_win_prob * 100).toFixed(1)),
  }));

  return (
    <div>
      {/* Band 1: Fixture Selector & Floodlit Matchup Hero */}
      <EvBand title="Fixture & Matchup Center" variant="charcoal">
        <div className="space-y-6">
          {/* Top Fixture Selector Bar */}
          <div className="ev-panel p-5">
            <div className="grid grid-cols-1 items-end gap-4 lg:grid-cols-12">
              <div className="lg:col-span-9">
                <SearchableSelect
                  label={`Select Upcoming or Live Fixture (${displayedFixtures.length} available)`}
                  placeholder="Choose a match for odds, predictions & H2H..."
                  searchPlaceholder="Search by team, competition, or venue..."
                  options={fixtureOptions}
                  value={selectedId}
                  onChange={(val) => setSelectedId(Number(val))}
                  loading={loadingList}
                  emptyMessage={
                    liveOnly
                      ? 'No matches are currently in play. Toggle off Live Only to inspect scheduled fixtures.'
                      : 'No upcoming fixtures available for this scope.'
                  }
                  accent="red"
                />
              </div>
              <div className="flex items-center justify-end lg:col-span-3">
                <button
                  type="button"
                  onClick={() => setLiveOnly((v) => !v)}
                  className={`ev-btn w-full lg:w-auto ${
                    liveOnly ? 'ev-btn-style1' : 'ev-btn-style3'
                  }`}
                >
                  <Radio className="h-3.5 w-3.5" />
                  {liveOnly ? 'Live Only' : 'Filter Live'}
                </button>
              </div>
            </div>
          </div>

          {loadingAnalysis && (
            <div className="ev-panel flex items-center justify-center py-24 text-sm text-[#C4C9D4]">
              <Loader2 className="mr-2.5 h-5 w-5 animate-spin text-[#E05A53]" />
              Running Python multi-model inference &amp; head-to-head analysis...
            </div>
          )}

          {!loadingAnalysis && analysis && (
            <div className="ev-panel relative overflow-hidden">
              {!backdropFailed ? (
                <img
                  src={MATCH_BACKDROP_IMG}
                  alt="Rugby ball on floodlit stadium turf"
                  referrerPolicy="no-referrer"
                  onError={() => setBackdropFailed(true)}
                  className="absolute inset-0 h-full w-full object-cover object-center opacity-25"
                />
              ) : (
                <div className="absolute inset-0 bg-gradient-to-br from-[#172554] via-[#0F1218] to-[#451314]" />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-[#0F1218] via-[#0F1218]/80 to-[#0F1218]/55" />

              <div className="relative p-6 sm:p-8 lg:p-10">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#C4C9D4]">
                  <span className="font-semibold uppercase tracking-[0.12em]">
                    {analysis.match.competitionName} · {analysis.match.competitionTier}
                    {analysis.match.venueName ? ` · ${analysis.match.venueName}` : ''}
                  </span>
                  <span
                    className={`tabular-data font-bold uppercase tracking-[0.14em] ${
                      analysis.match.status === 'live' ? 'text-[#EE6C65]' : 'text-[#FACC15]'
                    }`}
                  >
                    {analysis.match.status === 'live'
                      ? `LIVE · ${analysis.match.liveClock || 'In Play'}`
                      : `Scheduled · ${analysis.match.matchDate}`}
                  </span>
                </div>

                <div className="mt-7 grid grid-cols-3 items-center gap-4 text-center">
                  <div>
                    <div className="text-xl font-extrabold text-[#60A5FA] sm:text-3xl">
                      {analysis.match.homeTeamName}
                    </div>
                    <div className="mt-1.5 tabular-data text-xs text-[#C4C9D4]">
                      Elo {analysis.homeTeam?.eloRating.toFixed(0) ?? '—'} · Norm{' '}
                      {analysis.homeTeam?.avgNormalizedScore.toFixed(1) ?? '—'}
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#9DA4B2]">
                      {analysis.match.status === 'live' ? 'Live Score' : 'Model Consensus'}
                    </div>
                    <div className="mt-1.5 tabular-data text-3xl font-extrabold text-[#FACC15] sm:text-5xl">
                      {analysis.match.status === 'live'
                        ? `${analysis.match.homeScore ?? 0} – ${analysis.match.awayScore ?? 0}`
                        : consensus
                        ? `${consensus.homeScore} – ${consensus.awayScore}`
                        : 'vs'}
                    </div>
                    {consensus && (
                      <div className="mt-1.5 tabular-data text-xs font-bold text-white">
                        Confidence {consensus.confidence.toFixed(0)}%
                      </div>
                    )}
                  </div>

                  <div>
                    <div className="text-xl font-extrabold text-[#EE6C65] sm:text-3xl">
                      {analysis.match.awayTeamName}
                    </div>
                    <div className="mt-1.5 tabular-data text-xs text-[#C4C9D4]">
                      Elo {analysis.awayTeam?.eloRating.toFixed(0) ?? '—'} · Norm{' '}
                      {analysis.awayTeam?.avgNormalizedScore.toFixed(1) ?? '—'}
                    </div>
                  </div>
                </div>

                {/* Consensus Win Probability Bar */}
                {consensus && (
                  <div className="mt-8">
                    <div className="mb-2 flex justify-between tabular-data text-xs font-bold">
                      <span className="text-[#60A5FA]">
                        {analysis.match.homeShortName} {(consensus.homeProb * 100).toFixed(1)}%
                      </span>
                      <span className="text-[#FACC15]">
                        Draw {(consensus.drawProb * 100).toFixed(1)}%
                      </span>
                      <span className="text-[#EE6C65]">
                        {analysis.match.awayShortName} {(consensus.awayProb * 100).toFixed(1)}%
                      </span>
                    </div>
                    <div className="flex h-3 overflow-hidden rounded-full bg-[#11141C] ring-1 ring-white/12">
                      <div
                        style={{ width: `${consensus.homeProb * 100}%` }}
                        className="bg-[#3B82F6]"
                      />
                      <div
                        style={{ width: `${consensus.drawProb * 100}%` }}
                        className="bg-[#FACC15]"
                      />
                      <div
                        style={{ width: `${consensus.awayProb * 100}%` }}
                        className="bg-[#E05A53]"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </EvBand>

      {/* Band 2: Multi-Model Predictions, Market Odds Edge & Comparison Chart */}
      {!loadingAnalysis && analysis && (
        <EvBand title="Multi-Model Odds & Edge" variant="obsidian">
          <div className="ev-panel p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/8 pb-4">
              <div>
                <h2 className="text-lg font-bold text-white">
                  Multi-Model Predictions, Confidence &amp; Market Odds Edge
                </h2>
                <p className="mt-1 text-xs text-[#9DA4B2]">
                  Market Odds ·{' '}
                  <span className="font-bold text-[#60A5FA]">
                    Home {analysis.match.marketOddsHome?.toFixed(2) ?? '—'}
                  </span>{' '}
                  ·{' '}
                  <span className="font-bold text-[#FACC15]">
                    Draw {analysis.match.marketOddsDraw?.toFixed(2) ?? '—'}
                  </span>{' '}
                  ·{' '}
                  <span className="font-bold text-[#EE6C65]">
                    Away {analysis.match.marketOddsAway?.toFixed(2) ?? '—'}
                  </span>
                </p>
              </div>
            </div>

            {/* Model Toggle Controls */}
            <div className="mt-4 flex flex-wrap gap-2">
              {analysis.predictions.map((p) => {
                const selected = selectedModelIds.includes(p.model_id);
                return (
                  <button
                    key={p.model_id}
                    type="button"
                    onClick={() => toggleModel(p.model_id)}
                    className={`rounded px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                      selected
                        ? 'bg-[#E05A53] text-white'
                        : 'border border-white/10 bg-[#131720] text-[#9DA4B2] hover:text-white'
                    }`}
                  >
                    {p.model_name}
                  </button>
                );
              })}
            </div>

            <div className="mt-5 overflow-x-auto rounded border border-white/8">
              <table className="ev-table">
                <thead>
                  <tr>
                    <th>Trained Model</th>
                    <th className="text-right">Pred Score</th>
                    <th className="text-right">H / D / A Prob</th>
                    <th className="text-right">Fair Odds (H/A)</th>
                    <th className="text-right">Value Edge</th>
                    <th className="text-right">Confidence</th>
                  </tr>
                </thead>
                <tbody>
                  {activePredictions.map((p) => {
                    const bestEdge =
                      (p.value_edge_home_pct ?? -99) >= (p.value_edge_away_pct ?? -99)
                        ? { side: analysis.match.homeShortName, val: p.value_edge_home_pct }
                        : { side: analysis.match.awayShortName, val: p.value_edge_away_pct };
                    return (
                      <tr key={p.model_id}>
                        <td>
                          <div className="font-semibold text-white">{p.model_name}</div>
                          <div className="text-[11px] text-[#9DA4B2]">
                            {p.algorithm}
                            {p.accuracy ? ` · ${p.accuracy.toFixed(1)}% backtest acc` : ''}
                          </div>
                        </td>
                        <td className="text-right tabular-data font-bold text-white whitespace-nowrap">
                          {p.predicted_home_score}–{p.predicted_away_score}
                        </td>
                        <td className="text-right tabular-data text-[#C4C9D4] whitespace-nowrap">
                          <span className="text-[#60A5FA]">
                            {(p.home_win_prob * 100).toFixed(0)}%
                          </span>{' '}
                          / {(p.draw_prob * 100).toFixed(0)}% /{' '}
                          <span className="text-[#EE6C65]">
                            {(p.away_win_prob * 100).toFixed(0)}%
                          </span>
                        </td>
                        <td className="text-right tabular-data text-[#C4C9D4] whitespace-nowrap">
                          {p.fair_odds_home.toFixed(2)} / {p.fair_odds_away.toFixed(2)}
                        </td>
                        <td
                          className={`text-right tabular-data font-bold whitespace-nowrap ${
                            bestEdge.val !== null && bestEdge.val > 0
                              ? 'text-[#FACC15]'
                              : 'text-[#7E8594]'
                          }`}
                        >
                          {bestEdge.val !== null
                            ? `${bestEdge.side} ${bestEdge.val > 0 ? '+' : ''}${bestEdge.val.toFixed(
                                1
                              )}%`
                            : '—'}
                        </td>
                        <td className="text-right tabular-data font-bold text-[#FACC15]">
                          {p.confidence_score.toFixed(1)}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {comparisonChartData.length > 0 && (
              <div className="mt-6 h-60 w-full border-t border-white/8 pt-5">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={comparisonChartData}>
                    <CartesianGrid stroke="rgba(255,255,255,0.07)" strokeDasharray="3 3" />
                    <XAxis dataKey="model" stroke="#9DA4B2" fontSize={11} />
                    <YAxis stroke="#9DA4B2" fontSize={11} domain={[0, 100]} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#131720',
                        borderColor: '#3B82F6',
                        color: '#F4F5F7',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar dataKey="Home" name={analysis.match.homeTeamName} fill="#3B82F6" />
                    <Bar dataKey="Away" name={analysis.match.awayTeamName} fill="#E05A53" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </EvBand>
      )}

      {/* Band 3: Historical Head-to-Head & On-Request Pre-Match Brief */}
      {!loadingAnalysis && analysis && (
        <EvBand title="Head-to-Head & Pre-Match Brief" variant="charcoal">
          <div className="space-y-6">
            <div className="ev-panel p-6">
              <div className="border-b border-white/8 pb-4">
                <h2 className="text-lg font-bold text-white">Historical Head-to-Head Record</h2>
                <p className="mt-1 tabular-data text-xs text-[#9DA4B2]">
                  {analysis.headToHead.totalMeetings} recorded meetings in rugbydata v3 ·{' '}
                  <span className="font-bold text-[#60A5FA]">
                    {analysis.match.homeTeamName} {analysis.headToHead.homeWins}W
                  </span>{' '}
                  · Draws {analysis.headToHead.draws} ·{' '}
                  <span className="font-bold text-[#EE6C65]">
                    {analysis.match.awayTeamName} {analysis.headToHead.awayWins}W
                  </span>
                </p>
              </div>

              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-3 text-center">
                <div className="ev-panel-deep p-4">
                  <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#60A5FA]">
                    {analysis.match.homeShortName} Avg Pts
                  </div>
                  <div className="mt-1.5 tabular-data text-2xl font-extrabold text-white">
                    {analysis.headToHead.avgHomePoints.toFixed(1)}
                  </div>
                </div>
                <div className="ev-panel-deep p-4">
                  <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9DA4B2]">
                    Meetings Recorded
                  </div>
                  <div className="mt-1.5 tabular-data text-2xl font-extrabold text-[#FACC15]">
                    {analysis.headToHead.totalMeetings}
                  </div>
                </div>
                <div className="ev-panel-deep p-4">
                  <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#EE6C65]">
                    {analysis.match.awayShortName} Avg Pts
                  </div>
                  <div className="mt-1.5 tabular-data text-2xl font-extrabold text-white">
                    {analysis.headToHead.avgAwayPoints.toFixed(1)}
                  </div>
                </div>
              </div>

              {analysis.headToHead.recentMeetings.length === 0 ? (
                <p className="py-7 text-center text-xs text-[#9DA4B2]">
                  No direct historical meetings recorded in the current dataset window between these
                  two sides. Predictions rely on Elo, Glicko-2, attack/defense intensity, and
                  normalized team scores.
                </p>
              ) : (
                <div className="mt-5 overflow-x-auto rounded border border-white/8">
                  <table className="ev-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Competition</th>
                        <th>Match</th>
                        <th className="text-right">Score</th>
                        <th className="text-right">Norm H / A</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analysis.headToHead.recentMeetings.map((m) => (
                        <tr key={m.id}>
                          <td className="tabular-data text-[#9DA4B2] whitespace-nowrap">
                            {m.matchDate}
                          </td>
                          <td className="text-[#9DA4B2]">{m.competitionName}</td>
                          <td className="font-semibold text-white">
                            {m.homeTeamName} vs {m.awayTeamName}
                          </td>
                          <td className="text-right tabular-data font-bold text-white whitespace-nowrap">
                            {m.homeScore}–{m.awayScore}
                          </td>
                          <td className="text-right tabular-data font-bold text-[#FACC15] whitespace-nowrap">
                            {m.homeNormalizedScore !== null
                              ? m.homeNormalizedScore.toFixed(1)
                              : '—'}{' '}
                            /{' '}
                            {m.awayNormalizedScore !== null
                              ? m.awayNormalizedScore.toFixed(1)
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Optional ON-REQUEST Pre-Match News & Commentary Analysis */}
            <AiBriefingPanel
              entityType="match"
              entityKey={`match_${analysis.match.id}`}
              entityLabel={`${analysis.match.homeTeamName} vs ${analysis.match.awayTeamName} (${analysis.match.competitionName})`}
              statsContext={`Upcoming ${analysis.match.competitionName} fixture on ${analysis.match.matchDate}. ${analysis.match.homeTeamName} (Elo ${analysis.homeTeam?.eloRating ?? 'N/A'}, Norm Score ${analysis.homeTeam?.avgNormalizedScore ?? 'N/A'}) vs ${analysis.match.awayTeamName} (Elo ${analysis.awayTeam?.eloRating ?? 'N/A'}, Norm Score ${analysis.awayTeam?.avgNormalizedScore ?? 'N/A'}). Market odds H:${analysis.match.marketOddsHome ?? '-'} D:${analysis.match.marketOddsDraw ?? '-'} A:${analysis.match.marketOddsAway ?? '-'}. H2H record: ${analysis.headToHead.homeWins}W-${analysis.headToHead.draws}D-${analysis.headToHead.awayWins}L across ${analysis.headToHead.totalMeetings} meetings. Consensus predicted score: ${consensus ? `${consensus.homeScore}-${consensus.awayScore}` : 'N/A'}.`}
            />
          </div>
        </EvBand>
      )}
    </div>
  );
}
