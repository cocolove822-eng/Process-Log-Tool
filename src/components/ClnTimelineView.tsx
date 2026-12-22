import React from 'react';
import { AnalysisFileResult, ClnTlPoint } from '../types/pecvd';
import { Marker } from './HwTimelineView';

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
    return 4 + ((v - a.lo) / (a.hi - a.lo)) * 92;
  };
  const totalW = LANES.reduce((s, l) => s + l.weight, 0);
  if (idxs.length === 0) return null;

  return (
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
                <div className="relative h-[16px] text-[9px] text-[#64748B] tabular-nums">
                  {a.ticks.map((t, ti) => (
                    <span
                      key={t}
                      className="absolute top-[2px] whitespace-nowrap"
                      style={{
                        left: `${pct(l.key, t)}%`,
                        transform: ti === 0 ? 'translateX(-2px)' : ti === a.ticks.length - 1 ? 'translateX(calc(-100% + 2px))' : 'translateX(-50%)',
                        fontWeight: t === 0 ? 700 : 500,
                        color: t === 0 ? '#0F172A' : undefined,
                      }}
                    >
                      {t === 0 ? '0' : (t > 0 ? '+' : '') + (Number.isInteger(a.step) ? t.toFixed(0) : t.toFixed(1))}
                    </span>
                  ))}
                </div>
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
                  return (
                    <td key={l.key} className={`p-0 border ${cellBorderClass} text-center text-[9.5px] text-slate-400`} style={st} data-cln-lane={l.key}>
                      {l.key === 'ign' ? '첫 CLN Step 줄에 표시' : '-'}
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
                const tip = [
                  `${l.title} (${l.zero}${l.key === 'ign' && tl?.ignStepName ? ` · ${tl.ignStepName}` : ''}${l.key === 'end' && tl?.nextStepName ? ` · 다음 Step ${tl.nextStepName}` : ''})`,
                  ...[...shown].sort((a, b) => (a.t ?? 0) - (b.t ?? 0)).map(p => `${p.label}: ${sgn(p.t!)}초 (Log ${p.row}행)${p.alarm ? ` ⚠ ${p.alarm}` : ''}`),
                  ...notes,
                ].join('\n');
                const alarmCount = pts.filter(p => p.alarm).length;
                return (
                  <td
                    key={l.key}
                    className={`p-0 border ${cellBorderClass} align-middle`}
                    style={st}
                    title={tip}
                    data-cln-lane={l.key}
                    data-issue={alarmCount ? 'alarm' : undefined}
                  >
                    <div className="relative h-[36px]">
                      <span className="absolute top-0 bottom-0 w-px bg-slate-300" style={{ left: `${pct(l.key, 0)}%` }} />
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
                              className="absolute flex items-center gap-[3px]"
                              style={{ [p.t! < 0 ? 'left' : 'right']: 3, top: 3 + n * 11 } as React.CSSProperties}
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
                            className="absolute flex items-center"
                            style={{ left: `${pct(l.key, p.t!)}%`, top: 4 + (same % 3) * 7, transform: 'translateX(-50%)' }}
                          >
                            <Marker shape={d.shape} color={d.color} hollow={!!p.off} alarm={!!p.alarm} size={9} />
                          </span>
                        );
                      })}
                      {notes.length > 0 && (
                        <span className="absolute right-1 bottom-[1px] text-[9px] leading-[10px] text-[#64748B] whitespace-nowrap">{notes.join(' · ')}</span>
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
  );
};
