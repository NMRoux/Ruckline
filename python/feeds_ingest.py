"""
Ruckline Python 3.11 Open-Source Rugby News & Live Scoreboard Collector
Fetches open rugby union RSS feeds (BBC Sport, Planet Rugby, The Guardian)
and public ESPN Rugby scoreboard/fixtures JSON from allowlisted hosts.
"""

from __future__ import annotations
import html
import json
import re
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from typing import Any, Dict, List

USER_AGENT = "RucklineRugbyAnalytics/1.0 (+https://github.com/seanyboi/rugbydata)"

OPEN_RSS_FEEDS = [
    ("BBC Sport Rugby", "https://feeds.bbci.co.uk/sport/rugby-union/rss.xml"),
    ("Planet Rugby", "https://www.planetrugby.com/feed/"),
    ("The Guardian Rugby", "https://www.theguardian.com/sport/rugby-union/rss"),
]

# Public ESPN Rugby Union league scoreboard endpoints (no API key required)
ESPN_LEAGUE_ENDPOINTS = [
    ("Six Nations", "national", "https://site.api.espn.com/apis/site/v2/sports/rugby/180659/scoreboard"),
    ("Rugby Championship", "national", "https://site.api.espn.com/apis/site/v2/sports/rugby/244293/scoreboard"),
    ("United Rugby Championship", "club", "https://site.api.espn.com/apis/site/v2/sports/rugby/270557/scoreboard"),
    ("Gallagher Premiership", "club", "https://site.api.espn.com/apis/site/v2/sports/rugby/267979/scoreboard"),
    ("Top 14", "club", "https://site.api.espn.com/apis/site/v2/sports/rugby/270559/scoreboard"),
    ("Champions Cup", "club", "https://site.api.espn.com/apis/site/v2/sports/rugby/271937/scoreboard"),
    ("Super Rugby Pacific", "club", "https://site.api.espn.com/apis/site/v2/sports/rugby/242041/scoreboard"),
]

TAG_RE = re.compile(r"<[^>]+>")


def _strip_html(text: str) -> str:
    clean = TAG_RE.sub(" ", html.unescape(text or ""))
    return re.sub(r"\s+", " ", clean).strip()


def _http_get(url: str, timeout: int = 8) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def fetch_rss_articles(known_entities: List[str], limit_per_feed: int = 12) -> List[Dict[str, Any]]:
    articles: List[Dict[str, Any]] = []
    seen_urls = set()
    lower_entities = [(e, e.lower()) for e in known_entities if len(e) >= 4]

    for source_name, feed_url in OPEN_RSS_FEEDS:
        try:
            raw = _http_get(feed_url, timeout=8)
            root = ET.fromstring(raw)
            items = root.findall(".//item")[:limit_per_feed]
            for item in items:
                title = _strip_html(item.findtext("title") or "")
                link = (item.findtext("link") or "").strip()
                desc = _strip_html(item.findtext("description") or "")
                pub = (item.findtext("pubDate") or datetime.now(timezone.utc).isoformat()).strip()
                if not title or not link or not link.startswith(("http://", "https://")):
                    continue
                if link in seen_urls:
                    continue
                seen_urls.add(link)

                haystack = f"{title} {desc}".lower()
                tags = [orig for orig, low in lower_entities if low in haystack][:8]

                category = "general"
                if any(k in haystack for k in ["six nations", "championship", "premiership", "urc", "top 14", "world cup", "champions cup", "super rugby"]):
                    category = "competition"
                elif any(k in haystack for k in ["vs", "v ", "preview", "prediction", "kick-off", "line-up", "lineup"]):
                    category = "match"
                elif tags:
                    category = "team"

                articles.append({
                    "url": link,
                    "title": title[:260],
                    "source": source_name,
                    "category": category,
                    "entity_tags": tags,
                    "summary": (desc or title)[:600],
                    "published_at": pub[:64],
                })
        except Exception:
            continue

    return articles


def fetch_espn_live_and_upcoming() -> List[Dict[str, Any]]:
    fixtures: List[Dict[str, Any]] = []
    for comp_name, tier, url in ESPN_LEAGUE_ENDPOINTS:
        try:
            raw = _http_get(url, timeout=6)
            data = json.loads(raw.decode("utf-8"))
            events = data.get("events") or []
            for ev in events[:10]:
                comps = ev.get("competitions") or []
                if not comps:
                    continue
                c0 = comps[0]
                competitors = c0.get("competitors") or []
                if len(competitors) < 2:
                    continue
                home = next((x for x in competitors if x.get("homeAway") == "home"), competitors[0])
                away = next((x for x in competitors if x.get("homeAway") == "away"), competitors[1])
                st = (c0.get("status") or {}).get("type") or {}
                state = st.get("state", "pre")
                status = "live" if state == "in" else ("completed" if state == "post" else "scheduled")
                clock = st.get("shortDetail") or st.get("detail") or ""

                def safe_int(v: Any) -> int | None:
                    try:
                        return int(v) if v is not None and str(v).strip() != "" else None
                    except Exception:
                        return None

                fixtures.append({
                    "external_id": f"espn_{ev.get('id')}",
                    "competition_name": comp_name,
                    "competition_tier": tier,
                    "match_date": str(ev.get("date") or "")[:10],
                    "kickoff_iso": str(ev.get("date") or ""),
                    "status": status,
                    "live_clock": clock if status == "live" else None,
                    "home_team_name": (home.get("team") or {}).get("displayName") or "Home",
                    "away_team_name": (away.get("team") or {}).get("displayName") or "Away",
                    "home_score": safe_int(home.get("score")) if status != "scheduled" else None,
                    "away_score": safe_int(away.get("score")) if status != "scheduled" else None,
                    "venue_name": (c0.get("venue") or {}).get("fullName"),
                })
        except Exception:
            continue
    return fixtures
