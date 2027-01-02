import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('user explores historical climate trends and exports annual data', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Use demo account' }).click();
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByTestId('aqi')).toBeVisible();

  await page.getByRole('button', { name: 'Historical climate trends' }).click();
  await expect(page.getByRole('heading', { name: 'Delhi, 2016–2025' })).toBeVisible();
  await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(10);

  await page.getByRole('combobox', { name: 'City', exact: true }).selectOption({ label: 'London, United Kingdom' });
  await expect(page.getByRole('heading', { name: 'London, 2016–2025' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Start year', exact: true }).selectOption('2020');
  await page.getByRole('combobox', { name: 'End year', exact: true }).selectOption('2023');
  await expect(page.getByRole('heading', { name: 'London, 2020–2023' })).toBeVisible();
  await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(4);

  await page.getByRole('button', { name: 'Precipitation', exact: true }).click();
  await expect(page.getByRole('img', { name: 'Historical precipitation chart' })).toBeVisible();

  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export historical CSV' }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe('climate-history-2020-2023.csv');
  const csv = await readFile((await download.path())!, 'utf8');
  expect(csv.trim().split(String.fromCharCode(10))).toHaveLength(5);

  await page.getByRole('button', { name: 'Show all years' }).click();
  await expect(page.getByRole('heading', { name: 'London, 2010–2025' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('heading', { name: 'Historical climate trends' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
});
