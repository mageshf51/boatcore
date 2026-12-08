import { test, expect, type Page } from '@playwright/test';

async function login(page: Page) {
  await page.goto('/');
  await page.getByLabel('Enter your PIN').fill('2601');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
}
test('pre-trip expense can be entered, paid and assigned without changing its date on mobile and desktop', async ({
  page,
}) => {
  await login(page);
  const note = `Pre-trip fuel ${Date.now()}`;
  await page.goto('/expenses/new');
  await page.getByLabel('Boat', { exact: true }).selectOption({ label: 'Demo Boat' });
  await page.getByLabel('Date', { exact: true }).fill('2026-11-03');
  await page.getByRole('combobox', { name: 'Product / item', exact: true }).fill('Diesel');
  await page.getByRole('option', { name: 'Diesel', exact: false }).click();
  await page.getByLabel('Quantity', { exact: true }).fill('10');
  await page.getByLabel('Unit price', { exact: true }).fill('100');
  await page.getByLabel('Paid amount', { exact: true }).fill('400');
  await page.getByLabel('Notes', { exact: true }).fill(note);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page).toHaveURL(/\/expenses$/);
  await page.getByLabel('Trip assignment', { exact: true }).selectOption('unassigned');
  await page.getByLabel('Search records', { exact: true }).fill(note);
  const row = page
    .locator('tbody tr')
    .filter({ has: page.getByRole('button', { name: 'Assign trip', exact: true }) });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('2026-11-03');
  await row.getByRole('button', { name: 'Assign trip', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Attach expenses', exact: true });
  await modal.getByLabel('Trip', { exact: true }).selectOption({ label: 'Demo Boat · Voyage 007' });
  await modal.getByRole('button', { name: 'Attach expenses', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await expect(page.locator('tbody .empty')).toContainText('No records yet');
  await page.getByLabel('Trip assignment', { exact: true }).selectOption('all');
  await expect(page.locator('tbody')).toContainText('Voyage 007');
  await expect(page.locator('tbody')).toContainText('2026-11-03');
  await expect(page.locator('tbody')).toContainText('400.00');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test('selected wages are paid at save time and never appear as pending', async ({ page }) => {
  await login(page);
  const note = `Arrival paid wages ${Date.now()}`;
  await page.goto('/crew');
  await page.getByRole('button', { name: 'Add wages', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Add wages', exact: true });
  await modal.getByLabel('Select all', { exact: true }).check();
  await modal.getByRole('switch', { name: 'Mark all selected as paid', exact: true }).check();
  await modal.getByLabel('Notes', { exact: true }).fill(note);
  await modal.getByRole('button', { name: 'Save and mark paid', exact: true }).click();
  await page.getByRole('button', { name: 'Save and mark paid', exact: true }).last().click();
  await expect(modal).toHaveCount(0);
  await expect(page.locator('tbody')).not.toContainText(note);
  await page.getByRole('button', { name: 'Land wages', exact: true }).click();
  const row = page.locator('tbody tr').filter({ hasText: note });
  await expect(row.locator('.badge.paid')).toHaveCount(12);
  await expect(row.locator('.badge.pending')).toHaveCount(0);
  await page.getByRole('button', { name: 'Payment history', exact: true }).click();
  await expect(page.locator('tbody tr').filter({ hasText: note })).toHaveCount(12);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test('a newer salary can be paid while an earlier salary remains pending', async ({ page }) => {
  await login(page);
  const note = `Pay newer first ${Date.now()}`;
  await page.goto('/crew');
  await page.getByRole('button', { name: 'Add wages', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Add wages', exact: true });
  await modal.getByLabel('Select all', { exact: true }).check();
  await modal.getByLabel('Notes', { exact: true }).fill(note);
  await modal.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(modal).toHaveCount(0);
  const rows = page.locator('tbody tr').filter({ hasText: note });
  await expect(rows).toHaveCount(12);
  await expect(rows.first().getByRole('button', { name: 'Pay', exact: true })).toBeEnabled();
  const count = await rows.count();
  const name = await rows.first().locator('td').nth(1).innerText();
  const earlier = page
    .locator('tbody tr')
    .filter({ has: page.getByRole('cell', { name, exact: true }), hasNotText: note });
  const earlierCount = await earlier.count();
  expect(earlierCount).toBeGreaterThan(0);
  await rows.first().getByRole('button', { name: 'Pay', exact: true }).click();
  await page.getByRole('button', { name: /Confirm payment|Settle against advance/ }).click();
  await expect(rows).toHaveCount(count - 1);
  await expect(earlier).toHaveCount(earlierCount);
});
