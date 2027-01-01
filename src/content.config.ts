import { readFile } from 'node:fs/promises';
import { defineCollection } from 'astro:content';
import type { Loader } from 'astro/loaders';
import { z } from 'astro/zod';
import { parse } from 'csv-parse/sync';

// CSV の 1 行を 1 件にする。id は行の中身（得点の表は行の番号も）から作り、重なったらビルドを止める。
// Astro の file ローダーは parser の例外をログに出すだけでビルドを続けるので、自前で読む
function csv(fileName: string, idOf: (row: Record<string, string>, i: number) => string): Loader {
  return {
    name: 'csv',
    async load({ store, parseData }) {
      const rows: Record<string, string>[] = parse(await readFile(fileName, 'utf8'), {
        columns: true,
        skip_empty_lines: true,
        trim: true,
        bom: true,
      });
      store.clear();
      for (const [i, row] of rows.entries()) {
        const id = idOf(row, i);
        if (store.has(id)) throw new Error(`${fileName} の ${i + 2} 行目：${id} が重なっている`);
        // getCollection は CSV の順を保たないので、行の番号（ヘッダーの次を 0）を持たせる。使わない表の schema は捨てる
        store.set({ id, data: await parseData({ id, data: { ...row, row: String(i) } }) });
      }
    },
  };
}

const count = z.string().regex(/^\d+$/, '0 以上の整数で書く').transform(Number);
const optionalCount = z
  .string()
  .regex(/^\d*$/, '0 以上の整数で書くか、空にする')
  .transform((s) => (s === '' ? undefined : Number(s)));
// 春秋制の年は「2025」、秋春制は「2026-27」、特別な大会は「2026 百年構想リーグ」
const season = z.string().regex(/^\d{4}(-\d{2}| .+)?$/, '「2025」「2026-27」「2026 大会名」のどれかの形で書く');
const date = z.iso.date();
const source = z.url({ protocol: /^https$/ });
const note = z.string().optional().transform((s) => s || undefined);
// 試合の表の大会。年ごとの大会の名前（ナビスコ杯、ルヴァン杯など）は持たず、この 4 つのどれかにする
const matchCompetition = z.enum(['リーグ戦', 'リーグカップ', '天皇杯', '国際大会']);
// 昇格プレーオフの表の大会。昇格プレーオフのほか、1998 年の J1 参入決定戦も入れる（ADR 0030）
const playoffName = z.enum(['昇格プレーオフ', 'J1 参入決定戦']);

const seasons = defineCollection({
  loader: csv('data/seasons.csv', (r) => r.season),
  schema: z
    .object({
      season,
      start: z.string().regex(/^\d{4}-\d{2}$/, '始まった年月を YYYY-MM で書く'),
      kind: z.enum(['リーグ戦', '特別大会']),
      competition: z.string().min(1),
      rank: count,
      played: count,
      won: count,
      drawn: count,
      lost: count,
      goals_for: count,
      goals_against: count,
      // 公式の勝点が無い年（1993・1994 年。勝ち数で順位を決めていた）は空にする（ADR 0016）
      points: optionalCount,
      manager: z.string().min(1),
      next: z.enum(['昇格', '残留', '降格', '昇降格なし', '未確定']),
      note,
      source_url: source,
    })
    .refine((s) => s.kind !== 'リーグ戦' || s.played === s.won + s.drawn + s.lost, '試合数が勝・分・敗の和と合わない'),
});

const playoffs = defineCollection({
  loader: csv('data/playoffs.csv', (r) => r.season),
  schema: z.object({
    season,
    name: playoffName,
    // 出場の条件がリーグ戦の順位でない大会（1998 年の J1 参入決定戦）は空にする（ADR 0032）
    league_rank: optionalCount,
    result: z.enum(['昇格', '敗退', '残留']),
    format_note: z.string().min(1),
    source_url: source,
  }),
});

const playoffGames = defineCollection({
  loader: csv('data/playoff_games.csv', (r) => `${r.season}/${r.round}`),
  schema: z.object({
    season,
    round: z.string().min(1),
    date,
    opponent: z.string().min(1),
    venue: z.enum(['ホーム', 'アウェイ']),
    goals_for: count,
    goals_against: count,
    outcome: z.enum(['勝', '分', '敗']),
    note,
    source_url: source,
  }),
});

// 昇格プレーオフと入れ替え戦のほかの公式戦（ADR 0027・0028）。得点と失点は千葉から見た数
const matches = defineCollection({
  loader: csv('data/matches.csv', (r) => `${r.season}/${r.competition}/${r.round}`),
  schema: z.object({
    season,
    competition: matchCompetition,
    // 2 ステージ制や百年構想リーグの区切りも書く（例：1st ステージ 第 3 節）
    round: z.string().min(1),
    date,
    opponent: z.string().min(1),
    venue: z.enum(['ホーム', 'アウェイ']),
    // 正式名称。命名権の名前は試合の当時の名前
    stadium: z.string().min(1),
    // 延長の試合は延長を含めたスコア
    goals_for: count,
    goals_against: count,
    // PK 戦で決まった試合は「PK 勝」「PK 負」にし、スコアは PK 戦の前のまま、note に PK 戦のスコアを書く
    outcome: z.enum(['勝', '分', '敗', 'PK 勝', 'PK 負']),
    note,
    source_url: source,
  }),
});

// 試合ごとの得点と千葉の交代。年度のページの試合の表で出す（ADR 0055）。試合は season・competition・round で、
// matches.csv の行か、昇格プレーオフの表の試合（competition は playoffs.csv の name）を指す
const competition = z.enum([...matchCompetition.options, ...playoffName.options]);

// 1 行 1 得点。PK 戦の得点は入れない。相手の得点者は持たない。オウンゴールは得点の入ったほうの side に書き、選手は持たない
const matchGoals = defineCollection({
  loader: csv(
    'data/match_goals.csv',
    // 相手は選手を持たず同じ分に 2 点ありうるので、id に行の番号を足す。同じ行の書き損じは loadAll の得点の数の照合で止まる
    (r, i) => `${r.season}/${r.competition}/${r.round}/${r.minute}+${r.added}/${r.side}/${r.player_id}${r.own_goal}/${i}`,
  ),
  schema: z
    .object({
      season,
      competition,
      round: z.string().min(1),
      // 時間は minute と added の 2 列（交代の表も同じ）。前半のロスタイムの 45+2 分は minute=45、added=2。延長は 105、120 などをそのまま書く
      minute: count,
      added: optionalCount,
      side: z.enum(['千葉', '相手']),
      player_id: z.string(),
      own_goal: z.enum(['OG', '']).transform((s) => s === 'OG'),
      row: count,
    })
    .refine((g) => (g.side === '千葉' && !g.own_goal) === (g.player_id !== ''), {
      message: '千葉の得点（オウンゴールを除く）だけ player_id を書き、ほかは空にする',
    }),
});

// 1 行 1 交代。千葉の交代だけを持つ
const matchSubs = defineCollection({
  loader: csv('data/match_subs.csv', (r) => `${r.season}/${r.competition}/${r.round}/${r.out_id}`),
  schema: z.object({
    season,
    competition,
    round: z.string().min(1),
    minute: count,
    added: optionalCount,
    out_id: z.string().min(1),
    in_id: z.string().min(1),
    row: count,
  }),
});

// 1 行 1 人。千葉の先発の 11 人だけを持つ（控えは持たない）。試合の指し方は得点と交代の表と同じ（ADR 0053）
const lineups = defineCollection({
  loader: csv('data/lineups.csv', (r) => `${r.season}/${r.competition}/${r.round}/${r.player_id}`),
  schema: z.object({
    season,
    competition,
    round: z.string().min(1),
    player_id: z.string().min(1),
    row: count,
  }),
});

const players = defineCollection({
  loader: csv('data/players.csv', (r) => r.id),
  schema: z.object({
    id: z.string().regex(/^p\d{4}$/, 'p と 4 桁の数字で書く'),
    name: z.string().min(1),
    name_en: z.string().regex(/^[A-Za-z][A-Za-z .'-]*$/, 'ローマ字で書く'),
    position: z.enum(['GK', 'DF', 'MF', 'FW']),
    // ユース出身かどうかを決めていない間は空にする（ADR 0021）
    youth: z.enum(['0', '1', '']).transform((v) => (v === '' ? undefined : v === '1')),
    source_url: source,
  }),
});

// 1 行は「年度・選手・番号」。シーズンの途中で番号が変わったら 2 行にして、変わった日を note に書く。
// シーズンの途中の加入と移籍、2 種登録と特別指定も note に書く
const numbers = defineCollection({
  loader: csv('data/numbers.csv', (r) => `${r.season}/${r.player_id}/${r.number}`),
  schema: z.object({
    season,
    player_id: z.string().min(1),
    // 背番号が試合ごとで固定でない 1996 年以前は空（ADR 0042）
    number: optionalCount,
    note,
    source_url: source,
  }),
});

// 期限付きの加入と移籍、その満了による復帰と帰還も 1 行ずつ書く。club は加入元または行き先。
// 行は古い順に書く。日付の出典が無い行は日付を空にし、前後の行のあいだの位置に置く（ADR 0024）
const transfers = defineCollection({
  // 日付が空の行は、同じ選手・同じ向きで 2 行になることがあるので、日付の代わりに note で見分ける
  loader: csv('data/transfers.csv', (r) => `${r.player_id}/${r.date || r.note}/${r.direction}`),
  schema: z.object({
    date: z.union([z.literal(''), date]).transform((s) => s || undefined),
    player_id: z.string().min(1),
    direction: z.enum(['加入', '退団']),
    // 行き先が発表に無い退団（契約満了、引退）は空にする
    club: z.string().transform((s) => s || undefined),
    row: count,
    // 出典に完全か期限付きかが書かれていない加入は空にする（ADR 0021）
    contract: z.enum(['完全', '期限付き', '期限付き満了', '2 種登録', '特別指定', '']).transform((s) => s || undefined),
    note,
    source_url: source,
  }),
});

// シーズンの途中で監督が代わった年度の、監督ごとの指揮の始まり（ADR 0052）。from はその監督が指揮した最初の試合の日。
// 年度の最初の試合の日から書き、次の行の from の前の日までをその監督の試合にする。
// 公式記録で指揮した人を確かめられない試合は、manager を空にした行で区切る
const managerSpells = defineCollection({
  loader: csv('data/manager_spells.csv', (r) => `${r.season}/${r.from}`),
  schema: z.object({
    season,
    from: date,
    manager: z.string(),
    note,
    source_url: source,
  }),
});

// 年表のうち、ほかの CSV から作れない出来事（ホームスタジアムの開場など）。年表の残りは CSV から作る（ADR 0045）
const events = defineCollection({
  loader: csv('data/events.csv', (r) => `${r.season}/${r.event}`),
  schema: z.object({
    season,
    // 出典に日まで無い出来事は「YYYY」か「YYYY-MM」で書く
    date: z.string().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/, '「YYYY」「YYYY-MM」「YYYY-MM-DD」のどれかの形で書く'),
    event: z.string().min(1),
    source_url: source,
  }),
});

// 名前が変わったクラブの、前の名前と、まとめる先の名前。どちらも試合の表の相手の名前で書く（ADR 0048）
const clubNames = defineCollection({
  loader: csv('data/club_names.csv', (r) => r.name),
  schema: z.object({
    name: z.string().min(1),
    same_as: z.string().min(1),
    source_url: source,
  }),
});

export const collections = { seasons, playoffs, playoffGames, matches, matchGoals, matchSubs, lineups, players, numbers, transfers, events, clubNames, managerSpells };
