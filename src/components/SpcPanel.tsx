import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Check, Copy, Plus, X } from 'lucide-react';
import { AnalysisFileResult, ParsedLogFile } from '../types/pecvd';
import { useTheme } from '../context/ThemeContext';
import { useStoredState } from '../utils/trendStore';
import { displayRecipeName } from '../utils/recipeName';
import { copyTableToClipboard } from '../utils/exportUtils';
import {
  buildSpcGroups,
  buildSpcRuns,
  computeSpcChart,
  fmtSpc,
  readMetric,
  SPC_METRICS,
  SPC_ALL_METRICS,
  SPC_EXTRA_METRICS,
  SPC_CLN_METRICS,
  SPC_CLN_DEFAULT,
  spcMetricLabel,
  SPC_MIN_POINTS,
  SPC_TIMING_SUBS,
  SPC_RULE_LABEL,
  SPC_RUN_LENGTH,
  SpcChart,
  SpcRule,
} from '../utils/spc';

/** 판정 규칙별 색 (점 · 배지) */
const RULE_COLOR: Record<SpcRule, string> = {
  beyond: '#DC2626', // 관리선 밖: 빨강
  side: '#D97706', // 7점 연속 한쪽: 주황
  trend: '#7C3AED', // 7점 연속 상승·하강: 보라
};
// '7점 연속 한쪽'은 판정에서 뺌
const RULE_ORDER: SpcRule[] = ['beyond', 'trend'];

interface SpcPanelProps {
  results: AnalysisFileResult[];
  files: ParsedLogFile[];
  selectedRunIdx: number | null;
  onSelectRunIdx?: (idx: number | null) => void;
}

/** 보기 좋은 눈금 (4~6개) */
const niceTicks = (lo: number, hi: number, count = 5): number[] => {
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return [lo];
  const raw = (hi - lo) / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
};

/** 규칙별로 걸린 점 개수 (한 점이 두 규칙에 걸리면 양쪽에 모두 셈) */
const ruleCounts = (c: SpcChart): Record<SpcRule, number> => {
  const out: Record<SpcRule, number> = { beyond: 0, side: 0, trend: 0 };
  c.points.forEach(p => p.rules.forEach(r => (out[r] += 1)));
  return out;
};
/** 짧은 이름 (배지용) */
const RULE_SHORT: Record<SpcRule, string> = { beyond: '관리선 밖', side: '연속 한쪽', trend: '연속 상승·하강' };

/** 규칙별 개수 배지 줄 */
const RuleCountBadges: React.FC<{ counts: Record<SpcRule, number>; size?: 'sm' | 'md' }> = ({ counts, size = 'md' }) => (
  <span className="inline-flex items-center gap-1">
    {RULE_ORDER.filter(r => counts[r] > 0).map(r => (
      <span
        key={r}
        data-rule-count={r}
        className={`inline-flex items-center gap-1 rounded-full font-bold tabular-nums whitespace-nowrap ${size === 'sm' ? 'px-1.5 h-[15px] text-[9.5px]' : 'px-2 h-[18px] text-[10.5px]'}`}
        style={{ backgroundColor: `${RULE_COLOR[r]}40`, color: RULE_COLOR[r], border: `1px solid ${RULE_COLOR[r]}AA` }}
      >
        {size === 'md' && <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: RULE_COLOR[r] }} />}
        {size === 'md' ? `${RULE_SHORT[r]} ${counts[r]}` : counts[r]}
      </span>
    ))}
  </span>
);

/** 관리선 값은 값보다 한 자리 더 (예: 값 59.5 · UCL 59.47 → 초과 여부가 보이게) */
const limDigits = (d: number) => Math.min(3, d + 1);

/** 점 색: 규칙 우선순위(관리선 밖 > 상승·하강 > 한쪽) */
const pointColor = (rules: SpcRule[]) => {
  for (const r of RULE_ORDER) if (rules.includes(r)) return RULE_COLOR[r];
  return '#334155';
};

/* ------------------------------------------------------------------ */
/* 관리도 한 장 (SVG)                                                   */
/* ------------------------------------------------------------------ */
const SpcChartView: React.FC<{
  chart: SpcChart;
  selectedResultIdx: number | null;
  onPick: (resultIdx: number) => void;
  height?: number;
}> = ({ chart, selectedResultIdx, onPick, height = 300 }) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => setWidth(Math.max(280, Math.round(el.getBoundingClientRect().width)));
    update();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);

  const { metric, points, cl, ucl, lcl } = chart;
  const H = height;
  const padL = 52;
  const padR = 40;
  const padT = 14;
  const padB = 32;
  const plotW = Math.max(40, width - padL - padR);
  const plotH = H - padT - padB;
  const n = points.length;
  const innerX = n > 1 ? 10 : 0;
  const xOf = (x: number) => (n > 1 ? padL + innerX + ((plotW - innerX * 2) * x) / (n - 1) : padL + plotW / 2);

  // 세로 범위: 값 + 관리선 모두 보이게
  const vals = points.map(p => p.value).filter((v): v is number => v !== null);
  const bounds = [...vals, ...(cl !== null ? [cl, ucl as number, lcl as number] : [])];
  let yLo = bounds.length ? Math.min(...bounds) : 0;
  let yHi = bounds.length ? Math.max(...bounds) : 1;
  if (yHi - yLo < 1e-9) {
    const d = Math.abs(yHi) * 0.1 || 1;
    yLo -= d;
    yHi += d;
  } else {
    const m = (yHi - yLo) * 0.08;
    yLo -= m;
    yHi += m;
  }
  const yOf = (v: number) => padT + plotH - ((v - yLo) / (yHi - yLo)) * plotH;
  const ticks = niceTicks(yLo, yHi, 4);

  // 가로 이름: 글자 길이에 맞춰 겹치지 않게 건너뛰며 표시
  const maxLabelLen = Math.max(1, ...points.map(p => `#${p.run.result.displayNo || p.run.result.no}`.length));
  const slotW = maxLabelLen * 6 + 10;
  const stepW = n > 1 ? (plotW - innerX * 2) / (n - 1) : plotW;
  const labelEvery = Math.max(1, Math.ceil(slotW / Math.max(1, stepW)));

  // 선: 값 없는 Run에서 끊김
  const pathParts: string[] = [];
  let pen = false;
  points.forEach(p => {
    if (p.value === null) {
      pen = false;
      return;
    }
    pathParts.push(`${pen ? 'L' : 'M'}${xOf(p.x).toFixed(1)},${yOf(p.value).toFixed(1)}`);
    pen = true;
  });

  // 기준 구간 경계 (기준이 전체가 아닐 때)
  const valued = points.filter(p => p.value !== null);
  const baseEndX = chart.baseN < chart.n && chart.cl !== null ? valued[chart.baseN - 1]?.x : undefined;
  const baseLineX = baseEndX !== undefined ? (xOf(baseEndX) + xOf(Math.min(n - 1, baseEndX + 1))) / 2 : undefined;

  // 관리선 이름(UCL·CL·LCL): σ=0이면 CL만, 가까우면 위아래로 벌려 겹치지 않게
  const limitLabels: { y: number; text: string; color: string }[] = [];
  // (이름 칸 색: 선 색과 같게)
  if (cl !== null && ucl !== null && lcl !== null) {
    const flat = Math.abs(ucl - lcl) < 1e-12;
    const raw = flat
      ? [{ y: yOf(cl), text: 'CL', color: '#059669' }]
      : [
          { y: yOf(ucl), text: 'UCL', color: '#DC2626' },
          { y: yOf(cl), text: 'CL', color: '#059669' },
          { y: yOf(lcl), text: 'LCL', color: '#DC2626' },
        ];
    const GAP = 15;
    // 가운데(CL) 기준으로 위·아래 이름을 밀어냄
    if (raw.length === 3) {
      raw[0].y = Math.min(raw[0].y, raw[1].y - GAP);
      raw[2].y = Math.max(raw[2].y, raw[1].y + GAP);
    }
    limitLabels.push(...raw);
  }

  const hp = hover !== null ? points[hover] : null;
  const lineLabel = (y: number, text: string, color: string) => (
    <g>
      <rect x={padL + plotW + 4} y={y - 7} width={text.length * 6.4 + 8} height={14} rx={4} fill="#FFFFFF" stroke={color} strokeOpacity={0.5} />
      <text x={padL + plotW + 8} y={y + 3.5} fontSize={9.5} fontWeight={700} fill={color}>
        {text}
      </text>
    </g>
  );
  // 연속 규칙 구간 (한쪽·상승하강): 그래프 위쪽에 얇은 띠(겹치면 줄을 나눔)로 '구간 1개'임을 표시
  const runBands: { x1: number; x2: number; color: string; lane: number }[] = [];
  chart.segments
    .filter(sg => sg.rule !== 'beyond' && sg.to > sg.from)
    .forEach(sg => {
      const x1 = xOf(sg.from);
      const x2 = xOf(sg.to);
      let lane = 0;
      while (runBands.some(o => o.lane === lane && !(x2 < o.x1 - 4 || x1 > o.x2 + 4))) lane++;
      runBands.push({ x1, x2, color: RULE_COLOR[sg.rule], lane });
    });

  return (
    <div ref={wrapRef} className="relative w-full select-none" onMouseLeave={() => setHover(null)}>
      <svg width={width} height={H} className="block" role="img" aria-label={`${metric.name} 관리도`}>
        {/* 기준 구간 배경 */}
        {baseLineX !== undefined && (
          <>
            <rect x={padL} y={padT} width={baseLineX - padL} height={plotH} fill="#EFF6FF" />
            <line x1={baseLineX} x2={baseLineX} y1={padT} y2={padT + plotH} stroke="#93C5FD" strokeDasharray="3 3" />
            <text x={padL + 2} y={padT - 4} fontSize={9.5} fontWeight={700} fill="#2563EB">
              기준 구간
            </text>
          </>
        )}
        {/* 정상 범위 (LCL ~ UCL) 옅은 초록 바탕 */}
        {cl !== null && ucl !== null && lcl !== null && ucl > lcl && (
          <rect
            data-spc-zone
            x={padL}
            y={Math.max(padT, yOf(ucl))}
            width={plotW}
            height={Math.max(0, Math.min(padT + plotH, yOf(lcl)) - Math.max(padT, yOf(ucl)))}
            fill="#A7F3D0"
            opacity={0.5}
          />
        )}
        {/* 연속 규칙 구간: 위쪽 얇은 띠 */}
        {runBands.map((b, i) => (
          <g key={`band${i}`} data-spc-runband>
            <rect x={b.x1} y={padT + 2 + b.lane * 6} width={Math.max(2, b.x2 - b.x1)} height={3.5} rx={1.75} fill={b.color} opacity={0.75} />
            <rect x={b.x1} y={padT} width={Math.max(0, b.x2 - b.x1)} height={plotH} fill={b.color} opacity={0.12} />
          </g>
        ))}
        {/* 눈금 (가로 점선만, 테두리 없이 왼쪽·아래 축) */}
        {ticks.map(t => (
          <g key={t}>
            <line x1={padL} x2={padL + plotW} y1={yOf(t)} y2={yOf(t)} stroke="#94A3B8" strokeOpacity={0.6} strokeDasharray="2 3" />
            <text x={padL - 6} y={yOf(t) + 3.5} fontSize={9.5} textAnchor="end" fill="#64748B">
              {fmtSpc(t, Math.max(0, Math.min(metric.digits, 2)))}
            </text>
          </g>
        ))}
        <line x1={padL} x2={padL} y1={padT} y2={padT + plotH} stroke="#CBD5E1" />
        <line x1={padL} x2={padL + plotW} y1={padT + plotH} y2={padT + plotH} stroke="#CBD5E1" />

        {/* 관리선 */}
        {cl !== null && ucl !== null && lcl !== null && (
          <>
            <line x1={padL} x2={padL + plotW} y1={yOf(ucl)} y2={yOf(ucl)} stroke="#EF4444" strokeWidth={1} strokeDasharray="6 4" />
            <line x1={padL} x2={padL + plotW} y1={yOf(lcl)} y2={yOf(lcl)} stroke="#EF4444" strokeWidth={1} strokeDasharray="6 4" />
            <line x1={padL} x2={padL + plotW} y1={yOf(cl)} y2={yOf(cl)} stroke="#059669" strokeWidth={1.5} />
            {limitLabels.map(l => (
              <React.Fragment key={l.text}>{lineLabel(l.y, l.text, l.color)}</React.Fragment>
            ))}
          </>
        )}

        {/* 값 선 */}
        {pathParts.length > 0 && <path d={pathParts.join(' ')} fill="none" stroke="#64748B" strokeWidth={1.6} strokeLinejoin="round" />}

        {/* 가로 이름 */}
        {points.map(p =>
          p.x % labelEvery === 0 || p.x === n - 1 ? (
            <text key={`lb${p.x}`} x={xOf(p.x)} y={H - padB + 14} fontSize={9.5} textAnchor="middle" fill="#64748B">
              #{p.run.result.displayNo || p.run.result.no}
            </text>
          ) : null,
        )}
        <text x={padL + plotW / 2} y={H - 3} fontSize={9.5} textAnchor="middle" fill="#94A3B8">
          Run (시간 순)
        </text>

        {/* 점 */}
        {points.map(p => {
          if (p.value === null) return null;
          const cx = xOf(p.x);
          const cy = yOf(p.value);
          const sel = p.run.resultIdx === selectedResultIdx;
          const col = pointColor(p.rules);
          return (
            <g key={`pt${p.x}`}>
              {sel && <circle cx={cx} cy={cy} r={7.5} fill="none" stroke="#2563EB" strokeWidth={2} />}
              {hover === p.x && <circle cx={cx} cy={cy} r={6.5} fill={col} opacity={0.18} />}
              <circle cx={cx} cy={cy} r={p.rules.length ? 4.4 : 3.3} fill={p.rules.length ? col : '#FFFFFF'} stroke={p.rules.length ? '#FFFFFF' : '#475569'} strokeWidth={p.rules.length ? 1.4 : 1.5} />
              <circle
                data-spc-point={p.run.result.displayNo}
                data-spc-rules={p.rules.join(",")}
                data-spc-value={p.value}
                cx={cx}
                cy={cy}
                r={10}
                fill="transparent"
                className="cursor-pointer"
                onMouseEnter={() => setHover(p.x)}
                onClick={() => onPick(p.run.resultIdx)}
              />
            </g>
          );
        })}
      </svg>

      {/* 값 상자 (마우스 올림) */}
      {hp && hp.value !== null && (
        <div
          className="absolute z-10 pointer-events-none bg-white border border-slate-300 rounded-lg shadow-md px-2 py-1.5 text-[10.5px] leading-snug whitespace-nowrap"
          style={{
            left: Math.min(Math.max(4, xOf(hp.x) + 10), width - 200),
            top: Math.max(0, yOf(hp.value) - 64),
          }}
        >
          <div className="font-bold text-[#0F172A]">
            #{hp.run.result.displayNo} {displayRecipeName(hp.run.result.processData?.rcpName || hp.run.result.rcpName || "")}
          </div>
          <div className="text-[#64748B]">{hp.run.startLabel}</div>
          <div className="font-bold text-[#0F172A] tabular-nums">
            {metric.name}: {fmtSpc(hp.value, metric.digits)} {metric.unit}
          </div>
          {hp.rules.length > 0 ? (
            <div className="flex flex-wrap gap-1 mt-0.5">
              {RULE_ORDER.filter(r => hp.rules.includes(r)).map(r => (
                <span key={r} className="px-1 rounded text-white font-bold" style={{ backgroundColor: RULE_COLOR[r] }}>
                  {SPC_RULE_LABEL[r]}
                </span>
              ))}
            </div>
          ) : chart.cl !== null ? (
            <div className="text-[#059669] font-semibold">정상 범위</div>
          ) : null}
        </div>
      )}
    </div>
  );
};

/** 왼쪽 설정 카드 (공정 분석 매니저와 같은 세로 카드) */
const SideCard: React.FC<{ title: string; children: React.ReactNode; right?: React.ReactNode }> = ({ title, children, right }) => (
  <div className="bg-white border border-slate-300 rounded-xl overflow-hidden">
    <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-[#D5DCE5] border-b border-slate-200">
      <span className="text-[11px] font-bold text-[#334155] whitespace-nowrap">{title}</span>
      {right}
    </div>
    <div className="p-2">{children}</div>
  </div>
);


/* ------------------------------------------------------------------ */
/* 패널                                                                 */
/* ------------------------------------------------------------------ */
export const SpcPanel: React.FC<SpcPanelProps> = ({ results, files, selectedRunIdx, onSelectRunIdx }) => {
  const { theme } = useTheme();
  // 기본 Parameter: RF Reflect Max · RF 도달 소요시간 · Load · Tune · Vdc · Depo. End SiH4 Off 시점
  const [depoIds, setDepoIds] = useState<string[]>(['reflectMax', 'rfRamp', 'loadAvg', 'tuneAvg', 'dcBiasAvg', 't_end_depo_pyroSiH4']);
  // NF3 Cleaning 묶음은 RPSC · NF3 항목이 기본 (선택은 따로 기억)
  const [clnIds, setClnIds] = useState<string[]>(SPC_CLN_DEFAULT);
  const [groupKey, setGroupKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // 그래프 배치: 한 행에 1·2·3개 (탭을 다녀와도 유지)
  const [cols, setCols] = useStoredState<1 | 2 | 3>('spc.cols3', 3);
  // 드롭다운으로 추가한 Parameter (목록에 함께 표시)
  const [addedIds, setAddedIds] = useStoredState<string[]>('spc.added', ['t_end_depo_pyroSiH4']);
  const addMetric = (id: string) => {
    if (!id) return;
    setAddedIds(prev => (prev.includes(id) ? prev : [...prev, id]));
    setMetricIds(prev => (prev.includes(id) ? prev : [...prev, id]));
  };
  const removeAdded = (id: string) => {
    setAddedIds(prev => prev.filter(x => x !== id));
    setMetricIds(prev => prev.filter(x => x !== id));
  };

  const allRuns = useMemo(() => buildSpcRuns(results, files), [results, files]);
  const groups = useMemo(() => buildSpcGroups(allRuns), [allRuns]);

  // 대상 Recipe 기본값: Run이 가장 많은 Recipe·Layer ('전체 Run'은 없음 — 같은 조건끼리만 비교)
  const defaultGroup = groups[0]?.key ?? '';
  const activeGroup = groupKey !== null && groups.some(g => g.key === groupKey) ? groupKey : defaultGroup;
  const runs = useMemo(() => allRuns.filter(r => r.groupKey === activeGroup), [allRuns, activeGroup]);
  const isClnGroup = runs.length > 0 && runs.every(r => r.result.isCleaning);
  const metricIds = isClnGroup ? clnIds : depoIds;
  const setMetricIds = isClnGroup ? setClnIds : setDepoIds;
  const CLN_BASE = ['tvPosAvg', 'x_tvPress', 'x_spacing'];
  const listMetrics = useMemo(
    () =>
      isClnGroup
        ? [...SPC_CLN_METRICS, ...SPC_ALL_METRICS.filter(m => CLN_BASE.includes(m.id)), ...SPC_EXTRA_METRICS.filter(m => addedIds.includes(m.id) && !CLN_BASE.includes(m.id) && m.group !== 'Timing')]
        : [...SPC_METRICS, ...SPC_EXTRA_METRICS.filter(m => addedIds.includes(m.id))],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [addedIds, isClnGroup],
  );
  const addable = SPC_EXTRA_METRICS.filter(m => !addedIds.includes(m.id) && !(isClnGroup && CLN_BASE.includes(m.id)));
  // H/W 시점 항목: 선택한 대상 Recipe에서 값이 하나라도 있는 것(= 그 Recipe가 쓰는 Gas·동작)만 추가 목록에 표시
  const timingHas = useMemo(
    () => new Set(SPC_EXTRA_METRICS.filter(m => m.group === 'Timing' && runs.some(r => readMetric(m, r.result) !== null)).map(m => m.id)),
    [runs],
  );

  // 관리선은 항상 전체 Run 기준
  const effBase = 0;

  const charts = useMemo(
    () =>
      metricIds
        .map(id => SPC_ALL_METRICS.find(m => m.id === id))
        .filter((m): m is NonNullable<typeof m> => !!m)
        .map(m => computeSpcChart(m, runs, effBase)),
    [metricIds, runs, effBase],
  );

  // 항목 칩: 위반 개수 · 값 유무 (현재 대상 Run 기준)
  const chipInfo = useMemo(() => {
    const info: Record<string, { flagged: number; hasValue: boolean; counts: Record<SpcRule, number> }> = {};
    SPC_ALL_METRICS.forEach(m => {
      const c = computeSpcChart(m, runs, effBase);
      info[m.id] = { flagged: c.flagged, hasValue: c.n > 0, counts: ruleCounts(c) };
    });
    return info;
  }, [runs, effBase]);

  const toggleMetric = (id: string) =>
    setMetricIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id].sort((a, b) => SPC_ALL_METRICS.findIndex(m => m.id === a) - SPC_ALL_METRICS.findIndex(m => m.id === b))));

  const pick = (resultIdx: number) => onSelectRunIdx?.(selectedRunIdx === resultIdx ? null : resultIdx);

  const handleCopy = async () => {
    const headers = ['No.', 'Recipe', 'Layer', '시작 시각', ...charts.map(c => `${c.metric.name} (${c.metric.unit})`), '판정'];
    const rows: (string | number | null)[][] = runs.map(run => {
      const judge = charts
        .map(c => {
          const p = c.points.find(pt => pt.run.resultIdx === run.resultIdx);
          return p && p.rules.length ? `${spcMetricLabel(c.metric)}: ${RULE_ORDER.filter(r => p.rules.includes(r)).map(r => SPC_RULE_LABEL[r]).join('/')}` : '';
        })
        .filter(Boolean)
        .join(' · ');
      return [
        run.result.displayNo,
        displayRecipeName(run.result.processData?.rcpName || run.result.rcpName || ""),
        run.layer,
        run.startLabel,
        ...charts.map(c => readMetric(c.metric, run.result)),
        judge || '정상',
      ];
    });
    const limRow = (label: string, key: 'cl' | 'ucl' | 'lcl') => [label, '', '', '', ...charts.map(c => (c[key] === null ? '' : Number((c[key] as number).toFixed(6)))), ''];
    rows.push(limRow('CL (평균)', 'cl'), limRow('UCL (+3σ)', 'ucl'), limRow('LCL (−3σ)', 'lcl'));
    if (await copyTableToClipboard(headers, rows)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const totalFlagged = charts.reduce((s, c) => s + c.flagged, 0);

  return (
    <section data-spc className={`${theme.cardBg} border ${theme.cardBorder} ${theme.cardRadius} overflow-hidden ${theme.cardShadow} transition-colors`}>
      {/* 머리줄 */}
      <div className={`px-3 py-1.5 ${theme.cardHeaderBg} ${theme.cardTitleColor} border-b ${theme.cardHeaderBorder} flex flex-wrap items-center justify-between gap-2`}>
        <div className="flex items-center gap-2 flex-wrap">
          <span className="w-2 h-2 rounded-full bg-[#0EA5E9] shadow-xs" />
          <h3 className={`text-[13px] font-bold tracking-tight ${theme.cardTitleColor} whitespace-nowrap`}>Run별 추세 관리도 (SPC)</h3>
        </div>
        <button
          onClick={handleCopy}
          className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold ${theme.btnSecondary} rounded-xl shadow-xs transition-all active:scale-95 cursor-pointer`}
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-[#059669]" />
              <span className="text-[#059669]">복사 완료</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5 text-[#8B95A1]" />
              <span>데이터 복사</span>
            </>
          )}
        </button>
      </div>

      <div className="p-3 grid grid-cols-1 lg:grid-cols-[232px_minmax(0,1fr)] gap-3 items-start">
        {/* ===== 왼쪽: 설정 카드 (세로) ===== */}
        <aside data-spc-side className="space-y-2 text-[11px]">
          {/* 1. 대상 Recipe */}
          <SideCard title="1. 대상 Recipe">
            <select
              aria-label="SPC 대상 Recipe"
              value={activeGroup}
              onChange={e => setGroupKey(e.target.value)}
              title={'같은 Recipe 기준: Main Depo Step의 RF Power · Pressure · Spacing · Process Gas 유량 Set 값(11개)이 모두 같은 Run\n(Recipe 이름 · Depo Layer 이름은 달라도 같은 묶음)'}
              className="w-full h-[28px] px-1.5 bg-[#C7DBFA] border border-[#93C5FD] rounded-lg font-bold text-[#0F172A] cursor-pointer focus:outline-none focus:border-[#2563EB] truncate"
            >
              {groups.map(g => (
                <option key={g.key} value={g.key}>
                  {g.label} ({g.count} Run)
                </option>
              ))}
            </select>
            {(() => {
              const g = groups.find(x => x.key === activeGroup);
              if (!g || g.names.length < 2) return null;
              return (
                <div data-spc-names className="mt-1.5 px-1.5 py-1 rounded-md bg-[#F1F5F9] border border-slate-300 text-[10.5px] leading-snug text-[#334155]">
                  <div className="font-bold text-[#0F172A] mb-0.5">조건이 같은 Recipe {g.names.length}종</div>
                  {g.names.slice(0, 4).map(n => (
                    <div key={n} className="truncate" title={n}>
                      · {n}
                    </div>
                  ))}
                  {g.names.length > 4 && (
                    <div className="text-[#64748B]" title={g.names.slice(4).join('\n')}>
                      · 외 {g.names.length - 4}종
                    </div>
                  )}
                </div>
              );
            })()}
          </SideCard>

          {/* 2. 그래프 배치 */}
          <SideCard title="2. 그래프 배치">
            <div data-spc-cols className="grid grid-cols-3 gap-1 bg-[#D5DCE5] p-0.5 rounded-xl border border-slate-300" role="radiogroup" aria-label="SPC 그래프 배치">
              {([1, 2, 3] as const).map(n => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={cols === n}
                  onClick={() => setCols(n)}
                  title={n === 1 ? '한 행에 그래프 1개 (가장 크게)' : `한 행에 그래프 ${n}개`}
                  className={`flex items-center justify-center gap-1 px-1 py-1 text-[10.5px] font-semibold rounded-lg transition-all cursor-pointer ${
                    cols === n ? 'bg-white text-[#2563EB] font-bold shadow-2xs' : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  <span className="flex items-center gap-[2px]">
                    {Array.from({ length: n }).map((_, i) => (
                      <span key={i} className={`h-2.5 rounded-[2px] ${cols === n ? 'bg-[#2563EB]' : 'bg-[#94A3B8]'}`} style={{ width: n === 1 ? 12 : n === 2 ? 6 : 4 }} />
                    ))}
                  </span>
                  {n}열
                </button>
              ))}
            </div>
          </SideCard>

          {/* 3. Parameter 항목 */}
          <SideCard
            title="3. Parameter 항목"
            right={
              metricIds.length > 0 ? (
                <button type="button" onClick={() => setMetricIds([])} className="text-[10px] font-semibold text-[#64748B] hover:text-[#DC2626] cursor-pointer">
                  선택 해제
                </button>
              ) : (
                <span className="text-[10px] text-[#94A3B8]">여러 개 선택</span>
              )
            }
          >
            <div className="flex flex-col gap-1" role="group" aria-label="SPC Parameter 항목">
              {listMetrics.map(m => {
                const on = metricIds.includes(m.id);
                const ci = chipInfo[m.id];
                return (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleMetric(m.id)}
                    className={`w-full flex items-center gap-1.5 h-[26px] px-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
                      on ? 'bg-[#C7DBFA] border-[#2563EB] text-[#1D4ED8]' : 'bg-white border-slate-300 text-[#334155] hover:bg-slate-50'
                    } ${ci && !ci.hasValue ? 'opacity-55' : ''}`}
                    title={ci && !ci.hasValue ? `${m.name}: 값 없음${m.emptyHint ? ` (${m.emptyHint})` : ''}` : spcMetricLabel(m)}
                  >
                    <span
                      className={`w-3.5 h-3.5 rounded flex items-center justify-center shrink-0 border ${on ? 'bg-[#2563EB] border-[#2563EB]' : 'bg-white border-slate-300'}`}
                    >
                      {on && <Check className="w-2.5 h-2.5 text-white" />}
                    </span>
                    <span className="truncate">{spcMetricLabel(m)}</span>
                    <span className="ml-auto flex items-center gap-1">
                      {ci && ci.flagged > 0 && <RuleCountBadges counts={ci.counts} size="sm" />}
                      {addedIds.includes(m.id) && (
                        <span
                          role="button"
                          tabIndex={0}
                          data-spc-remove={m.id}
                          title="목록에서 빼기"
                          onClick={e => {
                            e.stopPropagation();
                            removeAdded(m.id);
                          }}
                          onKeyDown={e => {
                            if (e.key === 'Enter') {
                              e.stopPropagation();
                              removeAdded(m.id);
                            }
                          }}
                          className="w-4 h-4 rounded flex items-center justify-center text-[#94A3B8] hover:text-[#DC2626] hover:bg-red-50"
                        >
                          <X className="w-3 h-3" />
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
            {/* Parameter 추가 (드롭다운) */}
            {addable.length > 0 && (
              <label className="mt-1.5 flex items-center gap-1 h-[28px] px-1.5 rounded-lg border border-dashed border-[#93C5FD] bg-[#F8FAFC] hover:bg-[#EFF6FF] cursor-pointer">
                <Plus className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                <select
                  data-spc-add
                  aria-label="SPC Parameter 추가"
                  value=""
                  onChange={e => addMetric(e.target.value)}
                  className="flex-1 min-w-0 bg-transparent text-[11px] font-bold text-[#2563EB] cursor-pointer focus:outline-none"
                >
                  <option value="">Parameter 추가…</option>
                  {(['RF', 'Matcher', 'Pressure', 'Gas', 'Heater'] as const).map(g => {
                    const opts = addable.filter(m => m.group === g);
                    if (!opts.length) return null;
                    const label = g === 'Pressure' ? '압력 · 기구' : g === 'Heater' ? 'Heater (온도)' : g;
                    return (
                      <optgroup key={g} label={label}>
                        {opts.map(m => (
                          <option key={m.id} value={m.id}>
                            {spcMetricLabel(m)}
                          </option>
                        ))}
                      </optgroup>
                    );
                  })}
                  {SPC_TIMING_SUBS.map(sub => {
                    const opts = addable.filter(m => m.group === 'Timing' && m.sub === sub && timingHas.has(m.id));
                    if (!opts.length) return null;
                    return (
                      <optgroup key={sub} label={`H/W 시점 · ${sub} (초)`}>
                        {opts.map(m => (
                          <option key={m.id} value={m.id}>
                            {m.name.replace(`${sub} · `, '')} 시점
                          </option>
                        ))}
                      </optgroup>
                    );
                  })}
                </select>
              </label>
            )}
          </SideCard>

          {/* 4. 판정 규칙 — 표시마다 뜻과 이유 */}
          <SideCard title="4. 판정 규칙">
            {/* 묶음 띠 '이상 N' 계산용 (화면에는 안 보임) */}
            <span data-issue-count={totalFlagged} className="hidden" />
            <table data-spc-rules className="w-full border-collapse text-[10px] leading-snug">
              <thead>
                <tr className="bg-[#E2E8F0] text-[#334155]">
                  <th className="border border-slate-300 px-1 py-0.5 font-bold w-[58px]">표시</th>
                  <th className="border border-slate-300 px-1 py-0.5 font-bold">뜻 · 이유</th>
                </tr>
              </thead>
              <tbody className="text-[#334155] align-top">
                {(
                  [
                    [<><svg width="14" height="6" className="inline mr-0.5"><line x1="0" x2="14" y1="3" y2="3" stroke="#EF4444" strokeDasharray="4 2" /></svg>UCL</>, '평균 + 3σ (평소 흔들림 위쪽 끝)', '정상이면 넘을 확률 약 0.13%'],
                    [<><svg width="14" height="6" className="inline mr-0.5"><line x1="0" x2="14" y1="3" y2="3" stroke="#059669" strokeWidth="1.5" /></svg>CL</>, '대상 Run 평균', '평소 중심 (기준값)'],
                    [<><svg width="14" height="6" className="inline mr-0.5"><line x1="0" x2="14" y1="3" y2="3" stroke="#EF4444" strokeDasharray="4 2" /></svg>LCL</>, '평균 − 3σ (평소 흔들림 아래쪽 끝)', '정상이면 넘을 확률 약 0.13%'],
                    [<><span className="inline-block w-2.5 h-2.5 rounded-full mr-0.5 align-[-1px]" style={{ backgroundColor: RULE_COLOR.beyond }} />관리선 밖</>, 'UCL 위 또는 LCL 아래', '우연으론 드묾 → 평소와 달라진 신호'],
                    [<><span className="inline-block w-2.5 h-2.5 rounded-full mr-0.5 align-[-1px]" style={{ backgroundColor: RULE_COLOR.trend }} />{SPC_RUN_LENGTH}점 연속</>, `${SPC_RUN_LENGTH}개 Run이 계속 상승 또는 하강`, `우연 확률 약 0.04% → 서서히 밀림(drift) 신호`],
                    [<><span className="inline-block w-2.5 h-2.5 rounded-full border-2 border-[#2563EB] mr-0.5 align-[-1px]" />선택 Run</>, '표·타임라인에서 고른 Run', '판정 아님 (위치 확인용)'],
                  ] as [React.ReactNode, string, string][]
                ).map(([k, mean, why], i) => (
                  <tr key={i} className={i % 2 ? 'bg-[#F8FAFC]' : 'bg-white'}>
                    <td className="border border-slate-300 px-1 py-0.5 font-bold whitespace-nowrap">{k}</td>
                    <td className="border border-slate-300 px-1 py-0.5">
                      <div className="font-semibold text-[#0F172A]">{mean}</div>
                      <div className="text-[#64748B]">{why}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div data-spc-why className="mt-1.5 text-[10px] leading-snug text-[#64748B]">
              <b className="text-[#475569]">σ 구하는 법:</b> 옆 Run끼리 값 차이의 평균 ÷ 1.128 (I-MR 관리도). 서서히 밀리는 변화가 있어도 관리선이 넓어지지 않습니다.
              <br />
              <b className="text-[#475569]">주의:</b> 관리선은 스펙(규격)이 아니라 &quot;평소와 같은가&quot;를 보는 선입니다.
            </div>
          </SideCard>
        </aside>

        {/* ===== 오른쪽: 그래프 ===== */}
        <div data-spc-grid className={`min-w-0 grid gap-2.5 ${cols === 1 ? 'grid-cols-1' : cols === 2 ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'}`}>
          {runs.length < 2 ? (
            <div className="col-span-full p-6 text-center text-[12px] text-[#64748B] bg-white border border-dashed border-slate-300 rounded-xl">
              추세를 보려면 같은 조건의 Run이 2개 이상 필요합니다. 공정 Log를 더 추가해 주세요.
            </div>
          ) : charts.length === 0 ? (
            <div className="col-span-full p-6 text-center text-[12px] text-[#64748B] bg-white border border-dashed border-slate-300 rounded-xl">
              왼쪽 <b>3. Parameter 항목</b>에서 볼 항목을 골라 주세요.
            </div>
          ) : (
            charts.map(c => (
              <div key={c.metric.id} data-spc-chart={c.metric.id} className="bg-[#E9EEF4] border border-slate-300 rounded-xl p-2 min-w-0">
                {/* 그래프 제목 */}
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 px-1 pb-1">
                  <span className="flex items-center gap-1.5 text-[12.5px] font-bold text-[#0F172A] whitespace-nowrap">
                    <Activity className="w-3.5 h-3.5 text-[#0EA5E9]" />
                    {c.metric.name}
                    <span className="text-[10.5px] font-semibold text-[#64748B]">({c.metric.unit})</span>
                    {c.flagged > 0 ? (
                      <RuleCountBadges counts={ruleCounts(c)} />
                    ) : c.cl !== null ? (
                      <span className="px-1.5 rounded-full bg-[#DCFCE7] text-[#047857] text-[10px] font-bold">정상</span>
                    ) : null}
                  </span>
                  {c.cl !== null ? (
                    <span className="text-[10px] text-[#94A3B8] tabular-nums whitespace-nowrap">
                      σ {fmtSpc(c.sigma, Math.min(4, c.metric.digits + 1))} · n={c.n}
                      {c.baseN < c.n ? ` (기준 ${c.baseN})` : ''}
                    </span>
                  ) : (
                    <span className="text-[10.5px] text-[#94A3B8] whitespace-nowrap">
                      {c.n === 0 ? `값 없음${c.metric.emptyHint ? ` · ${c.metric.emptyHint}` : ''}` : `관리선은 값이 ${SPC_MIN_POINTS}개 이상일 때 계산됩니다 (현재 ${c.n}개)`}
                    </span>
                  )}
                </div>

                {c.n > 0 ? (
                  <div className={`flex flex-col gap-2 items-stretch ${cols === 3 ? '' : 'sm:flex-row'}`}>
                    {/* 그래프 (세로로 넓게) */}
                    <div className="flex-1 min-w-0">
                      <SpcChartView chart={c} selectedResultIdx={selectedRunIdx} onPick={pick} height={cols === 1 ? 300 : cols === 2 ? 270 : 240} />
                    </div>

                    {/* 오른쪽 범례: 관리선 표 + 판정 목록 */}
                    <div data-spc-legend className={`shrink-0 flex flex-col gap-1.5 text-[10px] ${cols === 3 ? '' : 'sm:w-[156px]'}`}>
                      {c.cl !== null && (() => {
                        const lims = [
                          { key: 'UCL', name: '상한', v: c.ucl, mean: '평균+3σ', tip: '관리 상한 = 평균 + 3σ · 넘으면 이상', color: '#EF4444', dash: true },
                          { key: 'CL', name: '중심', v: c.cl, mean: `${c.n}Run 평균`, tip: `중심선 = 대상 ${c.n} Run의 평균`, color: '#10B981', dash: false },
                          { key: 'LCL', name: '하한', v: c.lcl, mean: '평균−3σ', tip: '관리 하한 = 평균 − 3σ · 밑돌면 이상', color: '#EF4444', dash: true },
                        ];
                        const swatch = (l: (typeof lims)[number]) => (
                          <svg width="10" height="6" className="shrink-0">
                            <line x1="0" x2="10" y1="3" y2="3" stroke={l.color} strokeWidth="2" strokeDasharray={l.dash ? '3 1.5' : undefined} />
                          </svg>
                        );
                        return cols === 3 ? (
                          /* 3열: 그래프 아래 한 줄 (UCL | CL | LCL) */
                          <div data-spc-limits className="grid grid-cols-3 rounded-md border border-slate-300 overflow-hidden divide-x divide-slate-300">
                            {lims.map(l => (
                              <div key={l.key} data-spc-limit={l.key} title={l.tip} className="px-1.5 py-[3px] min-w-0">
                                <div className="flex items-center justify-center gap-1 leading-tight">
                                  {swatch(l)}
                                  <b style={{ color: l.color }}>{l.key}</b>
                                </div>
                                <div className="text-center font-bold text-[#0F172A] tabular-nums leading-tight whitespace-nowrap">
                                  {fmtSpc(l.v, limDigits(c.metric.digits))}
                                  <span className="ml-0.5 text-[9px] font-semibold text-[#64748B]">({c.metric.unit})</span>
                                </div>
                                <div className="text-center text-[9px] text-[#94A3B8] leading-tight truncate">{l.mean}</div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          /* 1·2열: 그래프 오른쪽 좁은 표 */
                          <table data-spc-limits className="w-full border-collapse overflow-hidden border border-slate-300">
                            <thead>
                              <tr className="bg-[#D5DCE5] text-[#475569] text-[9.5px]">
                                <th className="text-center font-bold px-1 py-[2px]">관리선</th>
                                <th className="text-center font-bold px-1 py-[2px]">값</th>
                              </tr>
                            </thead>
                            <tbody>
                              {lims.map(l => (
                                <tr key={l.key} data-spc-limit={l.key} title={l.tip} className="border-b border-slate-300 last:border-b-0">
                                  <td className="px-1 py-[2px] align-top">
                                    <div className="flex items-center justify-center gap-1 whitespace-nowrap leading-tight">
                                      {swatch(l)}
                                      <b style={{ color: l.color }}>{l.key}</b>
                                      <span className="text-[#334155] font-semibold">{l.name}</span>
                                    </div>
                                    <div className="text-center text-[9px] text-[#94A3B8] leading-tight whitespace-nowrap">{l.mean}</div>
                                  </td>
                                  <td className="px-1 py-[2px] align-middle text-center font-bold text-[#0F172A] tabular-nums whitespace-nowrap">
                                    {fmtSpc(l.v, limDigits(c.metric.digits))}
                                    <span className="ml-0.5 text-[9px] font-semibold text-[#64748B]">({c.metric.unit})</span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        );
                      })()}

                      {c.segments.length > 0 && (() => {
                        const MAX_CHIPS = 4;
                        const items = c.segments.map(sg => {
                          const a = c.points[sg.from].run.result.displayNo;
                          const b = c.points[sg.to].run.result.displayNo;
                          const where = sg.from === sg.to ? `#${a}` : `#${a}~#${b}`;
                          const v = fmtSpc(c.points[sg.from].value, c.metric.digits);
                          const short =
                            sg.rule === 'beyond'
                              ? `${sg.dir === 'up' ? 'UCL↑' : 'LCL↓'} ${v}`
                              : sg.rule === 'side'
                                ? `한쪽${sg.dir === 'up' ? '↑' : '↓'}`
                                : `연속${sg.dir === 'up' ? '↑' : '↓'}`;
                          const full =
                            sg.rule === 'beyond'
                              ? `${where} ${sg.dir === 'up' ? 'UCL 초과' : 'LCL 미만'} (${v} ${c.metric.unit})`
                              : sg.rule === 'side'
                                ? `${where} ${SPC_RUN_LENGTH}점 이상 연속 평균 ${sg.dir === 'up' ? '위' : '아래'}`
                                : `${where} ${SPC_RUN_LENGTH}점 이상 연속 ${sg.dir === 'up' ? '상승' : '하강'}`;
                          return { sg, where, short, full };
                        });
                        const shown = items.length > MAX_CHIPS ? items.slice(0, MAX_CHIPS - 1) : items;
                        const rest = items.slice(shown.length);
                        return (
                          <div data-spc-violations className="flex flex-wrap items-center gap-1">
                            {shown.map((it, i) => (
                              <button
                                key={i}
                                type="button"
                                data-spc-chip={it.sg.rule}
                                title={`${it.full}\n(누르면 해당 Run 선택)`}
                                onClick={() => pick(c.points[it.sg.from].run.resultIdx)}
                                className="inline-flex items-center gap-1 h-[18px] px-1.5 rounded-full border bg-white text-[9.5px] leading-none whitespace-nowrap hover:brightness-95 cursor-pointer"
                                style={{ borderColor: RULE_COLOR[it.sg.rule] + '66' }}
                              >
                                <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: RULE_COLOR[it.sg.rule] }} />
                                <b className="text-[#0F172A] tabular-nums">{it.where}</b>
                                <span className="font-semibold" style={{ color: RULE_COLOR[it.sg.rule] }}>{it.short}</span>
                              </button>
                            ))}
                            {rest.length > 0 && (
                              <span
                                data-spc-chip-more
                                title={rest.map(r => r.full).join('\n')}
                                className="inline-flex items-center h-[18px] px-1.5 rounded-full border border-slate-300 bg-[#F1F4F8] text-[9.5px] font-bold text-[#475569] leading-none whitespace-nowrap cursor-help"
                              >
                                +{rest.length}건
                              </span>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                ) : (
                  <div className="h-[120px] flex items-center justify-center text-[11px] text-[#94A3B8]">표시할 값이 없습니다</div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
};
