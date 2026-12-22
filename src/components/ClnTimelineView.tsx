import React from 'react';
import { createPortal } from 'react-dom';
import { AnalysisFileResult, ClnTlPoint } from '../types/pecvd';
import { AxisRuler, Marker, NoteChip } from './HwTimelineView';

/**
 * NF3 Cleaning 구간 H/W Control 시점 타임라인
 *  - 한 CLN Step = 한 줄 · 칸 3개: Ar Ignition / CLN Step 시작 / CLN Step 끝
 *  - 같은 칸의 시간축은 모든 CLN 줄 공통 (±AXIS_MAX초 밖은 칸 끝에 ◀ ▶ 와 값)
 *  - 속 빈 점 = 꺼짐 · 빨간 테두리 = 순서 이상 (허용 없음)
 */

type Shape = 'circle' | 'diamond' | 'square' | 'bar';
export const CLN_KIND: Record<string, { color: string; shape: Shape; name: string }> = {
  ar: { color: '#6B7280', shape: 'circle', name: 'Ar' },
  nf3: { color: '#0284C7', shape: 'circle', name: 'NF3' },
  rpscOn: { color: '#7C3AED', shape: 'square', name: 'RPSC On Set' },
  plasma: { color: '#DC2626', shape: 'square', name: 'RPSC Plasma' },
  power: { color: '#B45309', shape: 'bar', name: 'RPSC Power 도달' },
  tv: { color: '#92400E', shape: 'diamond', name: 'T/V' },
};
const AXIS_MAX = 10;

type LaneKey = 'ign' | 'start' | 'end';
const LANES: { key: LaneKey; title: string; zero: string; weight: number }[] = [
  { key: 'ign', title: 'Ar Ignition', zero: '0 = Ignition Step 시작', weight: 30 },
  { key: 'start', title: 'CLN Step 시작', zero: '0 = 이 Step 시작', weight: 34 },
  { key: 'end', title: 'CLN Step 끝', zero: '0 = 다음 Step 시작', weight: 36 },
];

const ptsOf = (r: AnalysisFileResult, k: LaneKey): ClnTlPoint[] | null => {
  const tl = r.cln?.tl;
  if (!tl) return null;
  return k === 'ign' ? tl.ign : tl[k];
};
const niceStep = (span: number) => {
  const raw = span / 3;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
};
const ptKey = (k: LaneKey, p: ClnTlPoint) => `${k}|${p.kind}|${p.label}`;
/** 마우스 안내 카드 설명 (항목·구간별) */
const describeCln = (k: LaneKey, p: ClnTlPoint, tl: NonNullable<AnalysisFileResult['cln']>['tl']): string => {
  const base = k === 'ign' ? `Ignition Step${tl?.ignStepName ? `(${tl.ignStepName})` : ''} 시작` : k === 'start' ? '이 CLN Step 시작' : `다음 Step${tl?.nextStepName ? `(${tl.nextStepName})` : ''} 시작`;
  const when = p.t === null ? '' : Math.abs(p.t) < 0.05 ? `${base}과 같은 때` : `${base} ${Math.abs(p.t).toFixed(1)}초 ${p.t > 0 ? '뒤' : '전'}`;
  const what: Record<string, string> = {
    ar: 'Ar Flow 시작',
    nf3: p.off ? 'NF3 Flow 끝' : p.label.includes('변경') ? 'NF3 Set 값 변경' : 'NF3 Flow 시작',
    rpscOn: p.off ? 'RPSC On Set 꺼짐' : 'RPSC On Set 켜짐',
    plasma: p.off ? 'RPSC Plasma 꺼짐' : 'RPSC Plasma 켜짐',
    power: 'RPSC Power가 CLN 평균 ±10% 안에 들어옴',
    tv: 'T/V 제어 시작',
  };
  return `${when ? `${when} ` : ''}${what[p.kind] ?? p.label}`;
};
interface ClnHover {
  idx: number;
  lane: LaneKey;
  t: number;
  keys: string[];
  pts: ClnTlPoint[];
  x: number;
  y: number;
}

const sgn = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1);

export const ClnTimelineLegend: React.FC = () => (
  <div data-cln-legend className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[#475569]">
    {Object.entries(CLN_KIND).map(([k, d]) => (
      <span key={k} className="inline-flex items-center gap-1 whitespace-nowrap">
        <span className="inline-flex w-3 justify-center"><Marker shape={d.shape} color={d.color} size={8} /></span>
        <span className="font-semibold">{d.name}</span>
      </span>
    ))}
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <span className="inline-flex w-3 justify-center"><Marker shape="circle" color="#64748B" hollow size={8} /></span>
      <span>속 빈 점 = 꺼짐</span>
    </span>
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <span className="inline-flex w-3 justify-center"><Marker shape="circle" color="#64748B" alarm size={8} /></span>
      <span>빨간 테두리 = 순서 이상 (허용 없음)</span>
    </span>
    <span className="whitespace-nowrap">◀ ▶ = {AXIS_MAX}초 밖 (값 표시)</span>
  </div>
);

interface Props {
  results: AnalysisFileResult[];
  selectedRunIdx: number | null | undefined;
  hideRow: (idx: number) => boolean;
  onRowClick: (e: React.MouseEvent, idx: number, isSelected: boolean) => void;
  rowClassName: (idx: number, isSelected: boolean) => string;
  rowStyle: (idx: number, isSelected: boolean) => React.CSSProperties | undefined;
  renderLeftCells: (r: AnalysisFileResult, idx: number, isSelected: boolean) => React.ReactNode;
  noColStyle: React.CSSProperties;
  rcpColStyle: React.CSSProperties;
  thFixedClass: string;
  thNoClass: string;
  thRcpClass: string;
  cellBorderClass: string;
  cellStyle?: (isSelected: boolean, isLast: boolean, base?: React.CSSProperties) => React.CSSProperties;
}

export const ClnTimelineView: React.FC<Props> = ({
  results,
  selectedRunIdx,
  hideRow,
  onRowClick,
  rowClassName,
  rowStyle,
  renderLeftCells,
  noColStyle,
  rcpColStyle,
  thFixedClass,
  thNoClass,
  thRcpClass,
  cellBorderClass,
  cellStyle,
}) => {
  const idxs = results.map((_, i) => i).filter(i => results[i].isCleaning && !hideRow(i));
  const [hover, setHover] = React.useState<ClnHover | null>(null);

  // 평소 대비 비교: 같은 항목의 다른 CLN 줄 값 (같은 Recipe·같은 CLN Step 먼저)
  const compare = (lane: LaneKey, p: ClnTlPoint, idx: number): string | null => {
    if (p.t === null) return null;
    const key = ptKey(lane, p);
    const me = results[idx];
    const all: { v: number; same: boolean }[] = [];
    idxs.forEach(i => {
      if (i === idx) return;
      const q = (ptsOf(results[i], lane) ?? []).find(x => ptKey(lane, x) === key && x.t !== null);
      if (!q) return;
      all.push({ v: q.t!, same: results[i].rcpName === me.rcpName && results[i].depoStepName === me.depoStepName });
    });
    const same = all.filter(x => x.same);
    const base = same.length ? same : all;
    if (!base.length) return null;
    const avg = base.reduce((a, x) => a + x.v, 0) / base.length;
    const d = p.t - avg;
    const label = same.length ? `같은 Recipe·Step 평균 (${same.length}개)` : `전체 CLN 평균 (${all.length}개)`;
    const diff = Math.abs(d) < 0.05 ? '평소와 같음' : `이번 ${Math.abs(d).toFixed(1)}초 ${d > 0 ? '늦음' : '빠름'}`;
    return `${label} ${sgn(avg)}초 · ${diff}`;
  };
  const showHover = (e: React.MouseEvent, idx: number, lane: LaneKey, g: ClnTlPoint[]) =>
    setHover({ idx, lane, t: g[0].t ?? 0, keys: g.map(p => ptKey(lane, p)), pts: g, x: e.clientX, y: e.clientY });

  // 칸별 공통 시간축 (±AXIS_MAX초로 자름)
  const axes = React.useMemo(() => {
    const m = {} as Record<LaneKey, { lo: number; hi: number; step: number; ticks: number[] }>;
    LANES.forEach(l => {
      let lo = 0;
      let hi = 0;
      idxs.forEach(i =>
        (ptsOf(results[i], l.key) ?? []).forEach(p => {
          // 칸 밖(±AXIS_MAX초 넘음) 값은 축을 넓히지 않고 칸 끝에 따로 표시
          if (p.t === null || Math.abs(p.t) > AXIS_MAX) return;
          lo = Math.min(lo, p.t);
          hi = Math.max(hi, p.t);
        }),
      );
      if (hi - lo < 1) hi = lo + 1;
      const step = niceStep(hi - lo);
      lo = Math.floor(lo / step) * step;
      hi = Math.ceil(hi / step) * step;
      const ticks: number[] = [];
      for (let t = lo; t <= hi + step / 2; t += step) ticks.push(Math.round(t * 1000) / 1000);
      m[l.key] = { lo, hi, step, ticks };
    });
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results, idxs.join(',')]);
  const pct = (k: LaneKey, v: number) => {
    const a = axes[k];
    return 6 + ((v - a.lo) / (a.hi - a.lo)) * 88;
  };
  const totalW = LANES.reduce((s, l) => s + l.weight, 0);
  if (idxs.length === 0) return null;

  return (
    <>
    <table data-cln-timeline className="pd-grid w-full border-collapse font-sans text-[11px] table-fixed" style={{ tableLayout: 'fixed', minWidth: 1000 }}>
      <colgroup>
        <col style={noColStyle} />
        <col style={rcpColStyle} />
        {LANES.map(l => (
          <col key={l.key} style={{ width: `${(l.weight / totalW) * 100}%` }} />
        ))}
      </colgroup>
      <thead className="sticky top-0 z-30 text-[11px] font-bold">
        <tr className="border-b border-slate-400">
          <th rowSpan={3} style={noColStyle} className={thNoClass}>No.</th>
          <th rowSpan={3} style={rcpColStyle} className={thRcpClass}>RCP Name</th>
          <th colSpan={LANES.length} className={thFixedClass}>
            <span className="inline-block mr-1 px-1.5 rounded bg-[#0369A1] text-white text-[10px] tracking-wide">CLN ▸</span>
            NF3 Cleaning 구간 <span className="text-[10px] text-[#475569] font-normal">(sec · 끝 순서: NF3 Off → RPSC On Set Off → RPSC Plasma Off)</span>
          </th>
        </tr>
        <tr className="border-b border-slate-400">
          {LANES.map(l => (
            <th key={l.key} className={thFixedClass}>
              {l.title} <span className="text-[10px] text-[#475569] font-normal">({l.zero})</span>
            </th>
          ))}
        </tr>
        <tr className="border-b border-slate-400">
          {LANES.map(l => {
            const a = axes[l.key];
            return (
              <th key={l.key} className="bg-[#F1F4F8] border border-slate-300 p-0 font-medium">
                <AxisRuler ticks={a.ticks} step={a.step} pos={t => pct(l.key, t)} />
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {idxs.map(idx => {
          const r = results[idx];
          const isSelected = selectedRunIdx === idx;
          const tl = r.cln?.tl;
          return (
            <tr
              key={r.resultId || `${r.fileId}_${r.depoStep}_${idx}`}
              data-cln-tl-row={idx}
              onClick={e => onRowClick(e, idx, isSelected)}
              style={rowStyle(idx, isSelected)}
              className={`cursor-pointer ${rowClassName(idx, isSelected)}`}
            >
              {renderLeftCells(r, idx, isSelected)}
              {LANES.map((l, li) => {
                const pts = ptsOf(r, l.key);
                const isLastCol = li === LANES.length - 1;
                const st = cellStyle ? cellStyle(isSelected, isLastCol) : undefined;
                if (!pts) {
                  // Ar Ignition은 같은 Log의 첫 CLN Step 줄에만 → 옅은 빗금 + '↑ CLN1'
                  const first = l.key === 'ign' ? results.find(x => x.fileId === r.fileId && x.cln?.tl?.ign) : undefined;
                  return (
                    <td
                      key={l.key}
                      className={`p-0 border ${cellBorderClass} text-center align-middle`}
                      style={{ ...st, backgroundImage: 'repeating-linear-gradient(135deg, rgba(148,163,184,0.16) 0 1px, transparent 1px 7px)' }}
                      data-cln-lane={l.key}
                      title={l.key === 'ign' ? `Ar Ignition은 첫 CLN Step${first?.depoStepName ? `(${first.depoStepName})` : ''} 줄에 표시` : undefined}
                    >
                      <span className="text-[10px] font-semibold text-[#94A3B8]">{first?.depoStepName ? `↑ ${first.depoStepName}` : '-'}</span>
                    </td>
                  );
                }
                const shown = pts.filter(p => p.t !== null);
                const kept = pts.filter(p => p.keep);
                const miss = pts.filter(p => p.t === null && !p.keep);
                const notes = [
                  ...kept.map(p => `${p.label} 유지`),
                  ...(l.key === 'start' && tl?.tvNone ? ['T/V 설정 없음 (Full Open)'] : []),
                  ...miss.map(p => p.alarm ?? `${p.label} 없음`),
                ];
                const shortName: Record<string, string> = { ar: 'Ar', nf3: 'NF3', rpscOn: 'RPSC On', plasma: 'Plasma', power: 'Power', tv: 'T/V' };
                const chips: { color: string; text: string; title: string; alarm?: boolean }[] = [
                  ...kept.map(p => ({ color: (CLN_KIND[p.kind] ?? CLN_KIND.nf3).color, text: `↔ ${shortName[p.kind] ?? p.label}`, title: `${p.label} 유지 (앞 Step에서 이어짐)` })),
                  ...(l.key === 'start' && tl?.tvNone ? [{ color: CLN_KIND.tv.color, text: 'T/V Open', title: 'T/V 설정 없음 (Full Open으로 CLN 진행)' }] : []),
                  ...miss.map(p => ({ color: '#B91C1C', text: `${shortName[p.kind] ?? p.label} 없음`, title: p.alarm ?? `${p.label} 없음`, alarm: !!p.alarm })),
                ];
                const tip = [
                  `${l.title} (${l.zero}${l.key === 'ign' && tl?.ignStepName ? ` · ${tl.ignStepName}` : ''}${l.key === 'end' && tl?.nextStepName ? ` · 다음 Step ${tl.nextStepName}` : ''})`,
                  ...[...shown].sort((a, b) => (a.t ?? 0) - (b.t ?? 0)).map(p => `${p.label}: ${sgn(p.t!)}초 (Log ${p.row}행)${p.alarm ? ` ⚠ ${p.alarm}` : ''}`),
                  ...notes,
                ].join('\n');
                const alarmCount = pts.filter(p => p.alarm).length;
                // 커서 올린 항목만 진하게 (같은 칸 다른 항목은 흐리게)
                const dim = (p: ClnTlPoint) => !!hover && hover.lane === l.key && !hover.keys.includes(ptKey(l.key, p));
                return (
                  <td
                    key={l.key}
                    className={`p-0 border ${cellBorderClass} align-middle`}
                    style={st}
                    title={hover ? undefined : tip}
                    data-cln-lane={l.key}
                    data-issue={alarmCount ? 'alarm' : undefined}
                  >
                    <div className="relative h-[36px]">
                      {/* 눈금 보조선 (머리 눈금과 같은 위치) · 0은 진하게 */}
                      {axes[l.key].ticks.map(t => (
                        <span
                          key={t}
                          className="absolute top-0 bottom-0"
                          style={{ left: `${pct(l.key, t)}%`, borderLeft: Math.abs(t) < 1e-9 ? '1.5px solid #94A3B8' : '1px dotted #CBD5E1' }}
                        />
                      ))}
                      {/* 커서 올린 점의 세로 안내선 (같은 칸 모든 CLN 줄) */}
                      {hover && hover.lane === l.key && Math.abs(hover.t) <= AXIS_MAX && (
                        <span
                          data-cln-guide
                          className="absolute top-0 bottom-0 pointer-events-none"
                          style={{ left: `${pct(l.key, hover.t)}%`, borderLeft: '1.5px dashed #2563EB', zIndex: 1 }}
                        />
                      )}
                      {shown.map((p, k) => {
                        const d = CLN_KIND[p.kind] ?? CLN_KIND.nf3;
                        const out = Math.abs(p.t!) > AXIS_MAX;
                        if (out) {
                          // 칸 밖: 칸 끝에 ◀ 값 (여러 개면 아래로 쌓음)
                          const n = shown.filter((q, j) => j < k && Math.abs(q.t!) > AXIS_MAX && Math.sign(q.t!) === Math.sign(p.t!)).length;
                          return (
                            <span
                              key={k}
                              data-cln-pt={p.kind}
                              data-cln-alarm={p.alarm ? '1' : undefined}
                              className="absolute flex items-center gap-[3px] cursor-help transition-opacity"
                              style={{ [p.t! < 0 ? 'left' : 'right']: 3, top: 3 + n * 11, zIndex: 3, opacity: dim(p) ? 0.18 : 1 } as React.CSSProperties}
                              onMouseEnter={e => showHover(e, idx, l.key, [p])}
                              onMouseMove={e => showHover(e, idx, l.key, [p])}
                              onMouseLeave={() => setHover(null)}
                            >
                              {p.t! < 0 && <span className="text-[9px] font-bold text-[#B91C1C]">◀</span>}
                              <Marker shape={d.shape} color={d.color} hollow={!!p.off} alarm={!!p.alarm} size={7} />
                              <span className="text-[9px] font-bold text-[#B91C1C] whitespace-nowrap tabular-nums">{sgn(p.t!)}s</span>
                              {p.t! > 0 && <span className="text-[9px] font-bold text-[#B91C1C]">▶</span>}
                            </span>
                          );
                        }
                        // 같은 시점(0.25초 안) 점은 위아래로 비켜 놓음
                        const same = shown.filter((q, j) => j < k && Math.abs(q.t!) <= AXIS_MAX && Math.abs(q.t! - p.t!) < 0.25).length;
                        return (
                          <span
                            key={k}
                            data-cln-pt={p.kind}
                            data-cln-alarm={p.alarm ? '1' : undefined}
                            className="absolute flex items-center p-[3px] cursor-help transition-opacity"
                            style={{ left: `${pct(l.key, p.t!)}%`, top: 1 + (same % 3) * 7, transform: 'translateX(-50%)', zIndex: p.alarm ? 3 : 2, opacity: dim(p) ? 0.18 : 1 }}
                            onMouseEnter={e => showHover(e, idx, l.key, [p])}
                            onMouseMove={e => showHover(e, idx, l.key, [p])}
                            onMouseLeave={() => setHover(null)}
                          >
                            <Marker shape={d.shape} color={d.color} hollow={!!p.off} alarm={!!p.alarm} size={9} />
                          </span>
                        );
                      })}
                      {chips.length > 0 && (
                        <span data-cln-chips className="absolute right-1 bottom-[3px] flex items-center gap-1">
                          {chips.map((c, ci) => (
                            <NoteChip key={ci} {...c} />
                          ))}
                        </span>
                      )}
                    </div>
                  </td>
                );
              })}
            </tr>
          );
        })}
      </tbody>
    </table>
    {hover &&
      typeof document !== 'undefined' &&
      createPortal(
        (() => {
          const r = results[hover.idx];
          const tl = r.cln?.tl;
          const lane = LANES.find(x => x.key === hover.lane)!;
          return (
            <div
              data-hw-card
              data-cln-card
              className="fixed z-[9999] pointer-events-none w-[290px] rounded-xl border border-slate-300 bg-white shadow-lg text-[11px] text-[#1E293B] overflow-hidden"
              style={{
                left: hover.x + 304 > window.innerWidth ? hover.x - 300 : hover.x + 14,
                top: Math.min(hover.y + 14, window.innerHeight - 40 - hover.pts.length * 70),
              }}
            >
              <div className="px-2.5 py-1.5 bg-[#F1F4F8] border-b border-slate-200 flex items-center justify-between gap-2">
                <span className="font-bold truncate">
                  {r.rcpName} {r.depoStepName ? `· ${r.depoStepName}` : ''}
                </span>
                <span className="text-[10px] text-[#64748B] whitespace-nowrap">{lane.title}</span>
              </div>
              {hover.pts.map((p, i) => {
                const d = CLN_KIND[p.kind] ?? CLN_KIND.nf3;
                const cmp = compare(hover.lane, p, hover.idx);
                return (
                  <div key={i} className="px-2.5 py-1.5 border-b border-slate-100 last:border-b-0">
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex w-3 justify-center"><Marker shape={d.shape} color={d.color} hollow={!!p.off} size={8} /></span>
                      <b>{p.label}</b>
                      <span className="ml-auto font-bold tabular-nums">{p.t === null ? '-' : `${sgn(p.t)}초`}</span>
                    </div>
                    <div className="pl-[18px] text-[#475569] leading-snug">
                      {describeCln(hover.lane, p, tl)}
                      {p.row ? ` · Log ${p.row}행` : ''}
                    </div>
                    <div className={`pl-[18px] leading-snug font-semibold ${p.alarm ? 'text-[#DC2626]' : 'text-[#059669]'}`}>
                      {p.alarm ? `⚠ ${p.alarm}` : '판정: 정상 ✓'}
                    </div>
                    {cmp && <div className="pl-[18px] text-[10px] text-[#64748B] leading-snug">{cmp}</div>}
                  </div>
                );
              })}
            </div>
          );
        })(),
        document.body,
      )}
    </>
  );
};

/* ------------------------------------------------------------------ */
/* 표 보기                                                              */
/* ------------------------------------------------------------------ */
export interface ClnHwCell {
  text: string;
  alarm?: string;
  tip?: string;
}
/** 표 칸 정의: [구간, 항목, 레인, kind, 라벨(정규식)] */
export const CLN_HW_COLS: { group: string; zero: string; name: string; lane: LaneKey; kind: string; match?: RegExp }[] = [
  { group: 'Ar Ignition', zero: '0 = Ignition Step 시작', name: 'Ar On', lane: 'ign', kind: 'ar' },
  { group: 'Ar Ignition', zero: '0 = Ignition Step 시작', name: 'RPSC On Set', lane: 'ign', kind: 'rpscOn' },
  { group: 'Ar Ignition', zero: '0 = Ignition Step 시작', name: 'Plasma On', lane: 'ign', kind: 'plasma' },
  { group: 'CLN Step 시작', zero: '0 = 이 Step 시작', name: 'NF3 On', lane: 'start', kind: 'nf3' },
  { group: 'CLN Step 시작', zero: '0 = 이 Step 시작', name: 'RPSC Power 도달', lane: 'start', kind: 'power' },
  { group: 'CLN Step 시작', zero: '0 = 이 Step 시작', name: 'T/V', lane: 'start', kind: 'tv' },
  { group: 'CLN Step 시작', zero: '0 = 이 Step 시작', name: 'Plasma Off', lane: 'start', kind: 'plasma' },
  { group: 'CLN Step 끝', zero: '0 = 다음 Step 시작', name: 'NF3 Off', lane: 'end', kind: 'nf3' },
  { group: 'CLN Step 끝', zero: '0 = 다음 Step 시작', name: 'RPSC On Set Off', lane: 'end', kind: 'rpscOn' },
  { group: 'CLN Step 끝', zero: '0 = 다음 Step 시작', name: 'Plasma Off', lane: 'end', kind: 'plasma' },
];
export const clnHwCells = (r: AnalysisFileResult): ClnHwCell[] =>
  CLN_HW_COLS.map(c => {
    const pts = ptsOf(r, c.lane);
    if (!pts) return { text: '-', tip: c.lane === 'ign' ? '첫 CLN Step 줄에 표시' : undefined };
    const p = pts.find(x => x.kind === c.kind);
    if (!p) {
      if (c.kind === 'tv' && r.cln?.tl?.tvNone) return { text: 'Full Open', tip: 'T/V 설정 없음 (Full Open으로 CLN 진행)' };
      if (c.lane === 'start' && c.kind === 'plasma') return { text: '-', tip: 'CLN 중 Plasma Off 없음 (정상)' };
      return { text: '-' };
    }
    if (p.keep) return { text: '유지', tip: `${p.label}: 앞 Step에서 이어짐` };
    if (p.t === null) return { text: '없음', alarm: p.alarm, tip: p.alarm };
    return { text: sgn(p.t), alarm: p.alarm, tip: `${p.label}: ${sgn(p.t)}초 (Log ${p.row}행)${p.alarm ? ` · ⚠ ${p.alarm}` : ''}` };
  });

export const ClnHwTable: React.FC<Props & { thUnitClass: string; tdClass: string }> = ({
  results,
  selectedRunIdx,
  hideRow,
  onRowClick,
  rowClassName,
  rowStyle,
  renderLeftCells,
  noColStyle,
  rcpColStyle,
  thFixedClass,
  thNoClass,
  thRcpClass,
  cellBorderClass,
  cellStyle,
  thUnitClass,
  tdClass,
}) => {
  const idxs = results.map((_, i) => i).filter(i => results[i].isCleaning && !hideRow(i));
  if (idxs.length === 0) return null;
  const groups = CLN_HW_COLS.reduce<{ name: string; zero: string; n: number }[]>((a, c) => {
    const g = a[a.length - 1];
    if (g && g.name === c.group) g.n++;
    else a.push({ name: c.group, zero: c.zero, n: 1 });
    return a;
  }, []);
  const startOf = (k: number) => k > 0 && CLN_HW_COLS[k - 1].group !== CLN_HW_COLS[k].group;
  return (
    <table data-cln-hw-table className="pd-grid w-full text-center border-collapse font-sans whitespace-nowrap text-[11px] table-fixed" style={{ tableLayout: 'fixed' }}>
      <colgroup>
        <col style={noColStyle} />
        <col style={rcpColStyle} />
        {CLN_HW_COLS.map((_, k) => (
          <col key={k} style={{ width: `${100 / CLN_HW_COLS.length}%`, minWidth: '56px', ...(startOf(k) ? { borderLeft: '2px solid #94A3B8' } : {}) }} />
        ))}
      </colgroup>
      <thead className="sticky top-0 z-30 text-[11px] font-bold">
        <tr className="border-b border-slate-400">
          <th rowSpan={3} style={noColStyle} className={thNoClass}>No.</th>
          <th rowSpan={3} style={rcpColStyle} className={thRcpClass}>RCP Name</th>
          {groups.map((g, gi) => (
            <th key={g.name} colSpan={g.n} className={thFixedClass} style={gi > 0 ? { borderLeft: '2px solid #94A3B8' } : undefined}>
              {g.name} <span className="text-[10px] text-[#475569] font-normal">({g.zero})</span>
            </th>
          ))}
        </tr>
        <tr className="border-b border-slate-400">
          {CLN_HW_COLS.map((c, k) => (
            <th key={k} className={`${thFixedClass} leading-tight whitespace-normal`} style={startOf(k) ? { borderLeft: '2px solid #94A3B8' } : undefined}>
              {c.name}
            </th>
          ))}
        </tr>
        <tr>
          {CLN_HW_COLS.map((_, k) => (
            <th key={k} className={thUnitClass} style={startOf(k) ? { borderLeft: '2px solid #94A3B8' } : undefined}>
              (sec)
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {idxs.map(idx => {
          const r = results[idx];
          const isSelected = selectedRunIdx === idx;
          const cells = clnHwCells(r);
          return (
            <tr
              key={r.resultId || `${r.fileId}_${r.depoStep}_${idx}`}
              data-cln-hw-row={idx}
              onClick={e => onRowClick(e, idx, isSelected)}
              style={rowStyle(idx, isSelected)}
              className={`cursor-pointer ${rowClassName(idx, isSelected)}`}
            >
              {renderLeftCells(r, idx, isSelected)}
              {cells.map((c, k) => (
                <td
                  key={k}
                  title={c.tip}
                  className={`${tdClass} border ${cellBorderClass}`}
                  style={{ ...(cellStyle ? cellStyle(isSelected, k === cells.length - 1) : {}), ...(startOf(k) ? { borderLeft: '2px solid #94A3B8' } : {}) }}
                >
                  {c.alarm ? (
                    <span data-issue="alarm" className="inline-flex items-center justify-center text-[#991B1B] font-bold tabular-nums text-[11px] px-1.5 py-0.5 rounded bg-[#FECACA] border border-[#F87171] leading-none">
                      {c.text}
                    </span>
                  ) : (
                    <span className={c.text === '-' ? 'text-slate-400' : c.text === '유지' || c.text === 'Full Open' ? 'text-[#64748B] text-[10px]' : 'font-bold text-slate-900'}>{c.text}</span>
                  )}
                </td>
              ))}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
};
