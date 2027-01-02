// ページの表示と、選手一覧の絞り込み（src/pages/players.astro の script）、年度のページのタブ
// （src/pages/seasons/[season].astro の script）、フォーメーションボード（src/pages/board.astro の script）、対戦相手の試合の一覧の開閉（src/pages/opponents.astro の script）をブラウザで確かめる。
// 選手・年度・ポジションの値は data/ の CSV で変わるので、決め打ちにせず画面に出ているものから読む。

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';
import { parse } from 'csv-parse/sync';
import type { Locator, Page } from '@playwright/test';

const DIST_DIR = path.join(import.meta.dirname, '..', 'dist');

// ビルドが書き出したページのパス（404.html は除く。存在しないパスのテストで開く）
const PAGE_PATHS = readdirSync(DIST_DIR, { recursive: true, encoding: 'utf8' })
  .filter((file) => path.basename(file) === 'index.html')
  .map((file) => `/${path.dirname(file).split(path.sep).join('/')}/`.replace('/./', '/'))
  .sort();

// 選手ごとのページ。どれも同じ作りで数が多いので、表示のテストでは先頭と最後だけ開く（ADR 0051）
const PLAYER_PATHS = PAGE_PATHS.filter((p) => /^\/players\/p\d{4}\/$/.test(p));
const PATHS_TO_OPEN = PAGE_PATHS.filter((p) => !PLAYER_PATHS.includes(p) || p === PLAYER_PATHS[0] || p === PLAYER_PATHS.at(-1));

// 試合の表に試合の行がある年度のページ
const SEASON_WITH_MATCHES = PAGE_PATHS.find((p) => p.startsWith('/seasons/') && p !== '/seasons/');

// 戦績と選手のタブがある年度のページ。選手のデータがある年度だけにタブが出るので、書き出した HTML から探す
const SEASON_WITH_TABS = PAGE_PATHS.find(
  (pagePath) =>
    pagePath.startsWith('/seasons/') &&
    readFileSync(path.join(DIST_DIR, pagePath, 'index.html'), 'utf8').includes('id="tab-players"'),
);

// 外の配信（Google Fonts）へ実際に通信しない。テストの結果を外の状態に左右させないため
test.beforeEach(async ({ page, baseURL }) => {
  await page.route(
    (url) => url.origin !== new URL(baseURL ?? '').origin,
    (route) => route.fulfill({ status: 200, body: '' }),
  );
});

test.describe('ページの表示', () => {
  for (const pagePath of PATHS_TO_OPEN) {
    test(`${pagePath} を開くと、200 の応答で見出しとメニューが出て、スクリプトのエラーが出ない`, async ({ page }) => {
      const errors: Error[] = [];
      page.on('pageerror', (error) => errors.push(error));

      const response = await page.goto(pagePath);

      expect(response?.status()).toBe(200);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByRole('navigation', { name: 'メニュー' })).toBeVisible();
      expect(errors).toEqual([]);
    });
  }

  test('無いパスを開くと、404 の応答で「ページが見つかりません」の画面が出る', async ({ page }) => {
    const response = await page.goto('/no-such-page/');

    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('ページが見つかりません');
  });
});

test.describe('選手一覧の絞り込み', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/players/');
  });

  function playerRows(page: Page): Locator {
    return page.locator('tbody tr');
  }

  test('初めは在籍した年度に最新の年度が選ばれ、その年度に在籍した選手だけが出る', async ({ page }) => {
    const seasonSelect = page.getByLabel('在籍した年度');
    // 先頭の「すべて」の次が、最新の年度
    const latest = (await seasonSelect.locator('option').nth(1).textContent()) ?? '';

    await expect(seasonSelect).toHaveValue(latest);
    const visible = playerRows(page).filter({ visible: true });
    await expect(visible.first()).toBeVisible();
    for (const row of await visible.all()) {
      await expect(row.locator('td').nth(1)).toContainText(latest);
    }
  });

  test('ローマ字の名前を小文字で入れると、その名前の選手だけが残る', async ({ page }) => {
    // 出ている表の 1 行目のローマ字（名前の下の小さい字）を、大文字小文字を変えて入れる
    const romaji = (await playerRows(page).filter({ visible: true }).first().locator('th .small').textContent()) ?? '';
    await page.getByLabel('名前で探す').fill(romaji.toLowerCase());

    const visible = playerRows(page).filter({ visible: true });
    await expect(visible.first()).toBeVisible();
    for (const row of await visible.all()) {
      await expect(row.locator('th .small')).toContainText(romaji);
    }
  });

  test('在籍した年度を選ぶと、その年度に在籍した選手だけが残る', async ({ page }) => {
    const seasonSelect = page.getByLabel('在籍した年度');
    // 初めに選ばれている最新の年度の、次の年度
    const season = (await seasonSelect.locator('option').nth(2).textContent()) ?? '';
    await seasonSelect.selectOption(season);

    const visible = playerRows(page).filter({ visible: true });
    await expect(visible.first()).toBeVisible();
    for (const row of await visible.all()) {
      await expect(row.locator('td').nth(1)).toContainText(season);
    }
  });

  test('ポジションを押すと、そのボタンだけが押された状態になり、そのポジションの選手だけが残る', async ({ page }) => {
    const buttons = page.getByRole('group', { name: 'ポジション' }).getByRole('button');
    // 先頭の「すべて」の次の、実際のポジション
    const button = buttons.nth(1);
    const position = (await button.textContent())?.trim() ?? '';
    await button.click();

    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(buttons.first()).toHaveAttribute('aria-pressed', 'false');
    const visible = playerRows(page).filter({ visible: true });
    await expect(visible.first()).toBeVisible();
    for (const row of await visible.all()) {
      await expect(row.locator('td').first()).toHaveText(position);
    }
  });

  test('どの選手にも当たらない名前を入れると、表の行がすべて消え、「条件に合う選手はいません」が出る', async ({ page }) => {
    await page.getByLabel('名前で探す').fill('該当しない名前');

    await expect(playerRows(page).filter({ visible: true })).toHaveCount(0);
    await expect(page.getByText('条件に合う選手はいません。')).toBeVisible();
  });
});

test.describe('選手ごとのページ', () => {
  test('選手一覧で公式戦の得点がいちばん多い選手の名前を押すと、その選手のページが開き、通算の出場と得点が一覧と同じ', async ({ page }) => {
    await page.goto('/players/');
    await page.getByLabel('在籍した年度').selectOption('');
    const headers = (await page.locator('thead th').allTextContents()).map((s) => s.trim());
    const all = headers.indexOf('公式戦得点');
    const listed = ['リーグ戦出場', '公式戦出場', 'リーグ戦得点', '公式戦得点'].map((name) => headers.indexOf(name));
    // 行の 1 列目は th なので、td の番号は見出しの番号より 1 つ小さい
    const rows = await page.locator('tbody tr').evaluateAll((trs) =>
      trs.map((tr) => ({
        href: tr.querySelector('th a')?.getAttribute('href') ?? '',
        name: tr.querySelector('th a')?.textContent?.trim() ?? '',
        cells: [...tr.children].map((c) => c.textContent?.trim() ?? ''),
      })),
    );
    const top = rows.reduce((a, b) => (Number(b.cells[all]) > Number(a.cells[all]) ? b : a));

    await page.locator(`tbody th a[href="${top.href}"]`).click();

    await expect(page.getByRole('heading', { level: 1 })).toHaveText(top.name);
    const [, leagueApps, allApps, , leagueGoals, allGoals] = (await page.locator('tfoot td').allTextContents()).map(Number);
    expect([leagueApps, allApps, leagueGoals, allGoals]).toEqual(listed.map((i) => Number(top.cells[i])));
  });
});

test('選手のページの年度を開くと、出場の数と同じ数の試合が出て、日付を押すとその試合の明細が開く', async ({ page }) => {
  await page.goto('/records/');
  await page.getByRole('region', { name: '公式戦の通算出場' }).locator('tbody a').first().click();
  const season = page.getByRole('region', { name: '出場した試合' }).locator('details').first();
  await expect(season.locator('table')).toBeHidden();

  await season.locator('summary').click();

  const apps = /出場 (\d+)/.exec((await season.locator('summary').textContent()) ?? '')![1];
  await expect(season.locator('tbody tr').filter({ visible: true })).toHaveCount(Number(apps));
  const link = season.locator('tbody a').first();
  const date = await link.textContent();
  await link.click();
  await expect(page).toHaveURL(new RegExp(`/seasons/[^/]+/#${date}$`));
});

test('記録の 100 試合出場は、選手一覧でリーグ戦の出場が 100 以上の選手が 1 度ずつ出て、選手のページにも同じ日付で出る', async ({ page }) => {
  await page.goto('/players/');
  const headers = (await page.locator('thead th').allTextContents()).map((s) => s.trim());
  const column = headers.indexOf('リーグ戦出場');
  const reached = await page.locator('tbody tr').evaluateAll(
    (trs, i) => trs.filter((tr) => Number(tr.children[i].textContent) >= 100).map((tr) => tr.querySelector('th a')!.getAttribute('href')),
    column,
  );

  await page.goto('/records/');
  const rows = page.getByRole('region', { name: '100 試合ごとの出場' }).locator('tbody tr').filter({ has: page.getByRole('cell', { name: '100 試合出場', exact: true }) });
  // この絞り込みを同じページで 2 回続けると、Playwright の Firefox が落ちる。1 回で日付と選手を読む
  const listed = await rows.evaluateAll((trs) =>
    trs.map((tr) => ({ date: tr.querySelector('th a')!.textContent!, href: tr.querySelector('a[href^="/players/"]')!.getAttribute('href')! })),
  );
  expect(listed.map((r) => r.href).toSorted()).toEqual(reached.toSorted());

  await page.goto(listed[0].href);
  await expect(page.locator('.highlights li', { hasText: 'リーグ戦 100 試合出場' }).getByRole('link')).toHaveText(listed[0].date);
});

test('記録の通算出場の 1 位は、選手一覧で公式戦の出場がいちばん多い選手と同じ', async ({ page }) => {
  await page.goto('/players/');
  const headers = (await page.locator('thead th').allTextContents()).map((s) => s.trim());
  const column = headers.indexOf('公式戦出場');
  const listed = await page.locator('tbody tr').evaluateAll(
    (trs, i) => trs.map((tr) => Number(tr.children[i].textContent)),
    column,
  );

  await page.goto('/records/');

  const first = page.getByRole('region', { name: '公式戦の通算出場' }).locator('tbody tr').first();
  await expect(first.locator('td').last()).toHaveText(String(Math.max(...listed)));
});

test.describe('選手一覧と背番号変遷（JavaScript が動かないとき）', () => {
  test.use({ javaScriptEnabled: false });

  test('選手一覧は「すべて」が選ばれたまま、全員が出る', async ({ page }) => {
    await page.goto('/players/');

    await expect(page.getByLabel('在籍した年度')).toHaveValue('');
    await expect(page.locator('tbody tr').filter({ visible: false })).toHaveCount(0);
  });

  // 2013〜2014 年だけ在籍した選手。天皇杯の 1993〜2004 年や今季の試合が入っても数が変わらない
  test('通算得点は、リーグ戦と、カップ戦を含む公式戦に分けて出る', async ({ page }) => {
    await page.goto('/players/');

    const cells = page.locator('tbody tr', { hasText: 'KEMPES' }).locator('td');
    await expect(cells.nth(5)).toHaveText('35');
    await expect(cells.nth(6)).toHaveText('38');
  });
});

test.describe('背番号変遷', () => {
  test('前の年度から続けて背負っている番号にも「継続」が出ない', async ({ page }) => {
    await page.goto('/numbers/');

    await expect(page.locator('tbody td')).not.toHaveCount(0);
    await expect(page.getByText('継続', { exact: true })).toHaveCount(0);
  });
});

test.describe('年度のページの出場の数', () => {
  // 先発の表がある年度のページ（ADR 0053）。lineups.csv の年度の列から選ぶ
  const lineupSeasons = [...new Set(readFileSync('data/lineups.csv', 'utf8').trim().split(/\r?\n/).slice(1).map((l) => l.split(',')[0]))];

  test('先発の数を足すと、試合の数の 11 倍になり、出場は先発と途中出場の和になる', async ({ page }) => {
    expect(lineupSeasons.length).toBeGreaterThan(0);
    await page.goto(`/seasons/${lineupSeasons[0]}/#players`);
    const note = await page.locator('#squad + p').textContent();
    const gameCount = Number(note?.match(/公式戦 (\d+) 試合/)?.[1]);
    const headers = (await page.locator('#squad ~ .table-wrap thead th').allTextContents()).map((s) => s.trim());
    const rows = await page.locator('#squad ~ .table-wrap tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.children].map((c) => c.textContent?.trim() ?? '')));
    const col = (name: string) => rows.map((r) => Number(r[headers.indexOf(name)]));

    expect(col('先発').reduce((a, b) => a + b, 0)).toBe(gameCount * 11);
    expect(col('出場')).toEqual(col('先発').map((s, i) => s + col('途中出場')[i]));
  });

  test('最多得点の選手の名前を押すと選手のページが開き、その年度の出場と得点が年度のページの表と同じ', async ({ page }) => {
    const slug = lineupSeasons[0];
    await page.goto(`/seasons/${slug}/#players`);
    const leader = page.locator('.leaders li', { hasText: '最多得点' });
    const name = (await leader.getByRole('link').first().textContent()) ?? '';
    const headers = (await page.locator('#squad ~ .table-wrap thead th').allTextContents()).map((s) => s.trim());
    const cells = await page.locator('#squad ~ .table-wrap tbody tr', { hasText: name }).locator('th, td').allTextContents();
    const listed = ['出場', '先発', '得点'].map((h) => Number(cells[headers.indexOf(h)]));
    await expect(leader).toContainText(`${listed[2]} 点`);

    await leader.getByRole('link').first().click();

    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
    const row = page.getByRole('region', { name: '年度ごとの記録' }).locator('tbody tr').filter({ has: page.locator(`a[href="/seasons/${slug}/"]`) });
    const [, , allApps, starts, , allGoals] = (await row.locator('td').allTextContents()).map(Number);
    expect([allApps, starts, allGoals]).toEqual(listed);
  });
});

test.describe('年度のページのタブ', () => {
  test.beforeEach(() => {
    expect(SEASON_WITH_TABS, 'タブのある年度のページが無い').toBeDefined();
  });

  test('初めは戦績のタブが選ばれ、選手のタブを押すと選手のパネルに変わり、URL の末尾が #players になる。戻ると戦績に戻る', async ({ page }) => {
    await page.goto(SEASON_WITH_TABS!);
    const recordTab = page.getByRole('tab', { name: '戦績' });
    const playersTab = page.getByRole('tab', { name: '選手' });

    await expect(recordTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel', { name: '戦績' })).toBeVisible();
    await expect(page.locator('#players-panel')).toBeHidden();

    await playersTab.click();
    await expect(playersTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel', { name: '選手' })).toBeVisible();
    await expect(page.locator('#record-panel')).toBeHidden();
    expect(new URL(page.url()).hash).toBe('#players');

    await page.goBack();
    await expect(recordTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel', { name: '戦績' })).toBeVisible();
    expect(new URL(page.url()).hash).toBe('');
  });

  test('#players を付けて開くと、選手のタブが選ばれて選手のパネルが出て、ページは先頭のまま', async ({ page }) => {
    await page.goto(`${SEASON_WITH_TABS}#players`);

    await expect(page.getByRole('tab', { name: '選手' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel', { name: '選手' })).toBeVisible();
    await expect(page.locator('#record-panel')).toBeHidden();
    // ブラウザが #players の位置へスクロールして、タブが画面の上に隠れていないこと
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  test('タブで右の矢印を押すと次のタブへ移って選ばれ、Home で先頭のタブに戻る', async ({ page }) => {
    await page.goto(SEASON_WITH_TABS!);
    const recordTab = page.getByRole('tab', { name: '戦績' });
    const playersTab = page.getByRole('tab', { name: '選手' });

    await recordTab.focus();
    await page.keyboard.press('ArrowRight');
    await expect(playersTab).toBeFocused();
    await expect(playersTab).toHaveAttribute('aria-selected', 'true');

    await page.keyboard.press('Home');
    await expect(recordTab).toBeFocused();
    await expect(recordTab).toHaveAttribute('aria-selected', 'true');
  });

  test.describe('JavaScript が動かないとき', () => {
    test.use({ javaScriptEnabled: false });

    test('タブが出ず、戦績と選手の両方の中身が出る', async ({ page }) => {
      await page.goto(SEASON_WITH_TABS!);

      await expect(page.getByRole('tab')).toHaveCount(0);
      await expect(page.locator('#record-panel')).toBeVisible();
      await expect(page.locator('#players-panel')).toBeVisible();
    });
  });
});

test.describe('年度のページの試合の表', () => {
  test('試合のある年度は、試合の表が日付の古い順に並び、どの行にも勝敗の文字が出る', async ({ page }) => {
    expect(SEASON_WITH_MATCHES, '試合のある年度のページが無い').toBeDefined();
    await page.goto(SEASON_WITH_MATCHES!);
    const table = page.getByRole('region', { name: '試合' }).getByRole('table');

    const dates = await table.locator('tr.game th').allTextContents();
    expect(dates.length).toBeGreaterThan(0);
    expect(dates).toEqual([...dates].sort());
    for (const outcome of await table.locator('tr.game td:nth-of-type(7) span').allTextContents()) {
      expect(['勝', '分', '敗', 'PK 勝', 'PK 負']).toContain(outcome);
    }
  });

  test('得点の記録がある試合の相手の名前を押すと、最後の得点の後のスコアが試合のスコアと同じ経過が出て、もう一度押すと畳まれる', async ({ page }) => {
    await page.goto(SEASON_WITH_MATCHES!);
    const panel = page.locator('tr.detail').filter({ has: page.locator('li.goal') }).first();
    const row = page.locator('tr.game').filter({ has: page.locator(`[aria-controls="${await panel.getAttribute('id')}"]`) });
    const score = (await row.locator('td.b').textContent())!.trim();

    await expect(panel).toBeHidden();
    await row.getByRole('button').click();
    await expect(panel).toBeVisible();
    await expect(panel.locator('li.goal').last()).toContainText(score);
    await row.getByRole('button').click();
    await expect(panel).toBeHidden();
  });

  test('試合を開いたときの URL を開き直すと、その試合だけが開き、行が画面の中に入る', async ({ page }) => {
    await page.goto(SEASON_WITH_MATCHES!);
    const lastRow = page.locator('tr.game').last();
    const date = (await lastRow.locator('th').textContent())!.trim();
    await lastRow.getByRole('button').click();
    await expect(page).toHaveURL(new RegExp(`#${date}$`));

    await page.goto('about:blank');
    await page.goto(`${SEASON_WITH_MATCHES}#${date}`);
    await expect(page.locator('tr.detail').filter({ visible: true })).toHaveCount(1);
    await expect(page.locator(`#detail-${date}`)).toBeVisible();
    await expect(lastRow).toBeInViewport();
  });

  test.describe('JavaScript が動かないとき', () => {
    test.use({ javaScriptEnabled: false });

    test('相手の名前のボタンが出ず、どの試合の得点と交代も出たまま', async ({ page }) => {
      await page.goto(SEASON_WITH_MATCHES!);

      await expect(page.locator('tr.game .toggle').filter({ visible: true })).toHaveCount(0);
      await expect(page.locator('tr.detail').filter({ visible: false })).toHaveCount(0);
    });
  });
});

test.describe('監督・会場', () => {
  // CSV のヘッダーを除いた行の数
  const rowCount = (file: string) => readFileSync(path.join('data', file), 'utf8').trim().split(/\r?\n/).length - 1;
  const officialPlayed = (page: Page, sectionId: string) =>
    page.locator(`#${sectionId} ~ .table-wrap tbody tr`).evaluateAll((trs) => trs.map((tr) => Number(tr.querySelector('td.b')?.textContent)));

  test('監督別の公式戦の試合数の合計に、指揮した人を確かめられていない試合を足すと、全公式戦の試合数になる', async ({ page }) => {
    await page.goto('/managers/');
    const played = await officialPlayed(page, 'managers');
    const note = await page.locator('#managers ~ p').textContent();
    const unknown = Number(note?.match(/の (\d+) 試合は/)?.[1] ?? 0);
    expect(played.reduce((a, b) => a + b, 0) + unknown).toBe(rowCount('matches.csv') + rowCount('playoff_games.csv'));
  });

  test('会場別の公式戦の試合数の合計が、会場を記録している試合の数と同じ', async ({ page }) => {
    await page.goto('/managers/');
    const played = await officialPlayed(page, 'venues');
    expect(played.reduce((a, b) => a + b, 0)).toBe(rowCount('matches.csv'));
  });
});

test.describe('フォーメーションボード', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/board/');
  });

  const pieces = (page: Page) => page.locator('#pitch .piece');
  const hashParam = (page: Page, key: string) => new URLSearchParams(new URL(page.url()).hash.slice(1)).get(key);

  // コマを選び、いま選んでいる年度の一覧の n 番目の選手を置く。置いた選手の名前を返す
  async function place(page: Page, piece: number, candidate: number) {
    await pieces(page).nth(piece).click();
    const button = page.getByRole('list', { name: '選手' }).getByRole('button').nth(candidate);
    // ボタンの字は「背番号 名前 ポジション」
    const name = ((await button.textContent()) ?? '').trim().split(/\s+/).slice(1, -1).join(' ');
    await button.click();
    return name;
  }

  test('初めは 11 個の空のコマが並び、型を選ぶと URL に型が入ってコマの位置が変わる', async ({ page }) => {
    await expect(pieces(page)).toHaveCount(11);
    await expect(pieces(page).locator('.mark.empty')).toHaveCount(11);
    const before = await pieces(page).nth(10).getAttribute('style');

    await page.getByLabel('型').selectOption('4-3-3');

    expect(hashParam(page, 'f')).toBe('4-3-3');
    expect(await pieces(page).nth(10).getAttribute('style')).not.toBe(before);
  });

  test('コマを選んで選手を押すとコマに名前が出て、開き直しても同じ配置が出る', async ({ page }) => {
    const name = await place(page, 0, 0);

    await expect(pieces(page).nth(0)).toContainText(name);
    await page.reload();
    await expect(pieces(page).nth(0)).toContainText(name);
  });

  test('年度を替えて選手を足すと、違う年度の選手を混ぜて置ける', async ({ page }) => {
    const first = await place(page, 0, 0);
    const seasonSelect = page.getByLabel('年度');
    // 同じ選手は 1 つのコマにしか置けないので、最新の年度と選手が重ならない、いちばん古い年度を使う
    const other = (await seasonSelect.locator('option').last().getAttribute('value')) ?? '';
    await seasonSelect.selectOption(other);
    const second = await place(page, 1, 0);

    await expect(pieces(page).nth(0)).toContainText(first);
    await expect(pieces(page).nth(1)).toContainText(second);
    expect(hashParam(page, 's')).toContain(`_${other}_`);
  });

  test('コマをマウスでドラッグすると、URL のそのコマの位置が変わる', async ({ page }) => {
    await page.getByLabel('型').selectOption('4-4-2');
    const before = hashParam(page, 's')?.split('.')[5];
    const box = (await pieces(page).nth(5).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + 80, { steps: 5 });
    await page.mouse.up();

    expect(hashParam(page, 's')?.split('.')[5]).not.toBe(before);
  });

  test('指の操作（pointerType が touch）でドラッグしても、URL のそのコマの位置が変わる', async ({ page }) => {
    await page.getByLabel('型').selectOption('4-4-2');
    const before = hashParam(page, 's')?.split('.')[5];
    const box = (await pieces(page).nth(5).boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + 20;
    await pieces(page).nth(5).dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, bubbles: true, clientX: x, clientY: y });
    await page.evaluate(
      ([cx, cy]) => {
        const init = { pointerType: 'touch', isPrimary: true, bubbles: true, clientX: cx, clientY: cy };
        window.dispatchEvent(new PointerEvent('pointermove', init));
        window.dispatchEvent(new PointerEvent('pointerup', init));
      },
      [x + 60, y + 80],
    );

    expect(hashParam(page, 's')?.split('.')[5]).not.toBe(before);
  });

  test('URL に選手の表に無い選手や壊れた値を入れて開くと、そのコマは空になり、エラーが出ない', async ({ page }) => {
    const errors: Error[] = [];
    page.on('pageerror', (error) => errors.push(error));
    await page.goto('/board/#f=no-such&s=50_90_2026-27_p9999.abc_<b>x</b>');
    await page.reload();

    await expect(pieces(page)).toHaveCount(11);
    await expect(pieces(page).locator('.mark.empty')).toHaveCount(11);
    await expect(page.getByLabel('型')).toHaveValue('4-4-2');
    expect(errors).toEqual([]);
  });

  test('ほかのコマに置いてある選手を選ぶと、前のコマは空になる', async ({ page }) => {
    const name = await place(page, 0, 0);
    await place(page, 1, 0);

    await expect(pieces(page).nth(1)).toContainText(name);
    await expect(pieces(page).nth(0).locator('.mark.empty')).toHaveCount(1);
  });

  test('試合の明細の「先発をボードで開く」を押すと、型は「自由」で、その試合の先発の 11 人がコマに並ぶ', async ({ page }) => {
    await page.goto('/seasons/2025/');
    await page.locator('tr.game .toggle').first().click();
    const starters = page.locator('tr.detail').first().locator('dd').first();
    const names = await starters.locator('li a').allTextContents();

    await starters.getByRole('link', { name: '先発をボードで開く' }).click();

    await expect(page.getByLabel('型')).toHaveValue('free');
    await expect(pieces(page).locator('.mark.empty')).toHaveCount(0);
    expect(names).toHaveLength(11);
    expect(await pieces(page).locator('.name').allTextContents()).toEqual(names);
  });

  test('型で「自由」を選んでも、コマの位置は変わらない', async ({ page }) => {
    await page.getByLabel('型').selectOption('4-3-3');
    const before = hashParam(page, 's');

    await page.getByLabel('型').selectOption('自由');

    expect(hashParam(page, 'f')).toBe('free');
    expect(hashParam(page, 's')).toBe(before);
  });

  test('画像を保存すると、PNG のファイルが落ちてくる', async ({ page }) => {
    await place(page, 0, 0);
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: '画像を保存' }).click();
    const download = await downloadPromise;

    expect(download.suggestedFilename()).toBe('formation-4-4-2.png');
    const file = readFileSync((await download.path())!);
    // PNG のファイルの先頭の 8 バイト
    expect([...file.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  });
});

test.describe('対戦相手', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/opponents/');
  });

  // 相手の行（試合の一覧の行は除く）
  const clubRows = (page: Page) => page.locator('tbody tr.club');

  test('初めは試合の一覧が畳まれていて、相手の名前を押すと公式戦の試合数と同じ数の試合が出て、もう一度押すと畳まれる', async ({ page }) => {
    const row = clubRows(page).first();
    const button = row.getByRole('button');
    const played = Number(await row.locator('td').first().textContent());
    const panel = page.locator(`#${await button.getAttribute('aria-controls')}`);

    await expect(panel).toBeHidden();
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(panel.locator('tbody tr')).toHaveCount(played);
    await button.click();
    await expect(panel).toBeHidden();
  });

  test('どの相手も、公式戦とリーグ戦のそれぞれで、勝・分・敗の和が試合数と合う', async ({ page }) => {
    for (const row of await clubRows(page).all()) {
      const cells = (await row.locator('> td').allTextContents()).map((s) => parseInt(s, 10) || 0);
      for (const start of [0, 6]) {
        expect(cells[start + 1] + cells[start + 2] + cells[start + 3]).toBe(cells[start]);
      }
    }
  });

  test('club_names.csv の前の名前は、相手の行の名前としては出ず、まとめる先の行に添えられる', async ({ page }) => {
    const pairs = readFileSync(path.join(import.meta.dirname, '..', 'data', 'club_names.csv'), 'utf8')
      .trim()
      .split(/\r?\n/)
      .slice(1)
      .map((line) => line.split(','));
    const names = await clubRows(page).getByRole('button').allTextContents();

    for (const [name, sameAs] of pairs) {
      expect(names.map((n) => n.trim())).not.toContain(name);
      await expect(clubRows(page).filter({ has: page.getByRole('button', { name: sameAs, exact: true }) }).locator('th .small')).toContainText(name);
    }
  });

  test('横浜フリューゲルスは、横浜F・マリノスとは別の相手として出る（ADR 0048）', async ({ page }) => {
    const names = (await clubRows(page).getByRole('button').allTextContents()).map((n) => n.trim());

    expect(names).toContain('横浜フリューゲルス');
    expect(names).toContain('横浜F・マリノス');
  });

  test.describe('JavaScript が動かないとき', () => {
    test.use({ javaScriptEnabled: false });

    test('相手の名前のボタンが出ず、どの相手の試合の一覧も出たまま', async ({ page }) => {
      await page.goto('/opponents/');

      await expect(page.locator('.toggle').filter({ visible: true })).toHaveCount(0);
      await expect(page.locator('tr.games').filter({ visible: false })).toHaveCount(0);
    });
  });
});

test.describe('記録', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/records/');
  });

  // スコアの「3–1」を [3, 1] にする
  const score = (text: string) => text.split('–').map(Number);

  for (const [title, id, outcome, margin] of [
    ['得点差の大きい勝ち', 'big-wins', '勝', ([f, a]: number[]) => f - a],
    ['得点差の大きい負け', 'big-losses', '敗', ([f, a]: number[]) => a - f],
  ] as const) {
    test(`${title}は 10 試合で、どれも「${outcome}」、得点差は大きい順に並ぶ`, async ({ page }) => {
      // region を名前で探して中の行をたどると、firefox でページが落ちることがあったので、見出しの id からたどる
      const rows = page.locator(`#${id} + .table-wrap tbody tr`);

      await expect(rows).toHaveCount(10);
      // 行の列は、日付・年度・大会・節・相手・ホーム／アウェイ・スコア・勝敗
      const cells = await rows.evaluateAll((trs) => trs.map((tr) => [...tr.children].map((c) => c.textContent?.trim() ?? '')));
      const margins = cells.map((c) => margin(score(c[6])));
      expect(margins).toEqual([...margins].sort((a, b) => b - a));
      expect(cells.map((c) => c[7])).toEqual(Array(10).fill(outcome));
    });
  }

  test('試合の日付を押すと、年度のページでその試合の明細が開く', async ({ page }) => {
    const link = page.locator('#big-wins + .table-wrap tbody th a').first();
    const date = (await link.textContent())!.trim();
    await link.click();

    await expect(page).toHaveURL(new RegExp(`/seasons/.+/#${date}$`));
    await expect(page.locator(`#detail-${date}`)).toBeVisible();
  });

  test('公式戦の通算得点の 1 位は、選手一覧の公式戦得点の最大と同じ数', async ({ page }) => {
    const top = Number(await page.locator('#scorers + .table-wrap tbody tr').first().locator('td.b').textContent());
    await page.goto('/players/');
    const headers = (await page.locator('thead th').allTextContents()).map((s) => s.trim());
    const column = headers.indexOf('公式戦得点');
    const goals = await page.locator('tbody tr').evaluateAll((trs, i) => trs.map((tr) => Number(tr.children[i].textContent)), column);

    expect(top).toBe(Math.max(...goals));
  });

  test('時間帯ごとの得点と失点の合計が、match_goals.csv の行の数と同じ', async ({ page }) => {
    const cells = await page.locator('#bands ~ .table-wrap tbody td').allTextContents();
    const lines = readFileSync(path.join('data', 'match_goals.csv'), 'utf8').trim().split(/\r?\n/);

    expect(cells.map(Number).reduce((a, b) => a + b, 0)).toBe(lines.length - 1);
  });

  for (const title of ['連勝', '負けなし', '連敗', '勝ちなし']) {
    test(`${title}は 5 つまでで、試合数の多い順に並ぶ`, async ({ page }) => {
      const rows = page.getByRole('region', { name: title, exact: true }).locator('tbody tr');
      const lengths = (await rows.locator('th').allTextContents()).map(Number);

      expect(lengths.length).toBeGreaterThan(0);
      expect(lengths.length).toBeLessThanOrEqual(5);
      expect(lengths).toEqual([...lengths].sort((a, b) => b - a));
    });
  }
});

test.describe('この日のジェフ', () => {
  // 全公式戦の日付（試合の表と昇格プレーオフの表）
  const dates = ['matches.csv', 'playoff_games.csv'].flatMap((file) =>
    (parse(readFileSync(path.join(import.meta.dirname, '..', 'data', file), 'utf8'), { columns: true, bom: true }) as { date: string }[]).map((r) => r.date),
  );
  const pastOn = (monthDay: string, year: string) => dates.filter((d) => d.slice(5) === monthDay && d.slice(0, 4) < year).sort().reverse();
  const busiest = Object.entries(Object.groupBy(dates, (d) => d.slice(5))).sort((a, b) => b[1]!.length - a[1]!.length)[0][0];
  // 試合の無い月日（1 月 1 日から順に探す）
  const quiet = Array.from({ length: 366 }, (_, i) => new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(5, 10)).find((md) => pastOn(md, '9999').length === 0);

  test('日本時間のその日と同じ月日の過去の公式戦が、新しい年から、試合の数だけ出る', async ({ page }) => {
    // 日本時間で 2027 年のその日の 0 時 30 分（UTC では前の日）。日本時間で月日を決めていることも確かめる
    await page.clock.setFixedTime(new Date(`2027-${busiest}T00:30:00+09:00`));
    await page.goto('/');
    const items = page.locator('#on-this-day-list li');
    const expected = pastOn(busiest, '2027');

    await expect(items).toHaveCount(expected.length);
    const years = (await items.locator('a').allTextContents()).map((t) => t.slice(0, 4));
    expect(years).toEqual(expected.map((d) => d.slice(0, 4)));
  });

  test('その月日に試合が無ければ、無いと出る', async ({ page }) => {
    expect(quiet, '試合の無い月日が無い').toBeDefined();
    await page.clock.setFixedTime(new Date(`2027-${quiet}T12:00:00+09:00`));
    await page.goto('/');

    await expect(page.getByText('この日に行われた公式戦の記録はありません。')).toBeVisible();
    await expect(page.locator('#on-this-day-list li')).toHaveCount(0);
  });

  test.describe('JavaScript が動かないとき', () => {
    test.use({ javaScriptEnabled: false });

    test('この日のジェフの欄は出ない', async ({ page }) => {
      await page.goto('/');

      await expect(page.getByRole('heading', { name: 'この日のジェフ' })).toBeHidden();
    });
  });
});

test.describe('年表', () => {
  test('年度別記録のページの年表は、年度が古い順に並ぶ', async ({ page }) => {
    await page.goto('/seasons/');
    const seasons = await page.locator('#timeline ~ .table-wrap tbody th').allTextContents();

    expect(seasons.length).toBeGreaterThan(0);
    // 「2026 百年構想リーグ」と「2026-27」は先頭の 4 桁が同じで、この順に並ぶ
    const years = seasons.map((s) => Number(s.slice(0, 4)));
    expect(years).toEqual([...years].sort((a, b) => a - b));
  });

  test('年表の行の年度を押すと、その年度のページが開く', async ({ page }) => {
    await page.goto('/seasons/');
    const link = page.locator('#timeline ~ .table-wrap tbody th a').first();
    const season = (await link.textContent()) ?? '';
    await link.click();

    await expect(page.getByRole('heading', { level: 1 })).toContainText(season);
  });
});
