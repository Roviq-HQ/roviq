import { testIds } from '@roviq/ui/testing/testid-registry';
import { expect, test } from './console-guardian';

const { layout, responsiveDataTable } = testIds;

interface ListPage {
  name: string;
  path: string;
  /** Test ids of the page title and of the table. */
  title: string;
  table: string;
  /** The detail a card opens; leave out where the seed has no rows or a card opens nothing. */
  detail?: RegExp;
}

/** List pages show cards on a phone and the table from `sm` up, with no sideways page scroll. */
export function defineListCardTests(pages: ListPage[]) {
  const noPageScroll = (page: import('@playwright/test').Page) =>
    page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

  for (const list of pages) {
    test.describe(`${list.name} list`, () => {
      test('is a list of cards on a phone (375 px)', async ({ page }) => {
        await page.setViewportSize({ width: 375, height: 812 });
        await page.goto(list.path);
        await expect(page.getByTestId(list.title)).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId(layout.bottomTabBar)).toBeVisible();
        if (list.detail) {
          const cards = page.getByTestId(responsiveDataTable.mobile);
          await expect(cards.getByRole('link').first()).toBeVisible({ timeout: 15_000 });
          await expect(page.getByTestId(list.table)).toBeHidden();
          expect(await noPageScroll(page)).toBe(true);
          await cards.getByRole('link').first().click();
          await expect(page).toHaveURL(list.detail, { timeout: 15_000 });
        } else {
          expect(await noPageScroll(page)).toBe(true);
        }
      });

      test('is a table with the drawer on a tablet (820 px)', async ({ page }) => {
        await page.setViewportSize({ width: 820, height: 1100 });
        await page.goto(list.path);
        await expect(page.getByTestId(list.table)).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId(layout.bottomTabBar)).toBeVisible();
        await expect(page.getByTestId(layout.desktopSidebar)).toBeHidden();
        await expect(page.getByTestId(responsiveDataTable.mobile)).toBeHidden();
        expect(await noPageScroll(page)).toBe(true);
      });

      test('is a table with the sidebar on a desktop (1440 px)', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(list.path);
        await expect(page.getByTestId(list.table)).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId(layout.desktopSidebar)).toBeVisible();
        await expect(page.getByTestId(layout.bottomTabBar)).toBeHidden();
        expect(await noPageScroll(page)).toBe(true);
      });
    });
  }
}
