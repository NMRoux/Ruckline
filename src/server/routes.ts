import { Router } from 'express';
import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  aiBriefings,
  competitions,
  matches,
  mlModels,
  newsArticles,
  playerMatchStats,
  players,
  scoringWeightProfiles,
  syncRuns,
  teams,
  users,
  venues,
} from '../db/schema.ts';
import { optionalAuth, requireAuth, type AuthRequest } from '../middleware/auth.ts';
import { runPythonCommand } from './pythonBridge.ts';
import { embedTextVector, generateGroundedBriefing } from './geminiService.ts';
import {
  deriveRealisticMarketOdds,
  ensureDatasetReady,
  hydratePlayerFromRugbyData,
  hydrateTeamFromRugbyData,
  recomputeAllScoresAndRatings,
  runFullRugbyDataSync,
} from './rugbyDataSync.ts';

export const apiRouter = Router();

async function upsertAuthenticatedUser(req: AuthRequest) {
  if (!req.user) return null;
  const uid = req.user.uid;
  const email = req.user.email || `${uid}@ruckline.local`;
  const displayName = req.user.name || null;
  const photoUrl = req.user.picture || null;
  const result = await db
    .insert(users)
    .values({ uid, email, displayName, photoUrl })
    .onConflictDoUpdate({
      target: users.uid,
      set: { email, displayName, photoUrl },
    })
    .returning();
  return result[0] ?? null;
}

function buildTeamMetrics(
  allTeams: Array<typeof teams.$inferSelect>,
  allMatches: Array<typeof matches.$inferSelect>,
  compMap: Map<number, typeof competitions.$inferSelect>
) {
  const completed = allMatches
    .filter((m) => m.status === 'completed' && m.homeScore !== null && m.awayScore !== null)
    .sort((a, b) => a.matchDate.localeCompare(b.matchDate));

  return allTeams.map((t) => {
    const tMatches = completed.filter((m) => m.homeTeamId === t.id || m.awayTeamId === t.id);
    let wins = 0;
    let draws = 0;
    let losses = 0;
    let pf = 0;
    let pa = 0;
    const normScores: number[] = [];
    const form: Array<'W' | 'D' | 'L'> = [];

    for (const m of tMatches) {
      const isHome = m.homeTeamId === t.id;
      const myScore = (isHome ? m.homeScore : m.awayScore) ?? 0;
      const oppScore = (isHome ? m.awayScore : m.homeScore) ?? 0;
      const myNorm = isHome ? m.homeNormalizedScore : m.awayNormalizedScore;
      pf += myScore;
      pa += oppScore;
      if (myNorm !== null && myNorm !== undefined) normScores.push(myNorm);
      if (myScore > oppScore) {
        wins++;
        form.push('W');
      } else if (myScore < oppScore) {
        losses++;
        form.push('L');
      } else {
        draws++;
        form.push('D');
      }
    }

    const avgNorm =
      normScores.length > 0
        ? Number((normScores.reduce((a, b) => a + b, 0) / normScores.length).toFixed(2))
        : Number((62 + (t.eloRating - 1500) * 0.045).toFixed(2));

    return {
      id: t.id,
      externalId: t.externalId,
      name: t.name,
      shortName: t.shortName,
      teamType: t.teamType as 'national' | 'club',
      country: t.country,
      primaryCompetitionId: t.primaryCompetitionId,
      competitionName: t.primaryCompetitionId ? compMap.get(t.primaryCompetitionId)?.name ?? null : null,
      eloRating: Number(t.eloRating.toFixed(1)),
      glickoRating: Number(t.glickoRating.toFixed(1)),
      glickoRd: Number(t.glickoRd.toFixed(1)),
      attackStrength: Number(t.attackStrength.toFixed(2)),
      defenseStrength: Number(t.defenseStrength.toFixed(2)),
      played: tMatches.length,
      wins,
      draws,
      losses,
      pointsFor: pf,
      pointsAgainst: pa,
      avgNormalizedScore: avgNorm,
      form: form.slice(-5),
    };
  });
}

// ---------------------------------------------------------------------------
// Auth Sync
// ---------------------------------------------------------------------------
apiRouter.post('/auth/sync', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await upsertAuthenticatedUser(req);
    res.json({ user });
  } catch (error) {
    console.error('Auth sync error:', error);
    res.status(500).json({ error: 'Unable to sync user profile.' });
  }
});

// ---------------------------------------------------------------------------
// Overview & Global Summary
// ---------------------------------------------------------------------------
apiRouter.get('/overview', async (req, res) => {
  try {
    await ensureDatasetReady();
    const scope = String(req.query['scope'] || 'all');

    const [allComps, allTeams, allMatches, allPlayers, allPms, savedModels, recentSync, recentNews] =
      await Promise.all([
        db.select().from(competitions),
        db.select().from(teams),
        db.select().from(matches).orderBy(desc(matches.matchDate)),
        db.select().from(players),
        db.select().from(playerMatchStats),
        db.select().from(mlModels).orderBy(desc(mlModels.trainedAt)),
        db.select().from(syncRuns).orderBy(desc(syncRuns.startedAt)).limit(1),
        db.select().from(newsArticles).orderBy(desc(newsArticles.createdAt)).limit(8),
      ]);

    const compMap = new Map(allComps.map((c) => [c.id, c]));
    const teamMap = new Map(allTeams.map((t) => [t.id, t]));

    const teamSummaries = buildTeamMetrics(allTeams, allMatches, compMap)
      .filter((t) => scope === 'all' || t.teamType === scope)
      .sort((a, b) => b.eloRating - a.eloRating);

    const compSummaries = allComps
      .filter((c) => scope === 'all' || c.tier === scope)
      .map((c) => {
        const cm = allMatches.filter((m) => m.competitionId === c.id && m.status === 'completed');
        const totalPts = cm.reduce((acc, m) => acc + (m.homeScore ?? 0) + (m.awayScore ?? 0), 0);
        const normVals = cm
          .flatMap((m) => [m.homeNormalizedScore, m.awayNormalizedScore])
          .filter((v): v is number => v !== null && v !== undefined);
        return {
          id: c.id,
          externalId: c.externalId,
          name: c.name,
          shortName: c.shortName,
          tier: c.tier as 'national' | 'club',
          region: c.region,
          seasonCount: c.seasonCount,
          matchCount: cm.length,
          avgPointsPerMatch: cm.length > 0 ? Number((totalPts / cm.length).toFixed(1)) : 0,
          avgNormalizedScore:
            normVals.length > 0
              ? Number((normVals.reduce((a, b) => a + b, 0) / normVals.length).toFixed(1))
              : 64.0,
        };
      })
      .filter((c) => c.matchCount > 0)
      .sort((a, b) => b.matchCount - a.matchCount);

    // Aggregate top players
    const pmsByPlayer = new Map<number, Array<typeof playerMatchStats.$inferSelect>>();
    for (const row of allPms) {
      const arr = pmsByPlayer.get(row.playerId) || [];
      arr.push(row);
      pmsByPlayer.set(row.playerId, arr);
    }

    const playerSummaries = allPlayers
      .map((p) => {
        const logs = pmsByPlayer.get(p.id) || [];
        const t = p.currentTeamId ? teamMap.get(p.currentTeamId) : null;
        const app = logs.length;
        if (app === 0) return null;
        if (scope !== 'all' && t && t.teamType !== scope) return null;
        const avgScore = logs.reduce((s, r) => s + r.personalScore, 0) / app;
        return {
          id: p.id,
          externalId: p.externalId,
          name: p.name,
          primaryPosition: p.primaryPosition,
          positionGroup: p.positionGroup,
          nationality: p.nationality,
          teamId: p.currentTeamId,
          teamName: t?.name ?? null,
          teamType: (t?.teamType as 'national' | 'club') ?? null,
          appearances: app,
          avgPersonalScore: Number(avgScore.toFixed(2)),
          totalTries: logs.reduce((s, r) => s + r.tries, 0),
          totalPoints: logs.reduce((s, r) => s + r.points, 0),
          avgCarries: Number((logs.reduce((s, r) => s + r.carries, 0) / app).toFixed(1)),
          avgMetersRun: Number((logs.reduce((s, r) => s + r.metersRun, 0) / app).toFixed(1)),
          avgTacklesMade: Number((logs.reduce((s, r) => s + r.tacklesMade, 0) / app).toFixed(1)),
          avgTurnoversWon: Number((logs.reduce((s, r) => s + r.turnoversWon, 0) / app).toFixed(2)),
          avgCleanBreaks: Number((logs.reduce((s, r) => s + r.cleanBreaks, 0) / app).toFixed(2)),
          avgDefendersBeaten: Number((logs.reduce((s, r) => s + r.defendersBeaten, 0) / app).toFixed(2)),
          subScores: {
            attack: Number(
              (logs.reduce((s, r) => s + ((r.subScores as Record<string, number>)?.attack ?? 60), 0) / app).toFixed(1)
            ),
            defense: Number(
              (logs.reduce((s, r) => s + ((r.subScores as Record<string, number>)?.defense ?? 60), 0) / app).toFixed(1)
            ),
            set_piece: Number(
              (logs.reduce((s, r) => s + ((r.subScores as Record<string, number>)?.set_piece ?? 60), 0) / app).toFixed(1)
            ),
            discipline: Number(
              (logs.reduce((s, r) => s + ((r.subScores as Record<string, number>)?.discipline ?? 85), 0) / app).toFixed(1)
            ),
          },
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => b.avgPersonalScore - a.avgPersonalScore);

    const liveMatches = allMatches
      .filter((m) => m.status === 'live')
      .map((m) => formatMatchRow(m, compMap, teamMap));

    const recentMatches = allMatches
      .filter((m) => {
        if (m.status !== 'completed') return false;
        const c = compMap.get(m.competitionId);
        return scope === 'all' || c?.tier === scope;
      })
      .slice(0, 12)
      .map((m) => formatMatchRow(m, compMap, teamMap));

    const upcomingCount = allMatches.filter((m) => m.status === 'scheduled' || m.status === 'live').length;

    res.json({
      kpis: {
        totalMatches: allMatches.filter((m) => m.status === 'completed').length,
        totalTeams: allTeams.length,
        nationalTeams: allTeams.filter((t) => t.teamType === 'national').length,
        clubTeams: allTeams.filter((t) => t.teamType === 'club').length,
        totalPlayers: allPlayers.length,
        playerMatchLogs: allPms.length,
        savedModelsCount: savedModels.length,
        upcomingMatchesCount: upcomingCount,
        indexedArticlesCount: recentNews.length,
      },
      topTeams: teamSummaries.slice(0, 12),
      competitions: compSummaries.slice(0, 10),
      topPlayers: playerSummaries.slice(0, 12),
      liveMatches,
      recentMatches,
      recentNews: recentNews.map((n) => ({
        id: n.id,
        url: n.url,
        title: n.title,
        source: n.source,
        category: n.category,
        entityTags: (n.entityTags as string[]) || [],
        summary: n.summary,
        publishedAt: n.publishedAt,
      })),
      lastSync: recentSync[0] ?? null,
    });
  } catch (error) {
    console.error('GET /api/overview error:', error);
    res.status(500).json({ error: 'Failed to load rugby analytics overview.' });
  }
});

// ---------------------------------------------------------------------------
// Teams & Competitions
// ---------------------------------------------------------------------------
apiRouter.get('/teams', async (req, res) => {
  try {
    await ensureDatasetReady();
    const scope = String(req.query['scope'] || 'all');
    const [allComps, allTeams, allMatches] = await Promise.all([
      db.select().from(competitions),
      db.select().from(teams),
      db.select().from(matches),
    ]);
    const compMap = new Map(allComps.map((c) => [c.id, c]));
    const list = buildTeamMetrics(allTeams, allMatches, compMap)
      .filter((t) => scope === 'all' || t.teamType === scope)
      .sort((a, b) => b.eloRating - a.eloRating);

    res.json({ teams: list, competitions: allComps });
  } catch (error) {
    console.error('GET /api/teams error:', error);
    res.status(500).json({ error: 'Failed to load teams.' });
  }
});

apiRouter.get('/teams/:id', async (req, res) => {
  try {
    const teamId = Number(req.params['id']);
    if (!Number.isInteger(teamId)) {
      res.status(400).json({ error: 'Invalid team ID.' });
      return;
    }

    await hydrateTeamFromRugbyData(teamId);

    const [allComps, allTeams, teamMatches, teamPlayers, teamPms] = await Promise.all([
      db.select().from(competitions),
      db.select().from(teams),
      db
        .select()
        .from(matches)
        .where(or(eq(matches.homeTeamId, teamId), eq(matches.awayTeamId, teamId)))
        .orderBy(desc(matches.matchDate)),
      db.select().from(players).where(eq(players.currentTeamId, teamId)),
      db.select().from(playerMatchStats).where(eq(playerMatchStats.teamId, teamId)),
    ]);

    const compMap = new Map(allComps.map((c) => [c.id, c]));
    const teamMap = new Map(allTeams.map((t) => [t.id, t]));
    const summary = buildTeamMetrics(
      allTeams.filter((t) => t.id === teamId),
      teamMatches,
      compMap
    )[0];

    if (!summary) {
      res.status(404).json({ error: 'Team not found.' });
      return;
    }

    const completedChrono = teamMatches
      .filter((m) => m.status === 'completed' && m.homeScore !== null && m.awayScore !== null)
      .slice()
      .reverse();

    const trajectory = completedChrono.map((m) => {
      const isHome = m.homeTeamId === teamId;
      const myScore = (isHome ? m.homeScore : m.awayScore) ?? 0;
      const oppScore = (isHome ? m.awayScore : m.homeScore) ?? 0;
      const oppId = isHome ? m.awayTeamId : m.homeTeamId;
      const myNorm = isHome ? m.homeNormalizedScore : m.awayNormalizedScore;
      const myRecorded = isHome ? m.homeRecordedPlayers : m.awayRecordedPlayers;
      const stats = (isHome ? m.homeTeamStats : m.awayTeamStats) as Record<string, number> | null;
      return {
        matchId: m.id,
        date: m.matchDate,
        opponent: teamMap.get(oppId)?.shortName || 'OPP',
        opponentFull: teamMap.get(oppId)?.name || 'Opponent',
        pointsFor: myScore,
        pointsAgainst: oppScore,
        margin: myScore - oppScore,
        normalizedScore: myNorm ?? Number((62 + (myScore - oppScore) * 0.35).toFixed(1)),
        recordedPlayers: myRecorded,
        carries: stats?.carries ?? 0,
        tacklesMade: stats?.tackles_made ?? 0,
        lineBreaks: stats?.line_breaks ?? 0,
        turnoversWon: stats?.turnovers_won ?? 0,
      };
    });

    // Squad leaders by personal score
    const pmsByP = new Map<number, typeof teamPms>();
    for (const r of teamPms) {
      const arr = pmsByP.get(r.playerId) || [];
      arr.push(r);
      pmsByP.set(r.playerId, arr);
    }

    const playerIdsInTeam = Array.from(new Set([...teamPlayers.map((p) => p.id), ...pmsByP.keys()]));
    const squadPlayersRows =
      playerIdsInTeam.length > 0
        ? await db.select().from(players).where(inArray(players.id, playerIdsInTeam))
        : [];

    const squadLeaders = squadPlayersRows
      .map((p) => {
        const logs = pmsByP.get(p.id) || [];
        const app = logs.length;
        return {
          id: p.id,
          name: p.name,
          primaryPosition: p.primaryPosition,
          positionGroup: p.positionGroup,
          appearances: app,
          avgPersonalScore:
            app > 0 ? Number((logs.reduce((s, r) => s + r.personalScore, 0) / app).toFixed(2)) : 0,
          totalTries: logs.reduce((s, r) => s + r.tries, 0),
          avgTackles: app > 0 ? Number((logs.reduce((s, r) => s + r.tacklesMade, 0) / app).toFixed(1)) : 0,
          avgMeters: app > 0 ? Number((logs.reduce((s, r) => s + r.metersRun, 0) / app).toFixed(1)) : 0,
        };
      })
      .filter((p) => p.appearances > 0)
      .sort((a, b) => b.avgPersonalScore - a.avgPersonalScore)
      .slice(0, 15);

    res.json({
      team: summary,
      trajectory,
      recentMatches: teamMatches.slice(0, 12).map((m) => formatMatchRow(m, compMap, teamMap)),
      squadLeaders,
    });
  } catch (error) {
    console.error('GET /api/teams/:id error:', error);
    res.status(500).json({ error: 'Failed to load team details.' });
  }
});

// ---------------------------------------------------------------------------
// Players & Normalized Team Match Scoring
// ---------------------------------------------------------------------------
apiRouter.get('/players', async (req, res) => {
  try {
    await ensureDatasetReady();
    const scope = String(req.query['scope'] || 'all');
    const posGroup = String(req.query['positionGroup'] || 'all');
    const search = String(req.query['q'] || '').trim();
    const limit = Math.min(200, Math.max(20, Number(req.query['limit'] || 120)));

    const [totalRegRes, allTeams, allPms] = await Promise.all([
      db.select({ c: sql<number>`count(*)::int` }).from(players),
      db.select().from(teams),
      db.select().from(playerMatchStats),
    ]);
    const totalRegistryCount = totalRegRes[0]?.c ?? 0;
    const teamMap = new Map(allTeams.map((t) => [t.id, t]));
    const pmsByPlayer = new Map<number, typeof allPms>();
    for (const r of allPms) {
      const arr = pmsByPlayer.get(r.playerId) || [];
      arr.push(r);
      pmsByPlayer.set(r.playerId, arr);
    }

    // Fetch matching players directly from PostgreSQL (supports all 9,240+ players instantaneously)
    let candidatePlayers: Array<typeof players.$inferSelect> = [];
    if (search.length >= 2) {
      const matchingTeamIds = allTeams
        .filter((t) => t.name.toLowerCase().includes(search.toLowerCase()))
        .map((t) => t.id);

      const conditions = [
        ilike(players.name, `%${search}%`),
        ilike(players.primaryPosition, `%${search}%`),
      ];
      if (matchingTeamIds.length > 0) {
        conditions.push(inArray(players.currentTeamId, matchingTeamIds));
      }

      candidatePlayers = await db
        .select()
        .from(players)
        .where(or(...conditions))
        .limit(220);
    } else {
      // Return hydrated scored players first, plus a diverse sample of registry players
      const scoredPlayerIds = Array.from(pmsByPlayer.keys());
      const [scoredRows, extraRows] = await Promise.all([
        scoredPlayerIds.length > 0
          ? db.select().from(players).where(inArray(players.id, scoredPlayerIds))
          : Promise.resolve([]),
        db.select().from(players).limit(140),
      ]);
      const seen = new Set(scoredRows.map((p) => p.id));
      candidatePlayers = [...scoredRows, ...extraRows.filter((p) => !seen.has(p.id))];
    }

    const result = candidatePlayers
      .map((p) => {
        const logs = pmsByPlayer.get(p.id) || [];
        const team = p.currentTeamId
          ? teamMap.get(p.currentTeamId)
          : logs[0]
          ? teamMap.get(logs[0].teamId)
          : null;
        if (scope !== 'all' && team && team.teamType !== scope) return null;
        if (posGroup !== 'all' && p.positionGroup !== posGroup) return null;
        const app = logs.length;
        return {
          id: p.id,
          externalId: p.externalId,
          name: p.name,
          primaryPosition: p.primaryPosition,
          positionGroup: p.positionGroup,
          nationality: p.nationality,
          teamId: team?.id ?? null,
          teamName: team?.name ?? null,
          teamType: (team?.teamType as 'national' | 'club') ?? null,
          appearances: app,
          avgPersonalScore:
            app > 0 ? Number((logs.reduce((s, r) => s + r.personalScore, 0) / app).toFixed(2)) : 0,
          totalTries: logs.reduce((s, r) => s + r.tries, 0),
          totalPoints: logs.reduce((s, r) => s + r.points, 0),
          avgCarries: app > 0 ? Number((logs.reduce((s, r) => s + r.carries, 0) / app).toFixed(1)) : 0,
          avgMetersRun: app > 0 ? Number((logs.reduce((s, r) => s + r.metersRun, 0) / app).toFixed(1)) : 0,
          avgTacklesMade: app > 0 ? Number((logs.reduce((s, r) => s + r.tacklesMade, 0) / app).toFixed(1)) : 0,
          avgTurnoversWon: app > 0 ? Number((logs.reduce((s, r) => s + r.turnoversWon, 0) / app).toFixed(2)) : 0,
          avgCleanBreaks: app > 0 ? Number((logs.reduce((s, r) => s + r.cleanBreaks, 0) / app).toFixed(2)) : 0,
          avgDefendersBeaten:
            app > 0 ? Number((logs.reduce((s, r) => s + r.defendersBeaten, 0) / app).toFixed(2)) : 0,
          subScores: {
            attack:
              app > 0
                ? Number(
                    (logs.reduce((s, r) => s + ((r.subScores as Record<string, number>)?.attack ?? 60), 0) / app).toFixed(
                      1
                    )
                  )
                : 0,
            defense:
              app > 0
                ? Number(
                    (logs.reduce((s, r) => s + ((r.subScores as Record<string, number>)?.defense ?? 60), 0) / app).toFixed(
                      1
                    )
                  )
                : 0,
            set_piece:
              app > 0
                ? Number(
                    (
                      logs.reduce((s, r) => s + ((r.subScores as Record<string, number>)?.set_piece ?? 60), 0) / app
                    ).toFixed(1)
                  )
                : 0,
            discipline:
              app > 0
                ? Number(
                    (
                      logs.reduce((s, r) => s + ((r.subScores as Record<string, number>)?.discipline ?? 85), 0) / app
                    ).toFixed(1)
                  )
                : 0,
          },
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => {
        if (b.appearances > 0 && a.appearances === 0) return 1;
        if (a.appearances > 0 && b.appearances === 0) return -1;
        if (b.avgPersonalScore !== a.avgPersonalScore) return b.avgPersonalScore - a.avgPersonalScore;
        return a.name.localeCompare(b.name);
      })
      .slice(0, limit);

    res.json({
      players: result,
      totalRegistryCount,
      hydratedPlayersCount: pmsByPlayer.size,
    });
  } catch (error) {
    console.error('GET /api/players error:', error);
    res.status(500).json({ error: 'Failed to load players.' });
  }
});

apiRouter.get('/players/:id', async (req, res) => {
  try {
    const playerId = Number(req.params['id']);
    if (!Number.isInteger(playerId)) {
      res.status(400).json({ error: 'Invalid player ID.' });
      return;
    }

    // Automatically hydrate this player's full career Parquet from seanyboi/rugbydata v3 on demand!
    const justHydrated = await hydratePlayerFromRugbyData(playerId);

    const [[pRow], logs, allMatches, allTeams, allComps] = await Promise.all([
      db.select().from(players).where(eq(players.id, playerId)),
      db.select().from(playerMatchStats).where(eq(playerMatchStats.playerId, playerId)),
      db.select().from(matches),
      db.select().from(teams),
      db.select().from(competitions),
    ]);
    if (!pRow) {
      res.status(404).json({ error: 'Player not found.' });
      return;
    }

    const matchMap = new Map(allMatches.map((m) => [m.id, m]));
    const teamMap = new Map(allTeams.map((t) => [t.id, t]));
    const compMap = new Map(allComps.map((c) => [c.id, c]));

    const enrichedLogs = logs
      .map((l) => {
        const m = matchMap.get(l.matchId);
        if (!m) return null;
        const isHome = m.homeTeamId === l.teamId;
        const oppId = isHome ? m.awayTeamId : m.homeTeamId;
        return {
          id: l.id,
          matchId: l.matchId,
          matchDate: m.matchDate,
          competitionName: compMap.get(m.competitionId)?.name || 'Rugby Union',
          opponentName: teamMap.get(oppId)?.name || 'Opponent',
          teamId: l.teamId,
          teamName: teamMap.get(l.teamId)?.name || 'Team',
          isHome,
          teamScore: isHome ? m.homeScore : m.awayScore,
          opponentScore: isHome ? m.awayScore : m.homeScore,
          teamNormalizedScore: isHome ? m.homeNormalizedScore : m.awayNormalizedScore,
          teamRecordedPlayers: isHome ? m.homeRecordedPlayers : m.awayRecordedPlayers,
          positionLabel: l.positionLabel,
          positionGroup: l.positionGroup,
          minutesPlayed: l.minutesPlayed,
          tries: l.tries,
          tryAssists: l.tryAssists,
          points: l.points,
          carries: l.carries,
          metersRun: l.metersRun,
          cleanBreaks: l.cleanBreaks,
          defendersBeaten: l.defendersBeaten,
          offloads: l.offloads,
          passes: l.passes,
          kicksFromHand: l.kicksFromHand,
          tacklesMade: l.tacklesMade,
          tacklesMissed: l.tacklesMissed,
          turnoversWon: l.turnoversWon,
          lineoutsWon: l.lineoutsWon,
          scrumsWon: l.scrumsWon,
          penaltiesConceded: l.penaltiesConceded,
          yellowCards: l.yellowCards,
          redCards: l.redCards,
          personalScore: l.personalScore,
          subScores: l.subScores as { attack: number; defense: number; set_piece: number; discipline: number } | null,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => b.matchDate.localeCompare(a.matchDate));

    const app = enrichedLogs.length;
    const teamRef = pRow.currentTeamId ? teamMap.get(pRow.currentTeamId) : null;
    const playerSummary = {
      id: pRow.id,
      externalId: pRow.externalId,
      name: pRow.name,
      primaryPosition: pRow.primaryPosition,
      positionGroup: pRow.positionGroup,
      nationality: pRow.nationality,
      teamId: teamRef?.id ?? enrichedLogs[0]?.teamId ?? null,
      teamName: teamRef?.name ?? enrichedLogs[0]?.teamName ?? null,
      teamType: (teamRef?.teamType as 'national' | 'club') ?? null,
      appearances: app,
      avgPersonalScore:
        app > 0 ? Number((enrichedLogs.reduce((s, r) => s + r.personalScore, 0) / app).toFixed(2)) : 0,
      totalTries: enrichedLogs.reduce((s, r) => s + r.tries, 0),
      totalPoints: enrichedLogs.reduce((s, r) => s + r.points, 0),
      avgCarries: app > 0 ? Number((enrichedLogs.reduce((s, r) => s + r.carries, 0) / app).toFixed(1)) : 0,
      avgMetersRun: app > 0 ? Number((enrichedLogs.reduce((s, r) => s + r.metersRun, 0) / app).toFixed(1)) : 0,
      avgTacklesMade: app > 0 ? Number((enrichedLogs.reduce((s, r) => s + r.tacklesMade, 0) / app).toFixed(1)) : 0,
      avgTurnoversWon: app > 0 ? Number((enrichedLogs.reduce((s, r) => s + r.turnoversWon, 0) / app).toFixed(2)) : 0,
      avgCleanBreaks: app > 0 ? Number((enrichedLogs.reduce((s, r) => s + r.cleanBreaks, 0) / app).toFixed(2)) : 0,
      avgDefendersBeaten:
        app > 0 ? Number((enrichedLogs.reduce((s, r) => s + r.defendersBeaten, 0) / app).toFixed(2)) : 0,
      subScores: {
        attack:
          app > 0
            ? Number((enrichedLogs.reduce((s, r) => s + (r.subScores?.attack ?? 60), 0) / app).toFixed(1))
            : 0,
        defense:
          app > 0
            ? Number((enrichedLogs.reduce((s, r) => s + (r.subScores?.defense ?? 60), 0) / app).toFixed(1))
            : 0,
        set_piece:
          app > 0
            ? Number((enrichedLogs.reduce((s, r) => s + (r.subScores?.set_piece ?? 60), 0) / app).toFixed(1))
            : 0,
        discipline:
          app > 0
            ? Number((enrichedLogs.reduce((s, r) => s + (r.subScores?.discipline ?? 85), 0) / app).toFixed(1))
            : 0,
      },
    };

    res.json({
      player: playerSummary,
      matchLogs: enrichedLogs,
      hydratedOnDemand: justHydrated,
    });
  } catch (error) {
    console.error('GET /api/players/:id error:', error);
    res.status(500).json({ error: 'Failed to load player profile.' });
  }
});

// Match normalized team score breakdown (shows every recorded player's personal score + sum / N)
apiRouter.get('/matches/:id/squad-scores', async (req, res) => {
  try {
    const matchId = Number(req.params['id']);
    if (!Number.isInteger(matchId)) {
      res.status(400).json({ error: 'Invalid match ID.' });
      return;
    }

    const [mRow] = await db.select().from(matches).where(eq(matches.id, matchId));
    if (!mRow) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }

    const [logs, allTeams, allComps] = await Promise.all([
      db
        .select({
          stat: playerMatchStats,
          playerName: players.name,
        })
        .from(playerMatchStats)
        .innerJoin(players, eq(playerMatchStats.playerId, players.id))
        .where(eq(playerMatchStats.matchId, matchId)),
      db.select().from(teams).where(inArray(teams.id, [mRow.homeTeamId, mRow.awayTeamId])),
      db.select().from(competitions).where(eq(competitions.id, mRow.competitionId)),
    ]);

    const teamMap = new Map(allTeams.map((t) => [t.id, t]));
    const homePlayers = logs
      .filter((r) => r.stat.teamId === mRow.homeTeamId)
      .map((r) => ({ ...r.stat, playerName: r.playerName }))
      .sort((a, b) => b.personalScore - a.personalScore);
    const awayPlayers = logs
      .filter((r) => r.stat.teamId === mRow.awayTeamId)
      .map((r) => ({ ...r.stat, playerName: r.playerName }))
      .sort((a, b) => b.personalScore - a.personalScore);

    res.json({
      match: {
        id: mRow.id,
        matchDate: mRow.matchDate,
        competitionName: allComps[0]?.name || 'Rugby Union',
        homeTeamName: teamMap.get(mRow.homeTeamId)?.name || 'Home',
        awayTeamName: teamMap.get(mRow.awayTeamId)?.name || 'Away',
        homeScore: mRow.homeScore,
        awayScore: mRow.awayScore,
        homeRawScoreSum: mRow.homeRawScoreSum,
        homeRecordedPlayers: mRow.homeRecordedPlayers,
        homeNormalizedScore: mRow.homeNormalizedScore,
        awayRawScoreSum: mRow.awayRawScoreSum,
        awayRecordedPlayers: mRow.awayRecordedPlayers,
        awayNormalizedScore: mRow.awayNormalizedScore,
      },
      homePlayers,
      awayPlayers,
    });
  } catch (error) {
    console.error('GET /api/matches/:id/squad-scores error:', error);
    res.status(500).json({ error: 'Failed to load match squad scores.' });
  }
});

// ---------------------------------------------------------------------------
// Scoring Weights (Python Position-Weighted Engine)
// ---------------------------------------------------------------------------
apiRouter.get('/scoring/weights', async (_req, res) => {
  try {
    await ensureDatasetReady();
    const [catalog, profiles] = await Promise.all([
      runPythonCommand<{
        default_weights: Record<string, Record<string, number>>;
        position_group_labels: Record<string, string>;
      }>('catalog', {}),
      db.select().from(scoringWeightProfiles).orderBy(desc(scoringWeightProfiles.updatedAt)),
    ]);

    const active = profiles.find((p) => p.isActive) || profiles[0];
    res.json({
      activeProfile: active || {
        id: 0,
        name: 'Ruckline Position-Weighted Standard',
        weightsJson: catalog.default_weights,
      },
      defaultWeights: catalog.default_weights,
      positionGroupLabels: catalog.position_group_labels,
    });
  } catch (error) {
    console.error('GET /api/scoring/weights error:', error);
    res.status(500).json({ error: 'Failed to fetch scoring weight configuration.' });
  }
});

apiRouter.post('/scoring/recalculate', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const weights = req.body?.weights as Record<string, Record<string, number>> | undefined;
    const profileName = String(req.body?.name || 'Custom Position-Weighted Profile').slice(0, 80);
    if (!weights || typeof weights !== 'object') {
      res.status(400).json({ error: 'Valid position weight matrix is required.' });
      return;
    }

    const user = await upsertAuthenticatedUser(req);
    await db.update(scoringWeightProfiles).set({ isActive: false });
    const [savedProfile] = await db
      .insert(scoringWeightProfiles)
      .values({
        name: profileName,
        userId: user?.id ?? null,
        isActive: true,
        weightsJson: weights,
      })
      .returning();

    const summary = await recomputeAllScoresAndRatings(weights);
    res.json({
      profile: savedProfile,
      recalculated: summary,
    });
  } catch (error) {
    console.error('POST /api/scoring/recalculate error:', error);
    res.status(500).json({ error: 'Failed to recalculate player and normalized team scores.' });
  }
});

// ---------------------------------------------------------------------------
// Machine Learning Studio & Backtesting (11 Python Models)
// ---------------------------------------------------------------------------
apiRouter.get('/ml/catalog', async (_req, res) => {
  try {
    await ensureDatasetReady();
    const [catalog, saved] = await Promise.all([
      runPythonCommand<{ algorithms: unknown[] }>('catalog', {}),
      db.select().from(mlModels).orderBy(desc(mlModels.trainedAt)),
    ]);

    res.json({
      algorithms: catalog.algorithms,
      savedModels: saved.map((m) => ({
        id: m.id,
        name: m.name,
        algorithm: m.algorithm,
        scope: m.scope,
        description: m.description,
        hyperparametersJson: m.hyperparametersJson,
        metricsJson: m.metricsJson,
        backtestSummaryJson: m.backtestSummaryJson,
        trainMatchCount: m.trainMatchCount,
        testMatchCount: m.testMatchCount,
        isDefault: m.isDefault,
        trainedAt: m.trainedAt,
      })),
    });
  } catch (error) {
    console.error('GET /api/ml/catalog error:', error);
    res.status(500).json({ error: 'Failed to load ML model catalog.' });
  }
});

apiRouter.post('/ml/backtest', async (req, res) => {
  try {
    await ensureDatasetReady();
    const algorithm = String(req.body?.algorithm || 'elo_dynamic');
    const scope = String(req.body?.scope || 'all');
    const trainRatio = Math.max(0.55, Math.min(0.88, Number(req.body?.trainRatio ?? 0.72)));
    const hyperparameters = (req.body?.hyperparameters && typeof req.body.hyperparameters === 'object')
      ? req.body.hyperparameters
      : {};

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

    const backtestResult = await runPythonCommand('backtest', {
      algorithm,
      scope,
      train_ratio: trainRatio,
      hyperparameters,
      matches: pyMatches,
      teams: allTeams.map((t) => ({ id: t.id, name: t.name, team_type: t.teamType, elo_rating: t.eloRating })),
    });

    res.json({ backtest: backtestResult });
  } catch (error) {
    console.error('POST /api/ml/backtest error:', error);
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Python backtesting execution failed.',
    });
  }
});

apiRouter.post('/ml/optimize', async (req, res) => {
  try {
    await ensureDatasetReady();
    const body = req.body || {};
    const algorithm = String(body.algorithm || 'gradient_boosting');
    const scope = ['all', 'national', 'club'].includes(String(body.scope)) ? String(body.scope) : 'all';
    const rawRatio = Number(body.trainRatio ?? 0.72);
    const trainRatio = Number.isFinite(rawRatio) ? Math.max(0.55, Math.min(0.88, rawRatio)) : 0.72;
    const objective = ['log_loss', 'brier_score', 'roc_auc', 'accuracy'].includes(String(body.objective))
      ? String(body.objective)
      : 'log_loss';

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

    const optimizationResult = await runPythonCommand('optimize', {
      algorithm,
      scope,
      train_ratio: trainRatio,
      objective,
      matches: pyMatches,
      teams: allTeams.map((t) => ({ id: t.id, name: t.name, team_type: t.teamType, elo_rating: t.eloRating })),
    });

    res.json({ optimization: optimizationResult });
  } catch (error) {
    console.error('POST /api/ml/optimize error:', error);
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Python hyperparameter optimization failed.',
    });
  }
});

apiRouter.post('/ml/models', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const { name, algorithm, scope, description, hyperparameters, backtest } = req.body || {};
    if (!name || !algorithm || !backtest?.weights_artifact || !backtest?.metrics) {
      res.status(400).json({ error: 'Model name, algorithm, and backtest artifact are required.' });
      return;
    }

    const user = await upsertAuthenticatedUser(req);
    const { weights_artifact, ...summary } = backtest;

    const [created] = await db
      .insert(mlModels)
      .values({
        name: String(name).trim().slice(0, 100),
        algorithm: String(algorithm),
        scope: String(scope || 'all'),
        description: description ? String(description).slice(0, 300) : null,
        hyperparametersJson: hyperparameters || {},
        weightsArtifactJson: weights_artifact,
        metricsJson: backtest.metrics,
        backtestSummaryJson: summary,
        trainMatchCount: Number(backtest.train_match_count || 0),
        testMatchCount: Number(backtest.test_match_count || 0),
        isDefault: false,
        createdByUserId: user?.id ?? null,
      })
      .returning();

    res.status(201).json({ model: created });
  } catch (error) {
    console.error('POST /api/ml/models error:', error);
    res.status(500).json({ error: 'Failed to save trained ML model to PostgreSQL.' });
  }
});

apiRouter.delete('/ml/models/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid model ID.' });
      return;
    }
    await db.delete(mlModels).where(eq(mlModels.id, id));
    res.json({ deleted: true });
  } catch (error) {
    console.error('DELETE /api/ml/models/:id error:', error);
    res.status(500).json({ error: 'Failed to delete model.' });
  }
});

// ---------------------------------------------------------------------------
// Upcoming Matches, Live Scores, Odds, Multi-Model Predictions & H2H
// ---------------------------------------------------------------------------
apiRouter.get('/matches/upcoming', async (req, res) => {
  try {
    await ensureDatasetReady();
    const scope = String(req.query['scope'] || 'all');

    const [allComps, allTeams, allVenues, upcomingRows, savedModels] = await Promise.all([
      db.select().from(competitions),
      db.select().from(teams),
      db.select().from(venues),
      db
        .select()
        .from(matches)
        .where(sql`${matches.status} IN ('scheduled', 'live')`)
        .orderBy(matches.matchDate),
      db.select().from(mlModels).orderBy(desc(mlModels.trainedAt)),
    ]);

    const compMap = new Map(allComps.map((c) => [c.id, c]));
    const teamMap = new Map(allTeams.map((t) => [t.id, t]));
    const venueMap = new Map(allVenues.map((v) => [v.id, v]));

    const refreshedUpdates: Array<Promise<unknown>> = [];
    const hydratedUpcoming = upcomingRows.map((m) => {
      const hTeam = teamMap.get(m.homeTeamId);
      const aTeam = teamMap.get(m.awayTeamId);
      const hElo = hTeam?.eloRating ?? 1500;
      const aElo = aTeam?.eloRating ?? 1500;
      const isStaleDefault =
        m.marketOddsHome === null ||
        m.marketOddsAway === null ||
        (Math.abs((m.marketOddsHome ?? 0) - 1.78) < 0.01 &&
          Math.abs((m.marketOddsAway ?? 0) - 2.35) < 0.01 &&
          Math.abs(hElo - aElo) > 5);
      if (isStaleDefault) {
        const fresh = deriveRealisticMarketOdds(hElo, aElo);
        refreshedUpdates.push(
          db
            .update(matches)
            .set({
              marketOddsHome: fresh.home,
              marketOddsDraw: fresh.draw,
              marketOddsAway: fresh.away,
              updatedAt: new Date(),
            })
            .where(eq(matches.id, m.id))
        );
        return {
          ...m,
          marketOddsHome: fresh.home,
          marketOddsDraw: fresh.draw,
          marketOddsAway: fresh.away,
        };
      }
      return m;
    });
    if (refreshedUpdates.length > 0) {
      await Promise.all(refreshedUpdates);
    }

    const filtered = hydratedUpcoming
      .filter((m) => {
        const c = compMap.get(m.competitionId);
        return scope === 'all' || c?.tier === scope;
      })
      .map((m) => ({
        ...formatMatchRow(m, compMap, teamMap),
        venueName: m.venueId ? venueMap.get(m.venueId)?.name ?? null : null,
      }));

    res.json({
      matches: filtered,
      savedModels: savedModels.map((m) => ({
        id: m.id,
        name: m.name,
        algorithm: m.algorithm,
        scope: m.scope,
        metricsJson: m.metricsJson,
        trainedAt: m.trainedAt,
      })),
    });
  } catch (error) {
    console.error('GET /api/matches/upcoming error:', error);
    res.status(500).json({ error: 'Failed to load upcoming matches.' });
  }
});

apiRouter.get('/matches/upcoming/:id/analysis', async (req, res) => {
  try {
    const matchId = Number(req.params['id']);
    if (!Number.isInteger(matchId)) {
      res.status(400).json({ error: 'Invalid match ID.' });
      return;
    }

    const [fx] = await db.select().from(matches).where(eq(matches.id, matchId));
    if (!fx) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }

    const [allMatches, allTeams, allComps, allVenues, savedModels] = await Promise.all([
      db.select().from(matches),
      db.select().from(teams),
      db.select().from(competitions),
      db.select().from(venues),
      db.select().from(mlModels).orderBy(desc(mlModels.trainedAt)),
    ]);

    const compMap = new Map(allComps.map((c) => [c.id, c]));
    const teamMap = new Map(allTeams.map((t) => [t.id, t]));
    const venueMap = new Map(allVenues.map((v) => [v.id, v]));

    const completed = allMatches
      .filter((m) => m.status === 'completed' && m.homeScore !== null && m.awayScore !== null)
      .sort((a, b) => b.matchDate.localeCompare(a.matchDate));

    // Historical head-to-head statistics
    const h2hMatches = completed.filter(
      (m) =>
        (m.homeTeamId === fx.homeTeamId && m.awayTeamId === fx.awayTeamId) ||
        (m.homeTeamId === fx.awayTeamId && m.awayTeamId === fx.homeTeamId)
    );

    let homeWins = 0;
    let awayWins = 0;
    let draws = 0;
    let homePtsTotal = 0;
    let awayPtsTotal = 0;

    for (const m of h2hMatches) {
      const hPts = m.homeTeamId === fx.homeTeamId ? (m.homeScore ?? 0) : (m.awayScore ?? 0);
      const aPts = m.homeTeamId === fx.homeTeamId ? (m.awayScore ?? 0) : (m.homeScore ?? 0);
      homePtsTotal += hPts;
      awayPtsTotal += aPts;
      if (hPts > aPts) homeWins++;
      else if (aPts > hPts) awayWins++;
      else draws++;
    }

    const hTeamElo = teamMap.get(fx.homeTeamId)?.eloRating ?? 1500;
    const aTeamElo = teamMap.get(fx.awayTeamId)?.eloRating ?? 1500;
    let effectiveOddsHome = fx.marketOddsHome;
    let effectiveOddsDraw = fx.marketOddsDraw;
    let effectiveOddsAway = fx.marketOddsAway;
    if (
      effectiveOddsHome === null ||
      effectiveOddsAway === null ||
      (Math.abs((effectiveOddsHome ?? 0) - 1.78) < 0.01 &&
        Math.abs((effectiveOddsAway ?? 0) - 2.35) < 0.01 &&
        Math.abs(hTeamElo - aTeamElo) > 5)
    ) {
      const fresh = deriveRealisticMarketOdds(hTeamElo, aTeamElo);
      effectiveOddsHome = fresh.home;
      effectiveOddsDraw = fresh.draw;
      effectiveOddsAway = fresh.away;
      await db
        .update(matches)
        .set({
          marketOddsHome: fresh.home,
          marketOddsDraw: fresh.draw,
          marketOddsAway: fresh.away,
          updatedAt: new Date(),
        })
        .where(eq(matches.id, fx.id));
    }
    const effectiveFx = {
      ...fx,
      marketOddsHome: effectiveOddsHome,
      marketOddsDraw: effectiveOddsDraw,
      marketOddsAway: effectiveOddsAway,
    };

    // Run Python multi-model inference for ALL saved models
    const pyPred = await runPythonCommand<{
      predictions_by_match: Record<string, unknown[]>;
    }>('predict', {
      upcoming_fixtures: [
        {
          id: effectiveFx.id,
          match_date: effectiveFx.matchDate,
          home_team_id: effectiveFx.homeTeamId,
          away_team_id: effectiveFx.awayTeamId,
          market_odds_home: effectiveFx.marketOddsHome,
          market_odds_draw: effectiveFx.marketOddsDraw,
          market_odds_away: effectiveFx.marketOddsAway,
        },
      ],
      completed_matches: completed.map((m) => ({
        id: m.id,
        match_date: m.matchDate,
        status: m.status,
        home_team_id: m.homeTeamId,
        away_team_id: m.awayTeamId,
        home_score: m.homeScore,
        away_score: m.awayScore,
        home_tries: m.homeTries,
        away_tries: m.awayTries,
        home_normalized_score: m.homeNormalizedScore,
        away_normalized_score: m.awayNormalizedScore,
      })),
      teams: allTeams.map((t) => ({
        id: t.id,
        name: t.name,
        team_type: t.teamType,
        elo_rating: t.eloRating,
      })),
      saved_models: savedModels.map((sm) => ({
        id: sm.id,
        name: sm.name,
        algorithm: sm.algorithm,
        metrics: sm.metricsJson,
        weights_artifact: sm.weightsArtifactJson,
      })),
    });

    const teamSummaries = buildTeamMetrics(
      allTeams.filter((t) => t.id === fx.homeTeamId || t.id === fx.awayTeamId),
      completed,
      compMap
    );

    res.json({
      match: {
        ...formatMatchRow(effectiveFx, compMap, teamMap),
        venueName: effectiveFx.venueId ? venueMap.get(effectiveFx.venueId)?.name ?? null : null,
      },
      homeTeam: teamSummaries.find((t) => t.id === fx.homeTeamId) ?? null,
      awayTeam: teamSummaries.find((t) => t.id === fx.awayTeamId) ?? null,
      predictions: pyPred.predictions_by_match[String(fx.id)] || [],
      headToHead: {
        totalMeetings: h2hMatches.length,
        homeWins,
        draws,
        awayWins,
        avgHomePoints: h2hMatches.length > 0 ? Number((homePtsTotal / h2hMatches.length).toFixed(1)) : 0,
        avgAwayPoints: h2hMatches.length > 0 ? Number((awayPtsTotal / h2hMatches.length).toFixed(1)) : 0,
        recentMeetings: h2hMatches.slice(0, 8).map((m) => formatMatchRow(m, compMap, teamMap)),
      },
    });
  } catch (error) {
    console.error('GET /api/matches/upcoming/:id/analysis error:', error);
    res.status(500).json({ error: 'Failed to analyze upcoming match.' });
  }
});

// ---------------------------------------------------------------------------
// Semantic News Search (pgvector) & ON-REQUEST Gemini News/Commentary Analysis
// ---------------------------------------------------------------------------
apiRouter.get('/news', async (req, res) => {
  try {
    await ensureDatasetReady();
    const q = String(req.query['q'] || '').trim();
    if (q.length >= 3) {
      const vec = await embedTextVector(q);
      if (vec) {
        const vecLiteral = `[${vec.join(',')}]`;
        const rows = await db.execute(sql`
          SELECT id, url, title, source, category, entity_tags, summary, published_at,
                 1 - (embedding <=> ${vecLiteral}::vector) AS similarity
          FROM news_articles
          WHERE embedding IS NOT NULL
          ORDER BY embedding <=> ${vecLiteral}::vector
          LIMIT 12
        `);
        res.json({
          articles: rows.rows.map((r: Record<string, unknown>) => ({
            id: r['id'],
            url: r['url'],
            title: r['title'],
            source: r['source'],
            category: r['category'],
            entityTags: r['entity_tags'] || [],
            summary: r['summary'],
            publishedAt: r['published_at'],
            similarity: Number(Number(r['similarity'] || 0).toFixed(3)),
          })),
          vectorSearchUsed: true,
        });
        return;
      }
      const fallbackRows = await db
        .select()
        .from(newsArticles)
        .where(or(ilike(newsArticles.title, `%${q}%`), ilike(newsArticles.summary, `%${q}%`)))
        .orderBy(desc(newsArticles.createdAt))
        .limit(12);
      res.json({ articles: fallbackRows, vectorSearchUsed: false });
      return;
    }

    const latest = await db.select().from(newsArticles).orderBy(desc(newsArticles.createdAt)).limit(16);
    res.json({ articles: latest, vectorSearchUsed: false });
  } catch (error) {
    console.error('GET /api/news error:', error);
    res.status(500).json({ error: 'Failed to load rugby news.' });
  }
});

apiRouter.get('/briefings/:entityType/:entityKey', async (req, res) => {
  try {
    const entityType = String(req.params['entityType']);
    const entityKey = String(req.params['entityKey']);
    const [latest] = await db
      .select()
      .from(aiBriefings)
      .where(and(eq(aiBriefings.entityType, entityType), eq(aiBriefings.entityKey, entityKey)))
      .orderBy(desc(aiBriefings.createdAt))
      .limit(1);

    if (!latest) {
      res.json({ briefing: null });
      return;
    }

    res.json({
      briefing: {
        id: latest.id,
        entityType: latest.entityType,
        entityKey: latest.entityKey,
        entityLabel: latest.entityLabel,
        contentMarkdown: latest.contentMarkdown,
        keyTakeaways: (latest.keyTakeaways as string[]) || [],
        citations: (latest.citationsJson as Array<{ title: string; url: string; source?: string }>) || [],
        vectorMatchesCount: latest.vectorMatchesCount,
        createdAt: latest.createdAt,
        cached: true,
      },
    });
  } catch (error) {
    console.error('GET /api/briefings error:', error);
    res.status(500).json({ error: 'Failed to fetch saved briefing.' });
  }
});

// STRICTLY ON-REQUEST button-triggered AI analysis (pgvector RAG + Gemini Google Search Grounding)
apiRouter.post('/briefings/analyze', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const entityType = String(req.body?.entityType || 'category') as
      | 'category'
      | 'team'
      | 'competition'
      | 'player'
      | 'match';
    const entityKey = String(req.body?.entityKey || 'global').slice(0, 100);
    const entityLabel = String(req.body?.entityLabel || 'Global Rugby Union').slice(0, 140);
    const statsContext = String(req.body?.statsContext || 'General rugby union analytics context.').slice(0, 1600);

    // 1. Semantic retrieval over vectorized RSS articles in PostgreSQL (pgvector)
    let retrievedArticles: Array<{
      title: string;
      source: string;
      publishedAt: string;
      summary: string;
      url: string;
    }> = [];

    const queryEmbedding = await embedTextVector(`${entityType} rugby union ${entityLabel} news analytics commentary`);
    if (queryEmbedding) {
      try {
        const vecLiteral = `[${queryEmbedding.join(',')}]`;
        const vecRes = await db.execute(sql`
          SELECT title, source, published_at, summary, url
          FROM news_articles
          WHERE embedding IS NOT NULL
          ORDER BY embedding <=> ${vecLiteral}::vector
          LIMIT 5
        `);
        retrievedArticles = vecRes.rows.map((r: Record<string, unknown>) => ({
          title: String(r['title'] || ''),
          source: String(r['source'] || ''),
          publishedAt: String(r['published_at'] || ''),
          summary: String(r['summary'] || ''),
          url: String(r['url'] || ''),
        }));
      } catch (vecErr) {
        console.error('pgvector lookup fallback:', vecErr);
      }
    }

    if (retrievedArticles.length === 0) {
      const fallback = await db
        .select()
        .from(newsArticles)
        .orderBy(desc(newsArticles.createdAt))
        .limit(4);
      retrievedArticles = fallback.map((a) => ({
        title: a.title,
        source: a.source,
        publishedAt: a.publishedAt,
        summary: a.summary,
        url: a.url,
      }));
    }

    // 2. Call Gemini Interactions API with Google Search Grounding
    const generated = await generateGroundedBriefing({
      entityType,
      entityLabel,
      statsContext,
      retrievedArticles,
    });

    // 3. Vectorize & store the briefing in PostgreSQL
    const user = await upsertAuthenticatedUser(req);
    const briefingEmbedding = await embedTextVector(
      `${entityLabel}: ${generated.contentMarkdown.slice(0, 1500)}`
    );

    const [saved] = await db
      .insert(aiBriefings)
      .values({
        entityType,
        entityKey,
        entityLabel,
        contentMarkdown: generated.contentMarkdown,
        keyTakeaways: generated.keyTakeaways,
        citationsJson: generated.citations,
        vectorMatchesCount: retrievedArticles.length,
        ...(briefingEmbedding ? { embedding: briefingEmbedding } : {}),
        generatedByUserId: user?.id ?? null,
      })
      .returning();

    res.json({
      briefing: {
        id: saved.id,
        entityType: saved.entityType,
        entityKey: saved.entityKey,
        entityLabel: saved.entityLabel,
        contentMarkdown: saved.contentMarkdown,
        keyTakeaways: (saved.keyTakeaways as string[]) || [],
        citations: generated.citations,
        vectorMatchesCount: retrievedArticles.length,
        createdAt: saved.createdAt,
        cached: false,
      },
    });
  } catch (error) {
    console.error('POST /api/briefings/analyze error:', error);
    const msg =
      error instanceof Error ? error.message : 'Unable to generate AI news briefing.';
    res.status(500).json({ error: msg });
  }
});

// ---------------------------------------------------------------------------
// Daily Data Sync (seanyboi/rugbydata v3 + ESPN + RSS + Python Rescoring)
// ---------------------------------------------------------------------------
apiRouter.post('/sync/daily', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const user = await upsertAuthenticatedUser(req);
    const summary = await runFullRugbyDataSync(user?.id ?? null, 'full_daily');
    res.json({ synced: true, ...summary });
  } catch (error) {
    console.error('POST /api/sync/daily error:', error);
    res.status(500).json({ error: 'Daily rugby data sync encountered an error.' });
  }
});

function formatMatchRow(
  m: typeof matches.$inferSelect,
  compMap: Map<number, typeof competitions.$inferSelect>,
  teamMap: Map<number, typeof teams.$inferSelect>
) {
  const c = compMap.get(m.competitionId);
  const h = teamMap.get(m.homeTeamId);
  const a = teamMap.get(m.awayTeamId);
  return {
    id: m.id,
    externalId: m.externalId,
    competitionId: m.competitionId,
    competitionName: c?.name || 'Rugby Union',
    competitionTier: (c?.tier as 'national' | 'club') || 'club',
    venueName: null as string | null,
    matchDate: m.matchDate,
    kickoffIso: m.kickoffIso,
    season: m.season,
    status: m.status as 'completed' | 'live' | 'scheduled',
    liveClock: m.liveClock,
    homeTeamId: m.homeTeamId,
    homeTeamName: h?.name || 'Home',
    homeShortName: h?.shortName || 'HOM',
    awayTeamId: m.awayTeamId,
    awayTeamName: a?.name || 'Away',
    awayShortName: a?.shortName || 'AWY',
    homeScore: m.homeScore,
    awayScore: m.awayScore,
    homeTries: m.homeTries,
    awayTries: m.awayTries,
    homeRawScoreSum: m.homeRawScoreSum,
    homeRecordedPlayers: m.homeRecordedPlayers,
    homeNormalizedScore: m.homeNormalizedScore,
    awayRawScoreSum: m.awayRawScoreSum,
    awayRecordedPlayers: m.awayRecordedPlayers,
    awayNormalizedScore: m.awayNormalizedScore,
    marketOddsHome: m.marketOddsHome,
    marketOddsDraw: m.marketOddsDraw,
    marketOddsAway: m.marketOddsAway,
  };
}
