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
import { Check, Loader2, Play, Save, Sparkles, Trash2 } from 'lucide-react';
import { authFetch, optionalAuthFetch } from '../lib/firebase.ts';
import type {
  AlgorithmDefinition,
  BacktestResult,
  HyperparamOptimizationResult,
  SavedMlModel,
} from '../types/rugby.ts';
import { EvBand } from './EvBand.tsx';
import { InfoTooltip } from './InfoTooltip.tsx';
import { SearchableSelect, type SearchableOption } from './SearchableSelect.tsx';

interface MlStudioViewProps {
  isAuthenticated: boolean;
  onNotify: (msg: string) => void;
}

type OptimizationObjective = 'log_loss' | 'brier_score' | 'roc_auc' | 'accuracy';

const OBJECTIVE_LABELS: Record<OptimizationObjective, string> = {
  log_loss: 'Log-Loss (Min)',
  brier_score: 'Brier Score (Min)',
  roc_auc: 'ROC-AUC (Max)',
  accuracy: 'Accuracy (Max)',
};

function formatParamSummary(params: Record<string, unknown>): string {
  return Object.entries(params)
    .map(([k, v]) => {
      if (Array.isArray(v)) {
        return `${k}=[${v.map((n) => Number(n).toFixed(2)).join(', ')}]`;
      }
      return `${k}=${v}`;
    })
    .join(' · ');
}

export function MlStudioView({ isAuthenticated, onNotify }: MlStudioViewProps) {
  const [algorithms, setAlgorithms] = useState<AlgorithmDefinition[]>([]);
  const [savedModels, setSavedModels] = useState<SavedMlModel[]>([]);
  const [selectedAlgo, setSelectedAlgo] = useState('gradient_boosting');
  const [scope, setScope] = useState<'all' | 'national' | 'club'>('all');
  const [trainRatio, setTrainRatio] = useState(0.72);
  const [hyperparams, setHyperparams] = useState<Record<string, number>>({});
  const [rawCustomParams, setRawCustomParams] = useState<Record<string, unknown> | null>(null);
  const [objective, setObjective] = useState<OptimizationObjective>('log_loss');
  const [running, setRunning] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [optimization, setOptimization] = useState<HyperparamOptimizationResult | null>(null);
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
    setRawCustomParams(null);
    setOptimization(null);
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

  const handleRunBacktest = async (overrideParams?: Record<string, unknown>) => {
    setRunning(true);
    setError(null);
    const activeParams = overrideParams ?? rawCustomParams ?? hyperparams;
    try {
      const res = await fetch('/api/ml/backtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          algorithm: selectedAlgo,
          scope,
          trainRatio,
          hyperparameters: activeParams,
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

  const handleAutoOptimize = async () => {
    setOptimizing(true);
    setError(null);
    try {
      const res = await fetch('/api/ml/optimize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          algorithm: selectedAlgo,
          scope,
          trainRatio,
          objective,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Hyperparameter optimization failed.');
      const opt: HyperparamOptimizationResult = json.optimization;
      setOptimization(opt);
      setResult(opt.backtest);

      // Sync winning numeric hyperparameters into the editor fields
      const nextNumeric: Record<string, number> = {};
      for (const [k, v] of Object.entries(opt.best_params || {})) {
        if (typeof v === 'number') nextNumeric[k] = v;
      }
      if (Object.keys(nextNumeric).length > 0) {
        setHyperparams(nextNumeric);
      }
      setRawCustomParams(opt.best_params);
      setModelName(
        `${currentAlgoDef?.name || selectedAlgo} (${scope === 'all' ? 'Global' : scope} · Auto-Tuned)`
      );
      onNotify(
        `Evaluated ${opt.trials_evaluated} chronological validation trials — best ${objective.replace(
          '_',
          ' '
        )} applied and tested out-of-sample (${opt.backtest.metrics.accuracy}% acc).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Auto-optimization failed.');
    } finally {
      setOptimizing(false);
    }
  };

  const handleApplyTrial = (trialParams: Record<string, unknown>) => {
    const nextNumeric: Record<string, number> = {};
    for (const [k, v] of Object.entries(trialParams)) {
      if (typeof v === 'number') nextNumeric[k] = v;
    }
    if (Object.keys(nextNumeric).length > 0) {
      setHyperparams(nextNumeric);
    }
    setRawCustomParams(trialParams);
    void handleRunBacktest(trialParams);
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
          hyperparameters: rawCustomParams ?? hyperparams,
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
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#9DA4B2]">
                      Hyperparameters · {currentAlgoDef?.name}
                    </span>
                    {optimization && optimization.algorithm === selectedAlgo && (
                      <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#60A5FA]">
                        Auto-Tuned Active
                      </span>
                    )}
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
                          onChange={(e) => {
                            const num = Number(e.target.value);
                            setHyperparams((prev) => ({ ...prev, [key]: num }));
                            setRawCustomParams(null);
                          }}
                          className="ev-input mt-1.5 w-full px-3 py-2 tabular-data text-xs font-semibold"
                        />
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Right: Dataset Scope, Chronological Split, Auto-Optimize, Run & Save Controls */}
            <div className="flex flex-col justify-between space-y-5 lg:col-span-5 lg:border-l lg:border-white/8 lg:pl-7">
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
                    <InfoTooltip
                      label={
                        <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9DA4B2]">
                          Chronological Split
                        </span>
                      }
                      title="Zero-Leakage Temporal Split"
                      description="Historical matches are sorted strictly by date. Earlier matches train the model while the most recent matches act as an unseen future test set."
                    />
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

                <div>
                  <InfoTooltip
                    label={
                      <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9DA4B2]">
                        Auto-Optimization Objective
                      </span>
                    }
                    title="Inner Chronological Validation"
                    description="Searches candidate hyperparameters using an inner 75%/25% chronological split strictly inside the training set so the final test set remains completely untouched."
                  />
                  <div className="ev-panel-deep mt-2 grid grid-cols-2 gap-1.5 p-1.5">
                    {(Object.keys(OBJECTIVE_LABELS) as OptimizationObjective[]).map((obj) => (
                      <button
                        key={obj}
                        type="button"
                        onClick={() => setObjective(obj)}
                        className={`rounded py-1.5 text-[11px] font-bold tracking-[0.06em] transition-colors cursor-pointer whitespace-nowrap ${
                          objective === obj
                            ? 'bg-[#2563EB] text-white'
                            : 'text-[#9DA4B2] hover:text-white'
                        }`}
                      >
                        {OBJECTIVE_LABELS[obj]}
                      </button>
                    ))}
                  </div>
                </div>

                {error && (
                  <div className="rounded border border-[#E05A53]/40 bg-[#E05A53]/12 px-4 py-3 text-xs font-medium text-[#FFD7D4]">
                    {error}
                  </div>
                )}
              </div>

              <div className="space-y-3 border-t border-white/8 pt-5">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => handleRunBacktest()}
                    disabled={running || optimizing}
                    className="ev-btn ev-btn-style1 w-full px-4"
                  >
                    {running ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Backtesting...
                      </>
                    ) : (
                      <>
                        <Play className="h-4 w-4" />
                        Run Backtest
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleAutoOptimize}
                    disabled={running || optimizing}
                    className="ev-btn ev-btn-blue w-full px-4"
                  >
                    {optimizing ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Optimizing...
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-4 w-4" />
                        Auto-Optimize
                      </>
                    )}
                  </button>
                </div>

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

          {/* Automatic Hyperparameter Optimization Leaderboard */}
          {optimization && (
            <div className="mt-7 border-t border-white/8 pt-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold uppercase tracking-[0.14em] text-white">
                    Auto-Optimization Results · {optimization.trials_evaluated} Trials Evaluated
                  </h3>
                  <p className="mt-1 tabular-data text-xs text-[#9DA4B2]">
                    Inner validation ({optimization.inner_train_count} train /{' '}
                    {optimization.inner_val_count} val matches) · Objective:{' '}
                    <span className="font-bold text-[#60A5FA]">
                      {OBJECTIVE_LABELS[optimization.objective]}
                    </span>{' '}
                    · Baseline Log-Loss {optimization.baseline_val_metrics.log_loss.toFixed(4)} →
                    Best{' '}
                    <span className="font-bold text-[#FACC15]">
                      {optimization.best_val_metrics.log_loss.toFixed(4)}
                    </span>
                  </p>
                </div>
                <div className="tabular-data text-xs text-[#C4C9D4]">
                  Winning Params:{' '}
                  <span className="font-semibold text-white">
                    {formatParamSummary(optimization.best_params)}
                  </span>
                </div>
              </div>

              <div className="mt-4 overflow-x-auto rounded border border-white/8">
                <table className="ev-table">
                  <thead>
                    <tr>
                      <th>Rank</th>
                      <th>Hyperparameter Configuration</th>
                      <th className="text-right">Val Log-Loss</th>
                      <th className="text-right">Val Brier</th>
                      <th className="text-right">Val ROC-AUC</th>
                      <th className="text-right">Val Acc</th>
                      <th className="text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {optimization.trials.map((t, idx) => (
                      <tr key={t.trial}>
                        <td className="tabular-data font-bold text-[#FACC15]">#{idx + 1}</td>
                        <td className="tabular-data text-xs text-white">
                          {formatParamSummary(t.params)}
                        </td>
                        <td className="text-right tabular-data text-[#C4C9D4]">
                          {t.val_log_loss.toFixed(4)}
                        </td>
                        <td className="text-right tabular-data text-[#C4C9D4]">
                          {t.val_brier_score.toFixed(4)}
                        </td>
                        <td className="text-right tabular-data text-[#60A5FA]">
                          {t.val_roc_auc.toFixed(3)}
                        </td>
                        <td className="text-right tabular-data font-semibold text-white">
                          {t.val_accuracy.toFixed(1)}%
                        </td>
                        <td className="text-right">
                          <button
                            type="button"
                            onClick={() => handleApplyTrial(t.params)}
                            disabled={running}
                            className="text-xs font-bold uppercase tracking-[0.1em] text-[#60A5FA] hover:text-white cursor-pointer"
                          >
                            Apply
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </EvBand>

      {/* Band 2: Out-of-Sample Backtest Diagnostics (Rendered when result exists) */}
      {result && (
        <EvBand title="Backtest Diagnostics" variant="obsidian">
          <div className="space-y-7">
            {/* 6-Column KPI Strip with Hover Descriptions */}
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
              <div className="ev-panel p-4">
                <InfoTooltip
                  label={
                    <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#60A5FA]">
                      Out-of-Sample Acc
                    </span>
                  }
                  title="Out-of-Sample Accuracy"
                  description="Percentage of decisive future test matches (excluding draws) where the model correctly predicted the winning side without ever seeing those fixtures during training."
                />
                <div className="mt-1.5 tabular-data text-2xl font-extrabold text-white">
                  {result.metrics.accuracy.toFixed(1)}%
                </div>
                <div className="mt-1 text-xs text-[#9DA4B2]">
                  {result.test_match_count} test matches
                </div>
              </div>

              <div className="ev-panel p-4">
                <InfoTooltip
                  label={
                    <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#9DA4B2]">
                      ROC-AUC
                    </span>
                  }
                  title="ROC Area Under Curve"
                  description="Measures ranking separation from 0.500 (random coin flip) to 1.000 (perfect). Indicates the probability that a true home win is ranked higher than a true away win."
                />
                <div className="mt-1.5 tabular-data text-2xl font-extrabold text-[#60A5FA]">
                  {result.metrics.roc_auc.toFixed(3)}
                </div>
                <div className="mt-1 text-xs text-[#9DA4B2]">Discrimination</div>
              </div>

              <div className="ev-panel p-4">
                <InfoTooltip
                  label={
                    <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#9DA4B2]">
                      Brier Score
                    </span>
                  }
                  title="Brier Probability Score"
                  description="Mean squared error between predicted home win probabilities and actual match outcomes. Ranges from 0.000 (perfect) to 0.250 (coin-flip guessing). Lower is better."
                />
                <div className="mt-1.5 tabular-data text-2xl font-extrabold text-white">
                  {result.metrics.brier_score.toFixed(3)}
                </div>
                <div className="mt-1 text-xs text-[#9DA4B2]">Lower is better</div>
              </div>

              <div className="ev-panel p-4">
                <InfoTooltip
                  label={
                    <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#9DA4B2]">
                      Log-Loss
                    </span>
                  }
                  title="Multi-Class Log-Loss"
                  description="Cross-entropy penalty across Home, Draw, and Away outcome probabilities. Strongly penalizes overconfident wrong picks; lower values indicate sharper calibration."
                />
                <div className="mt-1.5 tabular-data text-2xl font-extrabold text-white">
                  {result.metrics.log_loss.toFixed(3)}
                </div>
                <div className="mt-1 text-xs text-[#9DA4B2]">Probabilistic fit</div>
              </div>

              <div className="ev-panel p-4">
                <InfoTooltip
                  label={
                    <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#9DA4B2]">
                      Spread MAE
                    </span>
                  }
                  title="Point-Spread Mean Absolute Error"
                  description="Average absolute difference (in rugby points) between the model's predicted Home-minus-Away margin and the actual final match margin."
                />
                <div className="mt-1.5 tabular-data text-2xl font-extrabold text-[#FACC15]">
                  {result.metrics.mae_margin.toFixed(1)}
                </div>
                <div className="mt-1 text-xs text-[#9DA4B2]">Avg pts error</div>
              </div>

              <div className="ev-panel p-4">
                <InfoTooltip
                  label={
                    <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#9DA4B2]">
                      Simulated ROI
                    </span>
                  }
                  title="Value-Bet Return on Investment"
                  description="Net profit divided by total units staked across simulated flat 5-unit bets placed only when the model finds at least a +4% expected edge over implied market odds."
                />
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
                <InfoTooltip
                  label={
                    <h3 className="text-sm font-bold uppercase tracking-[0.12em] text-white">
                      Value-Bet Bankroll Curve
                    </h3>
                  }
                  title="Simulated Bankroll Trajectory"
                  description="Tracks a starting 100-unit bankroll across chronological test matches when staking 5 units on fixtures where predicted probability beats market odds by >4%."
                />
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
                <InfoTooltip
                  label={
                    <h3 className="text-sm font-bold uppercase tracking-[0.12em] text-white">
                      Probability Calibration
                    </h3>
                  }
                  title="Reliability Diagram"
                  description="Groups test predictions into probability buckets and compares average predicted win rate against actual observed win rate. Closer to the dashed diagonal means better calibration."
                />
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
                <InfoTooltip
                  label={
                    <h3 className="text-sm font-bold uppercase tracking-[0.12em] text-white">
                      Feature Importance
                    </h3>
                  }
                  title="Model Signal Attribution"
                  description="Normalized share of predictive weight or split gain contributed by each pre-match feature (Elo/Glicko gap, rolling normalized squad score, points/tries form, H2H, rest)."
                />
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
                      <th className="text-right">
                        <InfoTooltip
                          align="right"
                          label="Actual"
                          title="Actual Final Score"
                          description="Official full-time scoreboard result (Home – Away) from the held-out historical test match."
                        />
                      </th>
                      <th className="text-right">
                        <InfoTooltip
                          align="right"
                          label="Predicted"
                          title="Model Predicted Score"
                          description="Expected Home – Away scoreline projected strictly from pre-match features before kickoff."
                        />
                      </th>
                      <th className="text-right">
                        <InfoTooltip
                          align="right"
                          label="Home / Away Prob"
                          title="Win Probabilities"
                          description="Model-estimated pre-match probability of a Home win vs Away win (remaining share is draw probability)."
                        />
                      </th>
                      <th className="text-right">
                        <InfoTooltip
                          align="right"
                          label="Confidence"
                          title="Decision Confidence (0–99%)"
                          description="Shannon-Brier certainty measuring how decisively the model separates Home vs Away after draw risk: ~5% = near coin flip (52/44), ~50% = clear favorite (75/22), 80%+ = heavy mismatch."
                        />
                      </th>
                      <th className="text-right">
                        <InfoTooltip
                          align="right"
                          label="Outcome"
                          title="Prediction Verdict"
                          description="Whether the side assigned the higher win probability actually won the match."
                        />
                      </th>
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
                          {sp.confidence_score.toFixed(1)}%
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
                  <th className="text-right">
                    <InfoTooltip
                      align="right"
                      label="Accuracy"
                      title="Backtest Accuracy"
                      description="Share of decisive out-of-sample test matches where the saved model correctly picked the winner."
                    />
                  </th>
                  <th className="text-right">
                    <InfoTooltip
                      align="right"
                      label="Brier"
                      title="Brier Score"
                      description="Mean squared probability error (0.000 = perfect, 0.250 = random 50/50 guessing). Lower is better."
                    />
                  </th>
                  <th className="text-right">
                    <InfoTooltip
                      align="right"
                      label="ROC-AUC"
                      title="ROC-AUC Score"
                      description="Discrimination power from 0.500 (random) to 1.000 (perfect separation between winners and losers)."
                    />
                  </th>
                  <th className="text-right">
                    <InfoTooltip
                      align="right"
                      label="ROI"
                      title="Simulated Value-Bet ROI"
                      description="Return on flat-stake simulated bets placed when the model detected a >4% edge over market odds."
                    />
                  </th>
                  <th className="text-right">
                    <InfoTooltip
                      align="right"
                      label="Samples"
                      title="Train / Test Match Split"
                      description="Number of chronological historical matches used for training vs held-out testing."
                    />
                  </th>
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
