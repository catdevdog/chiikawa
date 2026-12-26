import { app, net } from 'electron';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  counterFile,
  countsOf,
  dueCounters,
  markCounted,
  parseCounted,
  parseHistory,
  parseReleases,
  recordDay,
  usageReport,
  type Counted,
  type UsageReport,
} from '../shared/usage';
import { log } from './log';

const DOWNLOADS = 'https://github.com/catdevdog/chiikawa/releases/download';
const RELEASES = 'https://api.github.com/repos/catdevdog/chiikawa/releases?per_page=100';
/** the pet comes first: the app is counted a while after it has started, and looked at again every hour (it may run for days) */
const FIRST_MS = 60_000;
const EVERY_MS = 60 * 60_000;
const TIMEOUT_MS = 20_000;

const countedFile = (): string => path.join(app.getPath('userData'), 'usage.json');
const historyFile = (): string => path.join(app.getPath('userData'), 'usage-history.json');

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeJson(file: string, value: unknown): void {
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(value));
  } catch (err) {
    log('warn', `usage: could not write ${path.basename(file)}: ${String(err)}`);
  }
}

export interface UsageOptions {
  /** the app had been on this computer before this start */
  returning: boolean;
  /** is this a copy that somebody uses? A development run and the checks of the build are not counted */
  real: boolean;
}

/** Counts this computer among the uses of the app (see shared/usage.ts), and gathers the counts for the administrator. */
export class Usage {
  private counted: Counted;
  private counting = false;
  /** the administrator's copy of the app writes down what GitHub says every hour, whether its window is open or not */
  private keeping = false;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private busy = false;
  private failed = '';
  private downloads = DOWNLOADS;
  private releases = RELEASES;

  constructor(private readonly o: UsageOptions) {
    this.counted = parseCounted(readJson(countedFile()), !o.returning);
    // what this start found out (is the app new here?) has to outlive it, whether or not it gets to be counted
    writeJson(countedFile(), this.counted);
  }

  start(): void {
    this.timers.push(
      setTimeout(() => this.round(), FIRST_MS),
      setInterval(() => this.round(), EVERY_MS),
    );
  }

  dispose(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  /** The user's choice: nothing is fetched while it is off. */
  setCounting(on: boolean): void {
    this.counting = on;
  }

  setKeeping(on: boolean): void {
    this.keeping = on;
  }

  private round(): void {
    if (this.o.real) void this.count();
    if (this.keeping) void this.report().catch((err: unknown) => log('warn', `usage: ${err instanceof Error ? err.message : String(err)}`));
  }

  /** Fetches the files that are due. One that cannot be fetched (no network) is tried again an hour later. */
  async count(now = new Date()): Promise<void> {
    if (!this.counting || this.busy) return;
    this.busy = true;
    try {
      for (const kind of dueCounters(this.counted, now)) {
        const res = await this.get(`${this.downloads}/v${app.getVersion()}/${counterFile(kind)}`);
        await res.arrayBuffer();
        if (!res.ok) throw new Error(`${counterFile(kind)}: ${res.status}`);
        this.counted = markCounted(this.counted, kind, now);
        writeJson(countedFile(), this.counted);
      }
      this.failed = '';
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      // a computer without a network says so once, not every hour
      if (why !== this.failed) log('info', `usage: not counted now (${why})`);
      this.failed = why;
    } finally {
      this.busy = false;
    }
  }

  /** Asks GitHub for the counts, writes them down as today's, and makes the report of them. */
  async report(now = new Date()): Promise<UsageReport> {
    const res = await this.get(this.releases, { accept: 'application/vnd.github+json' });
    if (res.status === 403 || res.status === 429) throw new Error('GitHub 조회 한도(한 시간에 60번)를 넘었습니다. 잠시 뒤에 다시 시도하면 됩니다.');
    if (!res.ok) throw new Error(`GitHub가 ${res.status}로 답했습니다.`);
    const releases = parseReleases(await res.json());
    const history = recordDay(parseHistory(readJson(historyFile())), now, countsOf(releases));
    writeJson(historyFile(), history);
    return usageReport(history, releases, now);
  }

  private get(url: string, headers: Record<string, string> = {}): Promise<Response> {
    return net.fetch(url, { headers, cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(TIMEOUT_MS) });
  }

  /** For the end-to-end tests: another server in place of GitHub. */
  useTestServer(url: string): void {
    if (app.isPackaged) return;
    this.downloads = `${url}/download`;
    this.releases = `${url}/releases`;
  }
}
