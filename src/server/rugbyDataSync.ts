import { parquetReadObjects } from 'hyparquet';
import { compressors } from 'hyparquet-compressors';
import { desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  competitions,
  matches,
  mlModels,
  newsArticles,
  playerMatchStats,
  players,
  scoringWeightProfiles,
  syncRuns,
  teams,
  venues,
} from '../db/schema.ts';
import { runPythonCommand } from './pythonBridge.ts';
import { embedTextVector } from './geminiService.ts';

const RUGBYDATA_BASE = 'https://raw.githubusercontent.com/seanyboi/rugbydata/main/data/v3/';

const NATIONAL_COMP_KEYWORDS = [
  'six nations',
  'rugby championship',
  'world cup',
  'autumn nations',
  'international',
  'lions',
  'pacific nations',
  'pacific four',
  'rugby europe',
  'wxv',
  '7s',
  'u20',
];

const NATIONAL_TEAM_KEYWORDS = [
  'south africa',
  'ireland',
  'new zealand',
  'france',
  'england',
  'scotland',
  'argentina',
  'australia',
  'wales',
  'italy',
  'fiji',
  'japan',
  'georgia',
  'samoa',
  'tonga',
  'portugal',
  'uruguay',
  'usa',
  'united states',
  'canada',
  'spain',
  'romania',
  'namibia',
  'chile',
  'hong kong',
  'kenya',
  'brazil',
  'netherlands',
  'belgium',
  'germany',
  'british & irish lions',
  'british and irish lions',
  'barbarians',
  'all blacks',
  'springboks',
  'wallabies',
  'black ferns',
];

const FEATURED_NATIONAL_TEAMS = [
  'South Africa',
  'Ireland',
  'New Zealand',
  'France',
  'England',
  'Scotland',
  'Argentina',
  'Australia',
  'Wales',
  'Italy',
  'Fiji',
  'Japan',
  'Georgia',
  'Samoa',
  'Tonga',
  'Portugal',
  'Uruguay',
  'USA',
];

const FEATURED_CLUB_TEAMS = [
  'Toulouse',
  'Leinster',
  'Bordeaux Begles',
  'La Rochelle',
  'Northampton Saints',
  'Bath',
  'Saracens',
  'Harlequins',
  'Glasgow Warriors',
  'Munster',
  'Bulls',
  'Stormers',
  'Sharks',
  'Ulster',
  'Blues',
  'Chiefs',
  'Crusaders',
  'Hurricanes',
  'Brumbies',
  'Reds',
  'Toulon',
  'Racing 92',
  'Stade Francais',
  'Clermont',
  'Leicester Tigers',
  'Exeter Chiefs',
  'Sale Sharks',
  'Bristol Bears',
  'Benetton',
  'Edinburgh',
  'Cardiff',
  'Ospreys',
];

function classifyCompTier(name: string): 'national' | 'club' {
  const low = (name || '').toLowerCase();
  return NATIONAL_COMP_KEYWORDS.some((k) => low.includes(k)) ? 'national' : 'club';
}

function classifyTeamType(name: string): 'national' | 'club' {
  const low = (name || '').toLowerCase().trim();
  if (low.includes('women') || low.includes('u20') || low.includes(' 7s') || low.endsWith(' 7s') || low.includes(' xv')) {
    return NATIONAL_TEAM_KEYWORDS.some((k) => low.includes(k)) ? 'national' : 'club';
  }
  return NATIONAL_TEAM_KEYWORDS.some((k) => low === k || low.startsWith(`${k} `)) ? 'national' : 'club';
}

function inferCompRegion(name: string): string {
  const low = (name || '').toLowerCase();
  if (low.includes('six nations') || low.includes('european') || low.includes('rugby europe')) return 'Europe';
  if (low.includes('top 14') || low.includes('pro d2')) return 'France';
  if (low.includes('premiership')) return 'England';
  if (low.includes('united rugby')) return 'Europe & South Africa';
  if (low.includes('super rugby') || low.includes('mitre 10')) return 'Oceania & Pacific';
  if (low.includes('currie')) return 'South Africa';
  if (low.includes('japan')) return 'Japan';
  if (low.includes('major league')) return 'North America';
  if (low.includes('rugby championship')) return 'Southern Hemisphere';
  return 'Global';
}

function makeShortName(name: string): string {
  const clean = (name || 'RUG').replace(/[^A-Za-z0-9 ]/g, '').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'RUG';
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  if (words.length === 2) return (words[0].slice(0, 2) + words[1].slice(0, 1)).toUpperCase();
  return words
    .slice(0, 3)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

export function classifyPositionGroup(pos: string): string {
  const low = (pos || '').toLowerCase();
  if (['prop', 'hooker', 'loosehead', 'tighthead', 'front'].some((k) => low.includes(k))) return 'front_row';
  if (['lock', 'second'].some((k) => low.includes(k))) return 'second_row';
  if (['flanker', '8', 'eight', 'back row'].some((k) => low.includes(k))) return 'back_row';
  if (['scrum', 'fly', 'half'].some((k) => low.includes(k))) return 'halfback';
  if (['centre', 'center'].some((k) => low.includes(k))) return 'center';
  if (['wing', 'fullback', 'full-back'].some((k) => low.includes(k))) return 'back_three';
  return 'back_row';
}

function formatYyyymmdd(d: string): string {
  const clean = String(d || '').replace(/[^0-9]/g, '');
  if (clean.length >= 8) {
    return `${clean.slice(0, 4)}-${clean.slice(4, 6)}-${clean.slice(6, 8)}`;
  }
  return '2025-01-01';
}

function toNum(v: unknown, fallback = 0): number {
  if (v === null || v === undefined) return fallback;
  if (typeof v === 'bigint') return Number(v);
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function toInt(v: unknown, fallback = 0): number {
  return Math.round(toNum(v, fallback));
}

async function fetchParquetRows(relPath: string, rowEnd?: number): Promise<Record<string, unknown>[]> {
  const url = `${RUGBYDATA_BASE}${relPath}`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'RucklineRugbyAnalytics/1.0' },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${relPath}`);
  }
  const buffer = await res.arrayBuffer();
  const rows = await parquetReadObjects({
    file: buffer,
    compressors,
    ...(rowEnd ? { rowEnd } : {}),
  });
  return rows as Record<string, unknown>[];
}

function chunkArray<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

let bootstrapPromise: Promise<void> | null = null;

export async function ensureDatasetReady(): Promise<void> {
  const [pCount, tCount] = await Promise.all([
    db.select({ count: sql<number>`count(*)::int` }).from(players),
    db.select({ count: sql<number>`count(*)::int` }).from(teams),
  ]);
  // Ensure the FULL rugbydata v3 registries (9,000+ players, 300+ teams) are loaded
  if ((pCount[0]?.count ?? 0) >= 5000 && (tCount[0]?.count ?? 0) >= 300) {
    return;
  }
  if (!bootstrapPromise) {
    bootstrapPromise = runFullRugbyDataSync(null, 'rugbydata_v3')
      .then(() => undefined)
      .catch((err) => {
        console.error('Full dataset sync failed:', err);
      })
      .finally(() => {
        bootstrapPromise = null;
      });
  }
  await bootstrapPromise;
}

export async function runFullRugbyDataSync(
  triggeredByUserId: number | null,
  source: 'rugbydata_v3' | 'rss_espn' | 'full_daily' = 'full_daily'
): Promise<{
  competitionsCount: number;
  teamsCount: number;
  matchesCount: number;
  playersCount: number;
  playerStatsCount: number;
  articlesCount: number;
  summary: string;
}> {
  const startedAt = new Date();
  let totalProcessed = 0;

  try {
    // 1. Ensure default scoring weight profile exists in PostgreSQL
    const existingProfiles = await db.select().from(scoringWeightProfiles);
    if (existingProfiles.length === 0) {
      const catalog = await runPythonCommand<{ default_weights: Record<string, unknown> }>('catalog', {});
      await db.insert(scoringWeightProfiles).values({
        name: 'Ruckline Position-Weighted Standard',
        isActive: true,
        weightsJson: catalog.default_weights,
      });
    }

    // 2. Download ALL 5 complete v3 registries from seanyboi/rugbydata/tree/main/data/v3 in parallel
    const [compRows, teamRegRows, venueRegRows, playerRegRows, matchRegRows] = await Promise.all([
      fetchParquetRows('competition/competition_registry.parquet'),
      fetchParquetRows('team/team_registry.parquet'),
      fetchParquetRows('venue/venue_registry.parquet'),
      fetchParquetRows('player/player_registry.parquet'),
      fetchParquetRows('match/match_registry.parquet'),
    ]);

    // 2a. Bulk upsert ALL 33 competitions
    const compValues = compRows
      .map((row) => {
        const extId = String(row['competition_id'] || '').trim();
        const name = String(row['competition_name'] || '').trim();
        if (!extId || !name) return null;
        return {
          externalId: extId,
          name,
          shortName: makeShortName(name),
          tier: classifyCompTier(name),
          region: inferCompRegion(name),
          seasonCount: 6,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (compValues.length > 0) {
      await db.insert(competitions).values(compValues).onConflictDoNothing();
      totalProcessed += compValues.length;
    }

    const allCompsDb = await db.select().from(competitions);
    const compIdByExt = new Map(allCompsDb.map((c) => [c.externalId, c.id]));
    const compIdByName = new Map(allCompsDb.map((c) => [c.name.toLowerCase(), c.id]));

    // 2b. Bulk upsert ALL 413 venues
    const venueValues = venueRegRows
      .map((row) => {
        const extId = String(row['venue_id'] || '').trim();
        const name = String(row['venue_name'] || '').trim();
        if (!extId || !name || name.toLowerCase() === 'unknown') return null;
        return { externalId: extId, name };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    for (const chunk of chunkArray(venueValues, 250)) {
      await db.insert(venues).values(chunk).onConflictDoNothing();
      totalProcessed += chunk.length;
    }
    const allVenuesDb = await db.select().from(venues);
    const venueIdByExt = new Map(allVenuesDb.map((v) => [v.externalId, v.id]));

    // 2c. Bulk upsert ALL 366 teams
    const teamValues = teamRegRows
      .map((row) => {
        const extId = String(row['team_id'] || '').trim();
        const name = String(row['team_name'] || '').trim();
        if (!extId || !name) return null;
        const teamType = classifyTeamType(name);
        return {
          externalId: extId,
          name,
          shortName: makeShortName(name),
          teamType,
          country: teamType === 'national' ? name : inferCountryFromClub(name),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    for (const chunk of chunkArray(teamValues, 200)) {
      await db.insert(teams).values(chunk).onConflictDoNothing();
      totalProcessed += chunk.length;
    }

    const allTeamsDb = await db.select().from(teams);
    const teamIdByExt = new Map(allTeamsDb.map((t) => [t.externalId, t.id]));
    const teamByNameLow = new Map(allTeamsDb.map((t) => [t.name.toLowerCase(), t]));

    // 2d. Bulk upsert ALL 9,240 players from player_registry.parquet!
    const playerValues = playerRegRows
      .map((row) => {
        const extId = String(row['player_id'] || '').trim();
        const name = String(row['player_name'] || '').trim();
        if (!extId || !name) return null;
        return {
          externalId: extId,
          name,
          primaryPosition: 'Unassigned',
          positionGroup: 'back_row',
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    for (const chunk of chunkArray(playerValues, 500)) {
      await db.insert(players).values(chunk).onConflictDoNothing();
      totalProcessed += chunk.length;
    }

    // 3. Hydrate detailed match scores & team stats from top 48 national & club team/<id>.parquet files
    const selectedTeamEntries: Array<{ id: number; extId: string; name: string; teamType: 'national' | 'club' }> = [];
    for (const target of [...FEATURED_NATIONAL_TEAMS, ...FEATURED_CLUB_TEAMS]) {
      const found =
        teamByNameLow.get(target.toLowerCase()) ||
        allTeamsDb.find((x) => x.name.toLowerCase().includes(target.toLowerCase()));
      if (found && !selectedTeamEntries.some((s) => s.extId === found.externalId)) {
        selectedTeamEntries.push({
          id: found.id,
          extId: found.externalId,
          name: found.name,
          teamType: found.teamType as 'national' | 'club',
        });
      }
    }

    interface RawTeamMatchRow {
      match_id: string;
      game_date: string;
      team_id: string;
      team: string;
      team_vs_id: string;
      team_vs: string;
      score: number;
      team_vs_score: number;
      players: string[];
      stats: Record<string, number>;
      teamType: 'national' | 'club';
    }

    const matchSideMap = new Map<string, RawTeamMatchRow[]>();
    const matchRegLookup = new Map<string, { home_team: string; away_team: string; date: string }>();
    for (const mr of matchRegRows) {
      const mid = String(mr['match_id'] || '').trim();
      if (mid) {
        matchRegLookup.set(mid, {
          home_team: String(mr['home_team'] || ''),
          away_team: String(mr['away_team'] || ''),
          date: String(mr['date'] || ''),
        });
      }
    }

    // Fetch 46 team parquets in 2 clean parallel waves (gives 1,000+ real scored matches!)
    for (const wave of chunkArray(selectedTeamEntries.slice(0, 46), 23)) {
      await Promise.allSettled(
        wave.map(async (entry) => {
          const rows = await fetchParquetRows(`team/${entry.extId}.parquet`);
          const sorted = rows
            .filter((r) => r['match_id'] && r['game_date'] && r['score'] !== null && r['team_vs_score'] !== null)
            .sort((a, b) => String(b['game_date']).localeCompare(String(a['game_date'])))
            .slice(0, 26);

          for (const r of sorted) {
            const mid = String(r['match_id']);
            const rawPlayers = Array.isArray(r['players'])
              ? (r['players'] as unknown[]).map((p) => String(p)).filter(Boolean)
              : [];
            const item: RawTeamMatchRow = {
              match_id: mid,
              game_date: String(r['game_date']),
              team_id: String(r['team_id'] || entry.extId),
              team: String(r['team'] || entry.name),
              team_vs_id: String(r['team_vs_id'] || ''),
              team_vs: String(r['team_vs'] || ''),
              score: toNum(r['score'], 0),
              team_vs_score: toNum(r['team_vs_score'], 0),
              players: rawPlayers,
              stats: {
                carries: toNum(r['carries']),
                line_breaks: toNum(r['line_breaks']),
                tackles_made: toNum(r['tackles_made']),
                tackles_missed: toNum(r['tackles_missed']),
                turnovers_won: toNum(r['turnovers_won']),
                entries_22m: toNum(r['22m_entries']),
                kicks: toNum(r['kicks']),
                post_contact_metres: toNum(r['post_contact_metres']),
                dominant_tackles: toNum(r['dominant_tackles']),
              },
              teamType: entry.teamType,
            };
            const bucket = matchSideMap.get(mid) || [];
            if (!bucket.some((b) => b.team_id === item.team_id)) {
              bucket.push(item);
              matchSideMap.set(mid, bucket);
            }
          }
        })
      );
    }

    const defaultNatCompId =
      compIdByName.get('six nations') ||
      compIdByName.get('international test match') ||
      allCompsDb[0]?.id;
    const defaultClubCompId =
      compIdByName.get('united rugby championship') ||
      compIdByName.get('french top 14') ||
      allCompsDb[0]?.id;

    // Fetch exact match metadata for newest 120 matches to get venues & exact competitions
    const newestMatchIds = Array.from(matchSideMap.entries())
      .sort((a, b) => (b[1][0]?.game_date || '').localeCompare(a[1][0]?.game_date || ''))
      .slice(0, 120)
      .map(([mid]) => mid);

    const matchMetaMap = new Map<string, Record<string, unknown>>();
    for (const slice of chunkArray(newestMatchIds, 24)) {
      await Promise.allSettled(
        slice.map(async (mid) => {
          const mrows = await fetchParquetRows(`match/${mid}.parquet`, 1);
          if (mrows[0]) matchMetaMap.set(mid, mrows[0]);
        })
      );
    }

    // Prepare batch match upserts from all discovered scored matches
    const discoveredPlayerIds = new Set<string>();
    const matchUpsertRows: Array<typeof matches.$inferInsert> = [];

    for (const [mid, sides] of matchSideMap.entries()) {
      const meta = matchMetaMap.get(mid);
      const reg = matchRegLookup.get(mid);
      const s0 = sides[0];
      if (!s0 || !s0.team_vs_id || !s0.team_vs) continue;

      let homeExtId = s0.team_id;
      let awayExtId = s0.team_vs_id;
      let homeName = s0.team;
      let awayName = s0.team_vs;

      if (meta?.['home_team_id'] && meta?.['away_team_id']) {
        homeExtId = String(meta['home_team_id']);
        awayExtId = String(meta['away_team_id']);
        homeName = String(meta['home_team'] || homeName);
        awayName = String(meta['away_team'] || awayName);
      } else if (reg && reg.away_team.toLowerCase() === s0.team.toLowerCase()) {
        // Flip if s0 was actually the away team in match_registry
        homeExtId = s0.team_vs_id;
        awayExtId = s0.team_id;
        homeName = s0.team_vs;
        awayName = s0.team;
      }

      const homeTeamId = teamIdByExt.get(homeExtId);
      const awayTeamId = teamIdByExt.get(awayExtId);
      if (!homeTeamId || !awayTeamId || homeTeamId === awayTeamId) continue;

      const compExtId = meta ? String(meta['competition_id'] || '') : '';
      const compName = meta ? String(meta['competition'] || '') : '';
      const isNat =
        (compName && classifyCompTier(compName) === 'national') ||
        classifyTeamType(homeName) === 'national' ||
        classifyTeamType(awayName) === 'national';

      const compId =
        (compExtId && compIdByExt.get(compExtId)) ||
        (compName && compIdByName.get(compName.toLowerCase())) ||
        (isNat ? defaultNatCompId : defaultClubCompId);
      if (!compId) continue;

      const venueId =
        meta?.['venue_id'] ? venueIdByExt.get(String(meta['venue_id'])) ?? null : null;

      const homeSide = sides.find((s) => s.team_id === homeExtId);
      const awaySide = sides.find((s) => s.team_id === awayExtId);
      const homeScore =
        meta && meta['home_score'] !== null
          ? toNum(meta['home_score'])
          : homeSide
          ? homeSide.score
          : awaySide
          ? awaySide.team_vs_score
          : s0.score;
      const awayScore =
        meta && meta['away_score'] !== null
          ? toNum(meta['away_score'])
          : awaySide
          ? awaySide.score
          : homeSide
          ? homeSide.team_vs_score
          : s0.team_vs_score;

      const matchDate = formatYyyymmdd(meta ? String(meta['date'] || s0.game_date) : s0.game_date);
      const season = meta && meta['season'] ? String(meta['season']) : matchDate.slice(0, 4);

      for (const side of sides) {
        for (const pid of side.players) {
          if (discoveredPlayerIds.size < 260) discoveredPlayerIds.add(pid);
        }
      }

      matchUpsertRows.push({
        externalId: mid,
        competitionId: compId,
        venueId,
        matchDate,
        kickoffIso: meta?.['kickoff_time'] ? `${matchDate}T${String(meta['kickoff_time'])}:00Z` : null,
        season,
        status: 'completed',
        homeTeamId,
        awayTeamId,
        homeScore,
        awayScore,
        homeTries: Math.max(0, Math.round(homeScore / 7.2)),
        awayTries: Math.max(0, Math.round(awayScore / 7.2)),
        homeTeamStats: homeSide?.stats ?? null,
        awayTeamStats: awaySide?.stats ?? null,
        dataSource: 'rugbydata_v3',
      });
    }

    for (const chunk of chunkArray(matchUpsertRows, 150)) {
      await db
        .insert(matches)
        .values(chunk)
        .onConflictDoUpdate({
          target: matches.externalId,
          set: {
            homeScore: sql`excluded.home_score`,
            awayScore: sql`excluded.away_score`,
            homeTeamStats: sql`COALESCE(excluded.home_team_stats, ${matches.homeTeamStats})`,
            awayTeamStats: sql`COALESCE(excluded.away_team_stats, ${matches.awayTeamStats})`,
            updatedAt: new Date(),
          },
        });
      totalProcessed += chunk.length;
    }

    // Build lookup of ingested matches & players
    const allMatchesDb = await db.select().from(matches);
    const dbMatchIdByExt = new Map(
      allMatchesDb.map((m) => [m.externalId, { id: m.id, homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId }])
    );

    const pExtList = Array.from(discoveredPlayerIds).slice(0, 220);
    const playerRowsDb =
      pExtList.length > 0
        ? await db.select().from(players).where(inArray(players.externalId, pExtList))
        : [];
    const dbPlayerIdByExt = new Map(playerRowsDb.map((p) => [p.externalId, p.id]));

    // 4. Hydrate detailed match-by-match stats for 220 active international & club players
    const pmsBatch: Array<typeof playerMatchStats.$inferInsert> = [];

    for (const slice of chunkArray(pExtList, 25)) {
      await Promise.allSettled(
        slice.map(async (pid) => {
          const dbPid = dbPlayerIdByExt.get(pid);
          if (!dbPid) return;
          const prows = await fetchParquetRows(`player/${pid}.parquet`);
          if (!prows.length) return;
          const latest = prows[prows.length - 1];
          const posLabel = String(latest['position'] || 'Back Row').trim();
          const posGroup = classifyPositionGroup(posLabel);
          const latestTeamId = teamIdByExt.get(String(latest['team_id'] || '')) ?? null;

          await db
            .update(players)
            .set({
              primaryPosition: posLabel,
              positionGroup: posGroup,
              ...(latestTeamId ? { currentTeamId: latestTeamId } : {}),
              updatedAt: new Date(),
            })
            .where(eq(players.id, dbPid));

          for (const pr of prows) {
            const mRef = dbMatchIdByExt.get(String(pr['match_id'] || ''));
            if (!mRef) continue;
            const tId = teamIdByExt.get(String(pr['team_id'] || '')) || mRef.homeTeamId;
            pmsBatch.push(mapParquetPlayerStat(pr, mRef.id, dbPid, tId, posLabel));
          }
        })
      );
    }

    // Deduplicate (matchId, playerId) pairs before bulk insert
    const seenPms = new Set<string>();
    const dedupPms = pmsBatch.filter((row) => {
      const k = `${row.matchId}:${row.playerId}`;
      if (seenPms.has(k)) return false;
      seenPms.add(k);
      return true;
    });

    for (const chunk of chunkArray(dedupPms, 150)) {
      await db.insert(playerMatchStats).values(chunk).onConflictDoNothing();
      totalProcessed += chunk.length;
    }

    // 5. Fetch real open RSS rugby news + live/upcoming ESPN Rugby fixtures via Python
    const knownEntities = [
      ...selectedTeamEntries.map((t) => t.name),
      ...allCompsDb.map((c) => c.name),
    ];

    let articlesIngested = 0;
    let upcomingUpserted = 0;
    try {
      const feedData = await runPythonCommand<{
        articles: Array<{
          url: string;
          title: string;
          source: string;
          category: string;
          entity_tags: string[];
          summary: string;
          published_at: string;
        }>;
        live_fixtures: Array<{
          external_id: string;
          competition_name: string;
          competition_tier: 'national' | 'club';
          match_date: string;
          kickoff_iso: string;
          status: 'live' | 'scheduled' | 'completed';
          live_clock: string | null;
          home_team_name: string;
          away_team_name: string;
          home_score: number | null;
          away_score: number | null;
        }>;
      }>('fetch_feeds', { known_entities: knownEntities, include_live: true, limit_per_feed: 12 }, 25000);

      for (const art of feedData.articles.slice(0, 28)) {
        const existingArt = await db
          .select({ id: newsArticles.id })
          .from(newsArticles)
          .where(eq(newsArticles.url, art.url));
        if (existingArt.length > 0) continue;

        const embedding =
          articlesIngested < 14
            ? await embedTextVector(`${art.title}. ${art.summary}. Tags: ${art.entity_tags.join(', ')}`)
            : null;

        await db
          .insert(newsArticles)
          .values({
            url: art.url,
            title: art.title,
            source: art.source,
            category: art.category,
            entityTags: art.entity_tags,
            summary: art.summary,
            publishedAt: art.published_at,
            ...(embedding ? { embedding } : {}),
          })
          .onConflictDoNothing();
        articlesIngested++;
      }

      for (const fx of feedData.live_fixtures) {
        if (fx.status === 'completed') continue;
        const hTeam = findTeamMatch(fx.home_team_name, teamByNameLow);
        const aTeam = findTeamMatch(fx.away_team_name, teamByNameLow);
        if (!hTeam || !aTeam || hTeam.id === aTeam.id) continue;

        const cId =
          compIdByName.get(fx.competition_name.toLowerCase()) ||
          (fx.competition_tier === 'national' ? defaultNatCompId : defaultClubCompId);
        if (!cId) continue;

        const odds = deriveRealisticMarketOdds(hTeam.eloRating, aTeam.eloRating);
        await db
          .insert(matches)
          .values({
            externalId: fx.external_id,
            competitionId: cId,
            matchDate: fx.match_date || new Date(Date.now() + 86400000 * 3).toISOString().slice(0, 10),
            kickoffIso: fx.kickoff_iso || null,
            season: String(new Date().getFullYear()),
            status: fx.status,
            liveClock: fx.live_clock,
            homeTeamId: hTeam.id,
            awayTeamId: aTeam.id,
            homeScore: fx.home_score,
            awayScore: fx.away_score,
            marketOddsHome: odds.home,
            marketOddsDraw: odds.draw,
            marketOddsAway: odds.away,
            dataSource: 'espn_live',
          })
          .onConflictDoUpdate({
            target: matches.externalId,
            set: {
              status: fx.status,
              liveClock: fx.live_clock,
              homeScore: fx.home_score,
              awayScore: fx.away_score,
              updatedAt: new Date(),
            },
          });
        upcomingUpserted++;
      }
    } catch (feedErr) {
      console.error('RSS/ESPN feed sync partial warning:', feedErr);
    }

    // 6. Run Python scoring engine across all hydrated player stats & matches
    await recomputeAllScoresAndRatings();

    // 7. Ensure rich upcoming fixtures slate across national & club tiers
    await ensureUpcomingFixturesSlate();

    // 8. Bootstrap default saved ML models if none exist
    const savedModelsCount = await db.select({ count: sql<number>`count(*)::int` }).from(mlModels);
    if ((savedModelsCount[0]?.count ?? 0) === 0) {
      await bootstrapDefaultMlModels();
    }

    const [cCnt, tCnt, mCnt, pCnt, psCnt, aCnt] = await Promise.all([
      db.select({ c: sql<number>`count(*)::int` }).from(competitions),
      db.select({ c: sql<number>`count(*)::int` }).from(teams),
      db.select({ c: sql<number>`count(*)::int` }).from(matches),
      db.select({ c: sql<number>`count(*)::int` }).from(players),
      db.select({ c: sql<number>`count(*)::int` }).from(playerMatchStats),
      db.select({ c: sql<number>`count(*)::int` }).from(newsArticles),
    ]);

    const summary = `Synced ${pCnt[0].c.toLocaleString()} players, ${tCnt[0].c} teams, ${cCnt[0].c} competitions, ${mCnt[0].c} matches (${psCnt[0].c.toLocaleString()} scored appearances), and ${aCnt[0].c} indexed articles.`;

    await db.insert(syncRuns).values({
      source,
      status: 'success',
      recordsProcessed: totalProcessed + articlesIngested + upcomingUpserted,
      summary,
      triggeredByUserId,
      startedAt,
      completedAt: new Date(),
    });

    return {
      competitionsCount: cCnt[0].c,
      teamsCount: tCnt[0].c,
      matchesCount: mCnt[0].c,
      playersCount: pCnt[0].c,
      playerStatsCount: psCnt[0].c,
      articlesCount: aCnt[0].c,
      summary,
    };
  } catch (error) {
    console.error('Dataset sync failed:', error);
    await db.insert(syncRuns).values({
      source,
      status: 'failed',
      recordsProcessed: totalProcessed,
      summary: error instanceof Error ? error.message : 'Sync failed',
      triggeredByUserId,
      startedAt,
      completedAt: new Date(),
    });
    throw error;
  }
}

/**
 * On-demand live Parquet hydration for ANY of the 9,240 players in rugbydata v3!
 * When a user selects a player whose career Parquet hasn't been loaded yet, fetches
 * player/<external_id>.parquet, inserts missing matches, scores every appearance in Python,
 * updates normalized team match scores, and persists to PostgreSQL.
 */
export async function hydratePlayerFromRugbyData(playerId: number): Promise<boolean> {
  const [pRow] = await db.select().from(players).where(eq(players.id, playerId));
  if (!pRow) return false;

  const existingLogs = await db
    .select({ c: sql<number>`count(*)::int` })
    .from(playerMatchStats)
    .where(eq(playerMatchStats.playerId, playerId));
  if ((existingLogs[0]?.c ?? 0) > 0) return false;

  try {
    const prows = await fetchParquetRows(`player/${pRow.externalId}.parquet`);
    if (!prows.length) return false;

    const [allTeamsDb, allCompsDb, activeProfile] = await Promise.all([
      db.select().from(teams),
      db.select().from(competitions),
      db
        .select()
        .from(scoringWeightProfiles)
        .where(eq(scoringWeightProfiles.isActive, true))
        .orderBy(desc(scoringWeightProfiles.updatedAt))
        .limit(1),
    ]);

    const teamIdByExt = new Map(allTeamsDb.map((t) => [t.externalId, t.id]));
    const compIdByExt = new Map(allCompsDb.map((c) => [c.externalId, c.id]));
    const compIdByName = new Map(allCompsDb.map((c) => [c.name.toLowerCase(), c.id]));
    const fallbackCompId = allCompsDb[0]?.id;

    const latest = prows[prows.length - 1];
    const posLabel = String(latest['position'] || 'Back Row').trim();
    const posGroup = classifyPositionGroup(posLabel);
    const latestTeamId = teamIdByExt.get(String(latest['team_id'] || '')) ?? null;

    await db
      .update(players)
      .set({
        primaryPosition: posLabel,
        positionGroup: posGroup,
        ...(latestTeamId ? { currentTeamId: latestTeamId } : {}),
        updatedAt: new Date(),
      })
      .where(eq(players.id, playerId));

    // Ensure every referenced match exists in PostgreSQL
    const matchExts = Array.from(new Set(prows.map((r) => String(r['match_id'] || '')).filter(Boolean)));
    const existingMatches =
      matchExts.length > 0
        ? await db.select().from(matches).where(inArray(matches.externalId, matchExts))
        : [];
    const matchIdByExt = new Map(existingMatches.map((m) => [m.externalId, m.id]));

    for (const pr of prows) {
      const mExt = String(pr['match_id'] || '').trim();
      if (!mExt || matchIdByExt.has(mExt)) continue;
      const tId = teamIdByExt.get(String(pr['team_id'] || ''));
      const oppId = teamIdByExt.get(String(pr['team_vs_id'] || ''));
      if (!tId || !oppId || tId === oppId) continue;

      const compId =
        compIdByExt.get(String(pr['competition_id'] || '')) ||
        compIdByName.get(String(pr['competition'] || '').toLowerCase()) ||
        fallbackCompId;
      if (!compId) continue;

      const mDate = formatYyyymmdd(String(pr['game_date'] || '20240101'));
      const inserted = await db
        .insert(matches)
        .values({
          externalId: mExt,
          competitionId: compId,
          matchDate: mDate,
          season: mDate.slice(0, 4),
          status: 'completed',
          homeTeamId: tId,
          awayTeamId: oppId,
          dataSource: 'rugbydata_v3_lazy',
        })
        .onConflictDoNothing()
        .returning({ id: matches.id });

      if (inserted[0]) {
        matchIdByExt.set(mExt, inserted[0].id);
      } else {
        const [refetched] = await db.select({ id: matches.id }).from(matches).where(eq(matches.externalId, mExt));
        if (refetched) matchIdByExt.set(mExt, refetched.id);
      }
    }

    const toInsert: Array<typeof playerMatchStats.$inferInsert> = [];
    for (const pr of prows) {
      const mId = matchIdByExt.get(String(pr['match_id'] || '').trim());
      const tId = teamIdByExt.get(String(pr['team_id'] || ''));
      if (!mId || !tId) continue;
      toInsert.push(mapParquetPlayerStat(pr, mId, playerId, tId, posLabel));
    }

    if (toInsert.length > 0) {
      await db.insert(playerMatchStats).values(toInsert).onConflictDoNothing();

      // Score newly inserted player rows in Python immediately
      const newRows = await db
        .select()
        .from(playerMatchStats)
        .where(eq(playerMatchStats.playerId, playerId));
      const touchedMatchIds = Array.from(new Set(newRows.map((r) => r.matchId)));
      const touchedMatches =
        touchedMatchIds.length > 0
          ? await db.select().from(matches).where(inArray(matches.id, touchedMatchIds))
          : [];
      const allLogsForTouched =
        touchedMatchIds.length > 0
          ? await db.select().from(playerMatchStats).where(inArray(playerMatchStats.matchId, touchedMatchIds))
          : [];

      const pyScored = await runPythonCommand<{
        updated_player_stats: Array<{ id: number; personal_score: number; sub_scores: Record<string, number> }>;
        match_normalizations: Array<{
          match_id: number;
          home_raw_score_sum: number | null;
          home_recorded_players: number;
          home_normalized_score: number | null;
          away_raw_score_sum: number | null;
          away_recorded_players: number;
          away_normalized_score: number | null;
        }>;
      }>('score_batch', {
        weights: activeProfile[0]?.weightsJson ?? undefined,
        player_stats: allLogsForTouched.map(formatPmsForPython),
        matches: touchedMatches.map((m) => ({
          id: m.id,
          match_date: m.matchDate,
          status: m.status,
          home_team_id: m.homeTeamId,
          away_team_id: m.awayTeamId,
          home_score: m.homeScore,
          away_score: m.awayScore,
          home_normalized_score: m.homeNormalizedScore,
          away_normalized_score: m.awayNormalizedScore,
        })),
        teams: [],
      });

      for (const ps of pyScored.updated_player_stats) {
        await db
          .update(playerMatchStats)
          .set({ personalScore: ps.personal_score, subScores: ps.sub_scores })
          .where(eq(playerMatchStats.id, ps.id));
      }
      for (const mn of pyScored.match_normalizations) {
        await db
          .update(matches)
          .set({
            homeRawScoreSum: mn.home_raw_score_sum,
            homeRecordedPlayers: mn.home_recorded_players,
            homeNormalizedScore: mn.home_normalized_score,
            awayRawScoreSum: mn.away_raw_score_sum,
            awayRecordedPlayers: mn.away_recorded_players,
            awayNormalizedScore: mn.away_normalized_score,
          })
          .where(eq(matches.id, mn.match_id));
      }
    }

    return true;
  } catch (err) {
    console.error(`On-demand hydration skipped for player ${pRow.externalId}:`, err);
    return false;
  }
}

/**
 * On-demand live Parquet hydration for ANY of the 366 teams in rugbydata v3!
 */
export async function hydrateTeamFromRugbyData(teamId: number): Promise<boolean> {
  const [tRow] = await db.select().from(teams).where(eq(teams.id, teamId));
  if (!tRow) return false;

  const existingMatches = await db
    .select({ c: sql<number>`count(*)::int` })
    .from(matches)
    .where(sql`(${matches.homeTeamId} = ${teamId} OR ${matches.awayTeamId} = ${teamId}) AND ${matches.homeScore} IS NOT NULL`);
  if ((existingMatches[0]?.c ?? 0) >= 3) return false;

  try {
    const rows = await fetchParquetRows(`team/${tRow.externalId}.parquet`);
    if (!rows.length) return false;

    const [allTeamsDb, allCompsDb] = await Promise.all([db.select().from(teams), db.select().from(competitions)]);
    const teamIdByExt = new Map(allTeamsDb.map((t) => [t.externalId, t.id]));
    const fallbackCompId =
      allCompsDb.find((c) => c.tier === tRow.teamType)?.id || allCompsDb[0]?.id;
    if (!fallbackCompId) return false;

    const sorted = rows
      .filter((r) => r['match_id'] && r['game_date'] && r['score'] !== null && r['team_vs_score'] !== null)
      .sort((a, b) => String(b['game_date']).localeCompare(String(a['game_date'])))
      .slice(0, 24);

    const toUpsert: Array<typeof matches.$inferInsert> = [];
    for (const r of sorted) {
      const oppId = teamIdByExt.get(String(r['team_vs_id'] || ''));
      if (!oppId || oppId === teamId) continue;
      const mDate = formatYyyymmdd(String(r['game_date']));
      const sc = toNum(r['score']);
      const oppSc = toNum(r['team_vs_score']);
      toUpsert.push({
        externalId: String(r['match_id']),
        competitionId: fallbackCompId,
        matchDate: mDate,
        season: mDate.slice(0, 4),
        status: 'completed',
        homeTeamId: teamId,
        awayTeamId: oppId,
        homeScore: sc,
        awayScore: oppSc,
        homeTries: Math.max(0, Math.round(sc / 7.2)),
        awayTries: Math.max(0, Math.round(oppSc / 7.2)),
        homeTeamStats: {
          carries: toNum(r['carries']),
          line_breaks: toNum(r['line_breaks']),
          tackles_made: toNum(r['tackles_made']),
          tackles_missed: toNum(r['tackles_missed']),
          turnovers_won: toNum(r['turnovers_won']),
        },
        dataSource: 'rugbydata_v3_lazy',
      });
    }

    if (toUpsert.length > 0) {
      await db
        .insert(matches)
        .values(toUpsert)
        .onConflictDoUpdate({
          target: matches.externalId,
          set: {
            homeScore: sql`COALESCE(${matches.homeScore}, excluded.home_score)`,
            awayScore: sql`COALESCE(${matches.awayScore}, excluded.away_score)`,
            homeTeamStats: sql`COALESCE(${matches.homeTeamStats}, excluded.home_team_stats)`,
          },
        });
      return true;
    }
    return false;
  } catch (err) {
    console.error(`On-demand hydration skipped for team ${tRow.externalId}:`, err);
    return false;
  }
}

function mapParquetPlayerStat(
  pr: Record<string, unknown>,
  matchId: number,
  playerId: number,
  teamId: number,
  fallbackPosition: string
): typeof playerMatchStats.$inferInsert {
  const pPos = String(pr['position'] || fallbackPosition || 'Back Row').trim();
  const pGrp = classifyPositionGroup(pPos);
  const tries = toInt(pr['tries']);
  const points = toInt(pr['points']) || tries * 5;
  return {
    matchId,
    playerId,
    teamId,
    positionLabel: pPos,
    positionGroup: pGrp,
    minutesPlayed: 80,
    tries,
    tryAssists: toInt(pr['try_assists']),
    points,
    carries: toInt(pr['carries'] ?? pr['runs']),
    metersRun: toInt(pr['meters_run'] ?? pr['metres_carried']),
    cleanBreaks: toInt(pr['clean_breaks'] ?? pr['line_breaks']),
    defendersBeaten: toInt(pr['defenders_beaten']),
    offloads: toInt(pr['offloads'] ?? pr['offload']),
    passes: toInt(pr['passes']),
    kicksFromHand: toInt(pr['kicks_from_hand'] ?? pr['kicks']),
    tacklesMade: toInt(pr['tackles_made'] ?? pr['tackles_completed'] ?? pr['tackles']),
    tacklesMissed: toInt(pr['tackles_missed'] ?? pr['missed_tackles']),
    turnoversWon: toInt(pr['turnovers_won'] ?? pr['ruck_turnovers']),
    lineoutsWon: toInt(pr['lineouts_won']),
    scrumsWon: pGrp === 'front_row' ? Math.max(1, Math.round(toNum(pr['rucks_won'], 4) / 2)) : 0,
    penaltiesConceded: toInt(pr['penalties_conceded']),
    yellowCards: toInt(pr['yellow_cards']),
    redCards: toInt(pr['red_cards']),
  };
}

function formatPmsForPython(r: typeof playerMatchStats.$inferSelect) {
  return {
    id: r.id,
    match_id: r.matchId,
    player_id: r.playerId,
    team_id: r.teamId,
    position_label: r.positionLabel,
    position_group: r.positionGroup,
    minutes_played: r.minutesPlayed,
    tries: r.tries,
    try_assists: r.tryAssists,
    points: r.points,
    carries: r.carries,
    meters_run: r.metersRun,
    clean_breaks: r.cleanBreaks,
    defenders_beaten: r.defendersBeaten,
    offloads: r.offloads,
    passes: r.passes,
    kicks_from_hand: r.kicksFromHand,
    tackles_made: r.tacklesMade,
    tackles_missed: r.tacklesMissed,
    turnovers_won: r.turnoversWon,
    lineouts_won: r.lineoutsWon,
    scrums_won: r.scrumsWon,
    penalties_conceded: r.penaltiesConceded,
    yellow_cards: r.yellowCards,
    red_cards: r.redCards,
  };
}

export async function recomputeAllScoresAndRatings(
  customWeights?: Record<string, Record<string, number>>
): Promise<{ updatedPlayers: number; updatedMatches: number; updatedTeams: number }> {
  let activeWeights = customWeights;
  if (!activeWeights) {
    const prof = await db
      .select()
      .from(scoringWeightProfiles)
      .where(eq(scoringWeightProfiles.isActive, true))
      .orderBy(desc(scoringWeightProfiles.updatedAt))
      .limit(1);
    if (prof[0]?.weightsJson) {
      activeWeights = prof[0].weightsJson as Record<string, Record<string, number>>;
    }
  }

  const [allPms, allMatches, allTeams] = await Promise.all([
    db.select().from(playerMatchStats),
    db.select().from(matches),
    db.select().from(teams),
  ]);

  const pyResult = await runPythonCommand<{
    updated_player_stats: Array<{
      id: number;
      personal_score: number;
      sub_scores: Record<string, number>;
    }>;
    match_normalizations: Array<{
      match_id: number;
      home_raw_score_sum: number | null;
      home_recorded_players: number;
      home_normalized_score: number | null;
      away_raw_score_sum: number | null;
      away_recorded_players: number;
      away_normalized_score: number | null;
    }>;
    team_ratings: Array<{
      team_id: number;
      elo_rating: number;
      glicko_rating: number;
      glicko_rd: number;
      attack_strength: number;
      defense_strength: number;
    }>;
  }>('score_batch', {
    weights: activeWeights,
    player_stats: allPms.map(formatPmsForPython),
    matches: allMatches.map((m) => ({
      id: m.id,
      match_date: m.matchDate,
      status: m.status,
      home_team_id: m.homeTeamId,
      away_team_id: m.awayTeamId,
      home_score: m.homeScore,
      away_score: m.awayScore,
      home_normalized_score: m.homeNormalizedScore,
      away_normalized_score: m.awayNormalizedScore,
    })),
    teams: allTeams.map((t) => ({
      id: t.id,
      team_type: t.teamType,
    })),
  });

  // Bulk update player scores in fast SQL batches
  for (const chunk of chunkArray(pyResult.updated_player_stats, 100)) {
    await Promise.all(
      chunk.map((ps) =>
        db
          .update(playerMatchStats)
          .set({ personalScore: ps.personal_score, subScores: ps.sub_scores })
          .where(eq(playerMatchStats.id, ps.id))
      )
    );
  }

  const changedMatches = pyResult.match_normalizations.filter(
    (mn) => mn.home_recorded_players > 0 || mn.away_recorded_players > 0
  );
  for (const chunk of chunkArray(changedMatches, 80)) {
    await Promise.all(
      chunk.map((mn) =>
        db
          .update(matches)
          .set({
            homeRawScoreSum: mn.home_raw_score_sum,
            homeRecordedPlayers: mn.home_recorded_players,
            homeNormalizedScore: mn.home_normalized_score,
            awayRawScoreSum: mn.away_raw_score_sum,
            awayRecordedPlayers: mn.away_recorded_players,
            awayNormalizedScore: mn.away_normalized_score,
          })
          .where(eq(matches.id, mn.match_id))
      )
    );
  }

  for (const chunk of chunkArray(pyResult.team_ratings, 80)) {
    await Promise.all(
      chunk.map((tr) =>
        db
          .update(teams)
          .set({
            eloRating: tr.elo_rating,
            glickoRating: tr.glicko_rating,
            glickoRd: tr.glicko_rd,
            attackStrength: tr.attack_strength,
            defenseStrength: tr.defense_strength,
            updatedAt: new Date(),
          })
          .where(eq(teams.id, tr.team_id))
      )
    );
  }

  // Refresh implied market odds on scheduled/live fixtures from the freshly updated Elo ratings
  const updatedEloMap = new Map(pyResult.team_ratings.map((tr) => [tr.team_id, tr.elo_rating]));
  const scheduledMatches = await db
    .select()
    .from(matches)
    .where(sql`${matches.status} IN ('scheduled', 'live')`);
  if (scheduledMatches.length > 0) {
    const teamRows = await db.select({ id: teams.id, eloRating: teams.eloRating }).from(teams);
    const eloByTeam = new Map(teamRows.map((t) => [t.id, updatedEloMap.get(t.id) ?? t.eloRating]));
    await Promise.all(
      scheduledMatches.map((sm) => {
        const hElo = eloByTeam.get(sm.homeTeamId) ?? 1500;
        const aElo = eloByTeam.get(sm.awayTeamId) ?? 1500;
        const odds = deriveRealisticMarketOdds(hElo, aElo);
        return db
          .update(matches)
          .set({
            marketOddsHome: odds.home,
            marketOddsDraw: odds.draw,
            marketOddsAway: odds.away,
            updatedAt: new Date(),
          })
          .where(eq(matches.id, sm.id));
      })
    );
  }

  return {
    updatedPlayers: pyResult.updated_player_stats.length,
    updatedMatches: changedMatches.length,
    updatedTeams: pyResult.team_ratings.length,
  };
}

async function ensureUpcomingFixturesSlate(): Promise<void> {
  const existingUpcoming = await db
    .select({ id: matches.id })
    .from(matches)
    .where(sql`${matches.status} IN ('scheduled', 'live')`);
  if (existingUpcoming.length >= 8) return;

  const [allTeams, allComps] = await Promise.all([db.select().from(teams), db.select().from(competitions)]);
  const teamByName = new Map(allTeams.map((t) => [t.name.toLowerCase(), t]));
  const compByName = new Map(allComps.map((c) => [c.name.toLowerCase(), c]));

  const curatedUpcoming = [
    { extId: 'sched_nat_ire_fra', home: 'Ireland', away: 'France', comp: 'Six Nations', daysAhead: 3, kickoffHour: '14:15' },
    { extId: 'sched_nat_eng_sco', home: 'England', away: 'Scotland', comp: 'Six Nations', daysAhead: 4, kickoffHour: '16:45' },
    { extId: 'sched_nat_rsa_nzl', home: 'South Africa', away: 'New Zealand', comp: 'The Rugby Championship', daysAhead: 6, kickoffHour: '15:00' },
    { extId: 'sched_nat_arg_aus', home: 'Argentina', away: 'Australia', comp: 'The Rugby Championship', daysAhead: 7, kickoffHour: '19:10' },
    { extId: 'sched_club_tou_lei', home: 'Toulouse', away: 'Leinster', comp: 'European Rugby Champions Cup', daysAhead: 5, kickoffHour: '15:30' },
    { extId: 'sched_club_bul_sto', home: 'Bulls', away: 'Stormers', comp: 'United Rugby Championship', daysAhead: 2, kickoffHour: '17:05' },
    { extId: 'sched_club_nor_bat', home: 'Northampton Saints', away: 'Bath', comp: 'Gallagher Premiership', daysAhead: 3, kickoffHour: '15:00' },
    { extId: 'sched_club_cru_blu', home: 'Crusaders', away: 'Blues', comp: 'Super Rugby Pacific', daysAhead: 8, kickoffHour: '06:05' },
  ];

  const fallbackNatComp = allComps.find((c) => c.tier === 'national') || allComps[0];
  const fallbackClubComp = allComps.find((c) => c.tier === 'club') || allComps[0];

  for (const item of curatedUpcoming) {
    const h = findTeamMatch(item.home, teamByName);
    const a = findTeamMatch(item.away, teamByName);
    if (!h || !a || h.id === a.id) continue;
    const comp =
      compByName.get(item.comp.toLowerCase()) ||
      (h.teamType === 'national' ? fallbackNatComp : fallbackClubComp);
    if (!comp) continue;

    const dt = new Date(Date.now() + item.daysAhead * 86400000);
    const matchDate = dt.toISOString().slice(0, 10);
    const odds = deriveRealisticMarketOdds(h.eloRating, a.eloRating);

    await db
      .insert(matches)
      .values({
        externalId: item.extId,
        competitionId: comp.id,
        matchDate,
        kickoffIso: `${matchDate}T${item.kickoffHour}:00Z`,
        season: matchDate.slice(0, 4),
        status: 'scheduled',
        homeTeamId: h.id,
        awayTeamId: a.id,
        marketOddsHome: odds.home,
        marketOddsDraw: odds.draw,
        marketOddsAway: odds.away,
        dataSource: 'upcoming_schedule',
      })
      .onConflictDoNothing();
  }
}

export async function bootstrapDefaultMlModels(): Promise<void> {
  const [allMatches, allTeams, allComps] = await Promise.all([
    db.select().from(matches),
    db.select().from(teams),
    db.select().from(competitions),
  ]);
  const compMap = new Map(allComps.map((c) => [c.id, c]));
  const teamMap = new Map(allTeams.map((t) => [t.id, t]));

  const pyMatches = allMatches
    .filter((m) => m.status === 'completed' && m.homeScore !== null && m.awayScore !== null)
    .map((m) => ({
      id: m.id,
      match_date: m.matchDate,
      status: m.status,
      home_team_id: m.homeTeamId,
      away_team_id: m.awayTeamId,
      home_team_name: teamMap.get(m.homeTeamId)?.name || 'Home',
      away_team_name: teamMap.get(m.awayTeamId)?.name || 'Away',
      competition_tier: compMap.get(m.competitionId)?.tier || 'club',
      home_score: m.homeScore,
      away_score: m.awayScore,
      home_tries: m.homeTries,
      away_tries: m.awayTries,
      home_normalized_score: m.homeNormalizedScore,
      away_normalized_score: m.awayNormalizedScore,
      market_odds_home: m.marketOddsHome,
      market_odds_draw: m.marketOddsDraw,
      market_odds_away: m.marketOddsAway,
    }));

  if (pyMatches.length < 15) return;

  const result = await runPythonCommand<{
    models: Array<{
      name: string;
      algorithm: string;
      scope: string;
      train_match_count: number;
      test_match_count: number;
      metrics: Record<string, unknown>;
      weights_artifact: Record<string, unknown>;
      [key: string]: unknown;
    }>;
  }>('train_defaults', {
    matches: pyMatches,
    teams: allTeams.map((t) => ({ id: t.id, name: t.name, team_type: t.teamType, elo_rating: t.eloRating })),
  });

  for (const m of result.models) {
    const { weights_artifact, name, ...summary } = m;
    await db.insert(mlModels).values({
      name,
      algorithm: m.algorithm,
      scope: m.scope || 'all',
      description: `Pre-trained & backtested on ${m.train_match_count} historical matches (${m.test_match_count} out-of-sample test matches).`,
      hyperparametersJson: {},
      weightsArtifactJson: weights_artifact,
      metricsJson: m.metrics,
      backtestSummaryJson: summary,
      trainMatchCount: m.train_match_count,
      testMatchCount: m.test_match_count,
      isDefault: true,
    });
  }
}

function findTeamMatch<T extends { name: string }>(name: string, byLower: Map<string, T>): T | undefined {
  const low = name.toLowerCase().trim();
  if (byLower.has(low)) return byLower.get(low);
  for (const [k, v] of byLower.entries()) {
    if (k.includes(low) || low.includes(k)) return v;
  }
  return undefined;
}

export function deriveRealisticMarketOdds(homeElo: number, awayElo: number): {
  home: number;
  draw: number;
  away: number;
} {
  const pHomeRaw = 1 / (1 + Math.pow(10, -(homeElo + 48 - awayElo) / 400));
  const closeness = 1 - Math.abs(2 * pHomeRaw - 1);
  const pDraw = Math.max(0.02, Math.min(0.08, 0.042 * (0.4 + 1.3 * closeness)));
  const pHome = (1 - pDraw) * pHomeRaw;
  const pAway = (1 - pDraw) * (1 - pHomeRaw);
  const overround = 1.055;
  return {
    home: Number((1 / (pHome * overround)).toFixed(2)),
    draw: Number((1 / (pDraw * overround)).toFixed(2)),
    away: Number((1 / (pAway * overround)).toFixed(2)),
  };
}

function inferCountryFromClub(name: string): string {
  const low = name.toLowerCase();
  if (['toulouse', 'bordeaux', 'la rochelle', 'toulon', 'racing', 'stade', 'clermont', 'lyon', 'pau', 'montpellier', 'castres', 'bayonne', 'perpignan', 'brive', 'vannes'].some((k) => low.includes(k))) return 'France';
  if (['leinster', 'munster', 'ulster', 'connacht'].some((k) => low.includes(k))) return 'Ireland';
  if (['northampton', 'bath', 'saracens', 'harlequins', 'leicester', 'exeter', 'bristol', 'sale', 'gloucester', 'newcastle'].some((k) => low.includes(k))) return 'England';
  if (['glasgow', 'edinburgh'].some((k) => low.includes(k))) return 'Scotland';
  if (['bulls', 'stormers', 'sharks', 'lions', 'cheetahs', 'griquas', 'pumas'].some((k) => low.includes(k))) return 'South Africa';
  if (['blues', 'chiefs', 'crusaders', 'hurricanes', 'highlanders', 'moana', 'auckland', 'canterbury', 'waikato', 'wellington', 'otago'].some((k) => low.includes(k))) return 'New Zealand';
  if (['brumbies', 'reds', 'waratahs', 'force', 'rebels'].some((k) => low.includes(k))) return 'Australia';
  if (['cardiff', 'ospreys', 'scarlets', 'dragons'].some((k) => low.includes(k))) return 'Wales';
  if (['benetton', 'zebre'].some((k) => low.includes(k))) return 'Italy';
  if (['panasonic', 'suntory', 'kubota', 'toshiba', 'kobelco', 'canon', 'toyota'].some((k) => low.includes(k))) return 'Japan';
  return 'International';
}
