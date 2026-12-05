// ページの表示と、選手一覧の絞り込み（src/pages/players.astro の script）をブラウザで確かめる。
// 選手・年度・ポジションの値は data/ の CSV で変わるので、決め打ちにせず画面に出ているものから読む。

import { readdirSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

const DIST_DIR = path.join(import.meta.dirname, '..', 'dist');

// ビルドが書き出したページのパス（404.html は除く。存在しないパスのテストで開く）
const PAGE_PATHS = readdirSync(DIST_DIR, { recursive: true, encoding: 'utf8' })
  .filter((file) => path.basename(file) === 'index.html')
  .map((file) => `/${path.dirname(file).split(path.sep).join('/')}/`.replace('/./', '/'))
  .sort();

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
      await expect(page.getByRole('navigation', { name: 'サイト内' })).toBeVisible();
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

  test('ローマ字の名前を小文字で入れると、その名前の選手だけが残る', async ({ page }) => {
    // 表の 1 行目のローマ字（名前の下の小さい字）を、大文字小文字を変えて入れる
    const romaji = (await playerRows(page).first().locator('th .small').textContent()) ?? '';
    await page.getByLabel('名前で探す').fill(romaji.toLowerCase());

    const visible = playerRows(page).filter({ visible: true });
    await expect(visible.first()).toBeVisible();
    for (const row of await visible.all()) {
      await expect(row.locator('th .small')).toContainText(romaji);
    }
  });

  test('在籍した年度を選ぶと、その年度に在籍した選手だけが残る', async ({ page }) => {
    const seasonSelect = page.getByLabel('在籍した年度');
    // 先頭の「すべて」の次の、実際の年度
    const season = (await seasonSelect.locator('option').nth(1).textContent()) ?? '';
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
