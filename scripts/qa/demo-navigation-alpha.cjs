const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
(async () => {
  const phase = process.argv[2] || 'before';
  const out = `docs/visual-qa/demo-navigation/${phase}`;
  fs.mkdirSync(out, { recursive: true });
  const server = await chromium.launchServer({ headless: false });
  console.log('Owned browser tree:', execFileSync('ps', ['-o', 'pid,ppid,comm', '-p', String(server.process().pid)], { encoding: 'utf8' }).trim());
  const browser = await chromium.connect(server.wsEndpoint());
  const findings = [];
  try {
    for (const width of [390, 768, 1440]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      for (const [name, path] of [['console', '/field-console-demo'], ['guide', '/tournament-ops-demo#demo-guide']]) {
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', err => errors.push(err.message));
        page.on('response', response => { if (response.status() >= 400) errors.push(`${response.status()} ${new URL(response.url()).pathname}`); });
        page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
        await page.goto(`https://alpha.teameet.co.kr${path}`, { waitUntil: 'domcontentloaded' });
        if (name === 'console') await page.getByRole('button', { name: '건너뛰기', exact: true }).click();
        else await page.getByRole('region', { name: '대회 관리 내용' }).waitFor();
        await page.waitForTimeout(500);
        if (name === 'guide') await page.evaluate(() => window.scrollTo(0, 0));
        // 콘솔 체험에서는 ⋯ 메뉴 항목(링크가 아닌 항목)이고 목적지는 저장된 값 없이 들어오면 기본 운영 화면이다.
        const inMenu = name === 'console';
        if (inMenu) await page.getByRole('button', { name: '체험 메뉴', exact: true }).click();
        const returns = inMenu ? page.getByText('대회 운영으로 돌아가기', { exact: true }) : page.getByRole('link', { name: '대회 운영으로 돌아가기' });
        findings.push({ name, width, returnLinks: await returns.count(), overflow: await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), errors: [...errors] });
        await page.screenshot({ path: `${out}/${name}-${width}.png`, fullPage: true });
        if (phase === 'after') {
          if (await returns.count() !== 1) throw new Error('Missing return link');
          const destination = inMenu ? '/tournament-management' : await returns.getAttribute('href');
          await returns.click();
          await page.waitForURL(url => url.pathname === destination || url.pathname === '/login');
          await page.waitForTimeout(1000);
          findings.push({ name, width, returnDestination: destination, observedPath: new URL(page.url()).pathname, tabs: context.pages().length });
        }
        await page.close();
      }
      await context.close();
    }
  } finally { await browser.close(); await server.close(); }
  fs.writeFileSync(`${out}/results.json`, JSON.stringify(findings, null, 2));
  console.log(JSON.stringify(findings));
})().catch(error => { console.error(error); process.exitCode = 1; });
