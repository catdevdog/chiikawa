import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  COUNTERS,
  counterFile,
  countsOf,
  dayOf,
  daysBetween,
  dueCounters,
  markCounted,
  parseCounted,
  parseHistory,
  parseReleases,
  periodStart,
  recordDay,
  usageReport,
  type Counted,
  type Counts,
  type ReleaseCount,
} from '../src/shared/usage';

/** noon on a day of this computer's calendar */
const at = (day: string, hour = 12): Date => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y!, m! - 1, d!, hour);
};
const counts = (day: number, week = 0, month = 0, fresh = 0): Counts => ({ day, week, month, new: fresh });
const release = (version: string, day: string, c: Counts | null): ReleaseCount => ({ version, publishedAt: at(day).toISOString(), setup: 3, portable: 1, checks: 40, counts: c });

describe('the calendar', () => {
  it('knows the first day of a day, a week (Monday) and a month', () => {
    expect(periodStart('day', '2026-12-26')).toBe('2026-12-26');
    expect(periodStart('week', '2026-12-26')).toBe('2026-12-21');
    expect(periodStart('week', '2026-12-21')).toBe('2026-12-21');
    expect(periodStart('week', '2026-12-27')).toBe('2026-12-21');
    expect(periodStart('week', '2027-01-01')).toBe('2026-12-28');
    expect(periodStart('month', '2026-12-26')).toBe('2026-12-01');
  });

  it('counts days over the ends of months and years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(daysBetween('2026-12-26', '2027-01-02')).toBe(7);
  });

  it('goes by the calendar of the computer, at any hour', () => {
    expect(dayOf(at('2026-12-26', 0))).toBe('2026-12-26');
    expect(dayOf(at('2026-12-26', 23))).toBe('2026-12-26');
  });
});

describe('being counted', () => {
  const nothing = parseCounted(null, false);
  const all = (c: Counted, now: Date): Counted => dueCounters(c, now).reduce((s, k) => markCounted(s, k, now), c);

  it('is once a day, once a week and once a month', () => {
    expect(dueCounters(nothing, at('2026-12-26'))).toEqual(['day', 'week', 'month']);
    const c = all(nothing, at('2026-12-26'));
    expect(dueCounters(c, at('2026-12-26', 23))).toEqual([]);
    expect(dueCounters(c, at('2026-12-27'))).toEqual(['day']);
    expect(dueCounters(c, at('2026-12-28'))).toEqual(['day', 'week']);
    expect(dueCounters(c, at('2027-01-01'))).toEqual(['day', 'week', 'month']);
  });

  it('counts a computer as new once, and never one that had the app before', () => {
    const fresh = parseCounted(undefined, true);
    expect(dueCounters(fresh, at('2026-12-26'))).toContain('new');
    const c = all(fresh, at('2026-12-26'));
    expect(dueCounters(c, at('2027-05-01'))).not.toContain('new');
    // what is remembered decides, not whether the folder looks new
    expect(parseCounted(JSON.parse(JSON.stringify(c)), true)).toEqual(c);
    expect(dueCounters(parseCounted(null, false), at('2026-12-26'))).not.toContain('new');
  });

  it('stays to be done when a file could not be fetched', () => {
    const c = markCounted(parseCounted(null, true), 'day', at('2026-12-26'));
    expect(dueCounters(c, at('2026-12-26'))).toEqual(['week', 'month', 'new']);
  });

  it('starts over from a file that was tampered with', () => {
    expect(parseCounted({ day: 5, week: 'x', month: '2026-12-01', new: 'maybe' }, true)).toEqual({ day: null, week: null, month: '2026-12-01', new: 'done' });
  });
});

describe('what GitHub says', () => {
  const RAW = [
    { tag_name: 'v0.8.0', published_at: '2026-10-23T05:53:51Z', assets: [{ name: 'DesktopBuddy-Setup.exe', download_count: 8 }, { name: 'latest.yml', download_count: 108 }] },
    { tag_name: 'v0.9.0', published_at: '2026-12-26T05:00:00Z', assets: [{ name: 'usage-day.txt', download_count: 4 }, { name: 'usage-new.txt', download_count: 1 }] },
    { tag_name: 'v1.0.0', draft: true, published_at: '2026-12-27T05:00:00Z', assets: [] },
    { tag_name: 'nightly', published_at: '2026-12-27T05:00:00Z', assets: [] },
    { tag_name: 'v1.1.0', published_at: null },
  ];

  it('is read by version, newest first, without drafts', () => {
    const list = parseReleases(RAW);
    expect(list.map((r) => r.version)).toEqual(['0.9.0', '0.8.0']);
    expect(list[0]!.counts).toEqual({ day: 4, week: 0, month: 0, new: 1 });
    expect(list[1]).toMatchObject({ setup: 8, portable: 0, checks: 108, counts: null });
    expect(countsOf(list)).toEqual({ '0.9.0': { day: 4, week: 0, month: 0, new: 1 } });
  });

  it('may be anything', () => {
    for (const raw of [null, {}, 'x', [null], [{}], [{ tag_name: 'v1.0.0', published_at: 'soon' }]]) expect(parseReleases(raw)).toEqual([]);
  });
});

describe('the history', () => {
  it('keeps the last word of each day, in order, for a little over a year', () => {
    let h = recordDay({}, at('2026-12-26', 9), { '0.9.0': counts(1) });
    h = recordDay(h, at('2026-12-26', 20), { '0.9.0': counts(4) });
    expect(h).toEqual({ '2026-12-26': { '0.9.0': counts(4) } });
    for (let i = 1; i <= 450; i++) h = recordDay(h, at(addDays('2026-12-26', i)), {});
    expect(Object.keys(h)).toHaveLength(400);
    expect(Object.keys(h).at(-1)).toBe(addDays('2026-12-26', 450));
  });

  it('survives being written down, and drops what is not one', () => {
    const h = { '2026-12-26': { '0.9.0': counts(4, 3, 3, 1) } };
    expect(parseHistory(JSON.parse(JSON.stringify(h)))).toEqual(h);
    expect(parseHistory({ yesterday: {}, '2026-12-26': { x: counts(1), '0.9.0': { day: 'many' } }, '2026-12-27': null })).toEqual({ '2026-12-26': { '0.9.0': counts(0) } });
    expect(parseHistory(null)).toEqual({});
  });
});

describe('the report', () => {
  it('has only downloads to tell about while no release counts', () => {
    const r = usageReport({}, [release('0.8.0', '2026-10-23', null)], at('2026-12-26'));
    expect(r).toMatchObject({ since: null, today: null, week: null, month: null, days: [], versions: [] });
    expect(r.releases).toHaveLength(1);
  });

  it('takes the counts as they are on the day the first release that counts comes out', () => {
    const r = usageReport({}, [release('0.9.0', '2026-12-26', counts(5, 5, 5, 2)), release('0.8.0', '2026-10-23', null)], at('2026-12-26', 20));
    const exact = (value: number) => ({ value, approx: false });
    expect(r).toMatchObject({ since: '2026-12-26', today: exact(5), week: exact(5), month: exact(5), newThisMonth: exact(2), newInAll: 2 });
    expect(r.days).toEqual([{ day: '2026-12-26', ...exact(5) }]);
  });

  it('is what was added since the day before, the last week and the last month', () => {
    const history = {
      '2026-12-26': { '0.9.0': counts(5, 5, 5, 2) },
      '2026-12-27': { '0.9.0': counts(9, 6, 6, 3) },
      '2026-12-31': { '0.9.0': counts(25, 12, 7, 4) },
    };
    const r = usageReport(history, [release('0.9.0', '2026-12-26', counts(32, 14, 14, 5))], at('2027-01-01'));
    expect(r.today).toEqual({ value: 7, approx: false });
    // the week began on Monday the 28th: since Sunday the 27th
    expect(r.week).toEqual({ value: 8, approx: false });
    expect(r.month).toEqual({ value: 7, approx: false });
    expect(r.newThisMonth).toEqual({ value: 1, approx: false });
    // from the 28th to the 31st nobody wrote anything down: their average
    expect(r.days.map((d) => [d.day.slice(5), d.value, d.approx])).toEqual([
      ['12-26', 5, false],
      ['12-27', 4, false],
      ['12-28', 4, true],
      ['12-29', 4, true],
      ['12-30', 4, true],
      ['12-31', 4, true],
      ['01-01', 7, false],
    ]);
  });

  it('gives averages when it is looked at for the first time long after counting began', () => {
    // 4 people a day over 28 days, in 5 calendar weeks, over 2 months
    const r = usageReport({}, [release('0.9.0', '2026-12-26', counts(112, 20, 8, 4))], at('2027-01-22'));
    expect(r.today).toEqual({ value: 4, approx: true });
    expect(r.week).toEqual({ value: 4, approx: true });
    expect(r.month).toEqual({ value: 4, approx: true });
    expect(r.days).toHaveLength(28);
  });

  it('shows no more than 30 days', () => {
    expect(usageReport({}, [release('0.9.0', '2026-12-26', counts(400))], at('2027-04-01')).days).toHaveLength(30);
  });

  it('adds the versions together, and tells which are in use', () => {
    const history = { '2027-01-10': { '0.9.0': counts(60) }, '2027-01-16': { '0.9.0': counts(80), '0.10.0': counts(6) } };
    const r = usageReport(history, [release('0.10.0', '2027-01-15', counts(12)), release('0.9.0', '2026-12-26', counts(82))], at('2027-01-17'));
    expect(r.today).toEqual({ value: 8, approx: false });
    expect(r.versions.map((v) => v.version)).toEqual(['0.9.0', '0.10.0']);
    expect(r.versions[0]!.share).toBeCloseTo(22 / 34);
    expect(r.versions[1]!.share).toBeCloseTo(12 / 34);
  });

  it('never goes below nobody, when a release was taken away', () => {
    const history = { '2027-01-16': { '0.9.0': counts(80), '0.8.9': counts(40) } };
    const r = usageReport(history, [release('0.9.0', '2026-12-26', counts(82))], at('2027-01-17'));
    expect(r.today!.value).toBe(0);
  });
});

describe('the build workflow', () => {
  it('puts every file that is counted into the release', () => {
    const yml = readFileSync(path.resolve(__dirname, '..', '.github', 'workflows', 'build.yml'), 'utf8');
    const publish = yml.slice(yml.indexOf('- name: Publish release'));
    const loop = /for kind in ([a-z ]+); do/.exec(publish);
    expect(loop?.[1]?.trim().split(/\s+/)).toEqual([...COUNTERS]);
    expect(publish).toContain('release/usage-$kind.txt');
    expect(publish).toMatch(/gh release create[\s\S]*release\/usage-\*\.txt/);
    expect(counterFile('day')).toBe('usage-day.txt');
  });
});
