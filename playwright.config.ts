// E2E テスト（npm run test:e2e）の設定。ビルドの出力（dist/）を astro preview で配り、ブラウザで開いて確かめる。
// 先に npm run build で dist/ を作る。本番には当てない。

import { defineConfig, devices } from '@playwright/test';

// astro preview の既定のポート
const PORT = 4321;

export default defineConfig({
  testDir: 'e2e',
  // CI では、書きかけの test.only が残っていたら失敗させる
  forbidOnly: !!process.env.CI,
  // CI ではブラウザの起動の失敗などで 1 回だけやり直す。手元ではやり直さず、失敗をそのまま見る
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: 'ja-JP',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
  ],
  webServer: {
    command: `npx astro preview --port ${PORT}`,
    url: `http://localhost:${PORT}`,
    // 手元で npm run preview を動かしていれば、それを使う
    reuseExistingServer: !process.env.CI,
  },
});
