import { expect, type Locator, type Page } from '@playwright/test';

export function nav(page: Page, name: string): Locator {
  return page
    .getByRole('navigation', { name: 'Sections' })
    .getByRole('button', { name: new RegExp(`^${name}\\b`) });
}

export async function goTo(page: Page, name: string): Promise<void> {
  const toggle = page.getByRole('button', { name: 'All sections', exact: true });
  if ((page.viewportSize()?.width ?? 1440) <= 880) await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  await nav(page, name).click();
  if ((await toggle.getAttribute('aria-expanded')) === 'false') {
    await expect(page.locator('#section-heading')).toBeVisible();
    return;
  }
  await expect(nav(page, name)).toHaveAttribute('aria-current', 'page');
}

/** True when the document itself scrolls sideways (scrolling inside a labelled region is fine). */
export async function pageScrollsSideways(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A resource in the dependency graph. Its accessible name is "kind, label, state", in visible order. */
export function graphNode(page: Page, label: string): Locator {
  return page
    .getByTestId('graph-svg')
    .getByRole('button', { name: new RegExp(`^[a-z-]+, ${escapeRegExp(label)}, `) });
}
