// ページの表示と、選手一覧の絞り込み（src/pages/players.astro の script）、年度のページのタブ
// （src/pages/seasons/[season].astro の script）をブラウザで確かめる。
// 選手・年度・ポジションの値は data/ の CSV で変わるので、決め打ちにせず画面に出ているものから読む。

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

const DIST_DIR = path.join(import.meta.dirname, '..', 'dist');

// ビルドが書き出したページのパス（404.html は除く。存在しないパスのテストで開く）
const PAGE_PATHS = readdirSync(DIST_DIR, { recursive: true, encoding: 'utf8' })
  .filter((file) => path.basename(file) === 'index.html')
  .map((file) => `/${path.dirname(file).split(path.sep).join('/')}/`.replace('/./', '/'))
  .sort();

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
  for (const pagePath of PAGE_PATHS) {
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

test.describe('選手一覧と背番号変遷（JavaScript が動かないとき）', () => {
  test.use({ javaScriptEnabled: false });

  test('選手一覧は「すべて」が選ばれたまま、全員が出る', async ({ page }) => {
    await page.goto('/players/');

    await expect(page.getByLabel('在籍した年度')).toHaveValue('');
    await expect(page.locator('tbody tr').filter({ visible: false })).toHaveCount(0);
  });
});

test.describe('背番号変遷', () => {
  test('前の年度から続けて背負っている番号にも「継続」が出ない', async ({ page }) => {
    await page.goto('/numbers/');

    await expect(page.locator('tbody td')).not.toHaveCount(0);
    await expect(page.getByText('継続', { exact: true })).toHaveCount(0);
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

    const dates = await table.locator('tbody th').allTextContents();
    expect(dates.length).toBeGreaterThan(0);
    expect(dates).toEqual([...dates].sort());
    for (const outcome of await table.locator('tbody td:nth-of-type(7) span').allTextContents()) {
      expect(['勝', '分', '敗', 'PK 勝', 'PK 負']).toContain(outcome);
    }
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
