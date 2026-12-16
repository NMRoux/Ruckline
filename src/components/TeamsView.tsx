import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Loader2 } from 'lucide-react';
import type { MatchSummary, RugbyScope, TeamSummary } from '../types/rugby.ts';
import { AiBriefingPanel } from './AiBriefingPanel.tsx';
import { EvBand } from './EvBand.tsx';
import { SearchableSelect, type SearchableOption } from './SearchableSelect.tsx';
import { SquadScoreModal } from './SquadScoreModal.tsx';

interface TeamDetailResponse {
  team: TeamSummary;
  trajectory: Array<{
    matchId: number;
    date: string;
    opponent: string;
    opponentFull: string;
    pointsFor: number;
    pointsAgainst: number;
    margin: number;
    normalizedScore: number;
    recordedPlayers: number;
    carries: number;
    tacklesMade: number;
    lineBreaks: number;
    turnoversWon: number;
  }>;
  recentMatches: MatchSummary[];
  squadLeaders: Array<{
    id: number;
    name: string;
    primaryPosition: string;
    positionGroup: string;
    appearances: number;
    avgPersonalScore: number;
    totalTries: number;
    avgTackles: number;
    avgMeters: number;
  }>;
}

interface TeamsViewProps {
  scope: RugbyScope;
  initialTeamId: number | null;
  onSelectPlayer: (playerId: number) => void;
}

export function TeamsView({ scope, initialTeamId, onSelectPlayer }: TeamsViewProps) {
  const [teams, setTeams] = useState<TeamSummary[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(initialTeamId);
  const [detail, setDetail] = useState<TeamDetailResponse | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [inspectMatchId, setInspectMatchId] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    setLoadingList(true);
    fetch(`/api/teams?scope=${encodeURIComponent(scope)}`)
      .then((r) => r.json())
      .then((res) => {
        if (!active) return;
        const list: TeamSummary[] = res.teams || [];
        setTeams(list);
        if (initialTeamId && list.some((t) => t.id === initialTeamId)) {
          setSelectedId(initialTeamId);
        } else if (!selectedId || !list.some((t) => t.id === selectedId)) {
          setSelectedId(list[0]?.id ?? null);
        }
      })
      .finally(() => {
        if (active) setLoadingList(false);
      });
    return () => {
      active = false;
    };
  }, [scope, initialTeamId]);

  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    setLoadingDetail(true);
    fetch(`/api/teams/${selectedId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((res) => {
        if (active) setDetail(res);
      })
      .finally(() => {
        if (active) setLoadingDetail(false);
      });
    return () => {
      active = false;
    };
  }, [selectedId]);

  const teamOptions: SearchableOption[] = useMemo(
    () =>
      teams.map((t) => ({
        value: t.id,
        label: t.name,
        sublabel: `${t.teamType === 'national' ? 'National' : 'Club'} · ${
          t.competitionName || t.country
        }`,
        metric: `Elo ${t.eloRating.toFixed(0)} · Norm ${t.avgNormalizedScore.toFixed(1)}`,
        metricTone: t.teamType === 'national' ? 'yellow' : 'blue',
        keywords: `${t.country} ${t.shortName} ${t.competitionName || ''} ${t.teamType}`,
      })),
    [teams]
  );

  return (
    <div>
      {/* BAND 1: Team Selector, Profile KPIs & On-Request AI Briefing */}
      <EvBand title="Team Directory & Ratings" variant="charcoal">
        <div className="mx-auto max-w-3xl">
          <SearchableSelect
            label={`Select National or Club Team (${teams.length.toLocaleString()} indexed in rugbydata v3)`}
            placeholder="Choose a team..."
            searchPlaceholder="Search any of 366 teams by name, country, or competition..."
            options={teamOptions}
            value={selectedId}
            onChange={(val) => setSelectedId(Number(val))}
            loading={loadingList}
            accent="red"
          />
        </div>

        {loadingDetail && (
          <div className="mt-10 flex items-center justify-center py-20 text-sm text-[#9DA4B2]">
            <Loader2 className="mr-2.5 h-5 w-5 animate-spin text-[#E05A53]" />
            Hydrating team KPIs & historical matches from rugbydata v3...
          </div>
        )}

        {!loadingDetail && detail && (
          <div className="mt-10 space-y-8">
            {/* Editorial Team Summary Header */}
            <div className="ev-panel p-6 sm:p-8">
              <div className="flex flex-wrap items-start justify-between gap-6 border-b border-white/10 pb-6">
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#E05A53]">
                    {detail.team.teamType} Side ·{' '}
                    {detail.team.competitionName || detail.team.country}
                  </p>
                  <h2 className="mt-1.5 text-3xl font-black tracking-tight text-white">
                    {detail.team.name}
                  </h2>
                  <p className="mt-2 text-xs text-[#A0A6B2] tabular-data">
                    Record <strong className="text-white">{detail.team.wins}W</strong>–
                    <strong className="text-[#FACC15]">{detail.team.draws}D</strong>–
                    <strong className="text-[#EE6C65]">{detail.team.losses}L</strong> · Points{' '}
                    {detail.team.pointsFor} for / {detail.team.pointsAgainst} against · Recent Form{' '}
                    <strong className="text-white">{detail.team.form.join(' ') || 'N/A'}</strong>
                  </p>
                </div>

                <div className="flex flex-wrap gap-6 text-right">
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#8E95A4]">
                      Elo Rating
                    </div>
                    <div className="tabular-data mt-0.5 text-3xl font-black text-[#60A5FA]">
                      {detail.team.eloRating.toFixed(1)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#8E95A4]">
                      Avg Norm Score
                    </div>
                    <div className="tabular-data mt-0.5 text-3xl font-black text-[#FACC15]">
                      {detail.team.avgNormalizedScore.toFixed(1)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#8E95A4]">
                      Glicko-2
                    </div>
                    <div className="tabular-data mt-0.5 text-3xl font-black text-white">
                      {detail.team.glickoRating.toFixed(0)}
                      <span className="text-xs font-normal text-[#8E95A4]">
                        {' '}
                        ±{detail.team.glickoRd.toFixed(0)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-6 grid grid-cols-2 gap-6 sm:grid-cols-4">
                <div>
                  <div className="text-xs text-[#8E95A4]">Attack Index</div>
                  <div className="mt-1 tabular-data text-2xl font-bold text-[#60A5FA]">
                    {detail.team.attackStrength.toFixed(2)}x
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#8E95A4]">Defense Index</div>
                  <div className="mt-1 tabular-data text-2xl font-bold text-[#EE6C65]">
                    {detail.team.defenseStrength.toFixed(2)}x
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#8E95A4]">Points / Match</div>
                  <div className="mt-1 tabular-data text-2xl font-bold text-white">
                    {detail.team.played > 0
                      ? (detail.team.pointsFor / detail.team.played).toFixed(1)
                      : '0.0'}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#8E95A4]">Win Rate</div>
                  <div className="mt-1 tabular-data text-2xl font-bold text-[#FACC15]">
                    {detail.team.played > 0
                      ? `${((detail.team.wins / detail.team.played) * 100).toFixed(0)}%`
                      : '0%'}
                  </div>
                </div>
              </div>
            </div>

            <AiBriefingPanel
              entityType="team"
              entityKey={`team_${detail.team.id}`}
              entityLabel={detail.team.name}
              statsContext={`${detail.team.name} (${detail.team.teamType}, ${detail.team.competitionName || detail.team.country}). Elo: ${detail.team.eloRating}, Glicko-2: ${detail.team.glickoRating} +/- ${detail.team.glickoRd}, Record: ${detail.team.wins}W-${detail.team.draws}D-${detail.team.losses}L, Avg Normalized Team Score: ${detail.team.avgNormalizedScore}/100, Recent Form: ${detail.team.form.join('')}.`}
              compact
            />
          </div>
        )}
      </EvBand>

      {/* BAND 2: Interactive Performance Charts */}
      {!loadingDetail && detail && (
        <EvBand title="Performance Trends" variant="obsidian">
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
            <div className="ev-panel p-6">
              <h3 className="text-base font-bold text-white">
                Normalized Team Score & Margin Trend
              </h3>
              <p className="mt-0.5 text-xs text-[#8E95A4]">
                Matchday squad rating (0–100) vs scoring differential
              </p>
              <div className="mt-5 h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={detail.trajectory}>
                    <CartesianGrid stroke="rgba(255,255,255,0.07)" strokeDasharray="3 3" />
                    <XAxis dataKey="opponent" stroke="#8E95A4" fontSize={11} />
                    <YAxis yAxisId="left" stroke="#FACC15" fontSize={11} domain={[40, 95]} />
                    <YAxis yAxisId="right" orientation="right" stroke="#3B82F6" fontSize={11} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#131720',
                        borderColor: 'rgba(255,255,255,0.18)',
                        color: '#FFFFFF',
                        fontSize: '12px',
                      }}
                    />
                    <Bar
                      yAxisId="right"
                      dataKey="margin"
                      name="Point Margin"
                      fill="#3B82F6"
                      opacity={0.75}
                    />
                    <Line
                      yAxisId="left"
                      type="monotone"
                      dataKey="normalizedScore"
                      name="Normalized Team Score"
                      stroke="#FACC15"
                      strokeWidth={2.5}
                      dot={{ r: 3.5, fill: '#FACC15' }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="ev-panel p-6">
              <h3 className="text-base font-bold text-white">Work-Rate KPIs (Carries & Tackles)</h3>
              <p className="mt-0.5 text-xs text-[#8E95A4]">
                Recorded match telemetry from rugbydata v3
              </p>
              <div className="mt-5 h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={detail.trajectory.slice(-10)}>
                    <CartesianGrid stroke="rgba(255,255,255,0.07)" strokeDasharray="3 3" />
                    <XAxis dataKey="opponent" stroke="#8E95A4" fontSize={11} />
                    <YAxis stroke="#8E95A4" fontSize={11} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#131720',
                        borderColor: 'rgba(255,255,255,0.18)',
                        color: '#FFFFFF',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="carries" name="Carries" fill="#E05A53" />
                    <Bar dataKey="tacklesMade" name="Tackles Made" fill="#3B82F6" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </EvBand>
      )}

      {/* BAND 3: Squad Leaders & Match Log Striped Editorial Tables */}
      {!loadingDetail && detail && (
        <EvBand title="Squad & Match Log" variant="charcoal">
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-2">
            <div>
              <div className="mb-4 border-b border-white/10 pb-3">
                <h3 className="text-lg font-bold text-white">Recorded Squad Leaders</h3>
                <p className="text-xs text-[#8E95A4]">Click any player to open Scoring Lab</p>
              </div>
              {detail.squadLeaders.length === 0 ? (
                <p className="py-8 text-center text-xs text-[#8E95A4]">
                  No individual player logs linked to this side yet. Search any player in the
                  Players tab to auto-hydrate their career match logs.
                </p>
              ) : (
                <div className="overflow-x-auto rounded border border-white/10">
                  <table className="ev-table">
                    <thead>
                      <tr>
                        <th>Player</th>
                        <th>Pos</th>
                        <th className="text-right">Apps</th>
                        <th className="text-right">Score</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.squadLeaders.slice(0, 10).map((p) => (
                        <tr
                          key={p.id}
                          onClick={() => onSelectPlayer(p.id)}
                          className="cursor-pointer"
                        >
                          <td className="font-bold text-white">{p.name}</td>
                          <td className="capitalize text-[#9DA4B2]">{p.primaryPosition}</td>
                          <td className="text-right tabular-data text-[#C4CAD6]">
                            {p.appearances}
                          </td>
                          <td className="text-right tabular-data font-bold text-[#FACC15]">
                            {p.avgPersonalScore.toFixed(1)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div>
              <div className="mb-4 border-b border-white/10 pb-3">
                <h3 className="text-lg font-bold text-white">Match Log & Squad Totals</h3>
                <p className="text-xs text-[#8E95A4]">Click any match for player-by-player sum</p>
              </div>
              <div className="overflow-x-auto rounded border border-white/10">
                <table className="ev-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Fixture</th>
                      <th className="text-right">Result</th>
                      <th className="text-right">Norm</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.recentMatches.slice(0, 10).map((m) => {
                      const isHome = m.homeTeamId === detail.team.id;
                      const myNorm = isHome ? m.homeNormalizedScore : m.awayNormalizedScore;
                      return (
                        <tr
                          key={m.id}
                          onClick={() => setInspectMatchId(m.id)}
                          className="cursor-pointer"
                        >
                          <td className="tabular-data text-[#9DA4B2] whitespace-nowrap">
                            {m.matchDate}
                          </td>
                          <td className="font-semibold text-white">
                            {isHome ? `vs ${m.awayTeamName}` : `@ ${m.homeTeamName}`}
                          </td>
                          <td className="text-right tabular-data font-bold text-white whitespace-nowrap">
                            {m.homeScore ?? '-'}–{m.awayScore ?? '-'}
                          </td>
                          <td className="text-right tabular-data font-bold text-[#FACC15]">
                            {myNorm !== null ? myNorm.toFixed(1) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </EvBand>
      )}

      <SquadScoreModal matchId={inspectMatchId} onClose={() => setInspectMatchId(null)} />
    </div>
  );
}
