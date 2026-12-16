import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type {
  CompetitionSummary,
  MatchSummary,
  NewsArticleItem,
  PlayerSummary,
  RugbyScope,
  TeamSummary,
  WorkspaceTab,
} from '../types/rugby.ts';
import { AiBriefingPanel } from './AiBriefingPanel.tsx';
import { EvBand } from './EvBand.tsx';
import { SquadScoreModal } from './SquadScoreModal.tsx';

export interface OverviewData {
  kpis: {
    totalMatches: number;
    totalTeams: number;
    nationalTeams: number;
    clubTeams: number;
    totalPlayers: number;
    playerMatchLogs: number;
    savedModelsCount: number;
    upcomingMatchesCount: number;
    indexedArticlesCount: number;
  };
  topTeams: TeamSummary[];
  competitions: CompetitionSummary[];
  topPlayers: PlayerSummary[];
  liveMatches: MatchSummary[];
  recentMatches: MatchSummary[];
  recentNews: NewsArticleItem[];
  lastSync: {
    source: string;
    status: string;
    summary: string | null;
    completedAt: string | null;
  } | null;
}

interface OverviewViewProps {
  data: OverviewData | null;
  loading: boolean;
  scope: RugbyScope;
  onNavigate: (tab: WorkspaceTab) => void;
  onSelectTeam: (teamId: number) => void;
  onSelectPlayer: (playerId: number) => void;
}

const SPOTLIGHT_TEAM_IMG = '/src/assets/images/spotlight_rugby_scrum_1797460222077.jpg';
const SPOTLIGHT_PLAYER_IMG = '/src/assets/images/spotlight_rugby_breakaway_1797460225553.jpg';
const SPOTLIGHT_MATCH_IMG = '/src/assets/images/spotlight_rugby_kickoff_1797460222702.jpg';

export function OverviewView({
  data,
  loading,
  scope,
  onNavigate,
  onSelectTeam,
  onSelectPlayer,
}: OverviewViewProps) {
  const [briefCategory, setBriefCategory] = useState<'teams' | 'competitions' | 'players'>('teams');
  const [inspectMatchId, setInspectMatchId] = useState<number | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  if (loading && !data) {
    return (
      <EvBand title="The Intelligence Engine" variant="coral">
        <div className="mx-auto max-w-4xl space-y-6 text-center">
          <div className="mx-auto h-6 w-2/3 animate-pulse rounded bg-white/20" />
          <div className="h-36 animate-pulse rounded bg-white/15" />
          <div className="mx-auto h-4 w-3/4 animate-pulse rounded bg-white/20" />
        </div>
      </EvBand>
    );
  }

  if (!data) {
    return (
      <EvBand title="Dataset Initializing" variant="coral">
        <div className="mx-auto max-w-2xl py-8 text-center">
          <h2 className="text-2xl font-bold text-white">Synchronizing Rugby Union Registries</h2>
          <p className="mt-3 text-sm text-white/85">
            Downloading historical competitions, 366 national and club teams, and 9,240 players from
            seanyboi/rugbydata v3 into PostgreSQL.
          </p>
        </div>
      </EvBand>
    );
  }

  const categoryMeta = {
    teams: {
      key: `category_teams_${scope}`,
      label:
        scope === 'national'
          ? 'National Rugby Teams'
          : scope === 'club'
          ? 'Club & Domestic Teams'
          : 'Global National & Club Teams',
      statsContext: `Top Elo teams: ${data.topTeams
        .slice(0, 6)
        .map((t) => `${t.name} (Elo ${t.eloRating}, Norm Score ${t.avgNormalizedScore})`)
        .join('; ')}.`,
    },
    competitions: {
      key: `category_competitions_${scope}`,
      label:
        scope === 'national'
          ? 'International Rugby Competitions'
          : scope === 'club'
          ? 'Domestic & Regional Club Leagues'
          : 'Major Rugby Union Competitions',
      statsContext: `Active competitions: ${data.competitions
        .slice(0, 6)
        .map((c) => `${c.name} (${c.matchCount} matches, avg ${c.avgPointsPerMatch} pts/match)`)
        .join('; ')}.`,
    },
    players: {
      key: `category_players_${scope}`,
      label:
        scope === 'national'
          ? 'International Player Performance'
          : scope === 'club'
          ? 'Club Player Performance'
          : 'Global Player Ratings & Form',
      statsContext: `Highest-rated players (0-100 position-weighted): ${data.topPlayers
        .slice(0, 6)
        .map(
          (p) =>
            `${p.name} (${p.teamName ?? 'Rugby'}, ${p.primaryPosition}, Score ${p.avgPersonalScore})`
        )
        .join('; ')}.`,
    },
  }[briefCategory];

  const topTeam = data.topTeams[0] || null;
  const topPlayer = data.topPlayers[0] || null;

  return (
    <div>
      {/* BAND 1: Escape Velocity Signature Coral-Red Intro & Framed KPI Statement */}
      <EvBand id="intro" title="The Intelligence Engine" variant="coral">
        <div className="mx-auto max-w-4xl text-center">
          <p className="text-base font-normal tracking-wide text-white/90 sm:text-lg">
            Complete rugby union telemetry synced from seanyboi/rugbydata v3 into PostgreSQL
          </p>

          {/* Signature Escape Velocity Framed Statement Box */}
          <div className="ev-statement-box mt-6 px-6 py-8 sm:px-10 sm:py-10">
            <div className="grid grid-cols-2 gap-6 sm:grid-cols-4">
              <div>
                <div className="tabular-data text-3xl font-black tracking-tight text-white sm:text-4xl">
                  {data.kpis.totalPlayers.toLocaleString()}
                </div>
                <div className="mt-1.5 text-xs font-bold uppercase tracking-[0.16em] text-white/80">
                  Indexed Players
                </div>
                <div className="mt-0.5 text-[11px] text-white/70 tabular-data">
                  {data.kpis.playerMatchLogs.toLocaleString()} scored logs
                </div>
              </div>

              <div>
                <div className="tabular-data text-3xl font-black tracking-tight text-white sm:text-4xl">
                  {data.kpis.totalTeams.toLocaleString()}
                </div>
                <div className="mt-1.5 text-xs font-bold uppercase tracking-[0.16em] text-white/80">
                  Teams Tracked
                </div>
                <div className="mt-0.5 text-[11px] text-white/70">
                  {data.kpis.nationalTeams} National · {data.kpis.clubTeams} Club
                </div>
              </div>

              <div>
                <div className="tabular-data text-3xl font-black tracking-tight text-white sm:text-4xl">
                  {data.kpis.totalMatches.toLocaleString()}
                </div>
                <div className="mt-1.5 text-xs font-bold uppercase tracking-[0.16em] text-white/80">
                  Scored Matches
                </div>
                <div className="mt-0.5 text-[11px] text-white/70">
                  {data.kpis.upcomingMatchesCount} upcoming fixtures
                </div>
              </div>

              <div>
                <div className="tabular-data text-3xl font-black tracking-tight text-[#FACC15] sm:text-4xl">
                  11
                </div>
                <div className="mt-1.5 text-xs font-bold uppercase tracking-[0.16em] text-white/80">
                  Python ML Models
                </div>
                <div className="mt-0.5 text-[11px] text-white/70">
                  {data.kpis.savedModelsCount} saved in registry
                </div>
              </div>
            </div>
          </div>

          <p className="mx-auto mt-6 max-w-2xl text-sm leading-relaxed text-white/85 sm:text-base">
            Evaluate every national test side and club squad with{' '}
            <strong className="text-white">position-weighted 0–100 player ratings</strong>, matchday{' '}
            <strong className="text-white">normalized team scores (Sum ÷ Recorded Players)</strong>,
            chronologically backtested Python prediction models, and on-request grounded news
            analysis.
          </p>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
            <button
              type="button"
              onClick={() => onNavigate('upcoming')}
              className="ev-btn ev-btn-style3"
            >
              Inspect Upcoming Odds
            </button>
            <button
              type="button"
              onClick={() => onNavigate('ml')}
              className="ev-btn ev-btn-style2"
            >
              Launch ML Prediction Lab
            </button>
          </div>
        </div>

        {/* Optional Live In-Play Scoreboard (only shown when live ESPN fixtures exist) */}
        {data.liveMatches.length > 0 && (
          <div className="mt-10 border-t border-white/25 pt-8">
            <div className="mb-4 flex items-center justify-between text-xs font-bold uppercase tracking-[0.18em] text-white">
              <span>Live In-Play Scoreboard</span>
              <span className="text-white/75">ESPN Rugby Live Feed</span>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {data.liveMatches.map((m) => (
                <div
                  key={m.id}
                  className="flex items-center justify-between rounded border border-white/25 bg-black/25 px-4 py-3.5"
                >
                  <div className="min-w-0">
                    <div className="truncate text-[11px] font-semibold text-white/80">
                      {m.competitionName} · {m.liveClock || 'In Play'}
                    </div>
                    <div className="mt-1 truncate text-sm font-bold text-white">
                      {m.homeTeamName} vs {m.awayTeamName}
                    </div>
                  </div>
                  <div className="tabular-data text-xl font-black text-[#FACC15]">
                    {m.homeScore ?? 0}–{m.awayScore ?? 0}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </EvBand>

      {/* BAND 2: Dark Charcoal Main Editorial Band (AI Category Brief + Striped Rankings & Results) */}
      <EvBand id="main" title="Rankings & Analysis" variant="charcoal">
        {/* Category Intelligence Briefings */}
        <header className="mx-auto max-w-2xl text-center">
          <h2 className="text-2xl font-bold tracking-wide text-white sm:text-3xl">
            Category Intelligence & Power Standings
          </h2>
          <p className="mt-2 text-sm text-[#9DA4B2]">
            Trigger on-request rugby journalism analysis by category or click any team, player, or
            result below to inspect full normalized squad ratings.
          </p>
          <div className="mt-6 inline-flex items-center gap-1 rounded border border-white/10 bg-[#12151D] p-1">
            {(['teams', 'competitions', 'players'] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setBriefCategory(cat)}
                className={`rounded px-4 py-2 text-xs font-bold uppercase tracking-[0.16em] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  briefCategory === cat
                    ? 'bg-[#E05A53] text-white'
                    : 'text-[#9DA4B2] hover:text-white'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </header>

        <div className="mt-8">
          <AiBriefingPanel
            entityType="category"
            entityKey={categoryMeta.key}
            entityLabel={categoryMeta.label}
            statsContext={categoryMeta.statsContext}
          />
        </div>

        {/* Two-Column Editorial Striped Tables: Teams & Players */}
        <div className="mt-12 grid grid-cols-1 gap-10 lg:grid-cols-2">
          <div>
            <div className="mb-4 flex items-baseline justify-between border-b border-white/10 pb-3">
              <div>
                <h3 className="text-lg font-bold text-white">Team Power Rankings</h3>
                <p className="text-xs text-[#8E95A4]">Elo rating & normalized squad average</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('teams')}
                className="inline-flex items-center gap-1 text-xs font-bold uppercase tracking-[0.14em] text-[#E05A53] hover:text-[#F4716A] cursor-pointer whitespace-nowrap"
              >
                All {data.kpis.totalTeams} Teams <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="overflow-x-auto rounded border border-white/10">
              <table className="ev-table">
                <thead>
                  <tr>
                    <th>Team</th>
                    <th>Tier</th>
                    <th className="text-right">W-D-L</th>
                    <th className="text-right">Norm</th>
                    <th className="text-right">Elo</th>
                  </tr>
                </thead>
                <tbody>
                  {data.topTeams.slice(0, 8).map((team) => (
                    <tr
                      key={team.id}
                      onClick={() => onSelectTeam(team.id)}
                      className="cursor-pointer"
                    >
                      <td className="font-bold text-white">{team.name}</td>
                      <td className="capitalize text-[#9DA4B2]">{team.teamType}</td>
                      <td className="text-right tabular-data text-[#C4CAD6]">
                        {team.wins}-{team.draws}-{team.losses}
                      </td>
                      <td className="text-right tabular-data font-bold text-[#FACC15]">
                        {team.avgNormalizedScore.toFixed(1)}
                      </td>
                      <td className="text-right tabular-data font-bold text-[#60A5FA]">
                        {team.eloRating.toFixed(0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <div className="mb-4 flex items-baseline justify-between border-b border-white/10 pb-3">
              <div>
                <h3 className="text-lg font-bold text-white">Top-Rated Players</h3>
                <p className="text-xs text-[#8E95A4]">Position-weighted 0–100 personal index</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('players')}
                className="inline-flex items-center gap-1 text-xs font-bold uppercase tracking-[0.14em] text-[#E05A53] hover:text-[#F4716A] cursor-pointer whitespace-nowrap"
              >
                Search {data.kpis.totalPlayers.toLocaleString()} <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="overflow-x-auto rounded border border-white/10">
              <table className="ev-table">
                <thead>
                  <tr>
                    <th>Player</th>
                    <th>Position</th>
                    <th className="text-right">Apps</th>
                    <th className="text-right">Tkl/G</th>
                    <th className="text-right">Score</th>
                  </tr>
                </thead>
                <tbody>
                  {data.topPlayers.slice(0, 8).map((p) => (
                    <tr
                      key={p.id}
                      onClick={() => onSelectPlayer(p.id)}
                      className="cursor-pointer"
                    >
                      <td>
                        <div className="font-bold text-white">{p.name}</div>
                        <div className="text-[11px] text-[#8E95A4]">
                          {p.teamName ?? 'Club / Test'}
                        </div>
                      </td>
                      <td className="capitalize text-[#C4CAD6]">{p.primaryPosition}</td>
                      <td className="text-right tabular-data text-[#C4CAD6]">{p.appearances}</td>
                      <td className="text-right tabular-data text-[#C4CAD6]">
                        {p.avgTacklesMade.toFixed(1)}
                      </td>
                      <td className="text-right tabular-data font-bold text-[#FACC15]">
                        {p.avgPersonalScore.toFixed(1)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Full-Width Recent Results & Normalized Squad Scores */}
        <div className="mt-12">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2 border-b border-white/10 pb-3">
            <div>
              <h3 className="text-lg font-bold text-white">
                Recent Results & Normalized Team Match Scores
              </h3>
              <p className="text-xs text-[#8E95A4]">
                Click any fixture to inspect the player-by-player sum divided by recorded squad size
              </p>
            </div>
          </div>

          <div className="overflow-x-auto rounded border border-white/10">
            <table className="ev-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Competition</th>
                  <th>Matchup</th>
                  <th className="text-right">Score</th>
                  <th className="text-right">Norm H / A</th>
                </tr>
              </thead>
              <tbody>
                {data.recentMatches.slice(0, 8).map((m) => (
                  <tr
                    key={m.id}
                    onClick={() => setInspectMatchId(m.id)}
                    className="cursor-pointer"
                  >
                    <td className="tabular-data text-[#9DA4B2] whitespace-nowrap">{m.matchDate}</td>
                    <td className="text-[#9DA4B2]">{m.competitionName}</td>
                    <td>
                      <div className="font-bold text-white">
                        {m.homeTeamName} vs {m.awayTeamName}
                      </div>
                      {m.homeRecordedPlayers + m.awayRecordedPlayers > 0 && (
                        <div className="text-[11px] text-[#8E95A4]">
                          {m.homeRecordedPlayers} / {m.awayRecordedPlayers} players recorded
                        </div>
                      )}
                    </td>
                    <td className="text-right tabular-data font-bold text-white whitespace-nowrap">
                      {m.homeScore}–{m.awayScore}
                    </td>
                    <td className="text-right tabular-data font-bold text-[#FACC15] whitespace-nowrap">
                      {m.homeNormalizedScore !== null ? m.homeNormalizedScore.toFixed(1) : '—'} /{' '}
                      {m.awayNormalizedScore !== null ? m.awayNormalizedScore.toFixed(1) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </EvBand>

      {/* BAND 3: Obsidian 3-Column Escape Velocity Framed Photography Spotlights (#highlights) */}
      <EvBand id="highlights" title="Featured Spotlights" variant="obsidian">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-3">
          {/* Spotlight 1: Top Ranked Team */}
          <article className="flex flex-col text-center">
            <button
              type="button"
              onClick={() => (topTeam ? onSelectTeam(topTeam.id) : onNavigate('teams'))}
              className="ev-image-frame aspect-[4/3] w-full cursor-pointer"
            >
              {!failedImages.team ? (
                <img
                  src={SPOTLIGHT_TEAM_IMG}
                  alt="International rugby scrum locked under floodlights"
                  referrerPolicy="no-referrer"
                  onError={() => setFailedImages((p) => ({ ...p, team: true }))}
                  className="h-full w-full object-cover transition-transform duration-300 hover:scale-[1.03]"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-[#181C24] text-sm font-bold text-white/60">
                  Team Power Leader
                </div>
              )}
            </button>
            <h3 className="mt-6 text-lg font-bold tracking-wide text-[#E05A53]">
              {topTeam ? `No. 1 Power Rating: ${topTeam.name}` : 'National & Club Directory'}
            </h3>
            <p className="mt-2.5 flex-1 text-sm leading-relaxed text-[#A0A6B2]">
              {topTeam
                ? `${topTeam.name} leads the current scope at ${topTeam.eloRating.toFixed(0)} Elo (${topTeam.wins}W–${topTeam.draws}D–${topTeam.losses}L) with a ${topTeam.avgNormalizedScore.toFixed(1)} normalized squad average across recent fixtures.`
                : 'Explore Elo, Glicko-2, attack/defense strength, and normalized squad trajectories across 366 global sides.'}
            </p>
            <div className="mt-6">
              <button
                type="button"
                onClick={() => (topTeam ? onSelectTeam(topTeam.id) : onNavigate('teams'))}
                className="ev-btn ev-btn-style1"
              >
                Inspect Team
              </button>
            </div>
          </article>

          {/* Spotlight 2: Top Position-Weighted Player */}
          <article className="flex flex-col text-center">
            <button
              type="button"
              onClick={() => (topPlayer ? onSelectPlayer(topPlayer.id) : onNavigate('players'))}
              className="ev-image-frame aspect-[4/3] w-full cursor-pointer"
            >
              {!failedImages.player ? (
                <img
                  src={SPOTLIGHT_PLAYER_IMG}
                  alt="Rugby union halfback firing a pass under evening stadium lights"
                  referrerPolicy="no-referrer"
                  onError={() => setFailedImages((p) => ({ ...p, player: true }))}
                  className="h-full w-full object-cover transition-transform duration-300 hover:scale-[1.03]"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-[#181C24] text-sm font-bold text-white/60">
                  Player Index Leader
                </div>
              )}
            </button>
            <h3 className="mt-6 text-lg font-bold tracking-wide text-[#E05A53]">
              {topPlayer ? `Top Index: ${topPlayer.name}` : 'Player Scoring Lab'}
            </h3>
            <p className="mt-2.5 flex-1 text-sm leading-relaxed text-[#A0A6B2]">
              {topPlayer
                ? `Rated ${topPlayer.avgPersonalScore.toFixed(1)}/100 across ${topPlayer.appearances} appearances (${topPlayer.primaryPosition} · ${topPlayer.teamName ?? 'Rugby Union'}). Search all ${data.kpis.totalPlayers.toLocaleString()} players or tune positional weights.`
                : 'Customize position-weighted 0–100 rating formulas across 6 rugby positional groups and auto-hydrate any player.'}
            </p>
            <div className="mt-6">
              <button
                type="button"
                onClick={() => (topPlayer ? onSelectPlayer(topPlayer.id) : onNavigate('players'))}
                className="ev-btn ev-btn-style1"
              >
                Open Scoring Lab
              </button>
            </div>
          </article>

          {/* Spotlight 3: Upcoming Fixtures, Odds & ML Predictions */}
          <article className="flex flex-col text-center">
            <button
              type="button"
              onClick={() => onNavigate('upcoming')}
              className="ev-image-frame aspect-[4/3] w-full cursor-pointer"
            >
              {!failedImages.match ? (
                <img
                  src={SPOTLIGHT_MATCH_IMG}
                  alt="Leather rugby ball resting on kicking tee under floodlights"
                  referrerPolicy="no-referrer"
                  onError={() => setFailedImages((p) => ({ ...p, match: true }))}
                  className="h-full w-full object-cover transition-transform duration-300 hover:scale-[1.03]"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-[#181C24] text-sm font-bold text-white/60">
                  Matchday Odds Center
                </div>
              )}
            </button>
            <h3 className="mt-6 text-lg font-bold tracking-wide text-[#E05A53]">
              Matchday Odds & 11 ML Models
            </h3>
            <p className="mt-2.5 flex-1 text-sm leading-relaxed text-[#A0A6B2]">
              Compare {data.kpis.upcomingMatchesCount} upcoming fixtures against your saved Python
              Elo, Glicko-2, Dixon-Coles, Gradient Boosting, Neural Net, and Stacked Ensemble models
              with fair odds edge and historical H2H.
            </p>
            <div className="mt-6">
              <button
                type="button"
                onClick={() => onNavigate('upcoming')}
                className="ev-btn ev-btn-style1"
              >
                View Matchday Odds
              </button>
            </div>
          </article>
        </div>
      </EvBand>

      <SquadScoreModal matchId={inspectMatchId} onClose={() => setInspectMatchId(null)} />
    </div>
  );
}
