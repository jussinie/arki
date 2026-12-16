import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  FOOD_PATH,
  SETTINGS_PATH,
  SIGN_IN_PATH,
  TODAY_PATH,
  WEIGHT_PATH,
  buildSignInUrl,
  getGuardRedirect,
  resolveAppTab,
  resolvePostSignInPath,
  sanitizeReturnPath,
} from './routing';

describe('sanitizeReturnPath', () => {
  it('accepts safe same-origin relative paths with query strings and hashes', () => {
    expect(sanitizeReturnPath('/')).toBe('/');
    expect(sanitizeReturnPath('/days/2026-11-19')).toBe('/days/2026-11-19');
    expect(sanitizeReturnPath('/library?q=oats&page=2')).toBe(
      '/library?q=oats&page=2'
    );
    expect(sanitizeReturnPath('/days/2026-11-19#water')).toBe(
      '/days/2026-11-19#water'
    );
    expect(sanitizeReturnPath('/food')).toBe('/food');
    expect(sanitizeReturnPath('/weight')).toBe('/weight');
    expect(sanitizeReturnPath('/settings')).toBe('/settings');
    expect(sanitizeReturnPath('/food/log?tab=recent#top')).toBe(
      '/food/log?tab=recent#top'
    );
  });

  it('rejects empty, external, protocol-relative, backslash, control-char, and sign-in loop targets', () => {
    const unsafeTargets = [
      null,
      undefined,
      '',
      '   ',
      'https://evil.example/phish',
      'http://evil.example',
      '//evil.example/phish',
      '///evil.example',
      '/.//evil.example',
      '/..//evil.example',
      '/a/..//evil.example',
      '/\\evil.example',
      '\\evil.example',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'relative/path',
      '/sign-in',
      '/sign-in?redirect=/library',
      '/sign-in/callback',
      '/days/2026-11-19\nSet-Cookie: a=b',
      '/days/2026-11-19\t',
      '/days/2026-11-19\u0000',
      '/days/2026-11-19\u007f',
    ];

    for (const target of unsafeTargets) {
      expect(sanitizeReturnPath(target)).toBeNull();
    }
  });

  it('never returns an external origin, protocol-relative URL, or /sign-in loop for arbitrary strings or dot-segment combinations', () => {
    const segmentArb = fc.constantFrom(
      '',
      '.',
      '..',
      '/',
      '//',
      '\\',
      'sign-in',
      'days',
      'evil.example',
      '?redirect=/days',
      '#water'
    );
    const craftedPathArb = fc
      .array(segmentArb, { minLength: 1, maxLength: 6 })
      .map((parts) => `/${parts.join('/')}`);

    fc.assert(
      fc.property(fc.oneof(fc.string(), craftedPathArb), (raw) => {
        const result = sanitizeReturnPath(raw);
        if (result !== null) {
          expect(result.startsWith('/')).toBe(true);
          expect(result.startsWith('//')).toBe(false);
          expect(result.includes('\\')).toBe(false);
          const parsed = new URL(result, 'https://arki.local');
          expect(parsed.origin).toBe('https://arki.local');
          expect(parsed.pathname.startsWith('/')).toBe(true);
          expect(parsed.pathname.startsWith('//')).toBe(false);
          expect(parsed.pathname).not.toBe(SIGN_IN_PATH);
          expect(parsed.pathname.startsWith(`${SIGN_IN_PATH}/`)).toBe(false);
          for (let i = 0; i < result.length; i += 1) {
            const code = result.charCodeAt(i);
            expect(code > 0x1f && code !== 0x7f).toBe(true);
          }
        }
      }),
      { numRuns: 500 }
    );
  });

  it('accepts Finnish unicode internal paths as same-origin returns', () => {
    const dayPath = sanitizeReturnPath('/päivä');
    expect(dayPath).not.toBeNull();
    const dayUrl = new URL(dayPath as string, 'https://arki.local');
    expect(dayUrl.origin).toBe('https://arki.local');
    expect(decodeURIComponent(dayUrl.pathname)).toBe('/päivä');

    const searchPath = sanitizeReturnPath('/päivät?q=kaurapuuro#vesi');
    expect(searchPath).not.toBeNull();
    const searchUrl = new URL(searchPath as string, 'https://arki.local');
    expect(searchUrl.origin).toBe('https://arki.local');
    expect(decodeURIComponent(searchUrl.pathname)).toBe('/päivät');
    expect(searchUrl.search).toBe('?q=kaurapuuro');
    expect(searchUrl.hash).toBe('#vesi');
  });
});

describe('buildSignInUrl', () => {
  it('returns plain /sign-in for the root Today path and unsafe targets', () => {
    expect(buildSignInUrl(TODAY_PATH)).toBe(SIGN_IN_PATH);
    expect(buildSignInUrl('/sign-in')).toBe(SIGN_IN_PATH);
    expect(buildSignInUrl('https://evil.example')).toBe(SIGN_IN_PATH);
  });

  it('encodes deep links into the redirect query parameter', () => {
    expect(buildSignInUrl('/days/2026-11-19?tab=water')).toBe(
      '/sign-in?redirect=%2Fdays%2F2026-11-19%3Ftab%3Dwater'
    );
    expect(buildSignInUrl('/days/2026-11-19#water')).toBe(
      '/sign-in?redirect=%2Fdays%2F2026-11-19%23water'
    );
    expect(buildSignInUrl('/food')).toBe('/sign-in?redirect=%2Ffood');
    expect(buildSignInUrl('/weight')).toBe('/sign-in?redirect=%2Fweight');
    expect(buildSignInUrl('/settings')).toBe('/sign-in?redirect=%2Fsettings');
  });
});

describe('resolvePostSignInPath', () => {
  it('returns the sanitized redirect path when present and valid', () => {
    expect(
      resolvePostSignInPath('?redirect=%2Fdays%2F2026-11-19%3Ftab%3Dwater')
    ).toBe('/days/2026-11-19?tab=water');
    expect(resolvePostSignInPath('?redirect=%2Ffood')).toBe('/food');
    expect(resolvePostSignInPath('?redirect=%2Fweight')).toBe('/weight');
    expect(resolvePostSignInPath('?redirect=%2Fsettings')).toBe('/settings');
  });

  it('falls back to / when redirect is absent or unsafe', () => {
    expect(resolvePostSignInPath('')).toBe(TODAY_PATH);
    expect(resolvePostSignInPath('?redirect=https%3A%2F%2Fevil.example')).toBe(
      TODAY_PATH
    );
    expect(resolvePostSignInPath('?redirect=%2F%2Fevil.example')).toBe(
      TODAY_PATH
    );
    expect(resolvePostSignInPath('?redirect=%2Fsign-in')).toBe(TODAY_PATH);
  });
});

describe('getGuardRedirect', () => {
  it('redirects signed-out users on / to /sign-in', () => {
    expect(
      getGuardRedirect({ pathname: '/', search: '', hash: '' }, false)
    ).toBe('/sign-in');
  });

  it('redirects signed-out users on deep links to /sign-in with redirect param', () => {
    expect(
      getGuardRedirect(
        { pathname: '/days/2026-11-19', search: '?tab=water', hash: '' },
        false
      )
    ).toBe('/sign-in?redirect=%2Fdays%2F2026-11-19%3Ftab%3Dwater');
    expect(
      getGuardRedirect(
        { pathname: '/days/2026-11-19', search: '', hash: '#water' },
        false
      )
    ).toBe('/sign-in?redirect=%2Fdays%2F2026-11-19%23water');
  });

  it('sends signed-out users on nested /sign-in paths to /sign-in without a redirect loop', () => {
    expect(
      getGuardRedirect({ pathname: '/sign-in/', search: '', hash: '' }, false)
    ).toBe('/sign-in');
    expect(
      getGuardRedirect(
        { pathname: '/sign-in/callback', search: '?code=abc', hash: '' },
        false
      )
    ).toBe('/sign-in');
  });

  it('keeps signed-out users on /sign-in without redirecting', () => {
    expect(
      getGuardRedirect(
        { pathname: '/sign-in', search: '?redirect=%2Flibrary', hash: '' },
        false
      )
    ).toBeNull();
  });

  it('redirects signed-in users away from /sign-in to the requested deep link or /', () => {
    expect(
      getGuardRedirect(
        {
          pathname: '/sign-in',
          search: '?redirect=%2Fdays%2F2026-11-19',
          hash: '',
        },
        true
      )
    ).toBe('/days/2026-11-19');
    expect(
      getGuardRedirect(
        {
          pathname: '/sign-in',
          search: '?redirect=%2Ffood',
          hash: '',
        },
        true
      )
    ).toBe('/food');
    expect(
      getGuardRedirect(
        {
          pathname: '/sign-in',
          search: '?redirect=%2Fsettings',
          hash: '',
        },
        true
      )
    ).toBe('/settings');
    expect(
      getGuardRedirect(
        {
          pathname: '/sign-in',
          search: '?redirect=%2Fweight',
          hash: '',
        },
        true
      )
    ).toBe('/weight');
    expect(
      getGuardRedirect({ pathname: '/sign-in', search: '', hash: '' }, true)
    ).toBe('/');
    expect(
      getGuardRedirect({ pathname: '/sign-in/', search: '', hash: '' }, true)
    ).toBe('/');
    expect(
      getGuardRedirect(
        {
          pathname: '/sign-in',
          search: '?redirect=https%3A%2F%2Fevil.example',
          hash: '',
        },
        true
      )
    ).toBe('/');
  });

  it('redirects signed-out users on nested Food and Settings paths with a safe return path', () => {
    expect(
      getGuardRedirect({ pathname: '/food/', search: '', hash: '' }, false)
    ).toBe('/sign-in?redirect=%2Ffood%2F');
    expect(
      getGuardRedirect(
        { pathname: '/food/log', search: '?tab=recent', hash: '#top' },
        false
      )
    ).toBe('/sign-in?redirect=%2Ffood%2Flog%3Ftab%3Drecent%23top');
    expect(
      getGuardRedirect(
        { pathname: '/settings/profile', search: '', hash: '' },
        false
      )
    ).toBe('/sign-in?redirect=%2Fsettings%2Fprofile');
  });

  it('keeps signed-in users on app routes without redirecting', () => {
    expect(
      getGuardRedirect({ pathname: '/', search: '', hash: '' }, true)
    ).toBeNull();
    expect(
      getGuardRedirect(
        { pathname: '/days/2026-11-19', search: '', hash: '' },
        true
      )
    ).toBeNull();
    expect(
      getGuardRedirect({ pathname: '/food', search: '', hash: '' }, true)
    ).toBeNull();
    expect(
      getGuardRedirect({ pathname: '/settings', search: '', hash: '' }, true)
    ).toBeNull();
    expect(
      getGuardRedirect({ pathname: '/weight', search: '', hash: '' }, true)
    ).toBeNull();
  });

  it('redirects signed-out users on Food and Settings tabs with a safe return path', () => {
    expect(
      getGuardRedirect({ pathname: '/food', search: '', hash: '' }, false)
    ).toBe('/sign-in?redirect=%2Ffood');
    expect(
      getGuardRedirect({ pathname: '/settings', search: '', hash: '' }, false)
    ).toBe('/sign-in?redirect=%2Fsettings');
    expect(
      getGuardRedirect({ pathname: '/weight', search: '', hash: '' }, false)
    ).toBe('/sign-in?redirect=%2Fweight');
    expect(
      getGuardRedirect(
        { pathname: '/food', search: '?preview=1', hash: '#top' },
        false
      )
    ).toBe('/sign-in?redirect=%2Ffood%3Fpreview%3D1%23top');
  });
});

describe('app tab paths', () => {
  it('keeps the water tab at the Today root and adds Food and Settings paths', () => {
    expect(TODAY_PATH).toBe('/');
    expect(FOOD_PATH).toBe('/food');
    expect(SETTINGS_PATH).toBe('/settings');
    expect(WEIGHT_PATH).toBe('/weight');
  });
});

describe('resolveAppTab', () => {
  it('maps the Today root and day deep links to the water tab', () => {
    expect(resolveAppTab('/')).toBe('water');
    expect(resolveAppTab('/days/2026-11-19')).toBe('water');
    expect(resolveAppTab('/days/2026-11-19?tab=water')).toBe('water');
  });

  it('maps /food and nested food paths to the food tab', () => {
    expect(resolveAppTab('/food')).toBe('food');
    expect(resolveAppTab('/food/2026-11-19')).toBe('food');
  });

  it('maps /settings and nested settings paths to the settings tab', () => {
    expect(resolveAppTab('/settings')).toBe('settings');
    expect(resolveAppTab('/settings/profile')).toBe('settings');
  });

  it('maps /weight and nested weight paths to the weight tab', () => {
    expect(resolveAppTab('/weight')).toBe('weight');
    expect(resolveAppTab('/weight/2026-12-16')).toBe('weight');
  });

  it('falls back to the water tab for unknown paths', () => {
    expect(resolveAppTab('/library')).toBe('water');
    expect(resolveAppTab('/recipes/123')).toBe('water');
  });

  it('does not treat lookalike prefixes as Food or Settings tabs', () => {
    expect(resolveAppTab('/foodie')).toBe('water');
    expect(resolveAppTab('/food-log')).toBe('water');
    expect(resolveAppTab('/FOOD')).toBe('water');
    expect(resolveAppTab('/settingsx')).toBe('water');
    expect(resolveAppTab('/settings-old')).toBe('water');
    expect(resolveAppTab('/sign-in')).toBe('water');
    expect(resolveAppTab('/weighty')).toBe('water');
    expect(resolveAppTab('/weight-log')).toBe('water');
    expect(resolveAppTab('/WEIGHT')).toBe('water');
  });

  it('maps a path to Food or Settings only when it is that tab or a nested path', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 0, maxLength: 40 }), (raw) => {
        const pathname = raw.startsWith('/') ? raw : `/${raw}`;
        const tab = resolveAppTab(pathname);
        if (pathname === FOOD_PATH || pathname.startsWith(`${FOOD_PATH}/`)) {
          expect(tab).toBe('food');
        } else if (
          pathname === SETTINGS_PATH ||
          pathname.startsWith(`${SETTINGS_PATH}/`)
        ) {
          expect(tab).toBe('settings');
        } else if (
          pathname === WEIGHT_PATH ||
          pathname.startsWith(`${WEIGHT_PATH}/`)
        ) {
          expect(tab).toBe('weight');
        } else {
          expect(tab).toBe('water');
        }
      }),
      { numRuns: 200 }
    );
  });
});
