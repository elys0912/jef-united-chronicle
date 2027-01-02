import { getCollection } from 'astro:content';

type Timed = { minute: number; added?: number; row: number };

// 年度のページの URL に使う。「2025」「2026-27」はそのまま、「2026 百年構想リーグ」のような特別な大会は「2026-special」にする
export function seasonSlug(season: string) {
  return /^\d{4}(-\d{2})?$/.test(season) ? season : `${season.slice(0, 4)}-special`;
}

// 年度のページの、その試合の明細を開いた状態の URL（ADR 0057）
export const matchHref = (m: { season: string; date: string }) => `/seasons/${seasonSlug(m.season)}/#${m.date}`;

// 先発の 11 人を並べたフォーメーションボードの URL（ADR 0061）。形は board.astro の readHash が読むもの。
// 選手の表のポジションごとに横 1 列に等間隔で置き、5 人以上の列は名前が重ならないよう前後に交互にずらす
export function boardHref(season: string, lines: { position: string; players: { id: string }[] }[]) {
  const lineY: Record<string, number> = { GK: 91, DF: 69, MF: 47, FW: 19 };
  const pieces = lines.flatMap(({ position, players }) =>
    players.map((p, i) => {
      const x = Math.round(((i + 0.5) / players.length) * 100);
      const shift = players.length < 5 ? 0 : i % 2 === 0 ? -8 : 8;
      return `${x}_${lineY[position] + shift}_${seasonSlug(season)}_${p.id}`;
    }),
  );
  return `/board/#f=free&s=${pieces.join('.')}`;
}

// 得点と交代の時間。追加時間は「90+3 分」のように出す
export const timeText = (t: { minute: number; added?: number }) => `${t.minute}${t.added === undefined ? '' : `+${t.added}`} 分`;

// 得点・交代・先発の表が指す試合。試合の表と昇格プレーオフの表で重ならない
export const matchKey = (m: { season: string; competition: string; round: string }) => `${m.season}/${m.competition}/${m.round}`;

// 表どうしのつながりを確かめてから返す。つながらない行があればビルドを止める
export async function loadAll() {
  const seasons = (await getCollection('seasons')).map((e) => e.data);
  const playoffs = (await getCollection('playoffs')).map((e) => e.data);
  const playoffGames = (await getCollection('playoffGames')).map((e) => e.data);
  const matches = (await getCollection('matches')).map((e) => e.data);
  const players = (await getCollection('players')).map((e) => e.data);
  const numbers = (await getCollection('numbers')).map((e) => e.data);
  const transfers = (await getCollection('transfers')).map((e) => e.data);
  const events = (await getCollection('events')).map((e) => e.data);
  // 得点と交代は時間の順にする。同じ分の中は CSV の行の順（出典に出ている順）
  const byTime = (a: Timed, b: Timed) => a.minute - b.minute || (a.added ?? 0) - (b.added ?? 0) || a.row - b.row;
  const matchGoals = (await getCollection('matchGoals')).map((e) => e.data).sort(byTime);
  const matchSubs = (await getCollection('matchSubs')).map((e) => e.data).sort(byTime);
  const clubNames = (await getCollection('clubNames')).map((e) => e.data);
  const managerSpells = (await getCollection('managerSpells')).map((e) => e.data);
  const lineups = (await getCollection('lineups')).map((e) => e.data).sort((a, b) => a.row - b.row);

  const seasonIds = new Set(seasons.map((s) => s.season));
  const playerIds = new Set(players.map((p) => p.id));
  // 全公式戦の試合。試合の表と、昇格プレーオフの表の試合（大会の名前はその年度の playoffs.csv の name、スタジアムは持たない）。
  // 得点と交代が指す試合で、年度のページの試合の表にもなる（ADR 0030）
  const playoffName = new Map(playoffs.map((p) => [p.season, p.name]));
  const games = [
    ...matches,
    ...playoffGames.map((g) => ({ ...g, competition: playoffName.get(g.season) ?? '', stadium: undefined })),
  ];
  const matchKeys = new Set(games.map(matchKey));
  // 得点か交代の行がある試合は、得点の行の数を試合のスコアと突き合わせる。延長の得点は数に入り、PK 戦の得点は入らない
  const recorded = new Set([...matchGoals, ...matchSubs].map(matchKey));
  const goalsByMatch = Map.groupBy(matchGoals, matchKey);
  const goalCount = (m: (typeof games)[number], side: '千葉' | '相手') =>
    (goalsByMatch.get(matchKey(m)) ?? []).filter((g) => g.side === side).length;
  const slugs = seasons.map((s) => seasonSlug(s.season));
  // 対応表の名前は、どちらも試合の相手の名前。まとめる先の名前を、さらに別の名前へまとめることはしない
  const opponents = new Set(games.map((g) => g.opponent));
  const renamed = new Set(clubNames.map((c) => c.name));
  // 監督の交代は、seasons.csv の監督が「→」でつながる年度にだけ書き、最初の行はその年度の最初の試合の日から始める
  const managersOf = (season: string) => seasons.find((s) => s.season === season)?.manager.split('→') ?? [];
  const gameDates = (season: string) => games.filter((g) => g.season === season).map((g) => g.date).sort();
  const changedSeasons = seasons.filter((s) => s.manager.includes('→')).map((s) => s.season);
  // 先発のある試合は 11 人そろい、選手はその年度の背番号の表にいる。交代で出た選手は先発か、それより前に入った選手で、
  // 入った選手は先発にいない（ADR 0053）
  const lineupsByMatch = Map.groupBy(lineups, matchKey);
  const starters = (m: (typeof games)[number]) => (lineupsByMatch.get(matchKey(m)) ?? []).map((l) => l.player_id);
  const lineupGames = games.filter((m) => starters(m).length > 0);
  const subsOf = (m: (typeof games)[number]) => matchSubs.filter((s) => matchKey(s) === matchKey(m));
  const badSub = (m: (typeof games)[number]) => {
    const onPitch = new Set(starters(m));
    for (const s of subsOf(m)) {
      if (!onPitch.has(s.out_id) || onPitch.has(s.in_id)) return `${s.minute} 分の ${s.out_id}→${s.in_id}`;
      onPitch.delete(s.out_id);
      onPitch.add(s.in_id);
    }
    return undefined;
  };
  const broken = [
    ...clubNames.filter((c) => !opponents.has(c.name)).map((c) => `club_names.csv：${c.name} が試合の相手に無い`),
    ...clubNames.filter((c) => !opponents.has(c.same_as)).map((c) => `club_names.csv：${c.same_as} が試合の相手に無い`),
    ...clubNames.filter((c) => renamed.has(c.same_as)).map((c) => `club_names.csv：まとめる先の ${c.same_as} が、前の名前の列にもある`),
    ...seasons.filter((_, i) => slugs.indexOf(slugs[i]) !== i).map((s) => `seasons.csv：年度 ${s.season} のページの URL（/seasons/${seasonSlug(s.season)}/）が重なる`),
    ...playoffs.filter((p) => !seasonIds.has(p.season)).map((p) => `playoffs.csv：年度 ${p.season} が seasons.csv に無い`),
    ...playoffGames.filter((g) => !playoffs.some((p) => p.season === g.season)).map((g) => `playoff_games.csv：年度 ${g.season} が playoffs.csv に無い`),
    ...matches.filter((m) => !seasonIds.has(m.season)).map((m) => `matches.csv：年度 ${m.season} が seasons.csv に無い`),
    ...numbers.filter((n) => !seasonIds.has(n.season)).map((n) => `numbers.csv：年度 ${n.season} が seasons.csv に無い`),
    ...numbers.filter((n) => !playerIds.has(n.player_id)).map((n) => `numbers.csv：選手 ${n.player_id} が players.csv に無い`),
    ...events.filter((e) => !seasonIds.has(e.season)).map((e) => `events.csv：年度 ${e.season} が seasons.csv に無い`),
    ...transfers.filter((t) => !playerIds.has(t.player_id)).map((t) => `transfers.csv：選手 ${t.player_id} が players.csv に無い`),
    ...matchGoals.filter((g) => !matchKeys.has(matchKey(g))).map((g) => `match_goals.csv：試合 ${matchKey(g)} が matches.csv にも playoff_games.csv にも無い`),
    ...matchGoals.filter((g) => g.player_id !== '' && !playerIds.has(g.player_id)).map((g) => `match_goals.csv：選手 ${g.player_id} が players.csv に無い`),
    ...matchSubs.filter((s) => !matchKeys.has(matchKey(s))).map((s) => `match_subs.csv：試合 ${matchKey(s)} が matches.csv にも playoff_games.csv にも無い`),
    ...matchSubs
      .flatMap((s) => [s.out_id, s.in_id])
      .filter((id) => !playerIds.has(id))
      .map((id) => `match_subs.csv：選手 ${id} が players.csv に無い`),
    ...managerSpells.filter((m) => !changedSeasons.includes(m.season)).map((m) => `manager_spells.csv：年度 ${m.season} は seasons.csv の監督が 1 人だけ（または年度が無い）`),
    ...changedSeasons.filter((s) => !managerSpells.some((m) => m.season === s)).map((s) => `manager_spells.csv：監督が代わった年度 ${s} の行が無い`),
    ...managerSpells.filter((m) => m.manager !== '' && !managersOf(m.season).includes(m.manager)).map((m) => `manager_spells.csv：${m.season} の ${m.manager} が seasons.csv のその年度の監督に無い`),
    ...managerSpells.filter((m) => !gameDates(m.season).includes(m.from)).map((m) => `manager_spells.csv：${m.season} の ${m.from} に試合が無い`),
    ...changedSeasons
      .filter((s) => managerSpells.some((m) => m.season === s))
      .filter((s) => managerSpells.filter((m) => m.season === s).map((m) => m.from).sort()[0] !== gameDates(s)[0])
      .map((s) => `manager_spells.csv：${s} の最初の行が、その年度の最初の試合の日（${gameDates(s)[0]}）から始まっていない`),
    ...lineups.filter((l) => !matchKeys.has(matchKey(l))).map((l) => `lineups.csv：試合 ${matchKey(l)} が matches.csv にも playoff_games.csv にも無い`),
    ...lineups
      .filter((l) => !numbers.some((n) => n.season === l.season && n.player_id === l.player_id))
      .map((l) => `lineups.csv：${matchKey(l)} の ${l.player_id} が numbers.csv のその年度に無い`),
    ...lineupGames.filter((m) => starters(m).length !== 11).map((m) => `lineups.csv：試合 ${matchKey(m)} の先発が ${starters(m).length} 人`),
    ...lineupGames.filter((m) => badSub(m)).map((m) => `lineups.csv：試合 ${matchKey(m)} の交代 ${badSub(m)} が先発と合わない`),
    ...games
      .filter((m) => recorded.has(matchKey(m)))
      .filter((m) => goalCount(m, '千葉') !== m.goals_for || goalCount(m, '相手') !== m.goals_against)
      .map((m) => `match_goals.csv：試合 ${matchKey(m)} の得点の行が ${goalCount(m, '千葉')}-${goalCount(m, '相手')} で、試合のスコアの ${m.goals_for}-${m.goals_against} と合わない`),
  ];
  if (broken.length > 0) throw new Error(`表のつながりが切れている：\n${broken.join('\n')}`);

  // 新しい年度が先
  seasons.sort((a, b) => b.start.localeCompare(a.start));
  const order = (season: string) => seasons.findIndex((s) => s.season === season);
  playoffs.sort((a, b) => order(a.season) - order(b.season));
  players.sort((a, b) => a.name_en.localeCompare(b.name_en));
  // 移籍は日付が空の行があるので、日付でなく CSV の行の順（古い順に書く）で並べる。日付のある行の順が逆になっていたら止める
  transfers.sort((a, b) => a.row - b.row);
  const dated = transfers.filter((t) => t.date !== undefined);
  const reversed = dated.findIndex((t, i) => i > 0 && t.date! < dated[i - 1].date!);
  if (reversed > 0) throw new Error(`transfers.csv：${dated[reversed].player_id} の ${dated[reversed].date} の行が、前の行より古い`);

  // 出場。先発と途中出場を、選手と試合の組ごとに 1 行にする（ADR 0058）
  const appearances = [
    ...lineups.map(({ season, competition, round, player_id }) => ({ season, competition, round, player_id, isStarter: true })),
    ...matchSubs.map(({ season, competition, round, in_id }) => ({ season, competition, round, player_id: in_id, isStarter: false })),
  ];

  // リーグ戦の節目。出場は 100 試合ごと、得点は 50 点ごとに、届いた試合を出す（ADR 0062）
  const gamesByKey = new Map(games.map((g) => [matchKey(g), g]));
  const milestonesOf = (kind: '出場' | '得点', step: number, rows: { season: string; competition: string; round: string; player_id: string }[]) => {
    const league = rows.filter((r) => r.competition === 'リーグ戦' && r.player_id !== '');
    return [...Map.groupBy(league, (r) => r.player_id)].flatMap(([player_id, own]) =>
      own
        .map((r) => gamesByKey.get(matchKey(r))!)
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((game, i) => ({ kind, player_id, count: i + 1, game }))
        .filter((m) => m.count % step === 0),
    );
  };
  const milestones = [...milestonesOf('出場', 100, appearances), ...milestonesOf('得点', 50, matchGoals)];

  return { seasons, playoffs, games, players, numbers, transfers, events, matchGoals, clubNames, managerSpells, lineups, matchSubs, appearances, milestones };
}
