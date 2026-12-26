import type { Figure, UsageReport } from '../shared/usage';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const api = window.buddyAdmin;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function svg(tag: string, attributes: Record<string, string | number>, text = ''): SVGElement {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, String(v));
  if (text) node.textContent = text;
  return node;
}

const num = (n: number): string => n.toLocaleString('ko-KR', { maximumFractionDigits: 1 });
const people = (f: Figure): string => `${f.approx ? '약 ' : ''}${num(f.value)}명`;
/** "2026-12-26" as "12월 26일" */
const dayName = (day: string): string => `${Number(day.slice(5, 7))}월 ${Number(day.slice(8))}일`;

function tiles(r: UsageReport): void {
  const tile = (name: string, f: Figure | null, note: string): HTMLElement => {
    const box = el('section', '', 'tile');
    box.append(el('span', name), el('b', f ? people(f) : '없음'), el('span', f?.approx ? '기록이 비어 있어 평균으로 계산했습니다.' : note));
    return box;
  };
  $('tiles').replaceChildren(
    tile('오늘', r.today, '오늘 앱을 쓴 사람입니다.'),
    tile('이번 주', r.week, '월요일부터 센 수입니다.'),
    tile('이번 달', r.month, '1일부터 센 수입니다.'),
    tile('이번 달 새 사용자', r.newThisMonth, `지금까지 모두 ${num(r.newInAll)}명입니다.`),
  );
}

/** A round number at or above the highest bar, that a half of is a whole number too. */
function ceiling(max: number): number {
  for (let unit = 1; ; unit *= 10) for (const n of [2, 4, 6, 10]) if (n * unit >= max) return n * unit;
}

function chart(r: UsageReport): void {
  const host = $('chart');
  const width = Math.max(320, host.clientWidth);
  const height = 190;
  const plot = { x: 34, y: 18, w: width - 34, h: height - 18 - 24 };
  const top = ceiling(Math.max(...r.days.map((d) => d.value)));
  const y = (v: number): number => plot.y + plot.h * (1 - v / top);
  const root = svg('svg', { viewBox: `0 0 ${width} ${height}`, role: 'group', 'aria-label': '하루에 쓴 사람 수' });
  for (const v of [0, top / 2, top]) {
    root.append(svg('line', { class: 'grid', x1: plot.x, x2: width, y1: y(v), y2: y(v) }), svg('text', { x: plot.x - 8, y: y(v) + 4, 'text-anchor': 'end' }, num(v)));
  }
  const band = plot.w / r.days.length;
  const bar = Math.min(24, band - 2);
  const tip = el('div');
  tip.id = 'tip';
  tip.hidden = true;
  const every = Math.ceil(r.days.length / Math.max(2, Math.floor(plot.w / 90)));
  r.days.forEach((d, i) => {
    const middle = plot.x + band * (i + 0.5);
    const h = plot.y + plot.h - y(d.value);
    const round = Math.min(4, h, bar / 2);
    const x0 = middle - bar / 2;
    const base = plot.y + plot.h;
    const hit = svg('rect', { class: 'hit', x: plot.x + band * i, y: plot.y, width: band, height: plot.h, tabindex: 0, role: 'img', 'aria-label': `${dayName(d.day)} ${people(d)}` });
    const mark = svg('path', {
      class: d.approx ? 'bar approx' : 'bar',
      'pointer-events': 'none',
      d: h > 0 ? `M${x0} ${base}V${base - h + round}q0 ${-round} ${round} ${-round}h${bar - 2 * round}q${round} 0 ${round} ${round}V${base}z` : '',
    });
    const show = (): void => {
      tip.replaceChildren(el('b', people(d)), document.createTextNode(` ${dayName(d.day)}${d.approx ? ' (평균)' : ''}`));
      tip.hidden = false;
      // the tip stays inside the panel at both ends
      const half = tip.offsetWidth / 2;
      tip.style.left = `${Math.min(width - half, Math.max(half, middle))}px`;
      tip.style.top = `${Math.max(tip.offsetHeight, base - h - 6)}px`;
    };
    const hide = (): void => {
      tip.hidden = true;
    };
    hit.addEventListener('pointerenter', show);
    hit.addEventListener('focus', show);
    hit.addEventListener('pointerleave', hide);
    hit.addEventListener('blur', hide);
    root.append(hit, mark);
    // named from the last day backwards, so that today always has its name
    if ((r.days.length - 1 - i) % every === 0) {
      const last = i === r.days.length - 1 && r.days.length > 1;
      root.append(svg('text', { x: last ? Math.min(width, middle + bar / 2) : middle, y: height - 6, 'text-anchor': last ? 'end' : 'middle' }, last ? '오늘' : dayName(d.day)));
    }
  });
  host.replaceChildren(root, tip);
}

function table(id: string, head: string[], rows: string[][]): void {
  const tr = (tag: 'th' | 'td', cells: string[]): HTMLElement => {
    const row = el('tr');
    row.append(...cells.map((c) => el(tag, c)));
    return row;
  };
  const thead = el('thead');
  thead.append(tr('th', head));
  const tbody = el('tbody');
  tbody.append(...rows.map((r) => tr('td', r)));
  $(id).replaceChildren(thead, tbody);
}

let shown: UsageReport | null = null;

function render(r: UsageReport): void {
  shown = r;
  $('main').hidden = false;
  const counts = r.since !== null && r.days.length > 0;
  $('tiles').hidden = !counts;
  $('daily').hidden = !counts;
  $('versions').hidden = r.versions.length === 0;
  if (counts) {
    tiles(r);
    $('daily-note').textContent = `${dayName(r.since!)}부터 세었습니다.${r.days.some((d) => d.approx) ? ' 흐린 막대는 기록이 비어 있어 평균으로 계산한 날입니다.' : ''}`;
    chart(r);
    table('daily-table', ['날짜', '쓴 사람'], [...r.days].reverse().map((d) => [dayName(d.day), people(d)]));
  }
  $('version-list').replaceChildren(
    ...r.versions.map((v) => {
      const row = el('div', '', 'version');
      const bar = el('i');
      bar.style.setProperty('--share', String(v.share));
      row.append(el('span', `v${v.version}`), bar, el('span', `${Math.round(v.share * 100)}%`));
      return row;
    }),
  );
  table(
    'releases',
    ['버전', '나온 날', '설치 파일', '포터블', '업데이트 확인'],
    r.releases.map((x) => [`v${x.version}`, new Date(x.publishedAt).toLocaleDateString('ko-KR'), num(x.setup), num(x.portable), num(x.checks)]),
  );
}

async function refresh(): Promise<void> {
  if (!api) return;
  const button = $<HTMLButtonElement>('refresh');
  const state = $('state');
  button.disabled = true;
  state.className = '';
  state.textContent = '불러오는 중입니다.';
  const result = await api.report().catch((err: unknown) => ({ ok: false as const, error: String(err) }));
  button.disabled = false;
  if (result.ok) {
    render(result.report);
    const time = new Date(result.report.takenAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
    state.textContent = result.report.since === null ? `${time} 기준입니다. 사용자 수를 세는 릴리스가 아직 없습니다.` : `${time} 기준입니다.`;
  } else {
    // what was there stays: the last counts are better than none
    state.className = 'error';
    state.textContent = `불러오지 못했습니다. ${result.error}`;
  }
}

$('refresh').addEventListener('click', () => void refresh());
$('leave').addEventListener('click', () => void api?.leave());
let resizing = 0;
addEventListener('resize', () => {
  cancelAnimationFrame(resizing);
  resizing = requestAnimationFrame(() => {
    if (shown && !$('daily').hidden) chart(shown);
  });
});
void refresh();
