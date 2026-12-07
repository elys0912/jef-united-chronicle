import { getCollection } from 'astro:content';

// 年度のページの URL に使う。「2025」「2026-27」はそのまま、「2026 百年構想リーグ」のような特別な大会は「2026-special」にする
export function seasonSlug(season: string) {
  return /^\d{4}(-\d{2})?$/.test(season) ? season : `${season.slice(0, 4)}-special`;
}

// 表どうしのつながりを確かめてから返す。つながらない行があればビルドを止める
export async function loadAll() {
  const seasons = (await getCollection('seasons')).map((e) => e.data);
  const playoffs = (await getCollection('playoffs')).map((e) => e.data);
  const playoffGames = (await getCollection('playoffGames')).map((e) => e.data);
  const matches = (await getCollection('matches')).map((e) => e.data);
  const players = (await getCollection('players')).map((e) => e.data);
  const numbers = (await getCollection('numbers')).map((e) => e.data);
  const transfers = (await getCollection('transfers')).map((e) => e.data);

  const seasonIds = new Set(seasons.map((s) => s.season));
  const playerIds = new Set(players.map((p) => p.id));
  const slugs = seasons.map((s) => seasonSlug(s.season));
  const broken = [
    ...seasons.filter((_, i) => slugs.indexOf(slugs[i]) !== i).map((s) => `seasons.csv：年度 ${s.season} のページの URL（/seasons/${seasonSlug(s.season)}/）が重なる`),
    ...playoffs.filter((p) => !seasonIds.has(p.season)).map((p) => `playoffs.csv：年度 ${p.season} が seasons.csv に無い`),
    ...playoffGames.filter((g) => !playoffs.some((p) => p.season === g.season)).map((g) => `playoff_games.csv：年度 ${g.season} が playoffs.csv に無い`),
    ...matches.filter((m) => !seasonIds.has(m.season)).map((m) => `matches.csv：年度 ${m.season} が seasons.csv に無い`),
    ...numbers.filter((n) => !seasonIds.has(n.season)).map((n) => `numbers.csv：年度 ${n.season} が seasons.csv に無い`),
    ...numbers.filter((n) => !playerIds.has(n.player_id)).map((n) => `numbers.csv：選手 ${n.player_id} が players.csv に無い`),
    ...transfers.filter((t) => !playerIds.has(t.player_id)).map((t) => `transfers.csv：選手 ${t.player_id} が players.csv に無い`),
  ];
  if (broken.length > 0) throw new Error(`表のつながりが切れている：\n${broken.join('\n')}`);

  // 新しい年度が先
  seasons.sort((a, b) => b.start.localeCompare(a.start));
  const order = (season: string) => seasons.findIndex((s) => s.season === season);
  playoffs.sort((a, b) => order(a.season) - order(b.season));
  playoffGames.sort((a, b) => a.date.localeCompare(b.date));
  players.sort((a, b) => a.name_en.localeCompare(b.name_en));
  // 移籍は日付が空の行があるので、日付でなく CSV の行の順（古い順に書く）で並べる。日付のある行の順が逆になっていたら止める
  transfers.sort((a, b) => a.row - b.row);
  const dated = transfers.filter((t) => t.date !== undefined);
  const reversed = dated.findIndex((t, i) => i > 0 && t.date! < dated[i - 1].date!);
  if (reversed > 0) throw new Error(`transfers.csv：${dated[reversed].player_id} の ${dated[reversed].date} の行が、前の行より古い`);

  return { seasons, playoffs, playoffGames, matches, players, numbers, transfers };
}
