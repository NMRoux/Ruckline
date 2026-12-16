import { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Check, Loader2, Play, Save, Trash2 } from 'lucide-react';
import { authFetch, optionalAuthFetch } from '../lib/firebase.ts';
import type { AlgorithmDefinition, BacktestResult, SavedMlModel } from '../types/rugby.ts';
import { EvBand } from './EvBand.tsx';
import { SearchableSelect, type SearchableOption } from './SearchableSelect.tsx';

interface MlStudioViewProps {
  isAuthenticated: boolean;
  onNotify: (msg: string) => void;
}

export function MlStudioView({ isAuthenticated, onNotify }: MlStudioViewProps) {
  const [algorithms, setAlgorithms] = useState<AlgorithmDefinition[]>([]);
  const [savedModels, setSavedModels] = useState<SavedMlModel[]>([]);
  const [selectedAlgo, setSelectedAlgo] = useState('gradient_boosting');
  const [scope, setScope] = useState<'all' | 'national' | 'club'>('all');
  const [trainRatio, setTrainRatio] = useState(0.72);
  const [hyperparams, setHyperparams] = useState<Record<string, number>>({});
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [modelName, setModelName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const loadCatalog = async () => {
    const res = await fetch('/api/ml/catalog');
    if (res.ok) {
      const json = await res.json();
      setAlgorithms(json.algorithms || []);
      setSavedModels(json.savedModels || []);
    }
  };

  useEffect(() => {
    loadCatalog();
  }, []);

  const currentAlgoDef = algorithms.find((a) => a.id === selectedAlgo) || algorithms[0];

  useEffect(() => {
    if (!currentAlgoDef) return;
    const numericDefaults: Record<string, number> = {};
    for (const [k, v] of Object.entries(currentAlgoDef.default_params || {})) {
      if (typeof v === 'number') numericDefaults[k] = v;
    }
    setHyperparams(numericDefaults);
    setModelName(`${currentAlgoDef.name} (${scope === 'all' ? 'Global' : scope})`);
  }, [selectedAlgo, scope, algorithms.length]);

  const algoOptions: SearchableOption[] = useMemo(
    () =>
      algorithms.map((a) => ({
        value: a.id,
        label: a.name,
        sublabel: a.description,
        metric: a.family,
        metricTone: 'yellow',
        keywords: `${a.family} ${a.id} ${a.description}`,
      })),
    [algorithms]
  );

  const handleRunBacktest = async () => {
    setRunning(true);
    setError(null);
    try {
      const res = await fetch('/api/ml/backtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          algorithm: selectedAlgo,
          scope,
          trainRatio,
          hyperparameters: hyperparams,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Backtest failed.');
      setResult(json.backtest);
      onNotify(
        `Python backtest complete: ${json.backtest.metrics.accuracy}% accuracy on ${json.backtest.test_match_count} out-of-sample matches.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backtest execution failed.');
    } finally {
      setRunning(false);
    }
  };

  const handleSaveModel = async () => {
    if (!result || !modelName.trim()) return;
    setSaving(true);
    try {
      const res = await optionalAuthFetch('/api/ml/models', {
        method: 'POST',
        body: JSON.stringify({
          name: modelName.trim(),
          algorithm: result.algorithm,
          scope: result.scope,
          description: `${currentAlgoDef?.name || result.algorithm} trained on ${result.train_match_count} matches (${result.train_date_range}).`,
          hyperparameters: hyperparams,
          backtest: result,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Unable to save model.');
      onNotify(`Saved "${modelName.trim()}" to PostgreSQL model registry.`);
      await loadCatalog();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save model.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteModel = async (id: number, name: string) => {
    if (!isAuthenticated) {
      onNotify('Please sign in with Google to remove saved models.');
      return;
    }
    try {
      const res = await authFetch(`/api/ml/models/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Delete failed.');
      onNotify(`Removed "${name}" from registry.`);
      await loadCatalog();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete model.');
    }
  };

  return (
    <div>
      {/* Band 1: Model Architecture, Hyperparameters & Chronological Split */}
      <EvBand title="Model Architecture & Split" variant="charcoal">
        <div className="mb-8 text-center">
          <h2 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
            Python ML Prediction &amp; Backtesting Studio
          </h2>
          <p className="mx-auto mt-2 max-w-2xl text-sm text-[#9DA4B2]">
            Select from 11 rating, generative, linear, tree, neural, and stacked ensemble models ·
            Zero-leakage chronological split over rugbydata v3
          </p>
        </div>

        <div className="ev-panel p-6 sm:p-7">
          <div className="grid grid-cols-1 gap-7 lg:grid-cols-12">
            {/* Left: Algorithm Dropdown + Architecture Overview + Hyperparameters */}
            <div className="space-y-5 lg:col-span-7">
              <SearchableSelect
                label="Prediction Model Architecture (11 Python Models)"
                placeholder="Choose a machine learning model..."
                searchPlaceholder="Search models (e.g. Elo, Glicko, Dixon-Coles, Gradient Boosting, Neural)..."
                options={algoOptions}
                value={selectedAlgo}
                onChange={(val) => setSelectedAlgo(String(val))}
                accent="red"
              />

              {currentAlgoDef && (
                <div className="ev-panel-deep p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-bold text-white">{currentAlgoDef.name}</span>
                    <span className="text-xs font-bold uppercase tracking-[0.14em] text-[#FACC15]">
                      {currentAlgoDef.family}
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[#C4C9D4]">
                    {currentAlgoDef.description}
                  </p>
                </div>
              )}

              {Object.keys(hyperparams).length > 0 && (
                <div className="space-y-3 pt-1">
                  <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#9DA4B2]">
                    Hyperparameters · {currentAlgoDef?.name}
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {Object.entries(hyperparams).map(([key, val]) => (
                      <label key={key} className="block">
                        <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#9DA4B2]">
                          {key.replace(/_/g, ' ')}
                        </span>
                        <input
                          type="number"
                          step="any"
                          value={val}
                          onChange={(e) =>
                            setHyperparams((prev) => ({
                              ...prev,
                              [key]: Number(e.target.value),
                            }))
                          }
                          className="ev-input mt-1.5 w-full px-3 py-2 tabular-data text-xs font-semibold"
                        />
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Right: Dataset Scope, Chronological Split, Run & Save Controls */}
            <div className="flex flex-col justify-between space-y-6 lg:col-span-5 lg:border-l lg:border-white/8 lg:pl-7">
              <div className="space-y-5">
                <div>
                  <label className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#9DA4B2]">
                    Dataset Scope
                  </label>
                  <div className="ev-panel-deep mt-2 grid grid-cols-3 gap-1.5 p-1.5">
                    {(['all', 'national', 'club'] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setScope(s)}
                        className={`rounded py-2 text-xs font-bold uppercase tracking-[0.12em] transition-colors cursor-pointer whitespace-nowrap ${
                          scope === s
                            ? 'bg-[#E05A53] text-white'
                            : 'text-[#9DA4B2] hover:text-white'
                        }`}
                      >
                        {s === 'all' ? 'All Rugby' : s}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9DA4B2]">
                      Chronological Split
                    </span>
                    <span className="tabular-data font-bold text-[#FACC15]">
                      {Math.round(trainRatio * 100)}% Train / {Math.round((1 - trainRatio) * 100)}%
                      Test
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.6}
                    max={0.85}
                    step={0.01}
                    value={trainRatio}
                    onChange={(e) => setTrainRatio(Number(e.target.value))}
                    className="mt-3 w-full accent-[#E05A53] cursor-pointer"
                  />
                </div>

                {error && (
                  <div className="rounded border border-[#E05A53]/40 bg-[#E05A53]/12 px-4 py-3 text-xs font-medium text-[#FFD7D4]">
                    {error}
                  </div>
                )}
              </div>

              <div className="space-y-3 border-t border-white/8 pt-5">
                <button
                  type="button"
                  onClick={handleRunBacktest}
                  disabled={running}
                  className="ev-btn ev-btn-style1 w-full"
                >
                  {running ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Running Python Backtest...
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4" />
                      Run Chronological Backtest
                    </>
                  )}
                </button>

                {result && (
                  <div className="flex flex-col gap-2.5 sm:flex-row">
                    <input
                      type="text"
                      value={modelName}
                      onChange={(e) => setModelName(e.target.value)}
                      placeholder="Model display name..."
                      className="ev-input flex-1 px-3 py-2 text-xs"
                    />
                    <button
                      type="button"
                      onClick={handleSaveModel}
                      disabled={saving}
                      className="ev-btn ev-btn-gold shrink-0 px-4 py-2"
                    >
                      {saving ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Save className="h-3.5 w-3.5" />
                      )}
                      Save Model
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </EvBand>

      {/* Band 2: Out-of-Sample Backtest Diagnostics (Rendered when result exists) */}
      {result && (
        <EvBand title="Backtest Diagnostics" variant="obsidian">
          <div className="space-y-7">
            {/* 6-Column KPI Strip */}
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
              <div className="ev-panel p-4">
                <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#60A5FA]">
                  Out-of-Sample Acc
                </div>
                <div className="mt-1.5 tabular-data text-2xl font-extrabold text-white">
                  {result.metrics.accuracy.toFixed(1)}%
                </div>
                <div className="mt-1 text-xs text-[#9DA4B2]">
                  {result.test_match_count} test matches
                </div>
              </div>

              <div className="ev-panel p-4">
                <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9DA4B2]">
                  ROC-AUC
                </div>
                <div className="mt-1.5 tabular-data text-2xl font-extrabold text-[#60A5FA]">
                  {result.metrics.roc_auc.toFixed(3)}
                </div>
                <div className="mt-1 text-xs text-[#9DA4B2]">Discrimination</div>
              </div>

              <div className="ev-panel p-4">
                <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9DA4B2]">
                  Brier Score
                </div>
                <div className="mt-1.5 tabular-data text-2xl font-extrabold text-white">
                  {result.metrics.brier_score.toFixed(3)}
                </div>
                <div className="mt-1 text-xs text-[#9DA4B2]">Lower is better</div>
              </div>

              <div className="ev-panel p-4">
                <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9DA4B2]">
                  Log-Loss
                </div>
                <div className="mt-1.5 tabular-data text-2xl font-extrabold text-white">
                  {result.metrics.log_loss.toFixed(3)}
                </div>
                <div className="mt-1 text-xs text-[#9DA4B2]">Probabilistic fit</div>
              </div>

              <div className="ev-panel p-4">
                <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9DA4B2]">
                  Spread MAE
                </div>
                <div className="mt-1.5 tabular-data text-2xl font-extrabold text-[#FACC15]">
                  {result.metrics.mae_margin.toFixed(1)}
                </div>
                <div className="mt-1 text-xs text-[#9DA4B2]">Avg pts error</div>
              </div>

              <div className="ev-panel p-4">
                <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9DA4B2]">
                  Simulated ROI
                </div>
                <div
                  className={`mt-1.5 tabular-data text-2xl font-extrabold ${
                    result.metrics.roi_pct >= 0 ? 'text-[#FACC15]' : 'text-[#EE6C65]'
                  }`}
                >
                  {result.metrics.roi_pct >= 0 ? '+' : ''}
                  {result.metrics.roi_pct.toFixed(1)}%
                </div>
                <div className="mt-1 text-xs text-[#9DA4B2]">
                  {result.metrics.value_bets_count} value picks
                </div>
              </div>
            </div>

            {/* 3-Column Diagnostic Charts */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              {/* Equity Curve */}
              <div className="ev-panel p-5">
                <h3 className="text-sm font-bold uppercase tracking-[0.12em] text-white">
                  Value-Bet Bankroll Curve
                </h3>
                <p className="mt-0.5 text-xs text-[#9DA4B2]">{result.test_date_range}</p>
                <div className="mt-4 h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={result.equity_curve}>
                      <CartesianGrid stroke="rgba(255,255,255,0.07)" strokeDasharray="3 3" />
                      <XAxis dataKey="date" stroke="#9DA4B2" fontSize={10} />
                      <YAxis stroke="#9DA4B2" fontSize={10} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#131720',
                          borderColor: '#3B82F6',
                          color: '#F4F5F7',
                          fontSize: '12px',
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="bankroll"
                        name="Units"
                        stroke="#3B82F6"
                        fill="#3B82F6"
                        fillOpacity={0.28}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Calibration Curve */}
              <div className="ev-panel p-5">
                <h3 className="text-sm font-bold uppercase tracking-[0.12em] text-white">
                  Probability Calibration
                </h3>
                <p className="mt-0.5 text-xs text-[#9DA4B2]">
                  Predicted win % vs observed outcome %
                </p>
                <div className="mt-4 h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={result.calibration_bins}>
                      <CartesianGrid stroke="rgba(255,255,255,0.07)" strokeDasharray="3 3" />
                      <XAxis dataKey="bin" stroke="#9DA4B2" fontSize={10} />
                      <YAxis stroke="#9DA4B2" fontSize={10} domain={[0, 100]} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#131720',
                          borderColor: '#FACC15',
                          color: '#F4F5F7',
                          fontSize: '12px',
                        }}
                      />
                      <Line
                        type="monotone"
                        dataKey="predicted"
                        name="Predicted %"
                        stroke="#9DA4B2"
                        strokeDasharray="4 4"
                      />
                      <Line
                        type="monotone"
                        dataKey="actual"
                        name="Actual Win %"
                        stroke="#FACC15"
                        strokeWidth={2.5}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Feature Importance */}
              <div className="ev-panel p-5">
                <h3 className="text-sm font-bold uppercase tracking-[0.12em] text-white">
                  Feature Importance
                </h3>
                <p className="mt-0.5 text-xs text-[#9DA4B2]">Relative signal weight (%)</p>
                <div className="mt-4 h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={result.feature_importance.slice(0, 7)} layout="vertical">
                      <CartesianGrid stroke="rgba(255,255,255,0.07)" strokeDasharray="3 3" />
                      <XAxis type="number" stroke="#9DA4B2" fontSize={10} />
                      <YAxis
                        type="category"
                        dataKey="feature"
                        stroke="#D4D7DF"
                        fontSize={10}
                        width={110}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#131720',
                          borderColor: '#E05A53',
                          color: '#F4F5F7',
                          fontSize: '12px',
                        }}
                      />
                      <Bar dataKey="importance" name="Weight %" fill="#E05A53" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>

            {/* Out-of-Sample Predictions Table */}
            <div className="ev-panel overflow-hidden">
              <div className="border-b border-white/8 px-5 py-4">
                <h3 className="text-sm font-bold uppercase tracking-[0.14em] text-white">
                  Recent Out-of-Sample Backtest Predictions
                </h3>
                <p className="mt-1 tabular-data text-xs text-[#9DA4B2]">
                  Confusion Matrix · Home Correct {result.confusion_matrix.home_as_home} · Away
                  Correct {result.confusion_matrix.away_as_away} · Home Miss{' '}
                  {result.confusion_matrix.home_as_away} · Away Miss{' '}
                  {result.confusion_matrix.away_as_home} · Draws {result.confusion_matrix.draws}
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="ev-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Match</th>
                      <th className="text-right">Actual</th>
                      <th className="text-right">Predicted</th>
                      <th className="text-right">Home / Away Prob</th>
                      <th className="text-right">Confidence</th>
                      <th className="text-right">Outcome</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.sample_predictions.slice(0, 10).map((sp) => (
                      <tr key={sp.match_id}>
                        <td className="tabular-data text-[#9DA4B2] whitespace-nowrap">
                          {sp.match_date}
                        </td>
                        <td className="font-semibold text-white">
                          {sp.home_team} vs {sp.away_team}
                        </td>
                        <td className="text-right tabular-data font-bold text-white whitespace-nowrap">
                          {sp.actual_score}
                        </td>
                        <td className="text-right tabular-data text-[#C4C9D4] whitespace-nowrap">
                          {sp.predicted_score}
                        </td>
                        <td className="text-right tabular-data text-[#C4C9D4] whitespace-nowrap">
                          {(sp.home_win_prob * 100).toFixed(0)}% /{' '}
                          {(sp.away_win_prob * 100).toFixed(0)}%
                        </td>
                        <td className="text-right tabular-data font-bold text-[#FACC15]">
                          {sp.confidence_score.toFixed(0)}%
                        </td>
                        <td
                          className={`text-right font-bold ${
                            sp.correct ? 'text-[#60A5FA]' : 'text-[#EE6C65]'
                          }`}
                        >
                          {sp.correct ? 'Correct' : 'Missed'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </EvBand>
      )}

      {/* Band 3: Saved PostgreSQL Model Registry */}
      <EvBand title="Saved Model Registry" variant={result ? 'charcoal' : 'obsidian'}>
        <div className="mb-7 text-center">
          <h2 className="text-xl font-bold tracking-tight text-white sm:text-2xl">
            Saved ML Models in PostgreSQL Registry
          </h2>
          <p className="mx-auto mt-1.5 max-w-2xl text-sm text-[#9DA4B2]">
            All saved models are immediately selectable for live prediction comparisons in the
            Upcoming Matches center.
          </p>
        </div>

        <div className="ev-panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="ev-table">
              <thead>
                <tr>
                  <th>Model Name</th>
                  <th>Algorithm</th>
                  <th>Scope</th>
                  <th className="text-right">Accuracy</th>
                  <th className="text-right">Brier</th>
                  <th className="text-right">ROC-AUC</th>
                  <th className="text-right">ROI</th>
                  <th className="text-right">Samples</th>
                  <th className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {savedModels.map((m) => (
                  <tr key={m.id}>
                    <td className="font-semibold text-white">
                      <div className="flex items-center gap-2">
                        <Check className="h-3.5 w-3.5 shrink-0 text-[#FACC15]" />
                        <span>{m.name}</span>
                      </div>
                    </td>
                    <td className="text-[#9DA4B2]">{m.algorithm}</td>
                    <td className="capitalize text-[#C4C9D4]">{m.scope}</td>
                    <td className="text-right tabular-data font-bold text-[#60A5FA]">
                      {Number(m.metricsJson?.accuracy ?? 0).toFixed(1)}%
                    </td>
                    <td className="text-right tabular-data text-[#C4C9D4]">
                      {Number(m.metricsJson?.brier_score ?? 0).toFixed(3)}
                    </td>
                    <td className="text-right tabular-data text-[#C4C9D4]">
                      {Number(m.metricsJson?.roc_auc ?? 0).toFixed(3)}
                    </td>
                    <td
                      className={`text-right tabular-data font-bold ${
                        Number(m.metricsJson?.roi_pct ?? 0) >= 0
                          ? 'text-[#FACC15]'
                          : 'text-[#EE6C65]'
                      }`}
                    >
                      {Number(m.metricsJson?.roi_pct ?? 0) >= 0 ? '+' : ''}
                      {Number(m.metricsJson?.roi_pct ?? 0).toFixed(1)}%
                    </td>
                    <td className="text-right tabular-data text-[#9DA4B2]">
                      {m.trainMatchCount}/{m.testMatchCount}
                    </td>
                    <td className="text-right">
                      {!m.isDefault ? (
                        <button
                          type="button"
                          onClick={() => handleDeleteModel(m.id, m.name)}
                          className="inline-flex items-center justify-center text-[#9DA4B2] transition-colors hover:text-[#EE6C65] cursor-pointer"
                          title="Delete saved model"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ) : (
                        <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#7E8594]">
                          Core
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </EvBand>
    </div>
  );
}
