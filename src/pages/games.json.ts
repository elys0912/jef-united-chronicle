// 全公式戦の日付と結果。トップページの「この日のジェフ」がブラウザで読む（ADR 0050）
import type { APIRoute } from 'astro';
import { loadAll, seasonSlug } from '../lib/data';

export const GET: APIRoute = async () => {
  const { games } = await loadAll();
  const rows = games.map((g) => ({
    date: g.date,
    slug: seasonSlug(g.season),
    competition: g.competition,
    round: g.round,
    opponent: g.opponent,
    venue: g.venue,
    goalsFor: g.goals_for,
    goalsAgainst: g.goals_against,
    outcome: g.outcome,
  }));
  return new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json' } });
};
