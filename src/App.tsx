import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  ChevronDown,
  Cpu,
  Database,
  ExternalLink,
  Loader2,
  LogIn,
  LogOut,
  Menu,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { auth, logOut, optionalAuthFetch, signInWithGoogle } from './lib/firebase.ts';
import type { NewsArticleItem, RugbyScope, WorkspaceTab } from './types/rugby.ts';
import { EvBand } from './components/EvBand.tsx';
import { OverviewView, type OverviewData } from './components/OverviewView.tsx';
import { TeamsView } from './components/TeamsView.tsx';
import { PlayersView } from './components/PlayersView.tsx';
import { MlStudioView } from './components/MlStudioView.tsx';
import { UpcomingMatchesView } from './components/UpcomingMatchesView.tsx';

const HERO_BANNER_IMG = '/src/assets/images/rugby_stadium_hero_1797455012932.jpg';

const NAV_ITEMS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'teams', label: 'Teams' },
  { id: 'players', label: 'Players' },
  { id: 'ml', label: 'ML Lab' },
  { id: 'upcoming', label: 'Upcoming' },
];

const TAB_SUBTITLES: Record<WorkspaceTab, { title: string; subtitle: string }> = {
  overview: {
    title: 'Ruckline',
    subtitle: 'Global Rugby Union Analytics, Python ML & Grounded News Intelligence',
  },
  teams: {
    title: 'Teams & Competitions',
    subtitle: '366 National & Club Sides · Elo, Glicko-2 & Normalized Squad Ratings',
  },
  players: {
    title: 'Players & Scoring Lab',
    subtitle: '9,240 Indexed Players · Position-Weighted 0–100 Ratings & Custom Weights',
  },
  ml: {
    title: 'ML Prediction Lab',
    subtitle: '11 Chronologically Backtested Python Match Prediction Architectures',
  },
  upcoming: {
    title: 'Upcoming Matches & Odds',
    subtitle: 'Multi-Model Predictions, Fair Odds Value Edge & Historical Head-to-Head',
  },
};

const SCOPE_LABELS: Record<RugbyScope, string> = {
  all: 'All Rugby',
  national: 'National Teams',
  club: 'Club Leagues',
};

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('overview');
  const [scope, setScope] = useState<RugbyScope>('all');
  const [user, setUser] = useState<User | null>(null);
  const [overviewData, setOverviewData] = useState<OverviewData | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [selectedTeamId, setSelectedTeamId] = useState<number | null>(null);
  const [selectedPlayerId, setSelectedPlayerId] = useState<number | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [scopeMenuOpen, setScopeMenuOpen] = useState(false);
  const [bannerImgFailed, setBannerImgFailed] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Footer semantic pgvector news search
  const [newsQuery, setNewsQuery] = useState('');
  const [newsResults, setNewsResults] = useState<NewsArticleItem[] | null>(null);
  const [newsSearching, setNewsSearching] = useState(false);
  const scopeRef = useRef<HTMLDivElement>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (scopeRef.current && !scopeRef.current.contains(e.target as Node)) {
        setScopeMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      if (u) {
        try {
          const token = await u.getIdToken();
          await fetch('/api/auth/sync', {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
          });
        } catch {
          // Non-blocking sync
        }
      }
    });
    return () => unsub();
  }, []);

  const loadOverview = useCallback(async (currentScope: RugbyScope) => {
    setLoadingOverview(true);
    try {
      const res = await fetch(`/api/overview?scope=${encodeURIComponent(currentScope)}`);
      if (res.ok) {
        const json = await res.json();
        setOverviewData(json);
      }
    } catch (err) {
      console.error('Overview load failed:', err);
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  useEffect(() => {
    loadOverview(scope);
  }, [scope, loadOverview]);

  const navigateTo = (tab: WorkspaceTab) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDailySync = async () => {
    setSyncing(true);
    try {
      const res = await optionalAuthFetch('/api/sync/daily', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Sync failed.');
      notify(json.summary || 'Daily rugbydata v3 and news feed sync completed.');
      await loadOverview(scope);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to sync daily rugby data.');
    } finally {
      setSyncing(false);
    }
  };

  const handleNewsSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = newsQuery.trim();
    if (!q) {
      setNewsResults(null);
      return;
    }
    setNewsSearching(true);
    try {
      const res = await fetch(`/api/news?q=${encodeURIComponent(q)}`);
      if (res.ok) {
        const json = await res.json();
        setNewsResults(json.articles || []);
      }
    } finally {
      setNewsSearching(false);
    }
  };

  const handleSignIn = async () => {
    try {
      await signInWithGoogle();
      notify('Signed in with Google.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Sign-in cancelled.');
    }
  };

  const handleSignOut = async () => {
    await logOut();
    notify('Signed out.');
  };

  const openTeam = (teamId: number) => {
    setSelectedTeamId(teamId);
    navigateTo('teams');
  };

  const openPlayer = (playerId: number) => {
    setSelectedPlayerId(playerId);
    navigateTo('players');
  };

  const isOverview = activeTab === 'overview';
  const headerCopy = TAB_SUBTITLES[activeTab];
  const displayedFooterNews = newsResults ?? overviewData?.recentNews ?? [];

  return (
    <div id="page-wrapper" className="min-h-screen bg-[#0B0D12] text-[#F4F5F7]">
      {/* Escape Velocity Full-Bleed Photographic Header Banner */}
      <header
        id="header"
        className={`relative flex flex-col items-center justify-center overflow-visible transition-all duration-300 ${
          isOverview ? 'min-h-[430px] sm:min-h-[470px]' : 'min-h-[245px] sm:min-h-[265px]'
        }`}
      >
        {/* Background Stadium Photography + Atmospheric Dark Scrim */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          {!bannerImgFailed ? (
            <img
              src={HERO_BANNER_IMG}
              alt="Floodlit rugby union stadium at night"
              referrerPolicy="no-referrer"
              onError={() => setBannerImgFailed(true)}
              className="h-full w-full object-cover object-center opacity-55"
            />
          ) : (
            <div className="h-full w-full bg-gradient-to-br from-[#232836] via-[#12151D] to-[#090B0F]" />
          )}
          <div className="ev-texture absolute inset-0 bg-gradient-to-b from-[#0A0C12]/80 via-[#0E1118]/62 to-[#0A0C12]/90" />
        </div>

        {/* Mobile Menu Trigger (top-left, Escape Velocity #titleBar style) */}
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className="absolute top-4 left-4 z-30 inline-flex h-10 w-11 items-center justify-center rounded bg-[#232836]/80 text-white/85 backdrop-blur hover:bg-[#E05A53] hover:text-white md:hidden cursor-pointer"
          aria-label="Open navigation menu"
        >
          <Menu className="h-5 w-5" />
        </button>

        {/* Centered Escape Velocity Framed Translucent Navigation Bar (#nav) */}
        <nav
          id="nav"
          aria-label="Primary navigation"
          className="absolute top-6 right-0 left-0 z-30 hidden justify-center px-4 md:flex"
        >
          <div className="ev-nav-frame px-3">
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  className={`relative px-4 py-3.5 text-[11px] font-bold uppercase tracking-[0.22em] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'text-white after:absolute after:right-4 after:bottom-1.5 after:left-4 after:h-[2px] after:bg-[#E05A53]'
                      : 'text-white/70 hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}

            {/* Escape Velocity Dropotron-style Scope Dropdown */}
            <div ref={scopeRef} className="relative border-l border-white/15 pl-1">
              <button
                type="button"
                onClick={() => setScopeMenuOpen((o) => !o)}
                className="inline-flex items-center gap-1.5 px-4 py-3.5 text-[11px] font-bold uppercase tracking-[0.2em] text-[#FACC15] transition-colors hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>{SCOPE_LABELS[scope]}</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform ${
                    scopeMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {scopeMenuOpen && (
                <div className="absolute top-full right-0 z-50 mt-1.5 w-48 overflow-hidden rounded border border-white/20 bg-[#1B202D]/95 py-1.5 shadow-2xl backdrop-blur-md">
                  {(['all', 'national', 'club'] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => {
                        setScope(s);
                        setScopeMenuOpen(false);
                      }}
                      className={`block w-full border-t border-white/10 px-4 py-2.5 text-left text-[11px] font-bold uppercase tracking-[0.2em] transition-colors first:border-t-0 cursor-pointer ${
                        scope === s
                          ? 'bg-[#E05A53]/25 text-white'
                          : 'text-white/75 hover:bg-white/5 hover:text-white'
                      }`}
                    >
                      {SCOPE_LABELS[s]}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </nav>

        {/* Centered Escape Velocity Logo & Banner Title (#logo) */}
        <div
          id="logo"
          className={`relative z-10 mx-auto max-w-4xl px-6 text-center ${
            isOverview ? 'pt-14 pb-10' : 'pt-16 pb-8'
          }`}
        >
          <button
            type="button"
            onClick={() => navigateTo('overview')}
            className="cursor-pointer focus:outline-none"
          >
            <h1
              className={`font-black uppercase tracking-[0.24em] text-white ${
                isOverview ? 'text-3xl sm:text-5xl' : 'text-2xl sm:text-3xl'
              }`}
            >
              {headerCopy.title}
            </h1>
          </button>
          <p className="mx-auto mt-3.5 max-w-2xl text-xs font-semibold uppercase tracking-[0.18em] text-white/70 sm:text-[13px]">
            {headerCopy.subtitle}
          </p>
        </div>
      </header>

      {/* Mobile Slide-Out Navigation Panel (#navPanel) */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm md:hidden"
          onClick={() => setMobileMenuOpen(false)}
        >
          <aside
            className="flex h-full w-72 flex-col justify-between border-r border-white/10 bg-[#141821] p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <div className="flex items-center justify-between border-b border-white/10 pb-4">
                <span className="text-sm font-black uppercase tracking-[0.24em] text-white">
                  Ruckline
                </span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-1 text-white/70 hover:text-white"
                  aria-label="Close navigation menu"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <nav className="mt-4 divide-y divide-white/10">
                {NAV_ITEMS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTo(item.id)}
                    className={`block w-full py-3.5 text-left text-xs font-bold uppercase tracking-[0.2em] ${
                      activeTab === item.id ? 'text-[#E05A53]' : 'text-white/75 hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </nav>

              <div className="mt-6 border-t border-white/10 pt-5">
                <div className="mb-2 text-[10px] font-bold uppercase tracking-[0.2em] text-white/50">
                  Dataset Scope
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['all', 'national', 'club'] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setScope(s)}
                      className={`rounded py-2 text-[11px] font-bold uppercase tracking-wider ${
                        scope === s
                          ? 'bg-[#E05A53] text-white'
                          : 'bg-white/5 text-white/70 hover:text-white'
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-2.5 border-t border-white/10 pt-4">
              <button
                type="button"
                onClick={handleDailySync}
                disabled={syncing}
                className="ev-btn ev-btn-style1 w-full"
              >
                {syncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                {syncing ? 'Syncing' : 'Sync Data'}
              </button>
              {user ? (
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="ev-btn ev-btn-style2 w-full"
                >
                  Sign Out
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSignIn}
                  className="ev-btn ev-btn-style3 w-full"
                >
                  Google Sign In
                </button>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Active View Banded Content */}
      <main>
        {activeTab === 'overview' && (
          <OverviewView
            data={overviewData}
            loading={loadingOverview}
            scope={scope}
            onNavigate={navigateTo}
            onSelectTeam={openTeam}
            onSelectPlayer={openPlayer}
          />
        )}
        {activeTab === 'teams' && (
          <TeamsView
            scope={scope}
            initialTeamId={selectedTeamId}
            onSelectPlayer={openPlayer}
          />
        )}
        {activeTab === 'players' && (
          <PlayersView
            scope={scope}
            initialPlayerId={selectedPlayerId}
            onNotify={notify}
          />
        )}
        {activeTab === 'ml' && (
          <MlStudioView isAuthenticated={Boolean(user)} onNotify={notify} />
        )}
        {activeTab === 'upcoming' && <UpcomingMatchesView scope={scope} />}
      </main>

      {/* Escape Velocity Dark Slate Footer Band (#footer) */}
      <EvBand id="footer" title="Live Wire & Data Sync" variant="footer">
        <header className="mx-auto max-w-2xl border-b border-white/10 pb-10 text-center">
          <h2 className="text-2xl font-bold tracking-wide text-white sm:text-3xl">
            Semantic Rugby News Wire & Daily Synchronization
          </h2>
          <p className="mt-2.5 text-sm leading-relaxed text-[#9DA4B2]">
            Search indexed BBC Sport, Planet Rugby, and Guardian commentary via PostgreSQL pgvector
            or trigger a fresh daily pull from seanyboi/rugbydata v3 and ESPN Rugby.
          </p>
        </header>

        <div className="mt-10 grid grid-cols-1 gap-10 lg:grid-cols-12">
          {/* Left Column: Semantic pgvector News Search (mirrors Escape Velocity footer form column) */}
          <div className="lg:col-span-6">
            <form onSubmit={handleNewsSearch} className="space-y-3">
              <div className="flex flex-col gap-3 sm:flex-row">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute top-3 left-3.5 h-4 w-4 text-[#8E95A4]" />
                  <input
                    type="text"
                    value={newsQuery}
                    onChange={(e) => setNewsQuery(e.target.value)}
                    placeholder="Semantic search (e.g. Six Nations fly-half injuries, scrum penalties)..."
                    className="ev-input w-full py-2.5 pr-4 pl-10 text-sm text-white placeholder:text-[#7E8594]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={newsSearching}
                  className="ev-btn ev-btn-style1 shrink-0"
                >
                  {newsSearching ? 'Searching' : 'Search Wire'}
                </button>
              </div>
            </form>

            <div className="mt-5 divide-y divide-white/10 border-t border-white/10">
              {displayedFooterNews.length === 0 ? (
                <p className="py-6 text-xs text-[#8E95A4]">
                  No indexed articles matched yet. Run Sync Daily Data to fetch the latest rugby
                  feeds.
                </p>
              ) : (
                displayedFooterNews.slice(0, 4).map((art) => (
                  <a
                    key={art.id}
                    href={art.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group block py-3.5 transition-colors hover:bg-white/[0.02]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <h3 className="text-sm font-bold leading-snug text-white transition-colors group-hover:text-[#E05A53]">
                        {art.title}
                      </h3>
                      <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#8E95A4] group-hover:text-[#E05A53]" />
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-[#9DA4B2]">{art.summary}</p>
                    <div className="mt-1.5 text-[11px] text-[#7E8594]">
                      <span className="font-semibold text-[#FACC15]">{art.source}</span> ·{' '}
                      {art.category}
                      {art.similarity !== undefined
                        ? ` · ${(art.similarity * 100).toFixed(0)}% semantic match`
                        : ''}
                    </div>
                  </a>
                ))
              )}
            </div>
          </div>

          {/* Right Column: Escape Velocity 2x2 Feature-List with Circular Icon Medallions */}
          <div className="lg:col-span-6">
            <div className="grid grid-cols-1 gap-8 sm:grid-cols-2">
              <div className="flex items-start gap-4">
                <div className="ev-icon-circle">
                  <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold tracking-wide text-[#E05A53]">
                    Daily Data Sync
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-[#9DA4B2]">
                    {overviewData?.lastSync?.summary
                      ? overviewData.lastSync.summary
                      : 'Pull latest rugbydata v3 Parquet tables, RSS news, and ESPN Rugby live fixtures.'}
                  </p>
                  <button
                    type="button"
                    onClick={handleDailySync}
                    disabled={syncing}
                    className="ev-btn ev-btn-style3 mt-3 px-4 py-2 text-[10px]"
                  >
                    {syncing ? 'Syncing Now...' : 'Sync Daily Data'}
                  </button>
                </div>
              </div>

              <div className="flex items-start gap-4">
                <div className="ev-icon-circle">
                  <ShieldCheck className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold tracking-wide text-[#E05A53]">
                    Analyst Account
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-[#9DA4B2]">
                    {user
                      ? `Signed in as ${user.displayName || user.email}. Save and manage custom ML models.`
                      : 'Sign in with Google to persist custom trained models and manage registry entries.'}
                  </p>
                  {user ? (
                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="ev-btn ev-btn-style2 mt-3 px-4 py-2 text-[10px]"
                    >
                      <LogOut className="h-3 w-3" />
                      Sign Out
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleSignIn}
                      className="ev-btn ev-btn-style2 mt-3 px-4 py-2 text-[10px]"
                    >
                      <LogIn className="h-3 w-3" />
                      Sign in with Google
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-start gap-4 border-t border-white/10 pt-6">
                <div className="ev-icon-circle">
                  <Database className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold tracking-wide text-[#E05A53]">
                    Open Rugby Datasets
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-[#9DA4B2]">
                    seanyboi/rugbydata v3 Parquet registries · rugbypy daily pipeline · ESPN Rugby
                    fixtures · BBC, Planet Rugby & Guardian RSS.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-4 border-t border-white/10 pt-6">
                <div className="ev-icon-circle">
                  <Cpu className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold tracking-wide text-[#E05A53]">
                    Analytics Stack
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-[#9DA4B2]">
                    Python 3.11 scoring & 11-model ML backtesting · Cloud SQL PostgreSQL with
                    pgvector · On-request grounded news briefings.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Escape Velocity Centered Framed Copyright Strip */}
        <div className="mt-14 border-t border-white/10 pt-10 text-center">
          <div className="inline-flex flex-wrap items-center justify-center gap-x-5 gap-y-2 rounded border border-white/10 px-6 py-3 text-xs tracking-wider text-white/45">
            <span>© {new Date().getFullYear()} Ruckline Rugby Analytics</span>
            <span className="hidden h-3 w-px bg-white/15 sm:inline-block" />
            <span>
              {overviewData
                ? `${overviewData.kpis.totalPlayers.toLocaleString()} Players · ${overviewData.kpis.totalTeams} Teams`
                : 'PostgreSQL + Python ML'}
            </span>
            <span className="hidden h-3 w-px bg-white/15 sm:inline-block" />
            <span>Dark Escape Velocity Edition</span>
          </div>
        </div>
      </EvBand>

      {/* Non-blocking Toast Notification */}
      {toast && (
        <div className="fixed right-5 bottom-5 z-50 max-w-md rounded border border-[#E05A53]/60 bg-[#1B202C] px-4 py-3 text-xs font-medium text-white shadow-2xl">
          <div className="flex items-start justify-between gap-3">
            <span>{toast}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-white/60 hover:text-white cursor-pointer"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
