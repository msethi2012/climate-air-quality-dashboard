import { test, expect, type Page } from '@playwright/test';

async function login(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Use demo account' }).click();
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByTestId('aqi')).toBeVisible();
}

test('registered user can explore cities, save favorites and ask the AI assistant', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Name').fill('Browser Tester');
  await page.getByLabel('Email').fill('browser-' + Date.now() + '@example.com');
  await page.getByLabel('Password').fill('browser-test-password');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Delhi', exact: true })).toBeVisible();
  await expect(page.getByTestId('aqi')).toBeVisible();
  await expect(page.getByText('Recorded demo data')).toBeVisible();

  await page.getByRole('textbox', { name: 'Search cities' }).fill('Tokyo');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('region', { name: 'Search results' }).getByRole('button', { name: /Tokyo/ }).click();
  await expect(page.getByRole('heading', { name: 'Tokyo', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Save city', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Remove Tokyo' })).toBeVisible();
  await page.getByRole('button', { name: 'Temperature', exact: true }).click();
  await expect(page.getByRole('img', { name: 'Temperature over the next 24 hours' })).toBeVisible();

  await page.getByRole('button', { name: 'Ask ClearSky AI' }).click();
  await page.getByRole('textbox', { name: 'Your question' }).fill('When is the best time to go for a walk?');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText(/In Tokyo, the next 24 hours/)).toBeVisible();
  await page.getByText(/1 tool call:/).click();
  await expect(page.locator('pre')).toContainText('find_outdoor_window');

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Delhi', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove Tokyo' })).toBeVisible();

  await page.getByRole('button', { name: 'AI Climate Insights' }).click();
  await expect(page.getByText(/In Tokyo, the next 24 hours/)).toBeVisible();
  await page.getByRole('button', { name: 'Clear history' }).click();
  await expect(page.getByText('What would you like to know?')).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
});

test('demo user can compare cities through the assistant', async ({ page }) => {
  await login(page);
  await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(6);
  await page.getByRole('button', { name: 'AI Climate Insights' }).click();
  await page.getByRole('button', { name: 'Compare Delhi, Mumbai and London' }).click();
  await expect(page.getByText(/has the lowest US AQI among these cities/)).toBeVisible();
  await expect(page.locator('summary')).toContainText('compare_cities');
});

test('rejects incorrect passwords and works on a mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByLabel('Email').fill('demo@example.com');
  await page.getByLabel('Password').fill('incorrect-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Incorrect email or password.');
  await login(page);
  await expect(page.getByRole('heading', { name: 'Five-day forecast' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
});
