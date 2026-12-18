export type RugbyScope = 'all' | 'national' | 'club';

export type WorkspaceTab = 'overview' | 'teams' | 'players' | 'ml' | 'upcoming';

export interface CompetitionSummary {
  id: number;
  externalId: string;
  name: string;
  shortName: string;
  tier: 'national' | 'club';
  region: string;
  seasonCount: number;
  matchCount: number;
  avgPointsPerMatch: number;
  avgNormalizedScore: number;
}

export interface TeamSummary {
  id: number;
  externalId: string;
  name: string;
  shortName: string;
  teamType: 'national' | 'club';
  country: string;
  primaryCompetitionId: number | null;
  competitionName: string | null;
  eloRating: number;
  glickoRating: number;
  glickoRd: number;
  attackStrength: number;
  defenseStrength: number;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
  avgNormalizedScore: number;
  form: Array<'W' | 'D' | 'L'>;
}

export interface MatchSummary {
  id: number;
  externalId: string;
  competitionId: number;
  competitionName: string;
  competitionTier: 'national' | 'club';
  venueName: string | null;
  matchDate: string;
  kickoffIso: string | null;
  season: string;
  status: 'completed' | 'live' | 'scheduled';
  liveClock: string | null;
  homeTeamId: number;
  homeTeamName: string;
  homeShortName: string;
  awayTeamId: number;
  awayTeamName: string;
  awayShortName: string;
  homeScore: number | null;
  awayScore: number | null;
  homeTries: number | null;
  awayTries: number | null;
  homeRawScoreSum: number | null;
  homeRecordedPlayers: number;
  homeNormalizedScore: number | null;
  awayRawScoreSum: number | null;
  awayRecordedPlayers: number;
  awayNormalizedScore: number | null;
  marketOddsHome: number | null;
  marketOddsDraw: number | null;
  marketOddsAway: number | null;
}

export interface PlayerSummary {
  id: number;
  externalId: string;
  name: string;
  primaryPosition: string;
  positionGroup: string;
  nationality: string | null;
  teamId: number | null;
  teamName: string | null;
  teamType: 'national' | 'club' | null;
  appearances: number;
  avgPersonalScore: number;
  totalTries: number;
  totalPoints: number;
  avgCarries: number;
  avgMetersRun: number;
  avgTacklesMade: number;
  avgTurnoversWon: number;
  avgCleanBreaks: number;
  avgDefendersBeaten: number;
  subScores: {
    attack: number;
    defense: number;
    set_piece: number;
    discipline: number;
  };
}

export interface PlayerMatchLog {
  id: number;
  matchId: number;
  matchDate: string;
  competitionName: string;
  opponentName: string;
  teamId: number;
  teamName: string;
  isHome: boolean;
  teamScore: number | null;
  opponentScore: number | null;
  teamNormalizedScore: number | null;
  teamRecordedPlayers: number;
  positionLabel: string;
  positionGroup: string;
  minutesPlayed: number;
  tries: number;
  tryAssists: number;
  points: number;
  carries: number;
  metersRun: number;
  cleanBreaks: number;
  defendersBeaten: number;
  offloads: number;
  passes: number;
  kicksFromHand: number;
  tacklesMade: number;
  tacklesMissed: number;
  turnoversWon: number;
  lineoutsWon: number;
  scrumsWon: number;
  penaltiesConceded: number;
  yellowCards: number;
  redCards: number;
  personalScore: number;
  subScores: {
    attack: number;
    defense: number;
    set_piece: number;
    discipline: number;
  } | null;
}

export interface AlgorithmDefinition {
  id: string;
  name: string;
  family: string;
  description: string;
  default_params: Record<string, unknown>;
}

export interface BacktestMetrics {
  accuracy: number;
  brier_score: number;
  log_loss: number;
  roc_auc: number;
  mae_margin: number;
  roi_pct: number;
  value_bets_count: number;
}

export interface BacktestResult {
  algorithm: string;
  scope: string;
  train_match_count: number;
  test_match_count: number;
  train_date_range: string;
  test_date_range: string;
  metrics: BacktestMetrics;
  confusion_matrix: {
    home_as_home: number;
    home_as_away: number;
    away_as_home: number;
    away_as_away: number;
    draws: number;
  };
  calibration_bins: Array<{
    bin: string;
    predicted: number;
    actual: number;
    count: number;
  }>;
  equity_curve: Array<{
    index: number;
    date: string;
    bankroll: number;
  }>;
  feature_importance: Array<{
    feature: string;
    importance: number;
  }>;
  sample_predictions: Array<{
    match_id: number;
    match_date: string;
    home_team: string;
    away_team: string;
    actual_score: string;
    predicted_score: string;
    home_win_prob: number;
    away_win_prob: number;
    confidence_score: number;
    correct: boolean;
  }>;
  weights_artifact: Record<string, unknown>;
}

export interface OptimizationTrial {
  trial: number;
  params: Record<string, unknown>;
  val_accuracy: number;
  val_brier_score: number;
  val_log_loss: number;
  val_roc_auc: number;
}

export interface HyperparamOptimizationResult {
  algorithm: string;
  scope: string;
  objective: 'log_loss' | 'brier_score' | 'roc_auc' | 'accuracy';
  trials_evaluated: number;
  inner_train_count: number;
  inner_val_count: number;
  best_params: Record<string, unknown>;
  baseline_val_metrics: {
    accuracy: number;
    brier_score: number;
    log_loss: number;
    roc_auc: number;
  };
  best_val_metrics: {
    accuracy: number;
    brier_score: number;
    log_loss: number;
    roc_auc: number;
  };
  trials: OptimizationTrial[];
  backtest: BacktestResult;
}

export interface SavedMlModel {
  id: number;
  name: string;
  algorithm: string;
  scope: string;
  description: string | null;
  hyperparametersJson: Record<string, unknown>;
  metricsJson: BacktestMetrics;
  backtestSummaryJson: Omit<BacktestResult, 'weights_artifact'>;
  trainMatchCount: number;
  testMatchCount: number;
  isDefault: boolean;
  trainedAt: string;
}

export interface ModelMatchPrediction {
  model_id: number;
  model_name: string;
  algorithm: string;
  accuracy: number | null;
  home_win_prob: number;
  draw_prob: number;
  away_win_prob: number;
  predicted_winner: 'home' | 'away';
  predicted_home_score: number;
  predicted_away_score: number;
  predicted_margin: number;
  confidence_score: number;
  fair_odds_home: number;
  fair_odds_draw: number;
  fair_odds_away: number;
  value_edge_home_pct: number | null;
  value_edge_away_pct: number | null;
}

export interface AiBriefingResult {
  id?: number;
  entityType: string;
  entityKey: string;
  entityLabel: string;
  contentMarkdown: string;
  keyTakeaways: string[];
  citations: Array<{ title: string; url: string; source?: string }>;
  vectorMatchesCount: number;
  createdAt: string;
  cached?: boolean;
}

export interface NewsArticleItem {
  id: number;
  url: string;
  title: string;
  source: string;
  category: string;
  entityTags: string[];
  summary: string;
  publishedAt: string;
  similarity?: number;
}
