import type { WebSearchMatchItem } from '../../src/types/game.ts';

const ALLOWED_LEAGUE_FEEDS: Array<{
  sportPath: 'soccer' | 'basketball' | 'tennis' | 'hockey';
  code: string;
  competitionName: string;
  sportType: WebSearchMatchItem['sportType'];
}> = [
  { sportPath: 'soccer', code: 'uefa.champions', competitionName: 'UEFA Champions League', sportType: 'FOOTBALL' },
  { sportPath: 'soccer', code: 'eng.1', competitionName: 'Premier League', sportType: 'FOOTBALL' },
  { sportPath: 'soccer', code: 'fra.1', competitionName: 'Ligue 1', sportType: 'FOOTBALL' },
  { sportPath: 'soccer', code: 'esp.1', competitionName: 'La Liga', sportType: 'FOOTBALL' },
  { sportPath: 'soccer', code: 'ita.1', competitionName: 'Serie A', sportType: 'FOOTBALL' },
  { sportPath: 'soccer', code: 'ger.1', competitionName: 'Bundesliga', sportType: 'FOOTBALL' },
  { sportPath: 'basketball', code: 'nba', competitionName: 'NBA Basketball', sportType: 'BASKETBALL' },
  { sportPath: 'tennis', code: 'atp', competitionName: 'Circuit ATP', sportType: 'TENNIS' },
  { sportPath: 'hockey', code: 'nhl', competitionName: 'NHL Hockey', sportType: 'HOCKEY' },
];

const ALLOWED_DOMAINS = new Set([
  'site.api.espn.com',
  'www.thesportsdb.com',
  'www.google.com',
  '1xbet.com',
  'm.1xbet.ci',
  'www.betclic.fr',
  'm.betclic.ci',
]);

function assertSafeUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error('Protocole HTTPS requis.');
  }
  if (!ALLOWED_DOMAINS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Domaine non autorisé pour la recherche web : ${parsed.hostname}`);
  }
  return parsed.toString();
}

function normalizeQuery(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function americanToDecimal(ml: unknown): number | undefined {
  const n = Number(ml);
  if (!Number.isFinite(n) || n === 0) return undefined;
  const dec = n > 0 ? 1 + n / 100 : 1 + 100 / Math.abs(n);
  if (!Number.isFinite(dec) || dec <= 1.01 || dec > 80) return undefined;
  return Math.round(dec * 100) / 100;
}

async function fetchTeamLogoFromSportsDb(teamName: string): Promise<string | null> {
  const clean = teamName.trim();
  if (clean.length < 2) return null;
  try {
    const safeUrl = assertSafeUrl(
      `https://www.thesportsdb.com/api/v1/json/3/searchteams.php?t=${encodeURIComponent(clean)}`
    );
    const res = await fetch(safeUrl, {
      headers: { 'User-Agent': 'INDUFUKUBET-Lookup/4.0' },
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      teams?: Array<{ strBadge?: string; strTeamBadge?: string; strLogo?: string }>;
    };
    const first = data?.teams?.[0];
    return first?.strBadge || first?.strTeamBadge || first?.strLogo || null;
  } catch {
    return null;
  }
}

async function fetchGoogleSnippetMatches(query: string): Promise<WebSearchMatchItem[]> {
  if (!query.trim()) return [];
  try {
    const searchUrl = assertSafeUrl(
      `https://www.google.com/search?q=${encodeURIComponent(`${query} vs match horaire cotes`)}&hl=fr`
    );
    const res = await fetch(searchUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html',
      },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return [];
    const html = await res.text();
    const cleaned = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ');

    const results: WebSearchMatchItem[] = [];
    const vsRegex = /\b([A-ZÀ-Ý][A-Za-zÀ-ÿ0-9.'-]{2,}(?:\s+[A-ZÀ-Ýa-zà-ÿ0-9.'-]{2,}){0,2})\s+(?:vs\.?|contre|-)\s+([A-ZÀ-Ý][A-Za-zÀ-ÿ0-9.'-]{2,}(?:\s+[A-ZÀ-Ýa-zà-ÿ0-9.'-]{2,}){0,2})\b/g;
    const seen = new Set<string>();
    let m: RegExpExecArray | null;
    while ((m = vsRegex.exec(cleaned)) !== null && results.length < 6) {
      const home = m[1].trim();
      const away = m[2].trim();
      if (home.toLowerCase() === away.toLowerCase()) continue;
      const key = `${home.toLowerCase()}__${away.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({
        homeTeam: home,
        awayTeam: away,
        competitionName: 'Recherche Google Web',
        sportType: 'FOOTBALL',
        kickoffAt: new Date(Date.now() + 3 * 3600 * 1000).toISOString(),
        sourceProvider: 'Google Search Public',
        sourceUrl: searchUrl,
      });
    }
    return results;
  } catch {
    return [];
  }
}

/**
 * Recherche web sans clé API (ESPN Public Feeds + TheSportsDB + Google Public Snippets).
 * Permet à l'administrateur et à l'assistant de retrouver rapidement des équipes, horaires, logos et cotes.
 */
export async function searchMatchesOnlineKeyless(params: {
  query?: string;
  sportType?: string;
  limit?: number;
}): Promise<{
  items: WebSearchMatchItem[];
  sources: string[];
  queryUsed: string;
}> {
  const q = normalizeQuery(params.query ?? '');
  const sportFilter = String(params.sportType ?? 'ALL').toUpperCase();
  const limit = Math.max(1, Math.min(25, Number(params.limit ?? 12)));

  const feedsToQuery = ALLOWED_LEAGUE_FEEDS.filter(
    (f) => sportFilter === 'ALL' || f.sportType === sportFilter
  );

  const items: WebSearchMatchItem[] = [];
  const sourcesUsed = new Set<string>();
  const seenPairs = new Set<string>();

  await Promise.all(
    feedsToQuery.slice(0, 6).map(async (feed) => {
      try {
        const url = assertSafeUrl(
          `https://site.api.espn.com/apis/site/v2/sports/${feed.sportPath}/${feed.code}/scoreboard`
        );
        const res = await fetch(url, {
          headers: { 'User-Agent': 'INDUFUKUBET-Lookup/4.0' },
          signal: AbortSignal.timeout(4500),
        });
        if (!res.ok) return;
        sourcesUsed.add(`ESPN ${feed.competitionName}`);
        const json = (await res.json()) as { events?: Array<Record<string, unknown>> };
        const events = Array.isArray(json.events) ? json.events : [];

        for (const ev of events) {
          const comp = Array.isArray(ev.competitions)
            ? (ev.competitions[0] as Record<string, unknown> | undefined)
            : undefined;
          if (!comp || !Array.isArray(comp.competitors) || comp.competitors.length < 2) {
            continue;
          }
          const comps = comp.competitors as Array<Record<string, unknown>>;
          const homeObj = comps.find((c) => c.homeAway === 'home') ?? comps[0];
          const awayObj = comps.find((c) => c.homeAway === 'away') ?? comps[1];

          const readName = (c: Record<string, unknown>) => {
            const team = c.team as Record<string, unknown> | undefined;
            const athlete = c.athlete as Record<string, unknown> | undefined;
            return String(
              team?.displayName || team?.name || athlete?.displayName || athlete?.fullName || ''
            ).trim();
          };
          const readLogo = (c: Record<string, unknown>) => {
            const team = c.team as Record<string, unknown> | undefined;
            return team?.logo ? String(team.logo) : null;
          };

          const homeTeam = readName(homeObj);
          const awayTeam = readName(awayObj);
          if (!homeTeam || !awayTeam) continue;

          if (q) {
            const hay = normalizeQuery(`${homeTeam} ${awayTeam} ${feed.competitionName}`);
            const terms = q.split(/\s+/).filter(Boolean);
            const matched = terms.some((t) => hay.includes(t));
            if (!matched) continue;
          }

          const pairKey = `${normalizeQuery(homeTeam)}__${normalizeQuery(awayTeam)}`;
          if (seenPairs.has(pairKey)) continue;
          seenPairs.add(pairKey);

          const rawOdds = Array.isArray(comp.odds)
            ? (comp.odds[0] as Record<string, unknown> | undefined)
            : undefined;
          const hOdd = americanToDecimal(
            (rawOdds?.homeTeamOdds as Record<string, unknown> | undefined)?.moneyLine
          );
          const aOdd = americanToDecimal(
            (rawOdds?.awayTeamOdds as Record<string, unknown> | undefined)?.moneyLine
          );
          const nOdd = americanToDecimal(
            (rawOdds?.drawOdds as Record<string, unknown> | undefined)?.moneyLine
          );

          items.push({
            homeTeam,
            awayTeam,
            competitionName: feed.competitionName,
            sportType: feed.sportType,
            kickoffAt: String(comp.date || ev.date || new Date().toISOString()),
            homeLogoUrl: readLogo(homeObj),
            awayLogoUrl: readLogo(awayObj),
            odds:
              hOdd && aOdd
                ? { homeOdd: hOdd, drawOdd: nOdd ?? 3.25, awayOdd: aOdd }
                : undefined,
            sourceProvider: 'ESPN Public Sportsbook Feed',
            sourceUrl: url,
          });
        }
      } catch {
        // Continue cleanly across other sources
      }
    })
  );

  // If user searched "Team A vs Team B" or a specific club not found in ESPN current scoreboard
  if (q && items.length < 3) {
    const vsSplit = params.query?.split(/\s+(?:vs\.?|contre|-)\s+/i).map((s) => s.trim()).filter(Boolean) ?? [];
    if (vsSplit.length === 2) {
      const [homeLogo, awayLogo] = await Promise.all([
        fetchTeamLogoFromSportsDb(vsSplit[0]),
        fetchTeamLogoFromSportsDb(vsSplit[1]),
      ]);
      sourcesUsed.add('TheSportsDB Logos');
      items.unshift({
        homeTeam: vsSplit[0],
        awayTeam: vsSplit[1],
        competitionName: 'Rencontre personnalisée (Web + Logos)',
        sportType:
          sportFilter !== 'ALL' ? (sportFilter as WebSearchMatchItem['sportType']) : 'FOOTBALL',
        kickoffAt: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
        homeLogoUrl: homeLogo,
        awayLogoUrl: awayLogo,
        odds: { homeOdd: 2.1, drawOdd: 3.3, awayOdd: 3.2 },
        sourceProvider: 'TheSportsDB Public + Assistant Web',
        sourceUrl: 'https://www.thesportsdb.com',
      });
    } else {
      const googleItems = await fetchGoogleSnippetMatches(params.query ?? '');
      for (const g of googleItems) {
        const pairKey = `${normalizeQuery(g.homeTeam)}__${normalizeQuery(g.awayTeam)}`;
        if (!seenPairs.has(pairKey)) {
          seenPairs.add(pairKey);
          items.push(g);
          sourcesUsed.add('Google Search Public');
        }
      }
    }
  }

  return {
    items: items.slice(0, limit),
    sources: Array.from(sourcesUsed),
    queryUsed: params.query?.trim() || '',
  };
}
