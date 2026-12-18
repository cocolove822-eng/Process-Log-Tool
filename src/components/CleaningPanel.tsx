import React, { useMemo, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { copyTableToClipboard } from '../utils/exportUtils';
import { CleaningRun, ClnOrder, ClnStepStat, ClnVerdict, clnCondKey } from '../utils/cleaning';

/** NF3 Cleaning Log 분석 카드 (Process Log와 같은 4묶음: 조건 Set · 실제 값 · Sequence · 추세) */

type Val = string | number | null | undefined;
interface Col {
  h: string;
  unit?: string;
  tip?: string;
  get: (run: CleaningRun, s: ClnStepStat) => Val;
  /** 판정 색: warn(주황) / fail(빨강) */
  judge?: (run: CleaningRun, s: ClnStepStat) => ClnVerdict | null;
}

const fmt = (v: Val) => {
  if (v === null || v === undefined || v === '') return '-';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return '-';
    const x = Object.is(v, -0) || Math.abs(v) < 1e-9 ? 0 : v;
    return x.toLocaleString(undefined, { maximumFractionDigits: Math.abs(x) < 1 && x !== 0 ? 4 : 2 });
  }
  return v;
};
const th = 'px-2 py-1.5 border border-slate-400 text-[11px] font-bold text-[#0F172A] bg-[#DDE3EA] whitespace-nowrap text-center';
const td = 'px-2 py-1 border border-slate-300 text-[11px] text-center whitespace-nowrap tabular-nums';
const VCLS: Record<ClnVerdict, string> = {
  ok: 'bg-[#ECFDF5] text-[#047857]',
  warn: 'bg-[#FFF7ED] text-[#C2410C] font-bold',
  fail: 'bg-[#FEF2F2] text-[#DC2626] font-bold',
  na: '',
};
const RANK: Record<ClnVerdict, number> = { na: 0, ok: 1, warn: 2, fail: 3 };
const worstV = (...vs: ClnVerdict[]) => vs.reduce((a, v) => (RANK[v] > RANK[a] ? v : a), 'na' as ClnVerdict);
const VTXT: Record<ClnVerdict, string> = { ok: '✓ 정상', warn: '⚠ 확인 필요', fail: '✕ 이상', na: '-' };

const Badge: React.FC<{ v: ClnVerdict; count?: boolean }> = ({ v, count = true }) => (
  <span {...(count && (v === 'warn' || v === 'fail') ? { 'data-issue': '' } : {})} className={`inline-block px-1.5 py-0.5 rounded-md text-[11px] font-bold border ${v === 'ok' ? 'border-[#A7F3D0]' : v === 'na' ? 'border-slate-200' : v === 'warn' ? 'border-[#FED7AA]' : 'border-[#FECACA]'} ${VCLS[v]}`}>
    {VTXT[v]}
  </span>
);

const CopyBtn: React.FC<{ headers: string[]; rows: Val[][] }> = ({ headers, rows }) => {
  const { theme } = useTheme();
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        if (await copyTableToClipboard(headers, rows)) {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        }
      }}
      className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold ${theme.btnSecondary} rounded-xl shadow-xs cursor-pointer`}
    >
      {done ? <Check className="w-3.5 h-3.5 text-[#059669]" /> : <Copy className="w-3.5 h-3.5 text-[#8B95A1]" />}
      <span className={done ? 'text-[#059669]' : ''}>{done ? '복사 완료' : '데이터 복사'}</span>
    </button>
  );
};

const Card: React.FC<{ title: string; sub?: string; right?: React.ReactNode; children: React.ReactNode; attr?: Record<string, string> }> = ({ title, sub, right, children, attr }) => {
  const { theme } = useTheme();
  return (
    <section {...attr} className={`${theme.cardBg} border ${theme.cardBorder} ${theme.cardRadius} overflow-hidden ${theme.cardShadow}`}>
      <div className={`px-3 py-1.5 ${theme.cardHeaderBg} border-b ${theme.cardHeaderBorder} flex flex-wrap items-center justify-between gap-2`}>
        <div className="flex items-center gap-2 flex-wrap">
          <span className="w-2 h-2 rounded-full bg-[#0EA5E9] shadow-xs" />
          <h3 className={`text-[13px] font-bold tracking-tight ${theme.cardTitleColor} whitespace-nowrap`}>{title}</h3>
          <span className="px-1.5 py-0.5 rounded-md bg-[#E0F2FE] text-[#0369A1] text-[10px] font-bold">NF3 Cleaning</span>
          {sub && <span className="text-[11px] text-[#475569] font-medium">{sub}</span>}
        </div>
        {right}
      </div>
      <div className="p-3 overflow-x-auto">{children}</div>
    </section>
  );
};

/** Run × Cleaning Step 표 */
const StepTable: React.FC<{ runs: CleaningRun[]; cols: Col[]; title: string; sub: string; attr: string }> = ({ runs, cols, title, sub, attr }) => {
  const headers = ['No.', 'Recipe', 'Date', 'Step', ...cols.map(c => (c.unit ? `${c.h} (${c.unit})` : c.h))];
  const flat = runs.flatMap(run => run.steps.map((s, k) => ({ run, s, no: run.steps.length > 1 ? `${run.fileNo}-${k + 1}` : `${run.fileNo}` })));
  const rows = flat.map(({ run, s, no }) => [no, run.recipe, run.date, `${s.step} ${s.name}`, ...cols.map(c => fmt(c.get(run, s)))]);
  return (
    <Card title={title} sub={sub} right={<CopyBtn headers={headers} rows={rows} />} attr={{ [attr]: '' }}>
      <table className="w-full border-collapse">
        <thead>
          <tr>
            <th className={th}>No.</th>
            <th className={`${th} text-left`}>Recipe</th>
            <th className={th}>Date</th>
            <th className={th}>Cleaning Step</th>
            {cols.map(c => (
              <th key={c.h} className={th} title={c.tip}>
                {c.h}
                {c.unit && <div className="text-[10px] font-semibold text-[#475569]">({c.unit})</div>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {flat.map(({ run, s, no }) => (
            <tr key={`${run.fileId}-${s.step}`} className="hover:bg-slate-50">
              <td className={`${td} font-bold`}>{no}</td>
              <td className={`${td} text-left font-semibold`}>{run.recipe}</td>
              <td className={td}>{run.date}</td>
              <td className={`${td} font-semibold`}>
                Step {s.step} <span className="text-[#0369A1]">{s.name}</span>
              </td>
              {cols.map(c => {
                const v = c.judge?.(run, s) ?? null;
                return (
                  <td key={c.h} className={`${td} ${v ? VCLS[v] : ''}`} {...(v === 'warn' || v === 'fail' ? { 'data-issue': '' } : {})}>
                    {fmt(c.get(run, s))}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
};

// ---------------------------------------------------------------
// ① 조건 Set 값
// ---------------------------------------------------------------
const SET_COLS: Col[] = [
  { h: 'Time Set', unit: 'sec', get: (_, s) => s.timeSet },
  { h: 'NF3', unit: 'sccm', get: (_, s) => s.nf3Set },
  { h: 'Ar', unit: 'sccm', tip: 'Oxy.Ar + Pyro.Ar Set', get: (_, s) => s.oxyArSet + s.pyroArSet },
  { h: 'T/V Mode', get: (_, s) => s.tvMode },
  { h: 'T/V Position Set', unit: '%', get: (_, s) => s.tvPosSet },
  { h: 'Pressure Set', unit: 'mTorr', get: (_, s) => s.pSet },
  { h: 'Spacing', unit: 'mils', get: (_, s) => s.spacingSet },
  { h: 'RPSC On Set', get: (_, s) => s.rpscOnSet },
];
export const CleaningSetCard: React.FC<{ runs: CleaningRun[] }> = ({ runs }) => (
  <StepTable runs={runs} cols={SET_COLS} title="Cleaning 조건 Set 값" sub="NF3가 들어가는 Step = Main Cleaning Step (Step 안에서 가장 많이 나온 Set 값)" attr="data-cln-set" />
);

// ---------------------------------------------------------------
// ② 실제 값
// ---------------------------------------------------------------
const errJudge = (e: number | null): ClnVerdict | null => (e === null ? null : Math.abs(e) > 5 ? 'fail' : Math.abs(e) > 2 ? 'warn' : null);
const ACT_COLS: Col[] = [
  { h: '실제 Time', unit: 'sec', tip: 'Step 시작 ~ 끝 실제 시간', get: (_, s) => s.timeAct },
  { h: 'NF3 실제', unit: 'sccm', get: (_, s) => s.nf3Act },
  { h: 'NF3 오차', unit: '%', tip: '(실제 − Set) ÷ Set · 2% 초과 주황, 5% 초과 빨강', get: (_, s) => s.nf3Err, judge: (_, s) => errJudge(s.nf3Err) },
  { h: 'Ar 실제', unit: 'sccm', get: (_, s) => s.arAct },
  { h: 'Pressure 평균', unit: 'mTorr', get: (_, s) => s.pAvg },
  { h: 'Pressure Min~Max', unit: 'mTorr', get: (_, s) => (s.pMin === null ? null : `${fmt(s.pMin)} ~ ${fmt(s.pMax)}`) },
  { h: 'T/V Position', unit: '%', get: (_, s) => s.tvPosAvg },
  { h: 'Spacing 실제', unit: 'mils', get: (_, s) => s.spacingAct },
  { h: 'Fore Pressure', get: (_, s) => s.foreAvg },
  { h: 'RPSC Forward', unit: 'W', tip: 'Log에 RPSC Forward 값이 없으면 -', get: (_, s) => s.rpscFwdAvg },
  { h: 'RPSC Reflect Max', unit: 'W', get: (_, s) => s.rpscRefMax },
  {
    h: 'Plasma On 비율',
    unit: '%',
    tip: 'NF3가 흐르는 동안 RPSC Plasma ON 신호가 켜져 있던 비율 · 95% 미만이면 확인 필요',
    get: (_, s) => s.plasmaOnPct,
    judge: (run, s) => (run.plasmaLogged && s.plasmaOnPct !== null && s.plasmaOnPct < 95 ? 'warn' : null),
  },
  { h: 'Pressure EPD Avg', tip: 'Step 안 마지막 값 (Log에 있을 때만)', get: (_, s) => s.epdAvg },
  { h: 'Pressure EPD Diff.', tip: 'Step 안 마지막 값 (Log에 있을 때만)', get: (_, s) => s.epdDiff },
];
export const CleaningActualCard: React.FC<{ runs: CleaningRun[] }> = ({ runs }) => {
  const hasEpd = runs.some(r => r.steps.some(s => s.epdAvg !== null || s.epdDiff !== null));
  const cols = hasEpd ? ACT_COLS : ACT_COLS.filter(c => !c.h.startsWith('Pressure EPD'));
  return <StepTable runs={runs} cols={cols} title="Cleaning 중 실제 값" sub="Step 시작 3초 뒤 ~ Step 끝 (NF3 Set 켜진 구간) 평균" attr="data-cln-act" />;
};

// ---------------------------------------------------------------
// ③ Sequence · Timing
// ---------------------------------------------------------------
/** 순서 판정 표 (순서 · 기대 동작 · 실제 시점 · Log 행 · 확인) */
const OrderBlock: React.FC<{ title: string; expect: string; o: ClnOrder; attr: string }> = ({ title, expect, o, attr }) => (
  <div {...{ [attr]: o.verdict }} className="border-b border-slate-300">
    <div className={`px-3 py-1.5 flex items-center gap-2 flex-wrap ${o.verdict === 'fail' ? 'bg-[#FEF2F2]' : o.verdict === 'warn' ? 'bg-[#FFF7ED]' : 'bg-[#F0FDF4]'}`}>
      <Badge v={o.verdict} />
      <span className="text-[12px] font-bold text-[#0F172A]">{title}</span>
      <span className="text-[11px] text-[#475569]">기대: {expect}</span>
    </div>
    <table className="w-full border-collapse">
      <thead>
        <tr>
          <th className={`${th} w-[40px]`}>순서</th>
          <th className={`${th} text-left`}>기대 동작</th>
          <th className={th}>실제 시점 (s)</th>
          <th className={th}>Log 행</th>
          <th className={`${th} text-left`}>확인</th>
        </tr>
      </thead>
      <tbody>
        {o.order.map((x, k) => (
          <tr key={x.label} className={x.verdict === 'fail' ? 'bg-[#FEF2F2]' : ''}>
            <td className={td}>
              <span className="inline-flex w-5 h-5 items-center justify-center rounded-full bg-[#1E293B] text-white text-[10px] font-bold">{k + 1}</span>
            </td>
            <td className={`${td} text-left font-bold`}>{x.label}</td>
            <td className={`${td} font-bold ${x.verdict === 'fail' ? 'text-[#DC2626]' : 'text-[#2563EB]'}`}>{x.t === null ? '-' : x.t > 0 ? `+${x.t.toFixed(1)}` : x.t.toFixed(1)}</td>
            <td className={td}>{x.row ?? '-'}</td>
            <td className={`${td} text-left ${x.verdict === 'fail' ? 'text-[#DC2626] font-bold' : x.verdict === 'warn' ? 'text-[#C2410C] font-bold' : 'text-[#475569]'}`}>
              {x.verdict === 'ok' ? '✓ ' : x.verdict === 'fail' ? '✕ ' : '⚠ '}
              {x.note}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
    <div className={`px-3 py-1 text-[11px] font-semibold ${VCLS[o.verdict]}`}>{o.verdict === 'fail' ? `${title} Sequence 이상: ${o.text}` : o.text}</div>
  </div>
);

// ---------------------------------------------------------------
// ③ Sequence · Timing (카드)
// ---------------------------------------------------------------
export const CleaningSeqCard: React.FC<{ runs: CleaningRun[] }> = ({ runs }) => {
  const headers = ['No.', 'Recipe', '구분', '동작', '시점 (첫 Cleaning Step 시작 기준, s)', 'Log 행', '판정·확인'];
  const rows: Val[][] = runs.flatMap(run => [
    ...run.start.order.map(o => [run.fileNo, run.recipe, 'CLN 시작', o.label, o.t, o.row, `${VTXT[o.verdict]} ${o.note}`]),
    ...run.end.order.map(o => [run.fileNo, run.recipe, 'CLN 끝 (RPSC End)', o.label, o.t, o.row, `${VTXT[o.verdict]} ${o.note}`]),
    ...run.events.map(e => [run.fileNo, run.recipe, '전체 시점', e.label, e.t, e.row, `Step ${e.step} ${e.stepName}`]),
  ]);
  return (
    <Card title="Cleaning Sequence · Timing" sub="시작: Ar On → RPSC Plasma On → NF3 On · 끝: NF3 Off → RPSC On Set Off → RPSC Plasma Off" right={<CopyBtn headers={headers} rows={rows} />} attr={{ 'data-cln-seq': '' }}>
      <div className="grid gap-3 xl:grid-cols-2">
        {runs.map(run => (
          <div key={run.fileId} className="border border-slate-300 rounded-xl overflow-hidden">
            <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-300 flex items-center gap-2 flex-wrap">
              <span className="text-[12px] font-bold text-[#0F172A]">
                #{run.fileNo} {run.recipe}
              </span>
              <span className="text-[11px] text-[#64748B]">{run.date}</span>
              <span className="ml-auto" data-cln-start={run.start.verdict} data-cln-end={run.end.verdict}>
                <Badge v={worstV(run.start.verdict, run.end.verdict)} count={false} />
              </span>
            </div>
            <OrderBlock title="CLN 시작" expect="Ar On → RPSC Plasma On → NF3 On" o={run.start} attr="data-cln-start-order" />
            <OrderBlock title="CLN 끝 (RPSC End)" expect="NF3 Off → RPSC On Set Off → RPSC Plasma Off" o={run.end} attr="data-cln-end-order" />
            <div className="px-3 py-1 text-[11px] font-bold text-[#475569] bg-slate-50 border-y border-slate-300">전체 시점 (첫 Cleaning Step 시작 기준)</div>
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={`${th} text-left`}>동작</th>
                  <th className={th}>시점 (s)</th>
                  <th className={th}>Log 행</th>
                  <th className={th}>Step</th>
                </tr>
              </thead>
              <tbody>
                {run.events.map((e, i) => {
                  const isStep = e.label.startsWith('Step ');
                  const bad = [...run.start.order, ...run.end.order].some(o => o.verdict === 'fail' && o.row === e.row && e.label.startsWith(o.label));
                  return (
                    <tr key={i} className={bad ? 'bg-[#FEF2F2]' : isStep ? 'bg-[#F0F9FF]' : ''} data-cln-bad={bad ? '' : undefined}>
                      <td className={`${td} text-left ${bad ? 'text-[#DC2626] font-bold' : isStep ? 'text-[#0369A1] font-bold' : 'font-semibold'}`}>
                        {bad && '✕ '}
                        {e.label}
                      </td>
                      <td className={`${td} font-bold ${e.t < 0 ? 'text-[#2563EB]' : 'text-[#0F172A]'}`}>{e.t > 0 ? `+${e.t.toFixed(1)}` : e.t.toFixed(1)}</td>
                      <td className={td}>{e.row}</td>
                      <td className={td}>
                        {e.step} {e.stepName}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-[#64748B]">시점 = 첫 Cleaning Step 시작 행 기준 초 (−는 시작 전). 순서는 Log 행 순서로 판정하며 허용 오차는 없습니다 (같은 행만 정상). 끝 동작은 마지막 Cleaning Step 뒤 PUMP 등 2개 Step까지 찾습니다 (RPSC Plasma Off가 PUMP까지 밀려 꺼지는 경우 포함).</p>
    </Card>
  );
};

// ---------------------------------------------------------------
// ④ 추세 관리: 같은 Cleaning 조건(Set 값)끼리 Run별 비교
// ---------------------------------------------------------------
const TREND: { id: string; h: string; unit: string; get: (s: ClnStepStat) => number | null }[] = [
  { id: 'time', h: '실제 Time', unit: 'sec', get: s => s.timeAct },
  { id: 'nf3', h: 'NF3 실제', unit: 'sccm', get: s => s.nf3Act },
  { id: 'p', h: 'Pressure 평균', unit: 'mTorr', get: s => s.pAvg },
  { id: 'pos', h: 'T/V Position', unit: '%', get: s => s.tvPosAvg },
  { id: 'rpsc', h: 'RPSC Forward', unit: 'W', get: s => s.rpscFwdAvg },
  { id: 'fore', h: 'Fore Pressure', unit: '', get: s => s.foreAvg },
];
export const CleaningTrendCard: React.FC<{ runs: CleaningRun[] }> = ({ runs }) => {
  const groups = useMemo(() => {
    const m = new Map<string, { s: ClnStepStat; run: CleaningRun }[]>();
    runs.forEach(run => run.steps.forEach(s => m.set(clnCondKey(s), [...(m.get(clnCondKey(s)) ?? []), { s, run }])));
    return [...m.entries()].map(([key, items]) => ({ key, items }));
  }, [runs]);
  const headers = ['조건', 'No.', 'Recipe', 'Date', 'Step', ...TREND.map(t => `${t.h}${t.unit ? ` (${t.unit})` : ''}`)];
  const rows: Val[][] = groups.flatMap((g, gi) => g.items.map(({ s, run }) => [`조건 ${gi + 1}`, run.fileNo, run.recipe, run.date, `${s.step} ${s.name}`, ...TREND.map(t => t.get(s))]));
  return (
    <Card title="Cleaning 추세 관리" sub="Cleaning Step Set 값(NF3 · Ar · Time · Spacing · T/V)이 같은 Step끼리 Run별 비교 · Run 3개 이상이면 평균 ± 3σ 밖을 표시" right={<CopyBtn headers={headers} rows={rows} />} attr={{ 'data-cln-trend': '' }}>
      <div className="space-y-3">
        {groups.map((g, gi) => {
          const s0 = g.items[0].s;
          const stats = TREND.map(t => {
            const xs = g.items.map(it => t.get(it.s)).filter((v): v is number => v !== null);
            const mean = xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
            const sd = xs.length > 1 && mean !== null ? Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1)) : null;
            return { mean, sd, n: xs.length };
          });
          return (
            <div key={g.key} className="border border-slate-300 rounded-xl overflow-hidden" data-cln-group={gi + 1}>
              <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-300 text-[11px] text-[#334155] flex flex-wrap gap-x-3 gap-y-0.5">
                <b className="text-[#0F172A] text-[12px]">조건 {gi + 1}</b>
                <span>NF3 {fmt(s0.nf3Set)} sccm</span>
                <span>Ar {fmt(s0.oxyArSet + s0.pyroArSet)} sccm</span>
                <span>Time {fmt(s0.timeSet)} s</span>
                <span>Spacing {fmt(s0.spacingSet)} mils</span>
                <span>
                  T/V {s0.tvMode} {s0.tvPosSet !== null ? `${fmt(s0.tvPosSet)}%` : ''}
                </span>
                <span className="text-[#64748B]">· Run {g.items.length}개</span>
              </div>
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className={th}>No.</th>
                    <th className={`${th} text-left`}>Recipe</th>
                    <th className={th}>Date</th>
                    <th className={th}>Step</th>
                    {TREND.map(t => (
                      <th key={t.id} className={th}>
                        {t.h}
                        {t.unit && <div className="text-[10px] font-semibold text-[#475569]">({t.unit})</div>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {g.items.map(({ s, run }) => (
                    <tr key={`${run.fileId}-${s.step}`}>
                      <td className={`${td} font-bold`}>{run.fileNo}</td>
                      <td className={`${td} text-left font-semibold`}>{run.recipe}</td>
                      <td className={td}>{run.date}</td>
                      <td className={td}>
                        {s.step} {s.name}
                      </td>
                      {TREND.map((t, k) => {
                        const v = t.get(s);
                        const { mean, sd, n } = stats[k];
                        const out = v !== null && mean !== null && sd !== null && sd > 0 && n >= 3 && Math.abs(v - mean) > 3 * sd;
                        return (
                          <td key={t.id} className={`${td} ${out ? VCLS.fail : ''}`} {...(out ? { 'data-issue': '' } : {})}>
                            {fmt(v)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  {g.items.length > 1 && (
                    <tr className="bg-slate-50">
                      <td className={`${td} font-bold text-[#475569]`} colSpan={4}>
                        평균 (σ)
                      </td>
                      {stats.map((st, k) => (
                        <td key={k} className={`${td} text-[#475569]`}>
                          {st.mean === null ? '-' : `${fmt(Math.round(st.mean * 10) / 10)}${st.sd !== null ? ` (${fmt(Math.round(st.sd * 100) / 100)})` : ''}`}
                        </td>
                      ))}
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          );
        })}
      </div>
    </Card>
  );
};
