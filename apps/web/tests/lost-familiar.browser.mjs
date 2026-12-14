import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  const path = resolve(dist, '.' + (extname(pathname) ? pathname : '/index.html'));
  if (!path.startsWith(dist.endsWith(sep) ? dist : dist + sep)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const contents = await readFile(path);
    res.writeHead(200, { 'Content-Type': mime[extname(path)] || 'application/octet-stream' }).end(contents);
  } catch {
    res.writeHead(404).end();
  }
});

const date = '2026-11-28T16:00:00.000Z';
const ticketUrl = 'https://discord.com/channels/1428105944373526610/1436075078428135504';
const baseEvent = {
  slug: 'lost-familiar', title: 'The Lost Familiar', chapter: 'Chapter I — The Forgotten Witnesses',
  description: 'Discover all four sacred codes.', riddle: 'I rest within a kingdom without a king.',
  rules: ['Capture evidence of all discoveries.'], reward: '', startsAt: null, endsAt: null,
  status: 'ACTIVE', maximumWinners: 1, completed: false, legacy: true, codeCount: 4,
  verificationMode: 'ALL', maximumClaimsPerPlayer: 1, claimed: 0, totalRewards: 1, slots: [], closeOnWinners: true, closeOnCodes: true,
};
const labels = ['First Witness', 'Second Witness', 'Third Witness', 'The Lost Familiar'];
const claim = { code: 'WOA-LF-ABCDEF23', verifiedAt: date, ticketUrl };
const path = '/events/lost-familiar';

let browser;
try {
  await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const context = await browser.newContext({ viewport: { width: 375, height: 800 }, reducedMotion: 'reduce', timezoneId: 'America/Los_Angeles' });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  let event = baseEvent;
  let isAdmin = false;
  let logoutRequests = 0;
  let needsDiscordUsername = false;
  let savedSchedule = false;
  let deletedAt = null;
  let createdUser;
  const adminEventId = 'e2543e11-7531-4777-a20d-42ef55b666ca';
  const adminEvent = () => ({ ...event, id: adminEventId, configured: true, updatedAt: date, deletedAt });
  let attempts = 0;
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const api = url.pathname.slice('/api/v1'.length);
    const ok = (data) => route.fulfill({ json: { data, meta: {} } });
    if (api === '/events') return ok([event]);
    if (api === path) return ok(event);
    if (api === path + '/browser') return ok({ needsDiscordUsername });
    if (api === path + '/claim') {
      assert.equal(needsDiscordUsername, true);
      assert.deepEqual(route.request().postDataJSON(), { discordUsername: 'example.user' });
      needsDiscordUsername = false;
      return ok(claim);
    }
    if (api === '/auth/me') return isAdmin
      ? ok({ id: 'admin', username: 'Council', role: 'admin', permissions: [] })
      : route.fulfill({ status: 401, json: {} });
    if (api === '/auth/logout') {
      logoutRequests += 1;
      isAdmin = false;
      return route.fulfill({ status: 204 });
    }
    if (api === '/auth/login') {
      const input = route.request().postDataJSON();
      if (input.password !== 'example fixture password') return route.fulfill({ status: 401, json: {} });
      assert.equal(input.username, 'admin');
      isAdmin = true;
      return ok(null);
    }
    if (api === '/users/roles') return ok([]);
    if (api === '/users/permissions') return ok([]);
    if (api === '/users') {
      if (route.request().method() === 'POST') {
        const input = route.request().postDataJSON();
        assert.equal(input.username, 'created-user');
        assert.match(input.password, /^[a-zA-Z0-9_-]{24}$/);
        createdUser = { id: 'new-account', username: input.username, loginName: input.username, status: 'ACTIVE', role: null };
        return ok(createdUser);
      }
      return ok(createdUser ? [createdUser] : []);
    }
    if (api === '/users/new-account') {
      if (route.request().method() === 'DELETE') {
        createdUser = undefined;
        return route.fulfill({ status: 204 });
      }
      const input = route.request().postDataJSON();
      assert.deepEqual(input, { username: 'renamed-user', password: 'updated test password' });
      createdUser = { ...createdUser, username: input.username, loginName: input.username };
      return ok(createdUser);
    }
    if (api === '/admin/events') return ok([adminEvent()]);
    if (api === '/admin/events/' + adminEventId + '/claims') return ok([{
      ...claim, id: 'claim-1', eventId: adminEventId, accountId: 'guest:example', discordUsername: 'example.user',
      status: 'PENDING_REVIEW', ticketSubmittedAt: null, rewardedAt: null,
    }]);
    if (api === '/admin/events/' + adminEventId) {
      if (route.request().method() === 'DELETE') {
        deletedAt = date;
        return ok({ ...adminEvent(), status: 'ARCHIVED' });
      }
      const fields = route.request().postDataJSON();
      assert.equal(fields.startsAt, '2026-11-28T00:00:00.000Z');
      assert.equal(fields.endsAt, '2026-11-29T00:00:00.000Z');
      assert.equal(fields.updatedAt, date);
      assert.equal('codes' in fields, false);
      assert.equal('ticketUrl' in fields, false);
      savedSchedule = true;
      return ok(adminEvent());
    }
    if (api === path + '/verify' && event.verificationMode === 'INDIVIDUAL') {
      assert.deepEqual(route.request().postDataJSON(), { codes: ['EGG-A'] });
      return route.fulfill({ status: 409, json: { message: 'This code has already been claimed.' } });
    }
    if (api === path + '/verify') {
      assert.deepEqual(route.request().postDataJSON(), { codes: ['SAMPLE-A', 'SAMPLE-B', 'SAMPLE-C', 'SAMPLE-D'] });
      attempts += 1;
      if (attempts === 1) return route.fulfill({ status: 422, json: {} });
      if (attempts === 2) return route.fulfill({ status: 429, headers: { 'Retry-After': '2' }, json: {} });
      event = { ...baseEvent, status: 'CLOSED', completed: true };
      needsDiscordUsername = true;
      return ok({ needsDiscordUsername: true });
    }
    return ok(null);
  });

  await page.goto(origin);
  await page.getByRole('link', { name: /The Lost Familiar/ }).click();
  await page.getByRole('heading', { level: 1, name: baseEvent.title }).waitFor();
  const submit = page.getByRole('button', { name: 'Validate Sacred Codes' });
  assert.equal(await submit.isDisabled(), true);

  for (const width of [375, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await page.getByRole('heading', { level: 2, name: 'The Inscription' }).isVisible(), true);
    for (const label of labels) assert.equal(await page.getByRole('textbox', { name: label, exact: true }).isVisible(), true);
  }
  await page.getByRole('textbox', { name: labels[0] }).focus();
  await page.keyboard.press('Tab');
  assert.equal(await page.getByRole('textbox', { name: labels[1] }).evaluate((input) => input === document.activeElement), true);
  assert.equal(await page.evaluate(() => document.getAnimations().every((animation) => animation.animationName !== 'hunt-glow')), true);
  for (const [index, label] of labels.entries()) {
    const input = page.getByRole('textbox', { name: label, exact: true });
    await input.fill(' sample-' + 'abcd'[index] + ' ');
    assert.equal(await input.inputValue(), ' SAMPLE-' + 'ABCD'[index] + ' ');
    assert.equal(await input.getAttribute('autocomplete'), 'off');
    assert.equal(await input.getAttribute('spellcheck'), 'false');
  }
  assert.equal(await submit.isEnabled(), true);
  assert.equal(await page.getByRole('main').getByRole('button', { name: /sign in/i }).count(), 0);
  await submit.click();
  await page.getByRole('alert').filter({ hasText: 'The seal remains unbroken.' }).waitFor();
  await submit.click();
  await page.getByRole('alert').filter({ hasText: 'Too many attempts.' }).waitFor();
  assert.equal(await submit.isDisabled(), true);
  await submit.click();
  await page.getByLabel('Discord username').waitFor();
  assert.equal(await page.getByText(claim.code, { exact: true }).count(), 0);
  await page.reload();
  await page.getByLabel('Discord username').fill(' @Example.User ');
  await page.getByRole('button', { name: 'Submit Discord Username' }).click();
  const success = page.getByRole('heading', { name: 'The Familiar Has Been Found' });
  await page.getByText(claim.code, { exact: true }).waitFor();
  assert.equal(await success.evaluate((heading) => heading === document.activeElement), true);
  assert.equal(await page.getByRole('link', { name: 'Open Discord Ticket' }).getAttribute('href'), ticketUrl);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: 'Copy claim code' }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), claim.code);

  await page.reload();
  await page.getByText('This event has already been completed.').waitFor();
  assert.equal(await page.getByText(claim.code, { exact: true }).count(), 0);
  assert.equal(await submit.count(), 0);
  event = { ...baseEvent, status: 'CLOSED' };
  await page.reload();
  await page.getByText('The familiar has returned to the shadows.').waitFor();
  assert.equal(await submit.count(), 0);
  event = { ...baseEvent, verificationMode: 'INDIVIDUAL', legacy: false, codeCount: 3, claimed: 1, totalRewards: 3 };
  await page.reload();
  await page.getByText('3 total rewards · 1 claimed · 2 remaining').waitFor();
  assert.equal(await page.getByRole('textbox').count(), 1);
  await page.getByRole('progressbar', { name: 'Rewards claimed' }).waitFor();
  await page.getByRole('textbox', { name: 'Verification code' }).fill('egg-a');
  await page.getByRole('button', { name: 'Submit Answer' }).click();
  await page.getByText('This code has already been claimed.').waitFor();
  event = { ...baseEvent, status: 'SCHEDULED', startsAt: date, endsAt: '2026-11-29T21:14:54.000Z' };
  await page.reload();
  await page.getByRole('alert').filter({ hasText: 'The hunt opens' }).waitFor();
  assert.equal(await submit.count(), 0);

  await page.goto(origin + '/admin/events');
  await page.getByRole('alert').filter({ hasText: 'Event management permission required.' }).waitFor();
  await page.getByRole('button', { name: 'Admin sign in' }).click();
  const login = page.getByRole('dialog', { name: 'Sign in' });
  await login.getByLabel('Username').fill('admin');
  await login.getByLabel('Password').fill('incorrect');
  await login.getByRole('button', { name: 'Sign in' }).click();
  await login.getByRole('alert').filter({ hasText: 'Invalid username or password.' }).waitFor();
  await login.getByLabel('Password').fill('example fixture password');
  await login.getByRole('button', { name: 'Sign in' }).click();
  await login.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 375, height: 800 });
  await page.getByRole('heading', { name: 'Event management' }).waitFor();
  await page.getByRole('heading', { name: 'Edit event' }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const witness = page.getByLabel('Verification code 1', { exact: true });
  await page.getByText(/Leave all fields blank/).waitFor();
  assert.equal(await witness.inputValue(), '');
  await page.getByRole('group', { name: 'Start date (UTC)' }).click();
  const dateTimeDialog = page.getByRole('dialog');
  await dateTimeDialog.getByRole('grid').waitFor();

  assert.equal(await dateTimeDialog.getByRole('tab', { name: 'pick time' }).count(), 0);
  await dateTimeDialog.getByRole('button', { name: 'Cancel' }).click();
  await dateTimeDialog.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Save event' }).click();
  await page.getByRole('alert').filter({ hasText: 'Event saved.' }).waitFor();
  assert.equal(savedSchedule, true);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Delete event', exact: true }).click();
  await page.getByText('Event deleted. Its claims are still available below.').waitFor();
  await page.getByText(claim.code, { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Export filtered claims' }).isEnabled(), true);
  await page.getByRole('combobox', { name: /^Event\b/ }).click();
  await page.getByRole('option', { name: 'Create an event' }).click();
  await page.getByRole('heading', { name: 'Create event' }).waitFor();
  assert.equal(await page.getByPlaceholder('ember-trail', { exact: true }).inputValue(), '');
  assert.equal(await page.getByPlaceholder('The Ember Trail', { exact: true }).inputValue(), '');
  await page.getByRole('combobox', { name: 'Verification Mode' }).click();
  await page.getByRole('option', { name: 'Individual Codes' }).click();
  const add = page.getByRole('button', { name: '+ Add Code' });
  assert.equal(await page.locator('input[type=password]').count(), 1);
  await add.press('Enter');
  await page.waitForFunction(() => document.activeElement === document.querySelectorAll('input[type=password]')[1]);
  await add.click();
  assert.equal(await page.getByLabel('Maximum winners').inputValue(), '3');
  await page.getByRole('button', { name: 'Remove code 2' }).press('Enter');
  assert.equal(await page.locator('input[type=password]').count(), 2);
  assert.equal(await page.getByLabel('Maximum winners').inputValue(), '2');
  await page.getByLabel('Verification code 1').fill(' Egg ');
  await page.getByLabel('Verification code 2').fill('egg');
  assert.equal(await page.getByText('Codes must be unique.').count(), 2);
  await page.goto(origin + '/admin');
  await page.getByRole('button', { name: 'Create user' }).click();
  const create = page.getByRole('dialog', { name: 'Create user' });
  await create.getByLabel('Username').fill('created-user');
  await create.getByRole('button', { name: 'Generate password' }).click();
  assert.match(await create.getByLabel('Password').inputValue(), /^[a-zA-Z0-9_-]{24}$/);
  await create.getByRole('button', { name: 'Save user' }).click();
  await page.getByRole('button', { name: 'Edit created-user' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit user' });
  assert.equal(await edit.getByLabel('Password').inputValue(), '');
  await edit.getByLabel('Username').fill('renamed-user');
  await edit.getByLabel('Password').fill('updated test password');
  await edit.getByRole('button', { name: 'Save user' }).click();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Delete renamed-user' }).click();
  await page.getByText('User deleted.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Edit renamed-user' }).waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Profile' }).click();
  const menu = page.getByRole('menu', { name: 'Profile' });
  await menu.getByRole('menuitem', { name: 'Log out' }).waitFor();
  assert.equal(logoutRequests, 0);
  await menu.getByRole('menuitem', { name: 'Log out' }).click();
  await page.waitForURL(origin + '/');
  await page.getByRole('button', { name: 'Admin sign in' }).waitFor();
  assert.equal(logoutRequests, 1);
  assert.equal(await page.getByText('Administrator access required.').count(), 0);
  console.log('Lost Familiar browser checks passed at phone, tablet and desktop widths.');
} finally {
  await browser?.close();
  server.close();
}
