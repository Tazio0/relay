import { expect, type Locator, type Page } from '@playwright/test';

/** Opens the demo and waits until React has taken over (the shell marks itself ready). */
export async function openDemo(page: Page): Promise<void> {
  await page.goto('/demo');
  await expect(page.locator('[data-ready="true"]')).toBeAttached();
  await expect(page.getByTestId('status-pill')).toContainText('Ready');
}

export function nav(page: Page, name: string): Locator {
  return page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: new RegExp(`^${name}\\b`) });
}

export async function goTo(page: Page, name: string): Promise<void> {
  await nav(page, name).click();
  await expect(nav(page, name)).toHaveAttribute('aria-current', 'page');
}

export async function applyMigration(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Apply sample migration' }).first().click();
  await expect(page.getByTestId('status-pill')).toContainText('Needs verification');
}

export async function status(page: Page): Promise<{ pill: string; board: string; checks: string; review: string }> {
  const text = async (id: string) => ((await page.getByTestId(id).innerText()) ?? '').replace(/\s+/g, ' ').trim();
  return { pill: await text('status-pill'), board: await text('status-board'), checks: await text('status-checks'), review: await text('status-review') };
}

/** Approve the mapping plan (keep the migration and the public contract, which recommends mapping). */
export async function approveMappingPlan(page: Page): Promise<void> {
  await goTo(page, 'Recovery');
  await page.getByLabel('Keep the migration').check();
  await page.getByLabel('Keep the public contract').check();
  await expect(page.locator('[data-strategy="mapping"]')).toContainText('Recommended');
  await page.getByRole('button', { name: /^Approve plan: Map it back in the backend/ }).click();
  await expect(page.getByRole('button', { name: 'Plan approved' })).toBeVisible();
}

/** True when the document itself scrolls sideways (scrolling inside a labelled region is fine). */
export async function pageScrollsSideways(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A resource in the dependency graph. Its accessible name is "kind, label, state", in visible order. */
export function graphNode(page: Page, label: string): Locator {
  return page.getByTestId('graph-svg').getByRole('button', { name: new RegExp(`^[a-z-]+, ${escapeRegExp(label)}, `) });
}
