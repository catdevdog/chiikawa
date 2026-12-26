/**
 * How many people use the app, without knowing who. The app has no server: every release carries four tiny files, and an app
 * fetches the one for the day once a day, the one for the week once a week, and so on. GitHub counts how often a file was
 * fetched, and that is the number of apps in use. No id is made or sent; what was fetched last is remembered on the computer.
 */
export const COUNTERS = ['day', 'week', 'month', 'new'] as const;
export type Counter = (typeof COUNTERS)[number];

/** The file of a release that stands for a counter; the build workflow puts them there. */
export const counterFile = (kind: Counter): string => `usage-${kind}.txt`;

/** How often each file of one version was fetched. */
export type Counts = Record<Counter, number>;

const pad = (n: number): string => String(n).padStart(2, '0');

/** A day of the calendar on this computer, "2026-12-26". */
export const dayOf = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Noon, so that a change to or from summer time never moves the day. */
const dateOf = (day: string): Date => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y!, m! - 1, d!, 12);
};

export function addDays(day: string, n: number): string {
  const d = dateOf(day);
  d.setDate(d.getDate() + n);
  return dayOf(d);
}

export const daysBetween = (from: string, to: string): number => Math.round((dateOf(to).getTime() - dateOf(from).getTime()) / 86_400_000);

/** The first day of the period a day is in: the day itself, its Monday, or the first of its month. */
export function periodStart(kind: 'day' | 'week' | 'month', day: string): string {
  if (kind === 'day') return day;
  if (kind === 'month') return `${day.slice(0, 7)}-01`;
  return addDays(day, -((dateOf(day).getDay() + 6) % 7));
}

// --- the app that is counted -------------------------------------------------------------------

/** What this computer has been counted for already: the period of each file it fetched last, and whether it still is to be counted as new. */
export interface Counted {
  day: string | null;
  week: string | null;
  month: string | null;
  new: 'pending' | 'done';
}

const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Reads what was remembered. Without anything, a computer the app has just come to is new, and one that had it before is not. */
export function parseCounted(raw: unknown, fresh: boolean): Counted {
  if (!raw || typeof raw !== 'object') return { day: null, week: null, month: null, new: fresh ? 'pending' : 'done' };
  const r = raw as Record<string, unknown>;
  return {
    day: isDay(r.day) ? r.day : null,
    week: isDay(r.week) ? r.week : null,
    month: isDay(r.month) ? r.month : null,
    new: r.new === 'pending' ? 'pending' : 'done',
  };
}

/** The files to fetch now. */
export function dueCounters(counted: Counted, now: Date): Counter[] {
  const today = dayOf(now);
  return COUNTERS.filter((kind) => (kind === 'new' ? counted.new === 'pending' : counted[kind] !== periodStart(kind, today)));
}

/** What is remembered once a file has been fetched. */
export const markCounted = (counted: Counted, kind: Counter, now: Date): Counted =>
  kind === 'new' ? { ...counted, new: 'done' } : { ...counted, [kind]: periodStart(kind, dayOf(now)) };

// --- the counts, as the administrator sees them ---------------------------------------------------

/** What GitHub says about one release. */
export interface ReleaseCount {
  version: string;
  publishedAt: string;
  /** the installer, which an app that updates itself fetches as well */
  setup: number;
  portable: number;
  /** how often an installed app looked whether there is something newer */
  checks: number;
  /** null: a release from before there was anything to count */
  counts: Counts | null;
}

/** The releases from the answer of GitHub's API, newest first; drafts and anything that is not a version are left out. */
export function parseReleases(raw: unknown): ReleaseCount[] {
  if (!Array.isArray(raw)) return [];
  const out: ReleaseCount[] = [];
  for (const r of raw as Record<string, unknown>[]) {
    const version = /^v(\d+\.\d+\.\d+)$/.exec(typeof r?.tag_name === 'string' ? r.tag_name : '')?.[1];
    if (!version || r.draft === true || typeof r.published_at !== 'string' || Number.isNaN(Date.parse(r.published_at))) continue;
    const fetched = new Map<string, number>();
    for (const a of Array.isArray(r.assets) ? (r.assets as Record<string, unknown>[]) : []) {
      if (typeof a?.name === 'string' && typeof a.download_count === 'number' && a.download_count >= 0) fetched.set(a.name, a.download_count);
    }
    const counted = COUNTERS.some((k) => fetched.has(counterFile(k)));
    out.push({
      version,
      publishedAt: r.published_at,
      setup: fetched.get('DesktopBuddy-Setup.exe') ?? 0,
      portable: fetched.get('DesktopBuddy-Portable.zip') ?? 0,
      checks: fetched.get('latest.yml') ?? 0,
      counts: counted ? (Object.fromEntries(COUNTERS.map((k) => [k, fetched.get(counterFile(k)) ?? 0])) as Counts) : null,
    });
  }
  return out.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
}

/** The counts of every version. */
export type VersionCounts = Record<string, Counts>;

export const countsOf = (releases: readonly ReleaseCount[]): VersionCounts =>
  Object.fromEntries(releases.flatMap((r) => (r.counts ? [[r.version, r.counts] as const] : [])));

/**
 * GitHub only says how often a file was fetched so far. What it said on each day is kept (the last answer of the day), and the
 * number of a day is what was added since the day before.
 */
export type UsageHistory = Record<string, VersionCounts>;

const HISTORY_DAYS = 400;

export function parseHistory(raw: unknown): UsageHistory {
  const out: UsageHistory = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [day, versions] of Object.entries(raw as Record<string, unknown>)) {
    if (!isDay(day) || !versions || typeof versions !== 'object') continue;
    const kept: VersionCounts = {};
    for (const [version, c] of Object.entries(versions as Record<string, Partial<Counts> | null>)) {
      if (!/^\d+\.\d+\.\d+$/.test(version) || !c || typeof c !== 'object') continue;
      kept[version] = Object.fromEntries(COUNTERS.map((k) => [k, typeof c[k] === 'number' && Number.isFinite(c[k]) ? c[k] : 0])) as Counts;
    }
    out[day] = kept;
  }
  return out;
}

/** The history with what GitHub says now as the word of today; the oldest days are let go of. */
export function recordDay(history: UsageHistory, now: Date, counts: VersionCounts): UsageHistory {
  const next = { ...history, [dayOf(now)]: counts };
  return Object.fromEntries(Object.entries(next).sort(([a], [b]) => (a < b ? -1 : 1)).slice(-HISTORY_DAYS));
}

/** A number of people. `approx`: nothing was written down for a while, so it is the average over that time. */
export interface Figure {
  value: number;
  approx: boolean;
}

export interface UsageReport {
  takenAt: string;
  /** the day the first release that counts came out; null while there is none, and then there is nothing to say about people */
  since: string | null;
  today: Figure | null;
  week: Figure | null;
  month: Figure | null;
  /** computers the app came to for the first time: this month, and since counting began */
  newThisMonth: Figure | null;
  newInAll: number;
  /** the last 30 days (fewer when counting began later), oldest first */
  days: (Figure & { day: string })[];
  /** the versions in use over the last 7 days, by their part of all daily counts (0 to 1), the most used first */
  versions: { version: string; share: number }[];
  releases: Omit<ReleaseCount, 'counts'>[];
}

const CHART_DAYS = 30;
const VERSION_DAYS = 7;

const sum = (counts: VersionCounts, kind: Counter): number => Object.values(counts).reduce((n, c) => n + c[kind], 0);
/** a tenth is as fine as an average of so few people gets */
const tenth = (n: number): number => Math.round(Math.max(0, n) * 10) / 10;

export function usageReport(history: UsageHistory, releases: readonly ReleaseCount[], now: Date): UsageReport {
  const today = dayOf(now);
  const current = countsOf(releases);
  const first = releases.filter((r) => r.counts).map((r) => dayOf(new Date(r.publishedAt))).sort()[0] ?? null;
  const report: UsageReport = {
    takenAt: now.toISOString(),
    since: first,
    today: null,
    week: null,
    month: null,
    newThisMonth: null,
    newInAll: sum(current, 'new'),
    days: [],
    versions: [],
    releases: releases.map(({ counts: _, ...r }) => r),
  };
  if (first === null) return report;

  // what is known: nobody had been counted when the first release that counts came out, then the word of each day, then now
  const known = [
    { day: addDays(first, -1), counts: {} as VersionCounts },
    ...Object.entries(history)
      .filter(([day]) => day >= first && day < today)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([day, counts]) => ({ day, counts })),
    { day: today, counts: current },
  ];
  /** the last word from before a day (the first one there is, for a day before counting began) */
  const before = (day: string) => known.filter((k) => k.day < day).at(-1) ?? known[0]!;

  const inPeriod = (counter: Counter, kind: 'week' | 'month'): Figure => {
    const start = periodStart(kind, today);
    const base = before(start);
    const added = sum(current, counter) - sum(base.counts, counter);
    // the periods between the last word and now, this one included: more than one, and the best there is is their average
    let periods = 1;
    for (let p = periodStart(kind, addDays(base.day, 1)); p < start; p = periodStart(kind, addDays(p, kind === 'week' ? 7 : 31))) periods++;
    return { value: tenth(added / periods), approx: periods > 1 };
  };

  for (let i = 1; i < known.length; i++) {
    const a = known[i - 1]!;
    const b = known[i]!;
    const gap = daysBetween(a.day, b.day);
    const value = tenth((sum(b.counts, 'day') - sum(a.counts, 'day')) / gap);
    for (let n = 1; n <= gap; n++) report.days.push({ day: addDays(a.day, n), value, approx: gap > 1 });
  }
  report.days = report.days.slice(-CHART_DAYS);
  const last = report.days.at(-1)!;
  report.today = { value: last.value, approx: last.approx };
  report.week = inPeriod('week', 'week');
  report.month = inPeriod('month', 'month');
  report.newThisMonth = inPeriod('new', 'month');

  const base = before(addDays(today, 1 - VERSION_DAYS)).counts;
  const added = Object.entries(current).map(([version, c]) => ({ version, n: Math.max(0, c.day - (base[version]?.day ?? 0)) }));
  const all = added.reduce((n, v) => n + v.n, 0);
  report.versions = added
    .filter((v) => v.n > 0)
    .sort((a, b) => b.n - a.n)
    .map((v) => ({ version: v.version, share: v.n / all }));
  return report;
}
