import { Fragment, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { PERMISSIONS, SHIFT_START_HOURS, type LossGroup, type StopCategoryRef, type StopOccurrence, type StopTimeView } from '@mpd/contracts';
import { useSession } from '../lib/session';
import { delta } from '../lib/status';
import { f1, fmt, lblY, tokenColor } from '../lib/format';
import { BarList, RankList } from '../components/charts';
import { EmptyDeck, Kpi, SkelDeck } from '../components/kpi';
import { DataTable, Pager, downloadCsv } from '../components/table';
import { Menu, MenuItem, Tabs, useTipProps, useToast } from '../components/ui';
import { EnvelopeBanner, emptyMsg } from '../components/state';
import { shiftLabel } from '../lib/period';
import { useMonitoring } from '../lib/monitoring';
import { PeriodCompare } from '../components/PeriodCompare';
import { stopRows } from '../lib/compareRows';
import { Field, Toggle } from '../components/ops';

type Grouped = StopTimeView['byMachine'][number] | StopTimeView['byProduct'][number];


export function StopTimePage() {
  const { settings: s, can } = useSession();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();
  const fromUtil = sp.get('from') === 'util';
  const [group, setGroup] = useState<LossGroup | ''>('');
  const [cat, setCat] = useState<string>('');
  const [info, setInfo] = useState(s.disp.info);
  const [tab, setTab] = useState<'stop-0' | 'stop-1' | 'stop-2' | 'stop-3' | 'stop-4'>(sp.get('machine') ? 'stop-1' : 'stop-0');
  const [tdQ, setTdQ] = useState('');
  const [lgOpen, setLgOpen] = useState<LossGroup[]>([]);
  useEffect(() => setInfo(s.disp.info), [s.disp.info]);
  const [ov, setOv] = useState<{ cat: string; detail: string | null } | null>(null);
  const [ovRef, scrollToOv] = useScrollToLog();
  const pick = (c: string, detail: string | null) => { setOv({ cat: c, detail }); scrollToOv(); };
  const q = useMonitoring<StopTimeView>('stop-time', { group: group || undefined, category: cat || undefined, includeInfo: String(info) });
  const env = q.data, v = env?.data ?? null, t = v?.totals, p = v?.previous;
  const msg = emptyMsg(env);
  const C = new Map<string, StopCategoryRef>((v?.categories ?? []).map((c) => [c.id, c]));
  const G = new Map((v?.groups ?? []).map((g) => [g.id, g]));
  const catOf = (id: string): StopCategoryRef => C.get(id) ?? { id, short: id, name: id, group: 'unmapped', color: 's-paint-94a3b8', infoOnly: false, oeeBucket: '-' };
  const PL = s.disp.pareto;
  // Overview breakdown: the picked category (or one of its details) across all machines, oldest first.
  const dayMin = (m: number) => (m - SHIFT_START_HOURS[0] * 60 + 1440) % 1440;
  const ovRows = ov ? (v?.byMachine ?? []).flatMap((m) => m.occurrences ?? [])
    .filter((o) => o.categoryId === ov.cat && (ov.detail === null || o.detail === ov.detail))
    .sort((a, b) => a.date.localeCompare(b.date) || dayMin(a.startMinuteOfDay) - dayMin(b.startMinuteOfDay) || a.machineNo.localeCompare(b.machineNo, undefined, { numeric: true })) : [];
  const vs = p ? <span className="fa">vs previous {v?.range.days} days</span> : null;

  const pareto = () => {
    const rows = v?.byCategory ?? [], tot = t?.minutes || 1, mx = rows[0]?.minutes ?? 1;
    let cum = 0, cutDone = false;
    return (
      <div className="hp" role="list" aria-label="Pareto of stop time by category">
        <div className="hph"><span>Category</span><span /><span className="r">Min</span><span className="r">Share</span><span className="r">Cum.</span></div>
        {rows.map((r) => {
          cum += r.minutes;
          const cp = (cum / tot) * 100, sh = (r.minutes / tot) * 100, cut = !cutDone && cp >= PL, c = catOf(r.categoryId);
          if (cut) cutDone = true;
          return <ParetoRow key={r.categoryId} c={c} r={r} sh={sh} cp={cp} cut={cut} mx={mx} sel={ov?.cat === r.categoryId} groupName={G.get(c.group)?.name ?? ''} onClick={() => pick(r.categoryId, null)} />;
        })}
        <div className="hpn">Dashed line = {PL}% cumulative cut-off</div>
      </div>
    );
  };

  const exportEvents = () => {
    if (!v || q.isError) return;
    downloadCsv(`molding_stop_details_${v.range.from}_${v.range.to}.csv`, [['Rank', 'Detail', 'Category', 'Group', 'Events', 'Minutes', 'Share %', 'Machines'],
      ...(v?.details ?? []).map((d, i) => [i + 1, d.detail, catOf(d.categoryId).short, G.get(catOf(d.categoryId).group)?.name ?? '', d.events, d.minutes, f1((d.minutes / (t?.minutes || 1)) * 100), d.machines.join(' ')])]);
    toast('Exported top details');
  };
  const exportLog = () => {
    if (!v) return;
    downloadCsv(`molding_stop_events_${v.range.from}_${v.range.to}.csv`, [['Date', 'Shift', 'Start', 'Machine', 'Product', 'Category', 'Group', 'Detail', 'Minutes'],
      ...v.byMachine.flatMap((m) => (m.occurrences ?? []).map((o) => [o.date, 'S' + o.shift, o.time, 'MC ' + o.machineNo, o.productName ?? '', catOf(o.categoryId).short, G.get(catOf(o.categoryId).group)?.name ?? '', o.detail, o.minutes]))
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[2]).localeCompare(String(b[2])))]);
    toast('Exported stop events');
  };
  const detailRows = (v?.details ?? []).map((d, i) => ({ ...d, rank: i + 1, share: (d.minutes / (t?.minutes || 1)) * 100 })).filter((d) => !tdQ || `${d.detail} ${catOf(d.categoryId).short}`.toLowerCase().includes(tdQ.toLowerCase()));
  let cumD = 0;
  const detailWithCum = detailRows.map((d) => ({ ...d, cum: ((cumD += d.minutes) / (t?.minutes || 1)) * 100 }));

  return (
    <section className="view on">
      <div className="content">
        <EnvelopeBanner env={env} error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} />
        <div className="deck">
          {q.isPending ? <SkelDeck n={5} /> : !t ? <EmptyDeck labels={['Total stop time', 'Stop events', 'Active categories', 'Active details', 'Info-only stops']} msg={msg} /> : (
            <>
              <Kpi l="Total stop time" v={fmt(t.minutes)} u="min" desc={`${f1(t.minutes / 60)} hours${info ? ' · incl. info-only' : ''}`} d={<>{delta(t.minutes, p?.minutes, 'down')} {vs}</>} />
              <Kpi l="Stop events" v={fmt(t.events)} desc="Consecutive hours of one stop = 1 event" d={<>{delta(t.events, p?.events, 'down')} {vs}</>} />
              <Kpi l="Active categories" v={t.activeCategories} u={`/ ${v.categories.length}`} desc="With stop time in range" d={<>{delta(t.activeCategories, p?.activeCategories, 'down')} {vs}</>} />
              <Kpi l="Active details" v={t.activeDetails} desc="Unique category + detail" d={<>{delta(t.activeDetails, p?.activeDetails, 'down')} {vs}</>} />
              <Kpi l="Info-only stops" v={fmt(t.infoMinutes)} u="min" chip={info ? 'Included' : 'Excluded'} desc="End shift, Informasi · not counted as loss" />
            </>
          )}
        </div>
        <div className="card stop-filters stop-filter-controls">
          <div className="cb">
            <Field label="Loss group">{(id) => (
              <select id={id} value={group} onChange={(e) => { setGroup(e.target.value as LossGroup | ''); setCat(''); }}>
                <option value="">All groups</option>
                {(v?.groups ?? []).filter((g) => g.id !== 'unmapped').map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>)}
            </Field>
            <Field label="Category">{(id) => (
              <select id={id} value={cat} onChange={(e) => setCat(e.target.value)}>
                <option value="">{group ? `All in ${G.get(group)?.name ?? 'group'}` : 'All categories'}</option>
                {(v?.categories ?? []).filter((c) => !group || c.group === group).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>)}
            </Field>
            <div className="chks"><Toggle checked={info} onChange={setInfo}>Include info-only</Toggle></div>
            <div className="end">
              {(group || cat || info !== s.disp.info) && <span className="fa">{[group && G.get(group)?.name, cat && catOf(cat).short, info !== s.disp.info && (info ? 'info-only included' : 'info-only excluded')].filter(Boolean).join(' · ')}</span>}
              <button className="btn" type="button" disabled={!group && !cat && info === s.disp.info} onClick={() => { setGroup(''); setCat(''); setInfo(s.disp.info); }}>Reset filters</button>
            </div>
          </div>
        </div>
        <PeriodCompare path="stop-time" rows={stopRows} extra={{ group: group || undefined, category: cat || undefined, includeInfo: String(info) }} />
        <Tabs value={tab} onChange={setTab} items={[{ id: 'stop-0', label: 'Overview' }, { id: 'stop-1', label: 'By machine' }, { id: 'stop-2', label: 'By product' }, { id: 'stop-3', label: 'Top details' }, { id: 'stop-4', label: 'Ranking & shift' }]}
          right={<div className="legend">{(v?.groups ?? []).filter((g) => g.id !== 'unmapped').map((g) => <span key={g.id}><i style={{ background: tokenColor(g.color) }} />{g.name}</span>)}</div>} />
        {tab === 'stop-0' && (
          <div className="pane on"><div className="g2">
            <div className="card"><div className="ch"><div><h3>Pareto by category</h3><p>Sorted by minutes · cumulative % in the last column · click a row to see when it happened</p></div></div><div className="cb">{v ? pareto() : <div className="empty">{msg}</div>}</div></div>
            <div className="card"><div className="ch"><div><h3>Loss groups</h3><p>Categories rolled up into loss groups (Master Data) · expand, then click a category or detail to see when it happened</p></div>
</div>
              <div className="cb">
                <div className="gbar">{(v?.byGroup ?? []).map((g) => <GroupSeg key={g.group} pct={(g.minutes / (t?.minutes || 1)) * 100} color={tokenColor(G.get(g.group)?.color ?? 's-paint-94a3b8')} name={G.get(g.group)?.name ?? g.group} minutes={g.minutes} />)}</div>
                <table className="gtab"><tbody>
                  {(v?.byGroup ?? []).map((g) => {
                    const open = lgOpen.includes(g.group);
                    return (
                      <Fragment key={g.group}>
                        <tr><td><button type="button" className="lgtog" aria-expanded={open} title={open ? 'Hide categories and details' : 'Show categories and details'} onClick={() => setLgOpen(open ? lgOpen.filter((x) => x !== g.group) : [...lgOpen, g.group])}><span className="chev" aria-hidden="true">{open ? '⌄' : '›'}</span><span className="sw" style={{ background: tokenColor(G.get(g.group)?.color ?? '') }} />{G.get(g.group)?.name} <span className="fa">· {g.categories} cat.</span></button></td><td className="n m">{fmt(g.events)}×</td><td className="n m"><b>{fmt(g.minutes)}</b> min</td><td className="n m">{Math.round((g.minutes / (t?.minutes || 1)) * 100)}%</td></tr>
                        {open && v && <tr className="lgrow"><td colSpan={4}><LossGroupDetail v={v} group={g.group} groupMinutes={g.minutes} catOf={catOf} topN={s.disp.topN} picked={ov} onPick={pick} /></td></tr>}
                      </Fragment>
                    );
                  })}
                  {!info && <tr><td colSpan={4} className="fa wrap" style={{ fontSize: 'var(--s-size-12)', border: 'none' }}>Info-only categories are hidden.</td></tr>}
                </tbody></table>
              </div>
            </div>
          </div>
            {ov && ovRows.length > 0 && (
              <div ref={ovRef} tabIndex={-1} className="card stlog">
                <EventLog key={`${ov.cat}|${ov.detail ?? ''}`} title={`${ov.detail ?? catOf(ov.cat).short} event log · all machines`} rows={ovRows} color={tokenColor(catOf(ov.cat).color)} filtered={ov.detail !== null} onClear={() => setOv({ cat: ov.cat, detail: null })} />
              </div>
            )}
          </div>
        )}
        {(tab === 'stop-1' || tab === 'stop-2') && (
          <div className="pane on">
            {v && (tab === 'stop-1' ? v.byMachine : v.byProduct).length ? (
              <GroupPanel key={tab} mode={tab === 'stop-1' ? 'mc' : 'pt'} list={tab === 'stop-1' ? v.byMachine : v.byProduct} catOf={catOf} topN={s.disp.topN}
                initial={tab === 'stop-1' ? sp.get('machine') : null} initialCat={sp.get('category')} back={fromUtil && tab === 'stop-1' ? () => void nav('/utilization') : undefined} />
            ) : <div className="card"><div className="empty">{msg || 'No stop time for this filter'}</div></div>}
          </div>
        )}
        {tab === 'stop-3' && (
          <div className="pane on"><div className="card">
            <div className="ch"><div><h3>Top details across all categories</h3><p>{v?.details.length ?? 0} active details · key = category + detail</p></div>
              <div style={{ display: 'flex', gap: 'var(--s-size-8)' }}>
                <input className="srch" placeholder="Search detail or category…" style={{ width: 'var(--s-size-240)', margin: 0 }} value={tdQ} onChange={(e) => setTdQ(e.target.value)} aria-label="Search detail" />
                {can(PERMISSIONS.exportStopTime) && <Menu label="Export ▾" disabled={!v || q.isError}><MenuItem onSelect={exportEvents}>Top details (CSV)</MenuItem><MenuItem onSelect={exportLog}>Event log: date, shift, time (CSV)</MenuItem></Menu>}
              </div>
            </div>
            <div className="cb" style={{ padding: 'var(--s-size-12) 0 0' }}>
              <DataTable rows={detailWithCum} rowKey={(d) => `${d.categoryId}|${d.detail}`} sort={{ k: 'minutes', asc: false }} pageSize={25} empty={msg || 'No detail matches'}
                footer={(pg) => <div className="tfoot"><span>Showing {pg.from}–{pg.to} of {pg.total}</span><Pager page={pg.page} pages={pg.pages} go={pg.go} /></div>}
                cols={[
                  { k: 'rank', h: '#', n: true, cl: 'm fa' },
                  { k: 'detail', h: 'Detail' },
                  { k: 'cat', h: 'Category', sv: (d) => catOf(d.categoryId).short, f: (d) => <><span className="sw" style={{ background: tokenColor(catOf(d.categoryId).color) }} />{catOf(d.categoryId).short}</> },
                  { k: 'grp', h: 'Group', cl: 'mu', sv: (d) => G.get(catOf(d.categoryId).group)?.name ?? '', f: (d) => G.get(catOf(d.categoryId).group)?.name ?? '' },
                  { k: 'events', h: 'Events', n: true, cl: 'm', f: (d) => fmt(d.events) },
                  { k: 'minutes', h: 'Minutes', n: true, cl: 'm', f: (d) => <b>{fmt(d.minutes)}</b> },
                  { k: 'share', h: 'Share', n: true, cl: 'm', f: (d) => f1(d.share) + '%' },
                  { k: 'cum', h: 'Cum.', n: true, cl: 'm fa', f: (d) => Math.round(d.cum) + '%' },
                  { k: 'mcs', h: 'Machines', n: true, cl: 'm', sv: (d) => d.machines.length, f: (d) => <span title={d.machines.map((m) => 'MC ' + m).join(', ')}>{d.machines.length}</span> },
                ]} />
            </div>
          </div></div>
        )}
        {tab === 'stop-4' && (
          <div className="pane on"><div className="g2e">
            <div className="card"><div className="ch"><div><h3>Stop time by machine</h3><p>Click a row (›) for stop details</p></div></div>
              <div className="cb" style={{ padding: 'var(--s-size-12) 0 0' }}>
                <DataTable wrapClass="tw st1" rows={v?.byMachine ?? []} rowKey={(m) => m.machineNo} sort={{ k: 'minutes', asc: false }} empty={msg || 'No data'}
                  cols={[
                    { k: 'machineNo', h: 'Machine', f: (m) => <><span className="chev">›</span> <span className="mc">MC {m.machineNo}</span></> },
                    { k: 'minutes', h: 'Stop min', n: true, cl: 'm', f: (m) => <b>{fmt(m.minutes)}</b> },
                    { k: 'events', h: 'Events', n: true, cl: 'm' },
                    { k: 'top', h: 'Main causes', nos: true, cl: 'mu', f: (m) => m.details.slice(0, 2).map((d) => d.detail).join(', ') },
                  ]}
                  expand={(m) => (
                    <div className="exl"><div className="h">MC {m.machineNo} · {m.productName} · {m.events} events · {fmt(m.minutes)} min</div>
                      {m.details.map((d) => <span key={d.categoryId + d.detail} style={{ display: 'contents' }}><span><span className="sw" style={{ background: tokenColor(catOf(d.categoryId).color) }} />{d.detail} <span className="fa">· {catOf(d.categoryId).short}</span></span><span className="n">{d.events}×</span><span className="n">{fmt(d.minutes)} min</span></span>)}
                      <div className="h" style={{ gridColumn: '1 / -1' }}>When</div>
                      {(m.occurrences ?? []).map((o, i) => <span key={i} style={{ display: 'contents' }}><span><span className="sw" style={{ background: tokenColor(catOf(o.categoryId).color) }} />{o.date} · S{o.shift} · {o.time} <span className="fa">· {o.detail}</span></span><span className="n" /><span className="n">{fmt(o.minutes)} min</span></span>)}
                    </div>
                  )} />
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-size-14)' }}>
              <div className="card"><div className="ch"><h3>Stop time by shift</h3></div><div className="cb"><div className="bl"><BarList text kw="var(--s-size-120)" vw="var(--s-size-90)" items={(v?.byShift ?? []).map((x) => ({ k: shiftLabel(s.shifts, Number(x.shift)), v: x.minutes, c: 'var(--primary)', l: fmt(x.minutes) + ' min' }))} /></div></div></div>
              <div className="card"><div className="ch"><h3>Lowest stop time</h3></div><div className="cb"><RankList col="var(--good)" rows={[...(v?.byMachine ?? [])].sort((a, b) => a.minutes - b.minutes).slice(0, 5).map((m) => ({ key: m.machineNo, title: `MC ${m.machineNo}`, sub: m.productName ?? '', value: fmt(m.minutes) + ' min' }))} /></div></div>
            </div>
          </div></div>
        )}
      </div>
    </section>
  );
}

function ParetoRow({ c, r, sh, cp, cut, mx, sel, groupName, onClick }: { c: StopCategoryRef; r: { minutes: number }; sh: number; cp: number; cut: boolean; mx: number; sel: boolean; groupName: string; onClick: () => void }) {
  const tip = useTipProps({ title: c.name, rows: [{ label: 'Minutes', value: fmt(r.minutes) }, { label: 'Share', value: f1(sh) + '%' }, { label: 'Cumulative', value: f1(cp) + '%' }, { label: 'Group', value: groupName }] });
  return (
    <button type="button" className={`hpr${sel ? ' sel' : ''}${cut ? ' cut' : ''}`} aria-pressed={sel} onClick={onClick} {...tip}>
      <span className="hk"><i className="dot" style={{ background: tokenColor(c.color) }} />{c.short}</span>
      <span className="hb"><i style={{ width: `${(r.minutes / mx) * 100}%`, background: tokenColor(c.color) }} /></span>
      <span className="hv">{fmt(r.minutes)}</span><span className="hv m">{Math.round(sh)}%</span><span className="hv">{Math.round(cp)}%</span>
    </button>
  );
}
/** Loss groups ▸ expanded: the group's categories, each with its stop details (detail · events · minutes · share of the category). */
type Picked = { cat: string; detail: string | null } | null;
function LossGroupDetail({ v, group, groupMinutes, catOf, topN, picked, onPick }: { v: StopTimeView; group: LossGroup; groupMinutes: number; catOf: (id: string) => StopCategoryRef; topN: number; picked: Picked; onPick: (cat: string, detail: string | null) => void }) {
  const cats = v.byCategory.filter((c) => catOf(c.categoryId).group === group && c.minutes > 0).sort((a, b) => b.minutes - a.minutes);
  if (!cats.length) return <div className="empty">No stop time in this group</div>;
  return <div className="lgd">{cats.map((c) => <LossCategoryBlock key={c.categoryId} c={catOf(c.categoryId)} minutes={c.minutes} events={c.events} groupMinutes={groupMinutes} details={v.details.filter((d) => d.categoryId === c.categoryId).sort((a, b) => b.minutes - a.minutes)} topN={topN} picked={picked?.cat === c.categoryId ? picked : null} onPick={(d) => onPick(c.categoryId, d)} />)}</div>;
}
function LossCategoryBlock({ c, minutes, events, groupMinutes, details, topN, picked, onPick }: { c: StopCategoryRef; minutes: number; events: number; groupMinutes: number; details: StopTimeView['details']; topN: number; picked: Picked; onPick: (detail: string | null) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? details : details.slice(0, topN);
  return (
    <div className="lgc">
      <button type="button" className={`lgch${picked && picked.detail === null ? ' sel' : ''}`} onClick={() => onPick(null)}><span className="nm" title={c.name}><span className="sw" style={{ background: tokenColor(c.color) }} />{c.short}</span><span className="v">{fmt(events)}×</span><span className="v m">{fmt(minutes)} min</span><span className="v">{Math.round((minutes / (groupMinutes || 1)) * 100)}%</span></button>
      {shown.map((d) => (
        <button key={d.detail} type="button" className={`lgdr${picked?.detail === d.detail ? ' sel' : ''}`} onClick={() => onPick(d.detail)}><span className="nm" title={d.detail}>{d.detail}</span><span className="v">{fmt(d.events)}×</span><span className="v m">{fmt(d.minutes)} min</span><span className="v">{Math.round((d.minutes / (minutes || 1)) * 100)}%</span>
          <span className="bar"><i style={{ width: `${(d.minutes / (minutes || 1)) * 100}%`, background: tokenColor(c.color) }} /></span></button>
      ))}
      {details.length > topN && <button className="lnk" type="button" onClick={() => setAll((a) => !a)}>{all ? `Show top ${topN}` : `Show all ${details.length} details`}</button>}
    </div>
  );
}
function GroupSeg({ pct, color, name, minutes }: { pct: number; color: string; name: string; minutes: number }) {
  const tip = useTipProps({ title: name, rows: [{ label: 'Minutes', value: fmt(minutes) }, { label: 'Share', value: f1(pct) + '%' }] });
  return <i style={{ width: `${pct}%`, background: color }} {...tip} aria-label={`${name} ${f1(pct)}%`} />;
}

/** Ref for the breakdown card plus a trigger that brings it into view. */
function useScrollToLog() {
  // A counter, so clicking the same row again scrolls again.
  const [jump, setJump] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!jump) return;
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView?.({ behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }, [jump]);
  return [ref, () => setJump((n) => n + 1)] as const;
}

/** Breakdown of every merged stop event: when it happened, on which machine and product, and for how long. */
function EventLog({ title, rows, color, filtered, onClear }: { title: string; rows: StopOccurrence[]; color: string; filtered: boolean; onClear: () => void }) {
  const numbered = rows.map((o, i) => ({ ...o, no: i + 1 }));
  const total = rows.reduce((a, o) => a + o.minutes, 0);
  return (
    <>
      <div className="ch"><div style={{ minWidth: 0 }}><h3><span className="sw" style={{ background: color }} />{title}</h3><p>{rows.length} events · {fmt(total)} min · a run across consecutive hours = 1 event, listed at its start hour</p></div>
        {filtered && <button className="lnk" type="button" onClick={onClear}>Show all details</button>}
      </div>
      <div className="cb" style={{ padding: 'var(--s-size-12) 0 0' }}>
        <DataTable rows={numbered} rowKey={(o) => String(o.no)} sort={{ k: 'no', asc: true }} pageSize={25} empty="No events"
          footer={(pg) => <div className="tfoot"><span>Showing {pg.from}–{pg.to} of {pg.total}</span><Pager page={pg.page} pages={pg.pages} go={pg.go} /></div>}
          cols={[
            { k: 'no', h: 'No', n: true, cl: 'm fa' },
            { k: 'date', h: 'Date', sv: (o) => `${o.date} ${String(o.no).padStart(6, '0')}`, f: (o) => lblY(o.date) },
            { k: 'time', h: 'Shift · Start', cl: 'm mu', f: (o) => `S${o.shift} · ${o.time}` },
            { k: 'machineNo', h: 'Machine', sv: (o) => Number(o.machineNo) || o.machineNo, f: (o) => `MC ${o.machineNo}` },
            { k: 'productName', h: 'Product', f: (o) => o.productName ?? '—' },
            { k: 'detail', h: 'Detail' },
            { k: 'minutes', h: 'Duration (min)', n: true, cl: 'm', f: (o) => <b>{fmt(o.minutes)}</b> },
          ]} />
      </div>
    </>
  );
}

function GroupPanel({ mode, list, catOf, topN, initial, initialCat, back }: { mode: 'mc' | 'pt'; list: Grouped[]; catOf: (id: string) => StopCategoryRef; topN: number; initial: string | null; initialCat: string | null; back?: () => void }) {
  const keyOf = (g: Grouped) => ('machineNo' in g ? g.machineNo : g.productName);
  const labOf = (g: Grouped) => ('machineNo' in g ? `MC ${g.machineNo}` : g.productName);
  const [selK, setSelK] = useState<string>(initial && list.some((g) => keyOf(g) === initial) ? initial : keyOf(list[0]!));
  const g = list.find((x) => keyOf(x) === selK) ?? list[0]!;
  const cats = Object.entries(g.categories).sort((a, b) => b[1] - a[1]);
  const [selC, setSelC] = useState<string | null>(initialCat);
  const [all, setAll] = useState(false);
  const [dq, setDq] = useState('');
  const [selD, setSelD] = useState<string | null>(null);
  const [logRef, scrollToLog] = useScrollToLog();
  const showEvents = (detail: string | null) => { setSelD(detail); scrollToLog(); };
  const sc = selC && g.categories[selC] !== undefined ? selC : cats[0]?.[0] ?? '';
  const C = catOf(sc), cvM = g.categories[sc] ?? 0;
  const details = g.details.filter((d) => d.categoryId === sc);
  const cvN = details.reduce((a, d) => a + d.events, 0);
  const sd = details.some((d) => d.detail === selD) ? selD : null;
  const logRows = (g.occurrences ?? []).filter((o) => o.categoryId === sc && (sd === null || o.detail === sd));
  const shown = dq ? details.filter((d) => d.detail.toLowerCase().includes(dq.toLowerCase())) : all ? details : details.slice(0, topN);
  const totals = new Map<string, number>();
  list.forEach((x) => Object.entries(x.categories).forEach(([c, m]) => totals.set(c, (totals.get(c) ?? 0) + m)));
  const top5 = [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map((x) => x[0]);
  const mx = list[0]?.minutes ?? 1, K = mode === 'mc' ? 'machine' : 'product';
  const t3 = details.slice(0, 3).reduce((a, d) => a + d.minutes, 0);
  const smy = details.length === 1 ? <>One detail · average <b>{fmt(cvM / Math.max(1, cvN))} min</b> per event</> : details.length > 3 ? <>Top 3 details = <b>{Math.round((t3 / (cvM || 1)) * 100)}%</b> of {C.short} time</> : details[0] ? <><b>{details[0].detail}</b> is the main cause at {Math.round((details[0].minutes / (cvM || 1)) * 100)}%</> : null;
  return (
    <>
    <div className="g3 stp">
      <div className="card"><div className="ch"><div><h3>Stop time by {K}</h3><p>{list.length} {K}s · colours = top 5 categories, grey = others</p></div>{back && <button className="backlnk" type="button" onClick={back}>‹ Back to OEE breakdown</button>}</div>
        <div className="cb"><div className="fill">
          {list.map((x) => {
            const oth = Object.entries(x.categories).filter(([c]) => !top5.includes(c)).reduce((a, [, v]) => a + v, 0);
            return (
              <button key={keyOf(x)} type="button" className={`br${keyOf(x) === keyOf(g) ? ' sel' : ''}`} style={{ ['--kw' as string]: mode === 'mc' ? 'var(--s-size-58)' : 'var(--s-size-150)', ['--vw' as string]: 'var(--s-size-74)' }} aria-pressed={keyOf(x) === keyOf(g)}
                onClick={() => { setSelK(keyOf(x)); setSelC(null); setSelD(null); setAll(false); setDq(''); }}>
                <span className="bk">{labOf(x)}</span>
                <span className="bt">{top5.filter((c) => x.categories[c]).map((c) => <i key={c} style={{ width: `${(x.categories[c]! / mx) * 100}%`, background: tokenColor(catOf(c).color) }} />)}{oth > 0 && <i style={{ width: `${(oth / mx) * 100}%`, background: 'var(--s-paint-cbd5e1)' }} />}</span>
                <span className="bv">{fmt(x.minutes)} m</span>
              </button>
            );
          })}
        </div>
          <div className="legend" style={{ paddingTop: 'var(--s-size-8)' }}>{top5.map((c) => <span key={c}><i style={{ background: tokenColor(catOf(c).color) }} />{catOf(c).short}</span>)}<span><i style={{ background: 'var(--s-paint-cbd5e1)' }} />Others</span></div>
        </div>
      </div>
      <div className="card"><div className="ch"><div style={{ minWidth: 0 }}><h3>{labOf(g)} · {fmt(g.minutes)} min</h3><p>{'machines' in g ? g.machines.map((m) => 'MC ' + m).join(', ') : g.productName} · {g.events} events · {cats.length} categories</p></div></div>
        <div className="cb">
          {cats[0] && <div className="sum"><b>{catOf(cats[0][0]).short}</b> is the largest loss at {Math.round((cats[0][1] / (g.minutes || 1)) * 100)}%</div>}
          <div className="hd"><span>Category</span><span>Events</span><span>Min</span><span>Share</span></div>
          <div className="fill">
            {cats.map(([c, m]) => (
              <button key={c} type="button" className={`rw${c === sc ? ' sel' : ''}`} aria-pressed={c === sc} onClick={() => { setSelC(c); setSelD(null); setAll(false); setDq(''); }}>
                <span className="nm" title={catOf(c).name}><span className="sw" style={{ background: tokenColor(catOf(c).color) }} />{catOf(c).short}</span>
                <span className="v">{g.details.filter((d) => d.categoryId === c).reduce((a, d) => a + d.events, 0)}×</span><span className="v m">{fmt(m)}</span><span className="v">{Math.round((m / (g.minutes || 1)) * 100)}%</span>
                <span className="bar"><i style={{ width: `${(m / (g.minutes || 1)) * 100}%`, background: tokenColor(catOf(c).color) }} /></span>
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="card"><div className="ch"><div style={{ minWidth: 0 }}><h3><span className="sw" style={{ background: tokenColor(C.color) }} />{C.short} · {fmt(cvM)} min</h3><p>{details.length} details occurred · {cvN} events · {Math.round((cvM / (g.minutes || 1)) * 100)}% of {labOf(g)}</p></div>{cvN > 0 && <button className="lnk" type="button" onClick={() => showEvents(null)}>View all events ↓</button>}</div>
        <div className="cb">
          <div className="sum">{smy}</div>
          {details.length > 15 && <input className="srch" placeholder={`Search ${details.length} details…`} value={dq} onChange={(e) => setDq(e.target.value)} aria-label="Search details" />}
          <div className="hd det"><span>#</span><span style={{ textAlign: 'left' }}>Detail</span><span>Events</span><span>Min</span><span>Share</span></div>
          <div className="fill">
            {shown.length ? shown.map((d) => (
              <button key={d.detail} type="button" className={`rw det${sd === d.detail ? ' sel' : ''}`} aria-pressed={sd === d.detail} title={`Show when “${d.detail}” happened`} onClick={() => showEvents(d.detail)}>
                <span className="rk">{details.indexOf(d) + 1}</span><span className="nm" title={d.detail}>{d.detail}</span><span className="v">{d.events}×</span><span className="v m">{fmt(d.minutes)}</span><span className="v">{Math.round((d.minutes / (cvM || 1)) * 100)}%</span>
                <span className="bar"><i style={{ width: `${(d.minutes / (cvM || 1)) * 100}%`, background: tokenColor(C.color) }} /></span>
              </button>
            )) : <div className="empty">No detail matches</div>}
          </div>
          <div className="ffoot"><span />{details.length > topN && !dq && <button className="lnk" type="button" onClick={() => setAll((a) => !a)}>{all ? `Show top ${topN}` : `Show all ${details.length}`}</button>}</div>
        </div>
      </div>
    </div>
    <div ref={logRef} tabIndex={-1} className="card stlog">
      <EventLog key={`${keyOf(g)}|${sc}|${sd ?? ''}`} title={`${labOf(g)} · ${sd ?? C.short} event log`} rows={logRows} color={tokenColor(C.color)} filtered={sd !== null} onClear={() => setSelD(null)} />
    </div>
    </>
  );
}
