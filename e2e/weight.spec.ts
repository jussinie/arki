import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { execFileSync } from 'node:child_process';
import type { Database } from '../src/shared/supabase/database.types';

const STORY_DAY = '2026-12-16';
const PREVIOUS_DAY = '2026-12-15';
const TREND_DAYS = ['2026-12-08', '2026-12-12', '2026-12-16', '2026-10-01'];
const TEST_EMAIL = 'test@example.com';
const TEST_PASSWORD = 'Arki-test-password-123!';

test.describe.configure({ mode: 'serial' });

function extractJsonObject(text: string): string | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) {
    return null;
  }
  return text.slice(start, end + 1);
}

function getSupabaseCredentials(): { url: string; anonKey: string } {
  const envUrl = process.env.VITE_SUPABASE_URL;
  const envAnonKey = process.env.VITE_SUPABASE_ANON_KEY;
  if (envUrl && envAnonKey) {
    return { url: envUrl, anonKey: envAnonKey };
  }

  const output = execFileSync('npx', ['supabase', 'status', '-o', 'json'], {
    encoding: 'utf8',
    timeout: 15_000,
  });
  const jsonText = extractJsonObject(output);
  if (!jsonText) {
    throw new Error('Could not parse JSON from `npx supabase status -o json`');
  }
  const parsed = JSON.parse(jsonText) as {
    API_URL?: string;
    ANON_KEY?: string;
  };
  if (!parsed.API_URL || !parsed.ANON_KEY) {
    throw new Error('Missing API_URL or ANON_KEY in `supabase status` output');
  }
  return { url: parsed.API_URL, anonKey: parsed.ANON_KEY };
}

async function authenticatedClient() {
  const { url, anonKey } = getSupabaseCredentials();
  const client = createClient<Database>(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  const { error: signInError } = await client.auth.signInWithPassword({
    email: TEST_EMAIL,
    password: TEST_PASSWORD,
  });
  if (signInError) {
    throw signInError;
  }
  return client;
}

async function clearWeightForStoryDays(): Promise<void> {
  const client = await authenticatedClient();
  const { error: deleteError } = await client
    .from('weight_entries')
    .delete()
    .in('local_date', [STORY_DAY, PREVIOUS_DAY, ...TREND_DAYS]);
  if (deleteError) {
    throw deleteError;
  }
}

async function countWeightRows(localDate: string): Promise<number> {
  const client = await authenticatedClient();
  const { data, error } = await client
    .from('weight_entries')
    .select('local_date')
    .eq('local_date', localDate);
  if (error) {
    throw error;
  }
  return data?.length ?? 0;
}

test.beforeEach(async () => {
  await clearWeightForStoryDays();
});

test.afterAll(async () => {
  await clearWeightForStoryDays();
});

function storyInstant(): Date {
  const now = Date.now();
  const start = Date.parse(`${STORY_DAY}T00:00:00Z`);
  const end = Date.parse(`${STORY_DAY}T23:59:59Z`);
  if (now >= start && now <= end) {
    return new Date(now);
  }
  return new Date(`${STORY_DAY}T12:00:00Z`);
}

function dailyWeight(page: Page) {
  return page.locator('.weight-tracker__value');
}

async function seedTrendWeights(): Promise<void> {
  const client = await authenticatedClient();
  const {
    data: { user },
    error: userError,
  } = await client.auth.getUser();
  if (userError || !user) {
    throw userError ?? new Error('Not signed in');
  }
  const { error } = await client.from('weight_entries').upsert(
    [
      {
        user_id: user.id,
        local_date: '2026-12-08',
        weight_grams: 73000,
      },
      {
        user_id: user.id,
        local_date: '2026-12-12',
        weight_grams: 72400,
      },
      {
        user_id: user.id,
        local_date: '2026-12-16',
        weight_grams: 72000,
      },
      {
        user_id: user.id,
        local_date: '2026-10-01',
        weight_grams: 74000,
      },
    ],
    { onConflict: 'user_id,local_date' }
  );
  if (error) {
    throw error;
  }
}

async function signInOnWeight(page: Page) {
  await page.clock.setFixedTime(storyInstant());
  await page.goto('/weight');
  await page.getByLabel('Email').fill(TEST_EMAIL);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(
    page.getByRole('heading', { name: 'Weight', exact: true })
  ).toBeVisible();
}

test.describe('Log and update daily weight', () => {
  test.use({ timezoneId: 'UTC' });

  test('logs 72.4 kg for 2026-12-16 and keeps it after reload', async ({
    page,
  }) => {
    await signInOnWeight(page);

    await expect(page.getByLabel('Choose date')).toHaveValue(STORY_DAY);
    await expect(page.getByText('No weight logged for this day')).toBeVisible();
    await expect(page.getByLabel('Weight (kg)')).toHaveValue('');
    await expect(
      page.getByRole('button', { name: 'Save weight' })
    ).toBeVisible();

    await page.getByLabel('Weight (kg)').fill('72.4');
    await page.getByRole('button', { name: 'Save weight' }).click();

    await expect(dailyWeight(page)).toHaveText('72.4 kg');
    await expect(page.getByText('No weight logged for this day')).toHaveCount(
      0
    );
    await expect(
      page.getByRole('button', { name: 'Update weight' })
    ).toBeVisible();

    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Weight', exact: true })
    ).toBeVisible();
    await expect(dailyWeight(page)).toHaveText('72.4 kg');
  });

  test('logs an earlier day without changing today', async ({ page }) => {
    await signInOnWeight(page);
    await page.getByLabel('Weight (kg)').fill('72.4');
    await page.getByRole('button', { name: 'Save weight' }).click();
    await expect(dailyWeight(page)).toHaveText('72.4 kg');

    await page.getByLabel('Choose date').fill(PREVIOUS_DAY);
    await expect(page.getByText('No weight logged for this day')).toBeVisible();

    await page.getByLabel('Weight (kg)').fill('71,8');
    await page.getByRole('button', { name: 'Save weight' }).click();
    await expect(dailyWeight(page)).toHaveText('71.8 kg');

    await page.getByLabel('Choose date').fill(STORY_DAY);
    await expect(dailyWeight(page)).toHaveText('72.4 kg');
  });

  test('updating the same date replaces the row instead of duplicating', async ({
    page,
  }) => {
    await signInOnWeight(page);
    await page.getByLabel('Weight (kg)').fill('72.4');
    await page.getByRole('button', { name: 'Save weight' }).click();
    await expect(dailyWeight(page)).toHaveText('72.4 kg');

    await page.getByLabel('Weight (kg)').fill('72.6');
    await page.getByRole('button', { name: 'Update weight' }).click();
    await expect(dailyWeight(page)).toHaveText('72.6 kg');

    await page.getByRole('button', { name: 'Update weight' }).click();
    await expect(dailyWeight(page)).toHaveText('72.6 kg');
    expect(await countWeightRows(STORY_DAY)).toBe(1);
  });

  test('rejects invalid weights without writing', async ({ page }) => {
    await signInOnWeight(page);

    for (const invalid of ['', '0', '9.9', '500.1', '72.123', 'abc']) {
      await page.getByLabel('Weight (kg)').fill(invalid);
      await page.getByRole('button', { name: 'Save weight' }).click();
      await expect(page.getByRole('alert')).toHaveText(
        'Enter a weight between 10 and 500 kg'
      );
    }

    expect(await countWeightRows(STORY_DAY)).toBe(0);
  });

  test('removes a logged weight without affecting another day', async ({
    page,
  }) => {
    await signInOnWeight(page);
    await page.getByLabel('Weight (kg)').fill('72.4');
    await page.getByRole('button', { name: 'Save weight' }).click();
    await expect(dailyWeight(page)).toHaveText('72.4 kg');

    await page.getByLabel('Choose date').fill(PREVIOUS_DAY);
    await page.getByLabel('Weight (kg)').fill('71,8');
    await page.getByRole('button', { name: 'Save weight' }).click();
    await expect(dailyWeight(page)).toHaveText('71.8 kg');

    await page.getByLabel('Choose date').fill(STORY_DAY);
    await expect(dailyWeight(page)).toHaveText('72.4 kg');
    await page.getByRole('button', { name: 'Remove weight' }).click();

    await expect(page.getByText('No weight logged for this day')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Remove weight' })
    ).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Save weight' })
    ).toBeVisible();

    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Weight', exact: true })
    ).toBeVisible();
    await expect(page.getByText('No weight logged for this day')).toBeVisible();

    await page.getByLabel('Choose date').fill(PREVIOUS_DAY);
    await expect(dailyWeight(page)).toHaveText('71.8 kg');
  });

  test('shows a 7-day rolling trend and newest-first history for sparse weigh-ins', async ({
    page,
  }) => {
    await seedTrendWeights();
    await signInOnWeight(page);

    await expect(page.getByRole('button', { name: '30 days' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(page.getByText('Latest 72.0 kg')).toBeVisible();
    await expect(page.getByText('7-day average 72.2 kg')).toBeVisible();
    await expect(page.getByText('Trend \u22120.8 kg')).toBeVisible();
    await expect(
      page.getByRole('img', {
        name: 'Weight trend chart for 30 days showing 3 entries, latest 7-day average 72.2 kg',
      })
    ).toBeVisible();

    const history = page.getByRole('list', { name: 'Weight history' });
    const dates = history.locator('time');
    await expect(dates).toHaveCount(3);
    await expect(dates.nth(0)).toHaveAttribute('datetime', '2026-12-16');
    await expect(dates.nth(1)).toHaveAttribute('datetime', '2026-12-12');
    await expect(dates.nth(2)).toHaveAttribute('datetime', '2026-12-08');
    await expect(history.getByText(/1 Oct 2026/)).toHaveCount(0);
  });

  test('switches timeframes to include older history', async ({ page }) => {
    await seedTrendWeights();
    await signInOnWeight(page);

    const history = page.getByRole('list', { name: 'Weight history' });
    await expect(history.locator('time')).toHaveCount(3);
    await expect(history.getByText(/1 Oct 2026/)).toHaveCount(0);

    await page.getByRole('button', { name: '90 days' }).click();
    await expect(page.getByRole('button', { name: '90 days' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(history.locator('time')).toHaveCount(4);
    await expect(history.getByText(/1 Oct 2026/)).toBeVisible();
    await expect(page.getByText('Trend \u22121.8 kg')).toBeVisible();
    await expect(
      page.getByRole('img', {
        name: 'Weight trend chart for 90 days showing 4 entries, latest 7-day average 72.2 kg',
      })
    ).toBeVisible();

    await page.getByRole('button', { name: 'All' }).click();
    await expect(page.getByRole('button', { name: 'All' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(history.locator('time')).toHaveCount(4);
    await expect(history.getByText(/1 Oct 2026/)).toBeVisible();
    await expect(page.getByText('Latest 72.0 kg')).toBeVisible();
  });

  test('selects a past history row and updates the trend live', async ({
    page,
  }) => {
    await seedTrendWeights();
    await signInOnWeight(page);

    await page.getByRole('button', { name: /12 Dec 2026/ }).click();
    await expect(page.getByLabel('Choose date')).toHaveValue('2026-12-12');
    await expect(page.getByLabel('Weight (kg)')).toHaveValue('72.4');
    await expect(dailyWeight(page)).toHaveText('72.4 kg');

    await page.getByLabel('Weight (kg)').fill('72.0');
    await page.getByRole('button', { name: 'Update weight' }).click();
    await expect(dailyWeight(page)).toHaveText('72.0 kg');
    await expect(page.getByText('7-day average 72.0 kg')).toBeVisible();
    await expect(
      page.getByRole('button', { name: /12 Dec 2026/ })
    ).toContainText('72.0 kg');
  });

  test('guides empty and single-entry trend states', async ({ page }) => {
    await signInOnWeight(page);
    await expect(
      page.getByText('Log your first weight to start seeing your trend.')
    ).toBeVisible();
    await expect(
      page.getByRole('list', { name: 'Weight history' })
    ).toHaveCount(0);

    await page.getByLabel('Weight (kg)').fill('72.0');
    await page.getByRole('button', { name: 'Save weight' }).click();
    await expect(
      page.getByText('Log one more day to see your 7-day trend line.')
    ).toBeVisible();
    await expect(
      page.getByRole('list', { name: 'Weight history' }).locator('time')
    ).toHaveCount(1);
  });

  test('signed-out /weight redirects through sign-in and returns after signing in', async ({
    page,
  }) => {
    await page.goto('/weight');
    await expect(page).toHaveURL('/sign-in?redirect=%2Fweight');
    await expect(page.getByRole('navigation', { name: 'Primary' })).toHaveCount(
      0
    );

    await page.getByLabel('Email').fill(TEST_EMAIL);
    await page.getByLabel('Password').fill(TEST_PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page).toHaveURL('/weight');
    await expect(
      page.getByRole('heading', { name: 'Weight', exact: true })
    ).toBeVisible();
  });
});
