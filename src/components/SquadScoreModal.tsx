import { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';

interface SquadPlayerStat {
  id: number;
  playerId: number;
  playerName: string;
  positionLabel: string;
  positionGroup: string;
  tries: number;
  carries: number;
  metersRun: number;
  tacklesMade: number;
  tacklesMissed: number;
  turnoversWon: number;
  personalScore: number;
}

interface SquadScoresResponse {
  match: {
    id: number;
    matchDate: string;
    competitionName: string;
    homeTeamName: string;
    awayTeamName: string;
    homeScore: number | null;
    awayScore: number | null;
    homeRawScoreSum: number | null;
    homeRecordedPlayers: number;
    homeNormalizedScore: number | null;
    awayRawScoreSum: number | null;
    awayRecordedPlayers: number;
    awayNormalizedScore: number | null;
  };
  homePlayers: SquadPlayerStat[];
  awayPlayers: SquadPlayerStat[];
}

interface SquadScoreModalProps {
  matchId: number | null;
  onClose: () => void;
}

export function SquadScoreModal({ matchId, onClose }: SquadScoreModalProps) {
  const [data, setData] = useState<SquadScoresResponse | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!matchId) {
      setData(null);
      return;
    }
    let active = true;
    setLoading(true);
    fetch(`/api/matches/${matchId}/squad-scores`)
      .then((r) => (r.ok ? r.json() : null))
      .then((res) => {
        if (active) setData(res);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [matchId]);

  if (!matchId) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="max-h-[86vh] w-full max-w-5xl overflow-y-auto rounded-md border border-white/15 bg-[#181C24] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#E05A53]">
              {data?.match.competitionName ?? 'Match Breakdown'} · {data?.match.matchDate ?? ''}
            </p>
            <h2 className="mt-1 text-2xl font-bold tracking-tight text-white">
              {data
                ? `${data.match.homeTeamName} ${data.match.homeScore ?? '-'} – ${
                    data.match.awayScore ?? '-'
                  } ${data.match.awayTeamName}`
                : 'Normalized Team Match Score Breakdown'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-white/15 bg-[#232834] p-2 text-white/75 transition-colors hover:border-[#E05A53] hover:text-white cursor-pointer"
            aria-label="Close breakdown"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {loading && (
          <div className="flex items-center justify-center py-16 text-sm text-[#9DA4B2]">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#E05A53]" />
            Loading recorded player ratings...
          </div>
        )}

        {!loading && data && (
          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
            {[
              {
                label: data.match.homeTeamName,
                accentText: 'text-[#60A5FA]',
                rawSum: data.match.homeRawScoreSum,
                recorded: data.match.homeRecordedPlayers,
                normalized: data.match.homeNormalizedScore,
                players: data.homePlayers,
              },
              {
                label: data.match.awayTeamName,
                accentText: 'text-[#EE6C65]',
                rawSum: data.match.awayRawScoreSum,
                recorded: data.match.awayRecordedPlayers,
                normalized: data.match.awayNormalizedScore,
                players: data.awayPlayers,
              },
            ].map((side) => (
              <div key={side.label} className="ev-panel-deep p-5">
                <div className="flex items-baseline justify-between border-b border-white/10 pb-3.5">
                  <div>
                    <h3 className={`text-lg font-bold ${side.accentText}`}>{side.label}</h3>
                    <p className="mt-0.5 text-xs text-[#9DA4B2] tabular-data">
                      {side.recorded > 0
                        ? `Sum ${side.rawSum?.toFixed(1) ?? '0.0'} ÷ ${side.recorded} recorded player${
                            side.recorded === 1 ? '' : 's'
                          }`
                        : 'No individual player rows recorded in this match file'}
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] uppercase tracking-wider text-[#8E95A4]">
                      Normalized
                    </div>
                    <div className="tabular-data text-2xl font-bold text-[#FACC15]">
                      {side.normalized !== null ? side.normalized.toFixed(1) : '—'}
                    </div>
                  </div>
                </div>

                {side.players.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[#8E95A4]">
                    Individual player logs were not present in the source Parquet for this side.
                  </p>
                ) : (
                  <div className="mt-4 overflow-x-auto">
                    <table className="ev-table">
                      <thead>
                        <tr>
                          <th>Player</th>
                          <th>Pos</th>
                          <th className="text-right">Car</th>
                          <th className="text-right">Mtr</th>
                          <th className="text-right">Tkl</th>
                          <th className="text-right">Score</th>
                        </tr>
                      </thead>
                      <tbody>
                        {side.players.map((p) => (
                          <tr key={p.id}>
                            <td className="font-semibold text-white">{p.playerName}</td>
                            <td className="text-[#9DA4B2]">{p.positionLabel}</td>
                            <td className="text-right tabular-data text-[#D7DCE5]">{p.carries}</td>
                            <td className="text-right tabular-data text-[#D7DCE5]">{p.metersRun}</td>
                            <td className="text-right tabular-data text-[#D7DCE5]">
                              {p.tacklesMade}
                            </td>
                            <td className="text-right tabular-data font-bold text-[#FACC15]">
                              {p.personalScore.toFixed(1)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
