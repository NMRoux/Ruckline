import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  PolarAngleAxis,
  PolarGrid,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Loader2, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { optionalAuthFetch } from '../lib/firebase.ts';
import type { PlayerMatchLog, PlayerSummary, RugbyScope } from '../types/rugby.ts';
import { AiBriefingPanel } from './AiBriefingPanel.tsx';
import { EvBand } from './EvBand.tsx';
import { SearchableSelect, type SearchableOption } from './SearchableSelect.tsx';
import { SquadScoreModal } from './SquadScoreModal.tsx';

const POSITION_TABS = [
  { id: 'all', label: 'All Positions' },
  { id: 'front_row', label: 'Front Row' },
  { id: 'second_row', label: 'Second Row' },
  { id: 'back_row', label: 'Back Row' },
  { id: 'halfback', label: 'Halfbacks' },
  { id: 'center', label: 'Centres' },
  { id: 'back_three', label: 'Back Three' },
];

const EDITABLE_KPI_KEYS: Array<{
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
}> = [
  { key: 'tries', label: 'Tries', min: 0, max: 12, step: 0.5 },
  { key: 'try_assists', label: 'Try Assists', min: 0, max: 8, step: 0.5 },
  { key: 'carries', label: 'Carries', min: 0, max: 3, step: 0.1 },
  { key: 'meters_run', label: 'Meters Run', min: 0, max: 0.5, step: 0.02 },
  { key: 'clean_breaks', label: 'Clean Breaks', min: 0, max: 6, step: 0.2 },
  { key: 'defenders_beaten', label: 'Defenders Beaten', min: 0, max: 5, step: 0.2 },
  { key: 'tackles_made', label: 'Tackles Made', min: 0, max: 3.5, step: 0.1 },
  { key: 'tackles_missed', label: 'Tackles Missed', min: -5, max: 0, step: 0.2 },
  { key: 'turnovers_won', label: 'Turnovers Won', min: 0, max: 8, step: 0.2 },
  { key: 'lineouts_won', label: 'Lineouts Won', min: 0, max: 5, step: 0.2 },
  { key: 'scrums_won', label: 'Scrums Won', min: 0, max: 5, step: 0.2 },
  { key: 'penalties_conceded', label: 'Penalties Conceded', min: -6, max: 0, step: 0.2 },
];

interface PlayersViewProps {
  scope: RugbyScope;
  initialPlayerId: number | null;
  onNotify: (msg: string) => void;
}

export function PlayersView({ scope, initialPlayerId, onNotify }: PlayersViewProps) {
  const [players, setPlayers] = useState<PlayerSummary[]>([]);
  const [totalRegistryCount, setTotalRegistryCount] = useState<number>(0);
  const [hydratedPlayersCount, setHydratedPlayersCount] = useState<number>(0);
  const [posGroup, setPosGroup] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(initialPlayerId);
  const [detailPlayer, setDetailPlayer] = useState<PlayerSummary | null>(null);
  const [logs, setLogs] = useState<PlayerMatchLog[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [inspectMatchId, setInspectMatchId] = useState<number | null>(null);

  const [showWeights, setShowWeights] = useState(false);
  const [editGroup, setEditGroup] = useState('back_row');
  const [weights, setWeights] = useState<Record<string, Record<string, number>>>({});
  const [defaultWeights, setDefaultWeights] = useState<Record<string, Record<string, number>>>({});
  const [recalculating, setRecalculating] = useState(false);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchPlayers = useCallback(
    async (q: string, currentScope: RugbyScope, currentPosGroup: string, autoPick: boolean) => {
      setLoadingList(true);
      try {
        const params = new URLSearchParams({
          scope: currentScope,
          positionGroup: currentPosGroup,
          limit: '100',
        });
        if (q.trim()) params.set('q', q.trim());
        const res = await fetch(`/api/players?${params.toString()}`);
        const json = await res.json();
        const list: PlayerSummary[] = json.players || [];
        setPlayers(list);
        if (typeof json.totalRegistryCount === 'number') {
          setTotalRegistryCount(json.totalRegistryCount);
        }
        if (typeof json.hydratedPlayersCount === 'number') {
          setHydratedPlayersCount(json.hydratedPlayersCount);
        }
        if (autoPick) {
          if (initialPlayerId && list.some((p) => p.id === initialPlayerId)) {
            setSelectedId(initialPlayerId);
          } else {
            setSelectedId((prev) => prev ?? list[0]?.id ?? null);
          }
        }
      } finally {
        setLoadingList(false);
      }
    },
    [initialPlayerId]
  );

  useEffect(() => {
    fetchPlayers(searchQuery, scope, posGroup, true);
  }, [scope, posGroup, initialPlayerId, fetchPlayers]);

  const handleServerSearchChange = useCallback(
    (nextQuery: string) => {
      setSearchQuery(nextQuery);
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
      searchTimerRef.current = setTimeout(() => {
        fetchPlayers(nextQuery, scope, posGroup, false);
      }, 200);
    },
    [fetchPlayers, scope, posGroup]
  );

  useEffect(() => {
    return () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    };
  }, []);

  useEffect(() => {
    fetch('/api/scoring/weights')
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (json?.activeProfile?.weightsJson) {
          setWeights(json.activeProfile.weightsJson);
          setDefaultWeights(json.defaultWeights || json.activeProfile.weightsJson);
        }
      })
      .catch(() => undefined);
  }, []);

  const loadPlayerDetail = useCallback(
    async (playerId: number) => {
      setLoadingDetail(true);
      try {
        const res = await fetch(`/api/players/${playerId}`);
        if (res.ok) {
          const json = await res.json();
          setLogs(json.matchLogs || []);
          if (json.player) {
            setDetailPlayer(json.player);
            setPlayers((prev) => {
              const exists = prev.some((p) => p.id === json.player.id);
              if (!exists) return [json.player, ...prev];
              return prev.map((p) => (p.id === json.player.id ? json.player : p));
            });
          }
          if (json.hydratedOnDemand) {
            setHydratedPlayersCount((c) => c + 1);
            onNotify(
              `Hydrated ${json.player?.name || 'player'} career logs from seanyboi/rugbydata v3 and scored in Python.`
            );
          }
        }
      } finally {
        setLoadingDetail(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    if (!selectedId) {
      setLogs([]);
      setDetailPlayer(null);
      return;
    }
    loadPlayerDetail(selectedId);
  }, [selectedId, loadPlayerDetail]);

  const handleRecalculate = async () => {
    setRecalculating(true);
    try {
      const res = await optionalAuthFetch('/api/scoring/recalculate', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Custom Position-Weighted Profile',
          weights,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Recalculation failed.');
      onNotify(
        `Python recalculated ${json.recalculated.updatedPlayers} player appearances and ${json.recalculated.updatedMatches} normalized team scores.`
      );
      await fetchPlayers(searchQuery, scope, posGroup, false);
      if (selectedId) await loadPlayerDetail(selectedId);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to recalculate scores.');
    } finally {
      setRecalculating(false);
    }
  };

  const handleWeightChange = (kpi: string, val: number) => {
    setWeights((prev) => ({
      ...prev,
      [editGroup]: {
        ...(prev[editGroup] || {}),
        [kpi]: val,
      },
    }));
  };

  const selectedPlayer =
    (detailPlayer && detailPlayer.id === selectedId ? detailPlayer : null) ||
    players.find((p) => p.id === selectedId) ||
    detailPlayer;

  const playerOptions: SearchableOption[] = useMemo(() => {
    const merged = [...players];
    if (detailPlayer && !merged.some((p) => p.id === detailPlayer.id)) {
      merged.unshift(detailPlayer);
    }
    return merged.map((p) => ({
      value: p.id,
      label: p.name,
      sublabel: `${p.primaryPosition} · ${p.teamName || 'Rugby Union Registry'}`,
      metric:
        p.appearances > 0
          ? `${p.avgPersonalScore.toFixed(1)} (${p.appearances} apps)`
          : 'Auto-hydrate on select',
      metricTone: p.appearances > 0 ? 'yellow' : 'blue',
      keywords: `${p.primaryPosition} ${p.teamName || ''}`,
    }));
  }, [players, detailPlayer]);

  const radarData = selectedPlayer
    ? [
        { axis: 'Attack', value: selectedPlayer.subScores.attack },
        { axis: 'Defense', value: selectedPlayer.subScores.defense },
        { axis: 'Set Piece', value: selectedPlayer.subScores.set_piece },
        { axis: 'Discipline', value: selectedPlayer.subScores.discipline },
      ]
    : [];

  const trendData = logs
    .slice()
    .reverse()
    .map((l) => ({
      date: l.matchDate.slice(5),
      opponent: l.opponentName,
      personalScore: l.personalScore,
      teamNormalized: l.teamNormalizedScore ?? l.personalScore,
    }));

  return (
    <div>
      {/* BAND 1: Full-Registry Player Search, Position Filters, Weight Customizer & Summary */}
      <EvBand title="Player Registry & Scoring" variant="charcoal">
        <div className="space-y-5">
          <div className="grid grid-cols-1 items-end gap-4 lg:grid-cols-12">
            <div className="lg:col-span-8">
              <SearchableSelect
                label={`Search Entire Player Registry (${(
                  totalRegistryCount || players.length
                ).toLocaleString()} players indexed · ${hydratedPlayersCount.toLocaleString()} scored in DB)`}
                placeholder="Search any rugby player..."
                searchPlaceholder="Type any player name (e.g. Dupont, Sexton, Kolisi, Barrett, Russell)..."
                options={playerOptions}
                value={selectedId}
                onChange={(val) => setSelectedId(Number(val))}
                onSearchChange={handleServerSearchChange}
                loading={loadingList}
                emptyMessage="No matching player in rugbydata v3 registry."
                accent="red"
              />
            </div>
            <div className="flex items-center justify-end lg:col-span-4">
              <button
                type="button"
                onClick={() => setShowWeights((s) => !s)}
                className={`ev-btn w-full lg:w-auto ${
                  showWeights ? 'ev-btn-gold' : 'ev-btn-style3'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Customize Position Weights
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-4">
            {POSITION_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setPosGroup(tab.id)}
                className={`rounded px-3.5 py-1.5 text-xs font-bold uppercase tracking-[0.12em] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  posGroup === tab.id
                    ? 'bg-[#E05A53] text-white'
                    : 'bg-[#12151D] text-[#9DA4B2] hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Expandable Python Position-Weight Customizer */}
          {showWeights && (
            <div className="ev-panel-deep border-[#FACC15]/40 p-6">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/10 pb-4">
                <div>
                  <h2 className="text-base font-bold text-white">
                    Position-Weighted 0–100 Rating Formula
                  </h2>
                  <p className="mt-0.5 text-xs text-[#9DA4B2]">
                    Adjust KPI weights per positional group. Recalculating runs the Python scoring
                    engine across every appearance and updates every match's normalized team score
                    (Sum ÷ Recorded Players).
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setWeights(defaultWeights)}
                    className="ev-btn ev-btn-style2 px-4 py-2 text-[10px]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset Defaults
                  </button>
                  <button
                    type="button"
                    onClick={handleRecalculate}
                    disabled={recalculating}
                    className="ev-btn ev-btn-style1 px-4 py-2 text-[10px]"
                  >
                    {recalculating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {recalculating ? 'Recalculating...' : 'Recalculate & Save'}
                  </button>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap gap-1.5">
                {POSITION_TABS.filter((t) => t.id !== 'all').map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setEditGroup(t.id)}
                    className={`rounded px-3 py-1.5 text-xs font-bold cursor-pointer ${
                      editGroup === t.id
                        ? 'bg-[#FACC15] text-[#0B0D12]'
                        : 'bg-[#1C212C] text-[#A0A6B2] hover:text-white'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="mt-5 grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
                {EDITABLE_KPI_KEYS.map((item) => {
                  const val = weights[editGroup]?.[item.key] ?? 0;
                  return (
                    <label key={item.key} className="block space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#D7DCE5]">{item.label}</span>
                        <span className="tabular-data font-bold text-[#FACC15]">
                          {val.toFixed(2)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={item.min}
                        max={item.max}
                        step={item.step}
                        value={val}
                        onChange={(e) => handleWeightChange(item.key, Number(e.target.value))}
                        className="w-full accent-[#E05A53]"
                      />
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {loadingDetail && (
            <div className="flex items-center justify-center py-20 text-sm text-[#9DA4B2]">
              <Loader2 className="mr-2.5 h-5 w-5 animate-spin text-[#E05A53]" />
              Hydrating career match statistics from seanyboi/rugbydata v3 & running Python scorer...
            </div>
          )}

          {!loadingDetail && selectedPlayer && (
            <div className="space-y-8 pt-2">
              <div className="ev-panel p-6 sm:p-8">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/10 pb-6">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#E05A53]">
                      {selectedPlayer.primaryPosition} · {selectedPlayer.teamName || 'Rugby Union'}
                    </p>
                    <h2 className="mt-1.5 text-3xl font-black tracking-tight text-white">
                      {selectedPlayer.name}
                    </h2>
                    <p className="mt-2 text-xs text-[#A0A6B2] tabular-data">
                      {selectedPlayer.appearances} recorded match
                      {selectedPlayer.appearances === 1 ? '' : 'es'} ·{' '}
                      <strong className="text-[#EE6C65]">{selectedPlayer.totalTries} tries</strong>{' '}
                      · {selectedPlayer.totalPoints} points
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#8E95A4]">
                      Personal Rating (0–100)
                    </div>
                    <div className="tabular-data mt-0.5 text-4xl font-black text-[#FACC15]">
                      {selectedPlayer.appearances > 0
                        ? selectedPlayer.avgPersonalScore.toFixed(1)
                        : '—'}
                    </div>
                  </div>
                </div>

                <div className="mt-6 grid grid-cols-2 gap-6 sm:grid-cols-4">
                  <div>
                    <div className="text-xs text-[#8E95A4]">Avg Carries</div>
                    <div className="mt-1 tabular-data text-2xl font-bold text-white">
                      {selectedPlayer.avgCarries.toFixed(1)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#8E95A4]">Avg Meters</div>
                    <div className="mt-1 tabular-data text-2xl font-bold text-[#60A5FA]">
                      {selectedPlayer.avgMetersRun.toFixed(1)}m
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#8E95A4]">Avg Tackles</div>
                    <div className="mt-1 tabular-data text-2xl font-bold text-[#EE6C65]">
                      {selectedPlayer.avgTacklesMade.toFixed(1)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#8E95A4]">Turnovers / Match</div>
                    <div className="mt-1 tabular-data text-2xl font-bold text-[#FACC15]">
                      {selectedPlayer.avgTurnoversWon.toFixed(2)}
                    </div>
                  </div>
                </div>
              </div>

              <AiBriefingPanel
                entityType="player"
                entityKey={`player_${selectedPlayer.id}`}
                entityLabel={`${selectedPlayer.name} (${selectedPlayer.teamName || 'Rugby Union'})`}
                statsContext={`Position: ${selectedPlayer.primaryPosition} (${selectedPlayer.positionGroup}). Personal rating: ${selectedPlayer.avgPersonalScore}/100 across ${selectedPlayer.appearances} matches. Avg carries ${selectedPlayer.avgCarries}, meters ${selectedPlayer.avgMetersRun}, tackles ${selectedPlayer.avgTacklesMade}, tries ${selectedPlayer.totalTries}.`}
                compact
              />
            </div>
          )}
        </div>
      </EvBand>

      {/* BAND 2: Positional Profile & Squad Comparison Charts */}
      {!loadingDetail && selectedPlayer && (
        <EvBand title="Positional Profile" variant="obsidian">
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
            <div className="ev-panel p-6">
              <h3 className="text-base font-bold text-white">Positional Sub-Score Profile</h3>
              <p className="mt-0.5 text-xs text-[#8E95A4]">
                Attack, Defense, Set Piece & Discipline
              </p>
              <div className="mt-4 h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <RadarChart data={radarData}>
                    <PolarGrid stroke="rgba(255,255,255,0.12)" />
                    <PolarAngleAxis dataKey="axis" stroke="#D7DCE5" fontSize={11} />
                    <Radar
                      name={selectedPlayer.name}
                      dataKey="value"
                      stroke="#E05A53"
                      fill="#E05A53"
                      fillOpacity={0.35}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#131720',
                        borderColor: 'rgba(255,255,255,0.18)',
                        color: '#FFFFFF',
                        fontSize: '12px',
                      }}
                    />
                  </RadarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="ev-panel p-6">
              <h3 className="text-base font-bold text-white">
                Personal Score vs Normalized Team Score
              </h3>
              <p className="mt-0.5 text-xs text-[#8E95A4]">
                Match-by-match impact relative to squad average
              </p>
              <div className="mt-4 h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trendData}>
                    <CartesianGrid stroke="rgba(255,255,255,0.07)" strokeDasharray="3 3" />
                    <XAxis dataKey="date" stroke="#8E95A4" fontSize={11} />
                    <YAxis stroke="#8E95A4" fontSize={11} domain={[30, 100]} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#131720',
                        borderColor: 'rgba(255,255,255,0.18)',
                        color: '#FFFFFF',
                        fontSize: '12px',
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="personalScore"
                      name="Player Score"
                      stroke="#FACC15"
                      strokeWidth={2.5}
                      dot={{ r: 3.5, fill: '#FACC15' }}
                    />
                    <Line
                      type="monotone"
                      dataKey="teamNormalized"
                      name="Team Normalized Score"
                      stroke="#3B82F6"
                      strokeWidth={2}
                      strokeDasharray="4 4"
                      dot={{ r: 2.5, fill: '#3B82F6' }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </EvBand>
      )}

      {/* BAND 3: Match-by-Match Statistics & Squad Normalization */}
      {!loadingDetail && selectedPlayer && (
        <EvBand title="Career Match Log" variant="charcoal">
          <div className="mb-4 border-b border-white/10 pb-3">
            <h3 className="text-lg font-bold text-white">
              Match-by-Match Statistics & Squad Normalization
            </h3>
            <p className="text-xs text-[#8E95A4]">
              Click any match row to view the full squad breakdown (Sum ÷ Recorded Players)
            </p>
          </div>

          {logs.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#8E95A4]">
              No individual match logs were found in the source Parquet file for this player.
            </div>
          ) : (
            <div className="overflow-x-auto rounded border border-white/10">
              <table className="ev-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Opponent</th>
                    <th className="text-right">Tries</th>
                    <th className="text-right">Car / Mtr</th>
                    <th className="text-right">Tkl / Miss</th>
                    <th className="text-right">TO</th>
                    <th className="text-right">Personal</th>
                    <th className="text-right">Team Norm</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((l) => (
                    <tr
                      key={l.id}
                      onClick={() => setInspectMatchId(l.matchId)}
                      className="cursor-pointer"
                    >
                      <td className="tabular-data text-[#9DA4B2] whitespace-nowrap">
                        {l.matchDate}
                      </td>
                      <td>
                        <div className="font-bold text-white">
                          {l.isHome ? 'vs' : '@'} {l.opponentName}
                        </div>
                        <div className="text-[11px] text-[#8E95A4]">
                          {l.competitionName} · {l.teamScore ?? '-'}–{l.opponentScore ?? '-'}
                        </div>
                      </td>
                      <td className="text-right tabular-data text-[#D7DCE5]">{l.tries}</td>
                      <td className="text-right tabular-data text-[#D7DCE5] whitespace-nowrap">
                        {l.carries} / {l.metersRun}m
                      </td>
                      <td className="text-right tabular-data text-[#D7DCE5] whitespace-nowrap">
                        {l.tacklesMade} / {l.tacklesMissed}
                      </td>
                      <td className="text-right tabular-data text-[#D7DCE5]">{l.turnoversWon}</td>
                      <td className="text-right tabular-data font-bold text-[#FACC15]">
                        {l.personalScore.toFixed(1)}
                      </td>
                      <td className="text-right tabular-data font-bold text-[#60A5FA] whitespace-nowrap">
                        {l.teamNormalizedScore !== null
                          ? `${l.teamNormalizedScore.toFixed(1)} (${l.teamRecordedPlayers}p)`
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </EvBand>
      )}

      <SquadScoreModal matchId={inspectMatchId} onClose={() => setInspectMatchId(null)} />
    </div>
  );
}
