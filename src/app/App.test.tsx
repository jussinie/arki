import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { App } from './App';

const auth = vi.hoisted(() => ({
  getSession: vi.fn(),
  signInWithPassword: vi.fn(),
  signOut: vi.fn(),
}));

const db = vi.hoisted(() => {
  const rows: Array<{ id: string; amount_ml: number; local_date: string }> = [];
  const goalRows: Array<{
    user_id: string;
    local_date: string;
    goal_ml: number;
    single_day: boolean;
  }> = [];
  const goalUpserts: Array<{
    user_id: string;
    local_date: string;
    goal_ml: number;
    single_day: boolean;
  }> = [];
  const weightRows: Array<{
    user_id: string;
    local_date: string;
    weight_grams: number;
  }> = [];
  const weightUpserts: Array<{
    user_id: string;
    local_date: string;
    weight_grams: number;
  }> = [];

  const from = vi.fn((table: string) => {
    if (table === 'weight_entries') {
      return {
        select: (columns: string) => {
          if (columns !== 'local_date, weight_grams') {
            throw new Error(`Unexpected columns ${columns}`);
          }
          return {
            order: async () => ({
              data: [...weightRows]
                .sort((a, b) => a.local_date.localeCompare(b.local_date))
                .map(({ local_date, weight_grams }) => ({
                  local_date,
                  weight_grams,
                })),
              error: null,
            }),
          };
        },
        upsert: (
          payload: {
            user_id: string;
            local_date: string;
            weight_grams: number;
          },
          _options?: { onConflict?: string }
        ) => {
          weightUpserts.push({ ...payload });
          return {
            select: () => ({
              single: async () => {
                const existing = weightRows.find(
                  (row) =>
                    row.user_id === payload.user_id &&
                    row.local_date === payload.local_date
                );
                if (existing) {
                  existing.weight_grams = payload.weight_grams;
                } else {
                  weightRows.push({ ...payload });
                }
                return {
                  data: {
                    local_date: payload.local_date,
                    weight_grams: payload.weight_grams,
                  },
                  error: null,
                };
              },
            }),
          };
        },
      };
    }

    if (table === 'water_goals') {
      return {
        select: (columns: string) => {
          if (columns !== 'local_date, goal_ml, single_day') {
            throw new Error(`Unexpected columns ${columns}`);
          }
          return {
            order: async () => ({
              data: [...goalRows]
                .sort((a, b) => a.local_date.localeCompare(b.local_date))
                .map(({ local_date, goal_ml, single_day }) => ({
                  local_date,
                  goal_ml,
                  single_day,
                })),
              error: null,
            }),
          };
        },
        upsert: (
          payload: {
            user_id: string;
            local_date: string;
            goal_ml: number;
            single_day: boolean;
          },
          _options?: { onConflict?: string }
        ) => {
          goalUpserts.push({ ...payload });
          return {
            select: () => ({
              single: async () => {
                const existing = goalRows.find(
                  (row) =>
                    row.user_id === payload.user_id &&
                    row.local_date === payload.local_date &&
                    row.single_day === payload.single_day
                );
                if (existing) {
                  existing.goal_ml = payload.goal_ml;
                } else {
                  goalRows.push({ ...payload });
                }
                return {
                  data: {
                    local_date: payload.local_date,
                    goal_ml: payload.goal_ml,
                    single_day: payload.single_day,
                  },
                  error: null,
                };
              },
            }),
          };
        },
      };
    }

    return {
      select: () => ({
        maybeSingle: async () => ({ data: null, error: null }),
        eq: (column: 'local_date' | 'id', value: string) => {
          const filtered = rows.filter((row) => row[column] === value);
          return {
            order: async () => ({ data: [...filtered], error: null }),
            single: async () => ({
              data: filtered[0] ?? null,
              error: filtered[0] ? null : new Error('Row not found'),
            }),
          };
        },
      }),
      upsert: (
        payload: { id: string; amount_ml: number; local_date: string },
        options?: { ignoreDuplicates?: boolean }
      ) => ({
        select: () => ({
          maybeSingle: async () => {
            const existing = rows.find((row) => row.id === payload.id);
            if (existing) {
              return options?.ignoreDuplicates
                ? { data: null, error: null }
                : { data: existing, error: null };
            }
            const stored = { ...payload };
            rows.push(stored);
            return { data: stored, error: null };
          },
        }),
      }),
    };
  });

  return {
    from,
    seed(
      nextRows: Array<{ id: string; amount_ml: number; local_date: string }>
    ) {
      rows.push(...nextRows);
    },
    seedGoal(localDate: string, goalMl = 2000, singleDay = false) {
      goalRows.push({
        user_id: 'synthetic-user',
        local_date: localDate,
        goal_ml: goalMl,
        single_day: singleDay,
      });
    },
    seedWeight(localDate: string, weightGrams: number) {
      weightRows.push({
        user_id: 'synthetic-user',
        local_date: localDate,
        weight_grams: weightGrams,
      });
    },
    goalUpserts,
    weightUpserts,
    reset() {
      rows.length = 0;
      goalRows.length = 0;
      goalUpserts.length = 0;
      weightRows.length = 0;
      weightUpserts.length = 0;
      from.mockClear();
    },
  };
});

vi.mock('../shared/supabase', () => ({ supabase: { auth, from: db.from } }));

const user = { id: 'synthetic-user', email: 'test@example.com' };

beforeEach(() => {
  vi.resetAllMocks();
  db.reset();
  window.history.replaceState(null, '', '/');
  auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
});

describe('App', () => {
  it('shows the sign-in page when signed out', async () => {
    render(<App />);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Arki' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Sign in' })
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toBeRequired();
    expect(screen.getByLabelText('Password')).toHaveAttribute(
      'type',
      'password'
    );
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /^1 dl$/ })
    ).not.toBeInTheDocument();
  });

  it('shows Today and the authenticated email after signing in', async () => {
    auth.signInWithPassword.mockResolvedValue({ data: { user }, error: null });
    render(<App />);

    fireEvent.change(await screen.findByLabelText('Email'), {
      target: { value: user.email },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'synthetic-password' },
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Sign in' }));

    expect(
      await screen.findByRole('heading', { name: 'Today' })
    ).toBeInTheDocument();
    expect(screen.getByText(user.email)).toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  });

  it('adds 2 dl of water on today after sign-in', async () => {
    auth.getSession.mockResolvedValue({
      data: { session: { user } },
      error: null,
    });
    // ARK-49 removed the implicit default goal, so the orb needs a stored one.
    db.seedGoal('2026-11-01');
    render(<App localDate="2026-11-20" />);

    expect(
      await screen.findByRole('heading', { name: 'Today' })
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Choose date')).toHaveValue('2026-11-20');
    expect(await screen.findByText('0 L', { exact: true })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^2 dl$/ }));
    expect(
      await screen.findByText('0.2 L', { exact: true })
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'Water entries' }))
        .getAllByRole('listitem')
        .map((item) => item.textContent?.replace(/\s+/g, ' ').trim())
    ).toEqual(['200 ml']);
  });

  it('lists restored water entries and the local_date total on Today', async () => {
    db.seed([
      { id: 'entry-200', amount_ml: 200, local_date: '2026-11-20' },
      { id: 'entry-500', amount_ml: 500, local_date: '2026-11-20' },
      { id: 'other-day', amount_ml: 999, local_date: '2026-11-21' },
    ]);
    db.seedGoal('2026-11-01');
    auth.getSession.mockResolvedValue({
      data: { session: { user } },
      error: null,
    });
    render(<App localDate="2026-11-20" />);

    expect(
      await screen.findByRole('heading', { name: 'Today' })
    ).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Water entries' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent?.replace(/\s+/g, ' ').trim())
    ).toEqual(['200 ml', '500 ml']);
    const orb = await screen.findByRole('progressbar', {
      name: 'Daily water goal',
    });
    expect(orb).toHaveAttribute('aria-valuetext', '700 ml of 2 L');
    expect(screen.getByText('0.7 L', { exact: true })).toBeInTheDocument();
    expect(
      screen.queryByText('999 ml', { exact: true })
    ).not.toBeInTheDocument();
  });

  it('restores Today from an existing session', async () => {
    auth.getSession.mockResolvedValue({
      data: { session: { user } },
      error: null,
    });
    render(<App />);

    expect(
      await screen.findByRole('heading', { name: 'Today' })
    ).toBeInTheDocument();
    expect(screen.getByText(user.email)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled();
  });

  it('keeps Today visible and shows an error when sign-out fails', async () => {
    auth.getSession.mockResolvedValue({
      data: { session: { user } },
      error: null,
    });
    auth.signOut.mockResolvedValue({ error: new Error('nope') });
    render(<App />);

    expect(
      await screen.findByRole('heading', { name: 'Today' })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not sign out. Try again.'
    );
    expect(screen.getByRole('heading', { name: 'Today' })).toBeInTheDocument();
    expect(screen.getByText(user.email)).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { level: 2, name: 'Sign in' })
    ).not.toBeInTheDocument();
  });

  it('disables Sign out while the request is in flight', async () => {
    auth.getSession.mockResolvedValue({
      data: { session: { user } },
      error: null,
    });
    let releaseSignOut: (() => void) | undefined;
    auth.signOut.mockImplementation(
      () =>
        new Promise((resolve) => {
          releaseSignOut = () => resolve({ error: null });
        })
    );
    render(<App />);

    expect(
      await screen.findByRole('button', { name: 'Sign out' })
    ).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Sign out' })).toBeDisabled();
    });
    expect(screen.getByRole('heading', { name: 'Today' })).toBeInTheDocument();

    auth.getSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });
    releaseSignOut?.();
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Sign in' })
    ).toBeInTheDocument();
  });

  it('returns to the sign-in page after sign-out', async () => {
    let signedIn = true;
    auth.getSession.mockImplementation(async () => ({
      data: { session: signedIn ? { user } : null },
      error: null,
    }));
    auth.signOut.mockImplementation(async () => {
      signedIn = false;
      return { error: null };
    });
    render(<App />);

    expect(
      await screen.findByRole('heading', { name: 'Today' })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Sign in' })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Today' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Sign out' })
    ).not.toBeInTheDocument();
  });

  it('redirects signed-out users from / to /sign-in', async () => {
    window.history.replaceState(null, '', '/');
    render(<App />);

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Sign in' })
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe('/sign-in');
    expect(window.location.search).toBe('');
  });

  it('bounces signed-out deep links to /sign-in and returns after sign-in', async () => {
    window.history.replaceState(null, '', '/days/2026-11-19?tab=water');
    auth.signInWithPassword.mockResolvedValue({ data: { user }, error: null });
    render(<App />);

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Sign in' })
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe('/sign-in');
    expect(window.location.search).toBe(
      '?redirect=%2Fdays%2F2026-11-19%3Ftab%3Dwater'
    );

    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: user.email },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'synthetic-password' },
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Sign in' }));

    expect(
      await screen.findByRole('heading', { name: 'Today' })
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe('/days/2026-11-19');
    expect(window.location.search).toBe('?tab=water');
  });

  it('ignores unsafe redirect targets and sends signed-in users to /', async () => {
    window.history.replaceState(
      null,
      '',
      '/sign-in?redirect=https%3A%2F%2Fevil.example'
    );
    auth.signInWithPassword.mockResolvedValue({ data: { user }, error: null });
    render(<App />);

    fireEvent.change(await screen.findByLabelText('Email'), {
      target: { value: user.email },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'synthetic-password' },
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Sign in' }));

    expect(
      await screen.findByRole('heading', { name: 'Today' })
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe('/');
    expect(window.location.search).toBe('');
  });

  it('redirects already signed-in users away from /sign-in to /', async () => {
    window.history.replaceState(null, '', '/sign-in');
    auth.getSession.mockResolvedValue({
      data: { session: { user } },
      error: null,
    });
    render(<App />);

    expect(
      await screen.findByRole('heading', { name: 'Today' })
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe('/');
  });

  it('redirects to clean /sign-in without carrying deep-link params after sign-out', async () => {
    window.history.replaceState(null, '', '/days/2026-11-19');
    let signedIn = true;
    auth.getSession.mockImplementation(async () => ({
      data: { session: signedIn ? { user } : null },
      error: null,
    }));
    auth.signOut.mockImplementation(async () => {
      signedIn = false;
      return { error: null };
    });
    render(<App />);

    expect(
      await screen.findByRole('heading', { name: 'Today' })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Sign in' })
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe('/sign-in');
    expect(window.location.search).toBe('');

    // After sign-out settles, a subsequent deep-link navigation via popstate
    // must still preserve the requested path in ?redirect=.
    window.history.pushState(null, '', '/library?q=oats');
    fireEvent(window, new PopStateEvent('popstate'));

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Sign in' })
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe('/sign-in');
    expect(window.location.search).toBe('?redirect=%2Flibrary%3Fq%3Doats');
  });
});

describe('day navigation', () => {
  beforeEach(() => {
    auth.getSession.mockResolvedValue({
      data: { session: { user } },
      error: null,
    });
  });

  it('shows today, both arrows, and a native calendar picker when signed in', async () => {
    render(<App localDate="2026-11-20" />);

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Today' })
    ).toBeInTheDocument();
    const picker = screen.getByLabelText('Choose date');
    expect(picker).toHaveAttribute('type', 'date');
    expect(picker).toHaveValue('2026-11-20');
    expect(screen.getByRole('button', { name: 'Previous day' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Next day' })).toBeEnabled();
    expect(
      screen.queryByRole('button', { name: 'Today' })
    ).not.toBeInTheDocument();
  });

  it('steps backward and forward into the future and jumps back to today', async () => {
    render(<App localDate="2026-11-20" />);
    await screen.findByRole('heading', { level: 2, name: 'Today' });

    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    expect(screen.getByLabelText('Choose date')).toHaveValue('2026-11-19');
    expect(
      screen.queryByRole('heading', { level: 2, name: 'Today' })
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Today' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Next day' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next day' }));
    expect(screen.getByLabelText('Choose date')).toHaveValue('2026-11-21');

    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(screen.getByLabelText('Choose date')).toHaveValue('2026-11-20');
    expect(
      screen.getByRole('heading', { level: 2, name: 'Today' })
    ).toBeInTheDocument();
  });

  it('loads and adds water for the picked day without changing today', async () => {
    // ARK-49 removed the implicit default goal, so the orb needs a stored one
    // covering both the picked day and today.
    db.seedGoal('2026-11-01');
    render(<App localDate="2026-11-20" />);
    await screen.findByText('0 L', { exact: true });
    fireEvent.click(screen.getByRole('button', { name: /^2 dl$/ }));
    await screen.findByText('0.2 L', { exact: true });
    expect(
      within(screen.getByRole('list', { name: 'Water entries' }))
        .getAllByRole('listitem')
        .map((item) => item.textContent?.replace(/\s+/g, ' ').trim())
    ).toEqual(['200 ml']);

    fireEvent.change(screen.getByLabelText('Choose date'), {
      target: { value: '2026-11-15' },
    });
    expect(screen.getByLabelText('Choose date')).toHaveValue('2026-11-15');
    expect(await screen.findByText('0 L', { exact: true })).toBeInTheDocument();
    expect(
      screen.queryByRole('list', { name: 'Water entries' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('200 ml', { exact: true })
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Day's water total")).not.toBeInTheDocument();
    expect(screen.queryByText("Today's water total")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^3 dl$/ }));
    expect(
      await screen.findByText('0.3 L', { exact: true })
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'Water entries' }))
        .getAllByRole('listitem')
        .map((item) => item.textContent?.replace(/\s+/g, ' ').trim())
    ).toEqual(['300 ml']);

    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(
      await screen.findByText('0.2 L', { exact: true })
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'Water entries' }))
        .getAllByRole('listitem')
        .map((item) => item.textContent?.replace(/\s+/g, ' ').trim())
    ).toEqual(['200 ml']);
    expect(
      screen.queryByText('300 ml', { exact: true })
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Choose date'), {
      target: { value: '2026-11-15' },
    });
    expect(
      await screen.findByText('0.3 L', { exact: true })
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'Water entries' }))
        .getAllByRole('listitem')
        .map((item) => item.textContent?.replace(/\s+/g, ' ').trim())
    ).toEqual(['300 ml']);
    expect(
      screen.queryByText('200 ml', { exact: true })
    ).not.toBeInTheDocument();
  });

  it('keeps the selected day when the calendar is cleared or receives an invalid date', async () => {
    render(<App localDate="2026-11-20" />);
    await screen.findByRole('heading', { level: 2, name: 'Today' });

    for (const value of ['', '2026-02-30', 'not-a-date']) {
      fireEvent.change(screen.getByLabelText('Choose date'), {
        target: { value },
      });
      expect(
        screen.getByRole('heading', { level: 2, name: 'Today' })
      ).toBeInTheDocument();
      expect(screen.getByLabelText('Choose date')).toHaveValue('2026-11-20');
    }
  });

  it('hides day navigation when signed out', async () => {
    auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
    render(<App localDate="2026-11-20" />);
    await screen.findByRole('heading', { level: 2, name: 'Sign in' });

    expect(screen.queryByLabelText('Choose date')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Previous day' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Next day' })
    ).not.toBeInTheDocument();
  });
});

describe('selected-day presentation', () => {
  it('formats the selected heading without changing the current URL', async () => {
    auth.getSession.mockResolvedValue({
      data: { session: { user } },
      error: null,
    });
    render(<App localDate="2026-11-20" />);
    await screen.findByRole('heading', { level: 2, name: 'Today' });

    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    expect(
      screen.getByRole('heading', { level: 2, name: 'Thu, 19 Nov 2026' })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next day' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next day' }));
    expect(
      screen.getByRole('heading', { level: 2, name: 'Sat, 21 Nov 2026' })
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Choose date'), {
      target: { value: '2026-11-15' },
    });
    expect(
      screen.getByRole('heading', { level: 2, name: 'Sun, 15 Nov 2026' })
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe('/');
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('');
  });
});

describe('app navigation', () => {
  beforeEach(() => {
    auth.getSession.mockResolvedValue({
      data: { session: { user } },
      error: null,
    });
  });

  it('shows the Water, Food, and Settings tabs with Water current on the Today view', async () => {
    render(<App localDate="2026-11-20" />);

    await screen.findByRole('heading', { name: 'Today' });
    expect(
      screen.getByRole('navigation', { name: 'Primary' })
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Water' })).toHaveAttribute(
      'aria-current',
      'page'
    );
    expect(screen.getByRole('link', { name: 'Food' })).not.toHaveAttribute(
      'aria-current'
    );
    expect(screen.getByRole('link', { name: 'Settings' })).not.toHaveAttribute(
      'aria-current'
    );
    expect(screen.getByRole('link', { name: 'Weight' })).not.toHaveAttribute(
      'aria-current'
    );
  });

  it('switches to the Food stub page and back to the Water view', async () => {
    render(<App localDate="2026-11-20" />);
    await screen.findByRole('heading', { name: 'Today' });

    fireEvent.click(screen.getByRole('link', { name: 'Food' }));

    expect(
      await screen.findByRole('heading', { name: 'Food' })
    ).toBeInTheDocument();
    expect(screen.getByText('Work in progress')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Today' })
    ).not.toBeInTheDocument();
    expect(window.location.pathname).toBe('/food');
    expect(screen.getByRole('link', { name: 'Food' })).toHaveAttribute(
      'aria-current',
      'page'
    );

    fireEvent.click(screen.getByRole('link', { name: 'Water' }));

    expect(
      await screen.findByRole('heading', { name: 'Today' })
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe('/');
  });

  it('renders the Weight tab with the daily weigh-in form from the /weight path', async () => {
    window.history.replaceState(null, '', '/weight');
    render(<App localDate="2026-12-16" />);

    expect(
      await screen.findByRole('heading', { name: 'Weight' })
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Choose date')).toHaveValue('2026-12-16');
    expect(
      await screen.findByText('No weight logged for this day')
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Weight (kg)')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Save weight' })
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Weight' })).toHaveAttribute(
      'aria-current',
      'page'
    );
    expect(
      screen.queryByRole('heading', { name: 'Today' })
    ).not.toBeInTheDocument();
  });

  it('shows a stored weight on the Weight tab', async () => {
    db.seedWeight('2026-12-16', 72400);
    window.history.replaceState(null, '', '/weight');
    render(<App localDate="2026-12-16" />);

    expect(
      await screen.findByText('72.4 kg', { selector: '.weight-tracker__value' })
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Weight (kg)')).toHaveValue('72.4');
    expect(
      screen.getByRole('button', { name: 'Update weight' })
    ).toBeInTheDocument();
  });

  it('renders the Settings page with the water goal editor from the /settings path', async () => {
    window.history.replaceState(null, '', '/settings');
    render(<App localDate="2026-11-20" />);

    expect(
      await screen.findByRole('heading', { name: 'Settings' })
    ).toBeInTheDocument();
    expect(screen.queryByText('Work in progress')).not.toBeInTheDocument();
    expect(await screen.findByLabelText('Goal date')).toHaveValue('2026-11-20');
    expect(
      await screen.findByLabelText('Daily water goal (L)')
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Save goal' })
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute(
      'aria-current',
      'page'
    );
  });

  it('follows popstate navigation between tabs', async () => {
    render(<App localDate="2026-11-20" />);
    await screen.findByRole('heading', { name: 'Today' });

    window.history.pushState(null, '', '/food');
    fireEvent(window, new PopStateEvent('popstate'));

    expect(
      await screen.findByRole('heading', { name: 'Food' })
    ).toBeInTheDocument();

    window.history.pushState(null, '', '/settings');
    fireEvent(window, new PopStateEvent('popstate'));

    expect(
      await screen.findByRole('heading', { name: 'Settings' })
    ).toBeInTheDocument();
  });

  it('keeps day deep links on the Water tab', async () => {
    window.history.replaceState(null, '', '/days/2026-11-19?tab=water');
    render(<App />);

    await screen.findByRole('heading', { name: 'Today' });
    expect(screen.getByRole('link', { name: 'Water' })).toHaveAttribute(
      'aria-current',
      'page'
    );
    expect(
      screen.queryByRole('heading', { name: 'Food' })
    ).not.toBeInTheDocument();
  });

  it('hides the tab bar when signed out', async () => {
    auth.getSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });
    render(<App localDate="2026-11-20" />);

    await screen.findByRole('heading', { level: 2, name: 'Sign in' });

    expect(
      screen.queryByRole('navigation', { name: 'Primary' })
    ).not.toBeInTheDocument();
  });

  it('returns to the Food stub page after signing in from a /food deep link', async () => {
    window.history.replaceState(null, '', '/food');
    auth.getSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });
    auth.signInWithPassword.mockResolvedValue({ data: { user }, error: null });
    render(<App localDate="2026-11-20" />);

    await screen.findByRole('heading', { level: 2, name: 'Sign in' });
    expect(window.location.search).toBe('?redirect=%2Ffood');

    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: user.email },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'synthetic-password' },
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Sign in' }));

    expect(
      await screen.findByRole('heading', { name: 'Food' })
    ).toBeInTheDocument();
    expect(screen.getByText('Work in progress')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/food');
  });

  it('bounces signed-out /settings deep links to /sign-in and returns after sign-in', async () => {
    window.history.replaceState(null, '', '/settings');
    auth.getSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });
    auth.signInWithPassword.mockResolvedValue({ data: { user }, error: null });
    render(<App localDate="2026-11-20" />);

    await screen.findByRole('heading', { level: 2, name: 'Sign in' });
    expect(window.location.search).toBe('?redirect=%2Fsettings');

    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: user.email },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'synthetic-password' },
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Sign in' }));

    // A successful sign-in persists the session, and the Settings page adds a
    // session observer whose stale refetch must see it, like real Supabase.
    auth.getSession.mockResolvedValue({
      data: { session: { user } },
      error: null,
    });

    expect(
      await screen.findByRole('heading', { name: 'Settings' })
    ).toBeInTheDocument();
    expect(
      await screen.findByLabelText('Daily water goal (L)')
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe('/settings');
  });

  it('sends an already signed-in user from a Weight redirect to the Weight tab', async () => {
    window.history.replaceState(null, '', '/sign-in?redirect=%2Fweight');
    render(<App localDate="2026-12-16" />);

    expect(
      await screen.findByRole('heading', { name: 'Weight' })
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe('/weight');
    expect(window.location.search).toBe('');
    expect(screen.getByRole('link', { name: 'Weight' })).toHaveAttribute(
      'aria-current',
      'page'
    );
  });

  it('sends an already signed-in user from a Food redirect to the Food stub', async () => {
    window.history.replaceState(null, '', '/sign-in?redirect=%2Ffood');
    render(<App localDate="2026-11-20" />);

    expect(
      await screen.findByRole('heading', { name: 'Food' })
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe('/food');
    expect(window.location.search).toBe('');
    expect(screen.getByRole('link', { name: 'Food' })).toHaveAttribute(
      'aria-current',
      'page'
    );
  });

  it('bounces signed-out /weight deep links to /sign-in and returns after sign-in', async () => {
    window.history.replaceState(null, '', '/weight');
    auth.getSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });
    auth.signInWithPassword.mockResolvedValue({ data: { user }, error: null });
    render(<App localDate="2026-12-16" />);

    await screen.findByRole('heading', { level: 2, name: 'Sign in' });
    expect(window.location.search).toBe('?redirect=%2Fweight');

    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: user.email },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'synthetic-password' },
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Sign in' }));

    auth.getSession.mockResolvedValue({
      data: { session: { user } },
      error: null,
    });

    expect(
      await screen.findByRole('heading', { name: 'Weight' })
    ).toBeInTheDocument();
    expect(await screen.findByLabelText('Weight (kg)')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/weight');
  });

  it('sends an already signed-in user from a Settings redirect to the Settings stub', async () => {
    window.history.replaceState(null, '', '/sign-in?redirect=%2Fsettings');
    render(<App localDate="2026-11-20" />);

    expect(
      await screen.findByRole('heading', { name: 'Settings' })
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe('/settings');
    expect(window.location.search).toBe('');
  });

  it('keeps the Food return path when sign-in fails so a retry can return to /food', async () => {
    window.history.replaceState(null, '', '/food');
    auth.getSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });
    auth.signInWithPassword
      .mockResolvedValueOnce({
        data: { user: null },
        error: new Error('Invalid login credentials'),
      })
      .mockResolvedValueOnce({ data: { user }, error: null });
    render(<App localDate="2026-11-20" />);

    await screen.findByRole('heading', { level: 2, name: 'Sign in' });
    expect(window.location.search).toBe('?redirect=%2Ffood');

    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: user.email },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'wrong-password' },
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Sign in' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    });
    expect(
      screen.getByRole('heading', { level: 2, name: 'Sign in' })
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe('/sign-in');
    expect(window.location.search).toBe('?redirect=%2Ffood');
    expect(
      screen.queryByRole('heading', { name: 'Food' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Today' })
    ).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'synthetic-password' },
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Sign in' }));

    expect(
      await screen.findByRole('heading', { name: 'Food' })
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe('/food');
    expect(window.location.search).toBe('');
  });

  it('does not treat lookalike paths as the Food or Settings tabs', async () => {
    for (const path of [
      '/foodie',
      '/FOOD',
      '/food-log',
      '/settingsx',
      '/weighty',
      '/WEIGHT',
    ]) {
      window.history.replaceState(null, '', path);
      const { unmount } = render(<App localDate="2026-11-20" />);

      expect(
        await screen.findByRole('heading', { name: 'Today' })
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('heading', { name: 'Food' })
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('heading', { name: 'Settings' })
      ).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Water' })).toHaveAttribute(
        'aria-current',
        'page'
      );
      unmount();
    }
  });

  it('renders the Food stub for nested /food paths without day navigation', async () => {
    window.history.replaceState(null, '', '/food/log');
    render(<App localDate="2026-11-20" />);

    expect(
      await screen.findByRole('heading', { name: 'Food' })
    ).toBeInTheDocument();
    expect(screen.getByText('Work in progress')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Food' })).toHaveAttribute(
      'aria-current',
      'page'
    );
    expect(screen.queryByLabelText('Choose date')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Today' })
    ).not.toBeInTheDocument();
  });

  it('signs out from the Settings tab to a clean /sign-in without a tab redirect', async () => {
    window.history.replaceState(null, '', '/settings');
    let signedIn = true;
    auth.getSession.mockImplementation(async () => ({
      data: { session: signedIn ? { user } : null },
      error: null,
    }));
    auth.signOut.mockImplementation(async () => {
      signedIn = false;
      return { error: null };
    });
    render(<App localDate="2026-11-20" />);

    expect(
      await screen.findByRole('heading', { name: 'Settings' })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Sign in' })
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe('/sign-in');
    expect(window.location.search).toBe('');
    expect(
      screen.queryByRole('navigation', { name: 'Primary' })
    ).not.toBeInTheDocument();
  });

  it('keeps app identity and sign-out on the Food and Settings stubs', async () => {
    render(<App localDate="2026-11-20" />);
    await screen.findByRole('heading', { name: 'Today' });

    fireEvent.click(screen.getByRole('link', { name: 'Food' }));
    expect(
      await screen.findByRole('heading', { name: 'Food' })
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Arki' })).toBeInTheDocument();
    expect(screen.getByText(user.email)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled();

    fireEvent.click(screen.getByRole('link', { name: 'Settings' }));
    expect(
      await screen.findByRole('heading', { name: 'Settings' })
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Arki' })).toBeInTheDocument();
    expect(screen.getByText(user.email)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled();
  });

  it('keeps the selected day when switching to Food and back to Water', async () => {
    render(<App localDate="2026-11-20" />);
    await screen.findByRole('heading', { name: 'Today' });
    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    expect(screen.getByLabelText('Choose date')).toHaveValue('2026-11-19');

    fireEvent.click(screen.getByRole('link', { name: 'Food' }));
    expect(
      await screen.findByRole('heading', { name: 'Food' })
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Choose date')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('link', { name: 'Water' }));
    expect(
      await screen.findByRole('heading', { name: 'Thu, 19 Nov 2026' })
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Choose date')).toHaveValue('2026-11-19');
  });

  it('does not stack a history entry when the current tab is clicked again', async () => {
    render(<App localDate="2026-11-20" />);
    await screen.findByRole('heading', { name: 'Today' });
    fireEvent.click(screen.getByRole('link', { name: 'Food' }));
    expect(
      await screen.findByRole('heading', { name: 'Food' })
    ).toBeInTheDocument();

    const pushState = vi.spyOn(window.history, 'pushState');
    fireEvent.click(screen.getByRole('link', { name: 'Food' }));

    expect(pushState).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/food');
    expect(screen.getByRole('heading', { name: 'Food' })).toBeInTheDocument();
    pushState.mockRestore();
  });

  it('signs out from the Food tab to a clean /sign-in without a tab redirect', async () => {
    window.history.replaceState(null, '', '/food');
    let signedIn = true;
    auth.getSession.mockImplementation(async () => ({
      data: { session: signedIn ? { user } : null },
      error: null,
    }));
    auth.signOut.mockImplementation(async () => {
      signedIn = false;
      return { error: null };
    });
    render(<App localDate="2026-11-20" />);

    expect(
      await screen.findByRole('heading', { name: 'Food' })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Sign in' })
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe('/sign-in');
    expect(window.location.search).toBe('');
    expect(
      screen.queryByRole('navigation', { name: 'Primary' })
    ).not.toBeInTheDocument();
  });
});

describe('water goal in Settings', () => {
  beforeEach(() => {
    auth.getSession.mockResolvedValue({
      data: { session: { user } },
      error: null,
    });
  });

  it('keeps the Settings goal date on today after Water is on a past day, and saves a change point for today', async () => {
    render(<App localDate="2026-11-20" />);
    await screen.findByRole('heading', { name: 'Today' });
    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    expect(screen.getByLabelText('Choose date')).toHaveValue('2026-11-19');

    fireEvent.click(screen.getByRole('link', { name: 'Settings' }));
    expect(await screen.findByLabelText('Goal date')).toHaveValue('2026-11-20');
    expect(
      screen.getByText(
        'Applies every day from Fri, 20 Nov 2026 until you change it.'
      )
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Daily water goal (L)'), {
      target: { value: '2.5' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save goal' }));
    await waitFor(() => expect(db.goalUpserts).toHaveLength(1));

    expect(db.goalUpserts).toEqual([
      {
        user_id: 'synthetic-user',
        local_date: '2026-11-20',
        goal_ml: 2500,
        single_day: false,
      },
    ]);
  });

  it('does not rewrite today when Settings corrects a past change-point day', async () => {
    db.seedGoal('2026-11-19', 2500);
    render(<App localDate="2026-11-20" />);

    expect(
      await screen.findByRole('progressbar', { name: 'Daily water goal' })
    ).toHaveAttribute('aria-valuemax', '2500');

    fireEvent.click(screen.getByRole('link', { name: 'Settings' }));
    fireEvent.change(await screen.findByLabelText('Goal date'), {
      target: { value: '2026-11-19' },
    });
    expect(
      screen.getByText('Applies only to Thu, 19 Nov 2026.')
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Daily water goal (L)')).toHaveValue('2.5');

    fireEvent.change(screen.getByLabelText('Daily water goal (L)'), {
      target: { value: '1.5' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save goal' }));
    await waitFor(() => expect(db.goalUpserts).toHaveLength(1));
    expect(db.goalUpserts).toEqual([
      {
        user_id: 'synthetic-user',
        local_date: '2026-11-19',
        goal_ml: 1500,
        single_day: true,
      },
    ]);

    fireEvent.click(screen.getByRole('link', { name: 'Water' }));
    expect(
      await screen.findByRole('progressbar', { name: 'Daily water goal' })
    ).toHaveAttribute('aria-valuemax', '2500');

    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    expect(
      await screen.findByRole('progressbar', { name: 'Daily water goal' })
    ).toHaveAttribute('aria-valuemax', '1500');
  });

  it('shows a goal saved for today on the Water tab', async () => {
    render(<App localDate="2026-11-20" />);
    expect(
      await screen.findByText('No water goal set. Set one in Settings.')
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('link', { name: 'Settings' }));
    fireEvent.change(await screen.findByLabelText('Daily water goal (L)'), {
      target: { value: '2.5' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save goal' }));
    expect(await screen.findByLabelText('Daily water goal (L)')).toHaveValue(
      '2.5'
    );

    fireEvent.click(screen.getByRole('link', { name: 'Water' }));
    const orb = await screen.findByRole('progressbar', {
      name: 'Daily water goal',
    });
    expect(orb).toHaveAttribute('aria-valuemax', '2500');
    expect(orb).toHaveAttribute('aria-valuetext', '0 ml of 2.5 L');
  });

  it('does not apply a future-dated Settings save to today', async () => {
    render(<App localDate="2026-11-20" />);
    await screen.findByText('No water goal set. Set one in Settings.');

    fireEvent.click(screen.getByRole('link', { name: 'Settings' }));
    fireEvent.change(await screen.findByLabelText('Goal date'), {
      target: { value: '2026-12-01' },
    });
    fireEvent.change(screen.getByLabelText('Daily water goal (L)'), {
      target: { value: '3' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save goal' }));
    expect(await screen.findByLabelText('Daily water goal (L)')).toHaveValue(
      '3'
    );

    fireEvent.click(screen.getByRole('link', { name: 'Water' }));
    expect(
      await screen.findByText('No water goal set. Set one in Settings.')
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('progressbar', { name: 'Daily water goal' })
    ).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Choose date'), {
      target: { value: '2026-12-01' },
    });
    expect(
      await screen.findByRole('progressbar', { name: 'Daily water goal' })
    ).toHaveAttribute('aria-valuemax', '3000');

    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(
      await screen.findByText('No water goal set. Set one in Settings.')
    ).toBeInTheDocument();
  });
});
