import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  vector,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  photoUrl: text('photo_url'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const competitions = pgTable('competitions', {
  id: serial('id').primaryKey(),
  externalId: text('external_id').notNull().unique(),
  name: text('name').notNull(),
  shortName: text('short_name').notNull(),
  tier: text('tier').notNull(), // 'national' | 'club'
  region: text('region').notNull(),
  seasonCount: integer('season_count').default(1).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const venues = pgTable('venues', {
  id: serial('id').primaryKey(),
  externalId: text('external_id').notNull().unique(),
  name: text('name').notNull(),
  city: text('city'),
  country: text('country'),
  capacity: integer('capacity'),
});

export const teams = pgTable(
  'teams',
  {
    id: serial('id').primaryKey(),
    externalId: text('external_id').notNull().unique(),
    name: text('name').notNull(),
    shortName: text('short_name').notNull(),
    teamType: text('team_type').notNull(), // 'national' | 'club'
    country: text('country').notNull(),
    primaryCompetitionId: integer('primary_competition_id').references(() => competitions.id),
    eloRating: doublePrecision('elo_rating').default(1500).notNull(),
    glickoRating: doublePrecision('glicko_rating').default(1500).notNull(),
    glickoRd: doublePrecision('glicko_rd').default(150).notNull(),
    attackStrength: doublePrecision('attack_strength').default(1.0).notNull(),
    defenseStrength: doublePrecision('defense_strength').default(1.0).notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_teams_type').on(table.teamType),
    index('idx_teams_elo').on(table.eloRating),
  ]
);

export const players = pgTable(
  'players',
  {
    id: serial('id').primaryKey(),
    externalId: text('external_id').notNull().unique(),
    name: text('name').notNull(),
    primaryPosition: text('primary_position').notNull(),
    positionGroup: text('position_group').notNull(), // 'front_row' | 'second_row' | 'back_row' | 'halfback' | 'center' | 'back_three'
    nationality: text('nationality'),
    currentTeamId: integer('current_team_id').references(() => teams.id),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_players_team').on(table.currentTeamId),
    index('idx_players_pos_group').on(table.positionGroup),
  ]
);

export const matches = pgTable(
  'matches',
  {
    id: serial('id').primaryKey(),
    externalId: text('external_id').notNull().unique(),
    competitionId: integer('competition_id')
      .references(() => competitions.id)
      .notNull(),
    venueId: integer('venue_id').references(() => venues.id),
    matchDate: text('match_date').notNull(), // YYYY-MM-DD
    kickoffIso: text('kickoff_iso'),
    season: text('season').notNull(),
    status: text('status').notNull(), // 'completed' | 'live' | 'scheduled'
    liveClock: text('live_clock'),
    homeTeamId: integer('home_team_id')
      .references(() => teams.id)
      .notNull(),
    awayTeamId: integer('away_team_id')
      .references(() => teams.id)
      .notNull(),
    homeScore: integer('home_score'),
    awayScore: integer('away_score'),
    homeTries: integer('home_tries'),
    awayTries: integer('away_tries'),
    homeRawScoreSum: doublePrecision('home_raw_score_sum'),
    homeRecordedPlayers: integer('home_recorded_players').default(0).notNull(),
    homeNormalizedScore: doublePrecision('home_normalized_score'),
    awayRawScoreSum: doublePrecision('away_raw_score_sum'),
    awayRecordedPlayers: integer('away_recorded_players').default(0).notNull(),
    awayNormalizedScore: doublePrecision('away_normalized_score'),
    homeTeamStats: jsonb('home_team_stats'),
    awayTeamStats: jsonb('away_team_stats'),
    marketOddsHome: doublePrecision('market_odds_home'),
    marketOddsDraw: doublePrecision('market_odds_draw'),
    marketOddsAway: doublePrecision('market_odds_away'),
    dataSource: text('data_source').default('rugbydata_v3').notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_matches_date').on(table.matchDate),
    index('idx_matches_status').on(table.status),
    index('idx_matches_comp').on(table.competitionId),
    index('idx_matches_home').on(table.homeTeamId),
    index('idx_matches_away').on(table.awayTeamId),
  ]
);

export const playerMatchStats = pgTable(
  'player_match_stats',
  {
    id: serial('id').primaryKey(),
    matchId: integer('match_id')
      .references(() => matches.id, { onDelete: 'cascade' })
      .notNull(),
    playerId: integer('player_id')
      .references(() => players.id, { onDelete: 'cascade' })
      .notNull(),
    teamId: integer('team_id')
      .references(() => teams.id)
      .notNull(),
    positionLabel: text('position_label').notNull(),
    positionGroup: text('position_group').notNull(),
    minutesPlayed: integer('minutes_played').default(80).notNull(),
    tries: integer('tries').default(0).notNull(),
    tryAssists: integer('try_assists').default(0).notNull(),
    points: integer('points').default(0).notNull(),
    carries: integer('carries').default(0).notNull(),
    metersRun: integer('meters_run').default(0).notNull(),
    cleanBreaks: integer('clean_breaks').default(0).notNull(),
    defendersBeaten: integer('defenders_beaten').default(0).notNull(),
    offloads: integer('offloads').default(0).notNull(),
    passes: integer('passes').default(0).notNull(),
    kicksFromHand: integer('kicks_from_hand').default(0).notNull(),
    tacklesMade: integer('tackles_made').default(0).notNull(),
    tacklesMissed: integer('tackles_missed').default(0).notNull(),
    turnoversWon: integer('turnovers_won').default(0).notNull(),
    lineoutsWon: integer('lineouts_won').default(0).notNull(),
    scrumsWon: integer('scrums_won').default(0).notNull(),
    penaltiesConceded: integer('penalties_conceded').default(0).notNull(),
    yellowCards: integer('yellow_cards').default(0).notNull(),
    redCards: integer('red_cards').default(0).notNull(),
    personalScore: doublePrecision('personal_score').default(50).notNull(),
    subScores: jsonb('sub_scores'),
  },
  (table) => [
    uniqueIndex('uq_pms_match_player').on(table.matchId, table.playerId),
    index('idx_pms_player').on(table.playerId),
    index('idx_pms_team').on(table.teamId),
    index('idx_pms_match').on(table.matchId),
  ]
);

export const scoringWeightProfiles = pgTable('scoring_weight_profiles', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  userId: integer('user_id').references(() => users.id),
  isActive: boolean('is_active').default(false).notNull(),
  weightsJson: jsonb('weights_json').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const mlModels = pgTable('ml_models', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  algorithm: text('algorithm').notNull(),
  scope: text('scope').default('all').notNull(), // 'all' | 'national' | 'club'
  description: text('description'),
  hyperparametersJson: jsonb('hyperparameters_json').notNull(),
  weightsArtifactJson: jsonb('weights_artifact_json').notNull(),
  metricsJson: jsonb('metrics_json').notNull(),
  backtestSummaryJson: jsonb('backtest_summary_json').notNull(),
  trainMatchCount: integer('train_match_count').default(0).notNull(),
  testMatchCount: integer('test_match_count').default(0).notNull(),
  isDefault: boolean('is_default').default(false).notNull(),
  createdByUserId: integer('created_by_user_id').references(() => users.id),
  trainedAt: timestamp('trained_at').defaultNow().notNull(),
});

export const newsArticles = pgTable(
  'news_articles',
  {
    id: serial('id').primaryKey(),
    url: text('url').notNull().unique(),
    title: text('title').notNull(),
    source: text('source').notNull(),
    category: text('category').notNull(), // 'team' | 'competition' | 'player' | 'match' | 'general'
    entityTags: jsonb('entity_tags').default([]).notNull(),
    summary: text('summary').notNull(),
    publishedAt: text('published_at').notNull(),
    embedding: vector('embedding', { dimensions: 768 }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_news_published').on(table.publishedAt)]
);

export const aiBriefings = pgTable(
  'ai_briefings',
  {
    id: serial('id').primaryKey(),
    entityType: text('entity_type').notNull(), // 'category' | 'team' | 'competition' | 'player' | 'match'
    entityKey: text('entity_key').notNull(),
    entityLabel: text('entity_label').notNull(),
    contentMarkdown: text('content_markdown').notNull(),
    keyTakeaways: jsonb('key_takeaways').default([]).notNull(),
    citationsJson: jsonb('citations_json').default([]).notNull(),
    vectorMatchesCount: integer('vector_matches_count').default(0).notNull(),
    embedding: vector('embedding', { dimensions: 768 }),
    generatedByUserId: integer('generated_by_user_id').references(() => users.id),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_briefing_lookup').on(table.entityType, table.entityKey)]
);

export const syncRuns = pgTable('sync_runs', {
  id: serial('id').primaryKey(),
  source: text('source').notNull(), // 'rugbydata_v3' | 'rss_espn' | 'full_daily'
  status: text('status').notNull(), // 'success' | 'partial' | 'failed'
  recordsProcessed: integer('records_processed').default(0).notNull(),
  summary: text('summary'),
  triggeredByUserId: integer('triggered_by_user_id').references(() => users.id),
  startedAt: timestamp('started_at').defaultNow().notNull(),
  completedAt: timestamp('completed_at').defaultNow(),
});

export const matchesRelations = relations(matches, ({ one, many }) => ({
  competition: one(competitions, {
    fields: [matches.competitionId],
    references: [competitions.id],
  }),
  venue: one(venues, {
    fields: [matches.venueId],
    references: [venues.id],
  }),
  homeTeam: one(teams, {
    fields: [matches.homeTeamId],
    references: [teams.id],
    relationName: 'homeTeam',
  }),
  awayTeam: one(teams, {
    fields: [matches.awayTeamId],
    references: [teams.id],
    relationName: 'awayTeam',
  }),
  playerStats: many(playerMatchStats),
}));
