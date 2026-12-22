import React from 'react';
import { createPortal } from 'react-dom';
import { AnalysisFileResult } from '../types/pecvd';
import { hwStatusOf } from '../utils/hwStatus';
import { hwOrderViolations } from '../utils/hwOrder';

/**
 * H/W Control 시점 — 타임라인(그림) 보기
 *
 * 한 Run = 한 줄. Step별 작은 시간축 위에 H/W가 동작한 시점을 점으로 찍는다.
 * - 같은 열(Step)의 시간축 범위는 화면에 보이는 모든 Run 공통 → 위아래로 위치 비교
 * - 모양: Gas = 동그라미, T/V = 마름모, Power = 네모, RF Off→Step 전환 = 세로 막대
 * - '전환' 칸은 속 빈 점, '유지' 칸은 점 없음 (마우스 올리면 목록에 표시)
 * - 주의·경보 기준(기존 표와 동일)에 걸리면 점 둘레에 빨간 테두리
 */

type Shape = 'circle' | 'diamond' | 'square' | 'bar';
type Side = 'start' | 'end';

interface ItemDef {
  side: Side;
  field: string;
  label: string;
  color: string;
  shape: Shape;
  /** 주의·경보 판정 (기존 표와 동일 기준) */
  alarm?: (v: number) => boolean;
}

interface LaneDef {
  key: string;
  side: Side;
  title: string;
  items: ItemDef[];
  /** 열 너비 비율 */
  weight: number;
}

export const HW_COLORS: Record<string, { color: string; shape: Shape }> = {
  Ar: { color: '#6B7280', shape: 'circle' }, // 회색
  N2O: { color: '#8B5CF6', shape: 'circle' }, // 보라
  NH3: { color: '#EAB308', shape: 'circle' }, // 노랑
  PN2: { color: '#0EA5E9', shape: 'circle' }, // 하늘
  H2: { color: '#EC4899', shape: 'circle' }, // 분홍
  SiH4: { color: '#16A34A', shape: 'circle' }, // 초록
  'T/V': { color: '#92400E', shape: 'diamond' }, // 갈색
  Power: { color: '#DC2626', shape: 'square' }, // 빨강
  '전환': { color: '#334155', shape: 'bar' },
};

const it = (side: Side, field: string, label: string, kind: keyof typeof HW_COLORS, alarm?: (v: number) => boolean): ItemDef => ({
  side,
  field,
  label,
  color: HW_COLORS[kind].color,
  shape: HW_COLORS[kind].shape,
  alarm,
});

const buildLanes = (a: (k: string, d: string) => string): LaneDef[] => [
  {
    key: 's_depoStable', side: 'start', title: 'Depo. Stable', weight: 26,
    items: [
      it('start', 'depoStable_pyroAr', a('ar', 'Ar'), 'Ar'),
      it('start', 'depoStable_pyroN2O', a('n2o', 'N2O'), 'N2O'),
      it('start', 'depoStable_pyroNH3', a('nh3', 'NH3'), 'NH3'),
      it('start', 'depoStable_pyroPN2', a('pn2', 'PN2'), 'PN2'),
      it('start', 'depoStable_pyroH2', a('h2', 'H2'), 'H2'),
      it('start', 'depoStable_pyroSiH4', a('sih4', 'SiH4'), 'SiH4'),
      it('start', 'depoStable_tvCtrlMode', a('tv_mode', 'T/V'), 'T/V'),
    ],
  },
  { key: 's_depo', side: 'start', title: 'Depo.', weight: 10, items: [it('start', 'depo_rfForwardAct', a('rf_power', 'Power'), 'Power')] },
  {
    key: 'e_depo', side: 'end', title: 'Depo. End', weight: 26,
    items: [
      it('end', 'depo_rfForwardAct', a('rf_power', 'Power'), 'Power'),
      it('end', 'depo_rfOffToStep', 'Step 전환', '전환'),
      it('end', 'depo_tvCtrlMode', a('tv_mode', 'T/V'), 'T/V', v => v > 3.0),
      it('end', 'depo_pyroSiH4', a('sih4', 'SiH4'), 'SiH4', v => v > 0.1),
      it('end', 'depo_pyroAr', a('ar', 'Ar'), 'Ar'),
      it('end', 'depo_pyroN2O', a('n2o', 'N2O'), 'N2O'),
      it('end', 'depo_pyroNH3', a('nh3', 'NH3'), 'NH3'),
      it('end', 'depo_pyroPN2', a('pn2', 'PN2'), 'PN2'),
      it('end', 'depo_pyroH2', a('h2', 'H2'), 'H2'),
    ],
  },
  {
    key: 's_plStable', side: 'start', title: 'PL Stable', weight: 14,
    items: [
      it('start', 'plStable_pyroAr', a('ar', 'Ar'), 'Ar'),
      it('start', 'plStable_pyroH2', a('h2', 'H2'), 'H2'),
      it('start', 'plStable_tvCtrlMode', a('tv_mode', 'T/V'), 'T/V'),
    ],
  },
  { key: 's_pl', side: 'start', title: 'PL', weight: 10, items: [it('start', 'pl_rfForwardAct', a('rf_power', 'Power'), 'Power')] },
  {
    key: 'e_pl', side: 'end', title: 'PL End', weight: 18,
    items: [
      it('end', 'pl_rfForwardAct', a('rf_power', 'Power'), 'Power'),
      it('end', 'pl_rfOffToStep', 'Step 전환', '전환'),
      it('end', 'pl_tvCtrlMode', a('tv_mode', 'T/V'), 'T/V', v => v > 5.0),
      it('end', 'pl_pyroAr', a('ar', 'Ar'), 'Ar'),
      it('end', 'pl_pyroH2', a('h2', 'H2'), 'H2'),
    ],
  },
];

type RowLike = Record<string, unknown> & { cellStatus?: Partial<Record<string, 'keep' | 'trans'>> };
const rowOf = (r: AnalysisFileResult, side: Side): RowLike =>
  (side === 'start' ? r.hwStart : r.hwEndRF) as unknown as RowLike;
const valOf = (row: RowLike, field: string): number | null => {
  const v = row?.[field];
  return typeof v === 'number' && isFinite(v) ? v : null;
};

/** 기존 표와 같은 주의·경보 기준 설명 */
const ALARM_TEXT: Record<string, string> = {
  depo_tvCtrlMode: 'T/V가 RF Off 후 3.0초 넘게 늦게 꺼짐 (주의)',
  depo_pyroSiH4: 'SiH4가 RF Off 후 0.1초 넘게 흐름 (경보)',
  pl_tvCtrlMode: 'T/V가 RF Off 후 5.0초 넘게 늦게 꺼짐 (주의)',
};

type Pt = { item: ItemDef; v: number; hollow: boolean; alarm: boolean; why?: string };
const keyOf = (item: ItemDef) => `${item.side}:${item.field}`;

/** 점 하나의 시점을 쉬운 말로 */
const describe = (item: ItemDef, v: number): string => {
  const a = Math.abs(v).toFixed(1);
  if (item.shape === 'bar') return `RF Off 후 ${a}초 뒤 다음 Step으로 전환`;
  if (item.side === 'start') {
    const what = item.shape === 'diamond' ? 'Pressure 제어 시작' : '켜짐';
    if (Math.abs(v) < 0.05) return `Step 시작과 동시에 ${what}`;
    return v > 0 ? `Step 시작 후 ${a}초에 ${what}` : `Step 시작 ${a}초 전에 ${what}`;
  }
  if (Math.abs(v) < 0.05) return 'RF Off와 동시에 꺼짐';
  return v < 0 ? `RF Off ${a}초 전에 꺼짐` : `RF Off ${a}초 뒤에 꺼짐`;
};

/** 보기 좋은 눈금 간격 */
const niceStep = (span: number) => {
  const raw = span / 3;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
};

const fmt = (v: number) => (v > 0 ? '+' : '') + v.toFixed(1);

export const Marker: React.FC<{ shape: Shape; color: string; hollow?: boolean; alarm?: boolean; size?: number }> = ({
  shape,
  color,
  hollow,
  alarm,
  size = 8,
}) => {
  const ring = alarm ? `0 0 0 2px #FFFFFF, 0 0 0 3.5px #DC2626` : '0 0 0 1px #FFFFFF';
  const base: React.CSSProperties = {
    width: size,
    height: size,
    backgroundColor: hollow ? '#FFFFFF' : color,
    border: `1.5px solid ${color}`,
    boxShadow: ring,
    boxSizing: 'border-box',
  };
  if (shape === 'bar') return <span style={{ ...base, width: size >= 8 ? 3 : 2, height: size >= 8 ? size + 6 : size, border: 'none', backgroundColor: color, boxShadow: alarm ? ring : undefined, borderRadius: 1 }} />;
  if (shape === 'circle') return <span style={{ ...base, borderRadius: '50%' }} />;
  if (shape === 'diamond') return <span style={{ ...base, width: size - 1, height: size - 1, transform: 'rotate(45deg)', borderRadius: 1 }} />;
  return <span style={{ ...base, borderRadius: 1.5 }} />;
};

/**
 * 시간축 눈금 줄 (표 머리 맨 아래 줄): 숫자는 눈금 바로 위 가운데, 아래에 짧은 눈금 표시 · 0은 진하게
 *  - pos(t) = 칸 안 % 위치 (점·보조선과 같은 계산)
 */
export const AxisRuler: React.FC<{ ticks: number[]; step: number; pos: (t: number) => number }> = ({ ticks, step, pos }) => (
  <div data-axis-ruler className="relative h-[20px] text-[9.5px] text-[#64748B] tabular-nums leading-none overflow-hidden">
    {ticks.map(t => {
      const x = pos(t);
      if (x < -0.5 || x > 100.5) return null;
      const zero = Math.abs(t) < 1e-9;
      return (
        <React.Fragment key={t}>
          <span
            className="absolute top-[3px] whitespace-nowrap"
            style={{
              left: `${x}%`,
              // 칸 끝 가까운 숫자는 눈금 쪽으로 붙여 칸 안에 들어오게 (나머지는 눈금 가운데)
              transform: x > 85 ? 'translateX(calc(-100% + 3px))' : x < 15 ? 'translateX(-3px)' : 'translateX(-50%)',
              fontWeight: zero ? 700 : 500,
              color: zero ? '#0F172A' : undefined,
            }}
          >
            {zero ? '0' : (t > 0 ? '+' : '−') + (Number.isInteger(step) ? Math.abs(t).toFixed(0) : Math.abs(t).toFixed(1))}
          </span>
          <span className="absolute bottom-0 -translate-x-1/2" style={{ left: `${x}%`, width: zero ? 1.5 : 1, height: zero ? 6 : 4, background: zero ? '#475569' : '#94A3B8' }} />
        </React.Fragment>
      );
    })}
  </div>
);

/** 칸 안 안내 칩 (유지 · Open 등): 항목 색으로 작게 · 마우스 올리면 긴 설명 */
export const NoteChip: React.FC<{ color: string; text: string; title?: string; alarm?: boolean }> = ({ color, text, title, alarm }) => (
  <span
    data-note-chip
    title={title}
    className="inline-flex items-center h-[14px] px-1.5 rounded-full text-[9px] font-semibold leading-none whitespace-nowrap cursor-help"
    style={alarm ? { background: '#FEE2E2', border: '1px solid #F87171', color: '#B91C1C' } : { background: `${color}14`, border: `1px solid ${color}59`, color }}
  >
    {text}
  </span>
);

export const HwTimelineLegend: React.FC = () => (
  <div data-hw-legend className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[#475569]">
    {Object.entries(HW_COLORS).map(([k, d]) => (
      <span key={k} className="inline-flex items-center gap-1 whitespace-nowrap">
        <span className="inline-flex w-3 justify-center"><Marker shape={d.shape} color={d.color} size={8} /></span>
        <span className="font-semibold">{k === '전환' ? 'RF Off→Step 전환' : k}</span>
      </span>
    ))}
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <span className="inline-flex w-3 justify-center"><Marker shape="circle" color="#64748B" hollow size={8} /></span>
      <span>속 빈 점 = 전환</span>
    </span>
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <span className="inline-flex w-3 justify-center"><Marker shape="circle" color="#64748B" alarm size={8} /></span>
      <span>빨간 테두리 = 주의·경보 · 동작 순서 위반</span>
    </span>
    <span data-hw-zoom-hint className="ml-auto inline-flex items-center gap-1 whitespace-nowrap px-1.5 py-[1px] rounded border border-slate-300 bg-white text-[#334155]">
      🔍 <b>Ctrl + 휠</b> 확대·축소 · <b>드래그</b> 좌우 이동 · <b>더블클릭</b> 원래대로
    </span>
  </div>
);

interface Props {
  results: AnalysisFileResult[];
  getAlias: (key: string, def: string) => string;
  selectedRunIdx: number | null | undefined;
  hideRow: (idx: number) => boolean;
  onRowClick: (e: React.MouseEvent, idx: number, isSelected: boolean) => void;
  rowClassName: (idx: number, isSelected: boolean) => string;
  rowStyle: (idx: number, isSelected: boolean) => React.CSSProperties | undefined;
  /** No. · RCP Name 두 칸 (기존 표와 같은 모양) */
  renderLeftCells: (r: AnalysisFileResult, idx: number, isSelected: boolean) => React.ReactNode;
  noColStyle: React.CSSProperties;
  rcpColStyle: React.CSSProperties;
  thFixedClass: string;
  thNoClass: string;
  thRcpClass: string;
  cellBorderClass: string;
  /** 선택 줄 표시 (기존 표와 같은 위·아래 파란 선) */
  cellStyle?: (isSelected: boolean, isLast: boolean, base?: React.CSSProperties) => React.CSSProperties;
}

interface HoverState {
  idx: number;
  laneKey: string;
  v: number;
  keys: string[];
  pts: Pt[];
  /** 같은 시점(묶음)의 다른 항목 이름 */
  siblings: string[];
  x: number;
  y: number;
}

const LANE_H = 30;

export const HwTimelineView: React.FC<Props> = ({
  results,
  getAlias,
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
  const [hover, setHover] = React.useState<HoverState | null>(null);
  const lanes = React.useMemo(() => buildLanes(getAlias), [getAlias]);
  const visIdx = results.map((_, i) => i).filter(i => !hideRow(i));

  // 열(Step)별 공통 시간축 범위
  const ranges = React.useMemo(() => {
    const m: Record<string, { lo: number; hi: number; step: number; ticks: number[] }> = {};
    lanes.forEach(l => {
      let lo = 0;
      let hi = 0;
      visIdx.forEach(i => {
        l.items.forEach(item => {
          const row = rowOf(results[i], item.side);
          if (hwStatusOf(row as never, item.field) === 'keep') return;
          const v = valOf(row, item.field);
          if (v === null) return;
          lo = Math.min(lo, v);
          hi = Math.max(hi, v);
        });
      });
      if (hi - lo < 0.5) hi = lo + 0.5;
      const step = niceStep(hi - lo);
      lo = Math.floor(lo / step) * step;
      hi = Math.ceil(hi / step) * step;
      const ticks: number[] = [];
      for (let t = lo; t <= hi + step / 2; t += step) ticks.push(Math.round(t * 1000) / 1000);
      m[l.key] = { lo, hi, step, ticks };
    });
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lanes, results, visIdx.join(',')]);

  // 평소 대비 비교용: 항목별 (Run, Recipe, 값) 목록
  const valuesByKey = React.useMemo(() => {
    const m: Record<string, { idx: number; rcp: string; v: number }[]> = {};
    lanes.forEach(l =>
      l.items.forEach(item => {
        const arr: { idx: number; rcp: string; v: number }[] = [];
        visIdx.forEach(i => {
          const row = rowOf(results[i], item.side);
          if (hwStatusOf(row as never, item.field)) return;
          const v = valOf(row, item.field);
          if (v === null) return;
          arr.push({ idx: i, rcp: results[i].hwStart?.rcpName ?? '', v });
        });
        m[keyOf(item)] = arr;
      })
    );
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lanes, results, visIdx.join(',')]);

  const compare = (p: Pt, idx: number): string | null => {
    const all = (valuesByKey[keyOf(p.item)] ?? []).filter(x => x.idx !== idx);
    const rcp = results[idx].hwStart?.rcpName ?? '';
    const same = all.filter(x => x.rcp === rcp);
    const base = same.length > 0 ? same : all;
    if (base.length === 0) return null;
    const avg = base.reduce((s, x) => s + x.v, 0) / base.length;
    const d = p.v - avg;
    const label = same.length > 0 ? `같은 Recipe 평균 (${same.length} Run)` : `전체 Run 평균 (${all.length} Run)`;
    const diff = Math.abs(d) < 0.05 ? '평소와 같음' : `이번 Run ${Math.abs(d).toFixed(1)}초 ${d > 0 ? '늦음' : '빠름'}`;
    return `${label} ${fmt(avg)}초 · ${diff}`;
  };

  const showHover = (e: React.MouseEvent, idx: number, l: LaneDef, g: Pt[], group: Pt[] = g) =>
    setHover({
      idx,
      laneKey: l.key,
      v: g[0].v,
      keys: g.map(p => keyOf(p.item)),
      pts: g,
      siblings: group.filter(p => !g.includes(p)).map(p => p.item.label),
      x: e.clientX,
      y: e.clientY,
    });

  const totalW = lanes.reduce((s, l) => s + l.weight, 0);
  // ── 열별 확대·축소 (Ctrl + 휠) · 드래그 이동 · 더블클릭 원래대로
  const [zoom, setZoom] = React.useState<Record<string, { lo: number; hi: number }>>({});
  const axis = (l: LaneDef) => {
    const base = ranges[l.key];
    const z = zoom[l.key];
    if (!z) return { ...base, zoomed: 1 };
    const span = z.hi - z.lo;
    const step = niceStep(span);
    const ticks: number[] = [];
    for (let t = Math.ceil(z.lo / step - 1e-9) * step; t <= z.hi + 1e-9; t += step) ticks.push(Math.round(t * 1000) / 1000);
    return { lo: z.lo, hi: z.hi, step, ticks, zoomed: (base.hi - base.lo) / span };
  };
  const pct = (l: LaneDef, v: number) => {
    const r = axis(l);
    return 6 + ((v - r.lo) / (r.hi - r.lo)) * 88; // 양끝 6% 여백 (눈금 숫자가 칸 안에 들어오게)
  };
  const inView = (l: LaneDef, v: number) => {
    const x = pct(l, v);
    return x >= 0 && x <= 100;
  };
  const laneOf = (key: string) => lanes.find(l => l.key === key);
  /** 화면 x(px) → 해당 열의 시간 값 */
  const valueAt = (l: LaneDef, el: HTMLElement, clientX: number) => {
    const rect = el.getBoundingClientRect();
    const r = axis(l);
    const f = ((clientX - rect.left) / rect.width) * 100;
    return r.lo + ((f - 6) / 88) * (r.hi - r.lo);
  };
  const setLaneView = (key: string, lo: number, hi: number) => {
    const base = ranges[key];
    const baseSpan = base.hi - base.lo;
    let span = Math.max(0.2, Math.min(hi - lo, baseSpan));
    if (span >= baseSpan - 1e-9) {
      setZoom(z => {
        const n = { ...z };
        delete n[key];
        return n;
      });
      return;
    }
    let nlo = Math.max(base.lo, Math.min(lo, base.hi - span));
    span = Math.min(span, base.hi - nlo);
    setZoom(z => ({ ...z, [key]: { lo: nlo, hi: nlo + span } }));
  };
  const tableRef = React.useRef<HTMLTableElement>(null);
  const axisRef = React.useRef(axis);
  axisRef.current = axis;
  const viewRef = React.useRef({ valueAt, setLaneView, laneOf });
  viewRef.current = { valueAt, setLaneView, laneOf };
  // 휠은 passive가 아니어야 기본 동작(페이지 확대)을 막을 수 있음 → 직접 등록
  React.useEffect(() => {
    const el = tableRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const cell = (e.target as HTMLElement).closest('[data-lane]') as HTMLElement | null;
      if (!cell) return;
      const l = viewRef.current.laneOf(cell.dataset.lane || '');
      if (!l) return;
      e.preventDefault();
      const r = axisRef.current(l);
      const v = viewRef.current.valueAt(l, cell, e.clientX);
      const k = e.deltaY < 0 ? 0.8 : 1.25;
      const span = (r.hi - r.lo) * k;
      viewRef.current.setLaneView(l.key, v - (v - r.lo) * k, v - (v - r.lo) * k + span);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  // 드래그 이동 (끌고 난 뒤의 클릭은 줄 선택으로 치지 않음)
  const dragRef = React.useRef<{ key: string; x: number; lo: number; hi: number; w: number; moved: boolean } | null>(null);
  const suppressClick = React.useRef(false);
  const startDrag = (e: React.MouseEvent, l: LaneDef) => {
    if (e.button !== 0 || !zoom[l.key]) return;
    const r = axis(l);
    dragRef.current = { key: l.key, x: e.clientX, lo: r.lo, hi: r.hi, w: (e.currentTarget as HTMLElement).getBoundingClientRect().width, moved: false };
    const move = (ev: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = ev.clientX - d.x;
      if (Math.abs(dx) > 3) d.moved = true;
      const dv = (dx / (d.w * 0.88)) * (d.hi - d.lo);
      viewRef.current.setLaneView(d.key, d.lo - dv, d.hi - dv);
    };
    const up = () => {
      if (dragRef.current?.moved) suppressClick.current = true;
      dragRef.current = null;
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  // Depo. 구간(Stable → Depo. → End) | PL 구간(Stable → PL → End) 경계
  const startCount = lanes.findIndex(l => l.key === 's_plStable');
  /** 같은 구간 안에서 0 기준이 바뀌는 곳 (Step 시작 → RF Off) */
  const isEndStart = (i: number) => lanes[i]?.side === 'end';
  const divider = (i: number): React.CSSProperties | undefined =>
    i === startCount ? { borderLeft: '3px solid #475569' } : isEndStart(i) ? { borderLeft: '2px solid #94A3B8' } : undefined;

  return (
    <>
    <table ref={tableRef} data-hw-timeline className="pd-grid w-full border-collapse font-sans text-[11px] table-fixed" style={{ tableLayout: 'fixed', minWidth: 1100 }}>
      <colgroup>
        <col style={noColStyle} />
        <col style={rcpColStyle} />
        {lanes.map((l, i) => (
          <col key={l.key} style={{ width: `${(l.weight / totalW) * 100}%`, ...(divider(i) ?? {}) }} />
        ))}
      </colgroup>
      <thead className="sticky top-0 z-30 text-[11px] font-bold">
        <tr className="border-b border-slate-400">
          <th rowSpan={3} style={noColStyle} className={thNoClass}>No.</th>
          <th rowSpan={3} style={rcpColStyle} className={thRcpClass}>RCP Name</th>
          <th colSpan={startCount} className={thFixedClass}>
            <span className="inline-block mr-1 px-1.5 rounded bg-[#475569] text-white text-[10px] tracking-wide">DEPO ▸</span>
            Depo. 구간 <span className="text-[10px] text-[#475569] font-normal">(Stable·Depo. 0 = Step 시작 · End 0 = RF Off, sec)</span>
          </th>
          <th colSpan={lanes.length - startCount} className={thFixedClass} style={{ borderLeft: '3px solid #475569' }}>
            <span className="inline-block mr-1 px-1.5 rounded bg-[#475569] text-white text-[10px] tracking-wide">PL ▸</span>
            PL 구간 <span className="text-[10px] text-[#475569] font-normal">(Stable·PL 0 = Step 시작 · End 0 = RF Off, sec)</span>
          </th>
        </tr>
        <tr className="border-b border-slate-400">
          {lanes.map((l, i) => (
            <th key={l.key} className={thFixedClass} style={divider(i)}>
              {l.title}
              {zoom[l.key] && (
                <button
                  type="button"
                  data-hw-zoom-reset={l.key}
                  onClick={() => setLaneView(l.key, -Infinity, Infinity)}
                  title="원래 크기로 (열 안에서 더블클릭해도 됨)"
                  className="ml-1.5 px-1.5 rounded-full bg-[#2563EB] text-white text-[9.5px] font-bold cursor-pointer align-middle"
                >
                  ×{axis(l).zoomed.toFixed(1)} ⟲
                </button>
              )}
            </th>
          ))}
        </tr>
        <tr className="border-b border-slate-400">
          {lanes.map((l, i) => {
            const r = axis(l);
            return (
              <th
                key={l.key}
                className="bg-[#F1F4F8] border border-slate-300 p-0 font-medium"
                style={divider(i)}
              >
                <AxisRuler ticks={r.ticks} step={r.step} pos={t => pct(l, t)} />
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {visIdx.map(idx => {
          const r = results[idx];
          const orderViol = hwOrderViolations(r);
          const isSelected = selectedRunIdx === idx;
          return (
            <tr
              key={r.resultId || `${r.fileId}_${r.depoStep}_${idx}`}
              data-hw-tl-row={idx}
              onClick={e => {
                if (suppressClick.current) {
                  suppressClick.current = false;
                  return;
                }
                onRowClick(e, idx, isSelected);
              }}
              style={rowStyle(idx, isSelected)}
              className={`cursor-pointer ${rowClassName(idx, isSelected)}`}
            >
              {renderLeftCells(r, idx, isSelected)}
              {lanes.map((l, li) => {
                const rg = axis(l);
                const kept: string[] = [];
                const keptItems: LaneDef["items"] = [];
                const pts: Pt[] = [];
                l.items.forEach(item => {
                  const row = rowOf(r, item.side);
                  const st = hwStatusOf(row as never, item.field);
                  if (st === 'keep') {
                    kept.push(item.label);
                    keptItems.push(item);
                    return;
                  }
                  const v = valOf(row, item.field);
                  if (v === null) return;
                  const why = !st ? orderViol[`${item.side}:${item.field}`] : undefined;
                  pts.push({ item, v, hollow: st === 'trans', alarm: !st && (!!item.alarm?.(v) || !!why), why });
                });
                // 각 점은 실제 시점 위치에 표시
                //  - 0.1초 단위로 완전히 같은 시점인 점들만 하나의 묶음 상자로 모음
                const sorted = [...pts].sort((a, b) => a.v - b.v);
                const groups: (typeof pts)[] = [];
                sorted.forEach(p => {
                  const g = groups[groups.length - 1];
                  if (g && Math.abs(p.v - g[0].v) < 0.05) g.push(p);
                  else groups.push([p]);
                });
                // 다른 점에 커서가 있으면: 같은 항목만 진하게, 나머지는 흐리게
                const dim = (g: Pt[]) => !!hover && !g.some(p => hover.keys.includes(keyOf(p.item)));
                const tip = [
                  `${l.side === 'start' ? 'START' : 'END'} · ${l.title}`,
                  ...[...pts].sort((a, b) => a.v - b.v).map(p => `${p.item.label}: ${p.hollow ? '전환 ' : ''}${fmt(p.v)}초${p.alarm ? ' ⚠' : ''}`),
                  ...pts.filter(p => p.why).map(p => `⚠ ${p.why}`),
                  ...kept.map(k => `${k}: 유지`),
                  ...(pts.length === 0 && kept.length === 0 ? ['값 없음'] : []),
                ].join('\n');
                return (
                  <td
                    key={l.key}
                    className={`p-0 border ${cellBorderClass} align-middle`}
                    style={cellStyle ? cellStyle(isSelected, li === lanes.length - 1, divider(li)) : divider(li)}
                    data-tip={tip}
                    data-lane={l.key}
                    onMouseDown={e => startDrag(e, l)}
                    onDoubleClick={e => {
                      e.stopPropagation();
                      setLaneView(l.key, -Infinity, Infinity);
                    }}
                  >
                    <div className={`relative overflow-hidden ${zoom[l.key] ? 'cursor-grab active:cursor-grabbing' : ''}`} style={{ height: LANE_H }}>
                      {/* 눈금선 */}
                      {rg.ticks.map(t => (
                        <span
                          key={t}
                          className="absolute top-0 bottom-0"
                          style={{
                            left: `${pct(l, t)}%`,
                            borderLeft: t === 0 ? '1.5px solid #94A3B8' : '1px dotted #CBD5E1',
                          }}
                        />
                      ))}
                      {/* 기준선 */}
                      <span className="absolute left-[6%] right-[6%] top-1/2 border-t border-slate-200" />
                      {/* 커서 올린 점의 세로 안내선 (같은 열 모든 Run) */}
                      {hover && hover.laneKey === l.key && (
                        <span
                          data-hw-guide
                          className="absolute top-0 bottom-0 pointer-events-none"
                          style={{ left: `${pct(l, hover.v)}%`, borderLeft: '1.5px dashed #2563EB', zIndex: 1 }}
                        />
                      )}
                      {pts.length === 0 && kept.length > 0 && (
                        <span className="absolute inset-0 flex items-center justify-center gap-1">
                          {keptItems.map(it => (
                            <NoteChip key={keyOf(it)} color={it.color} text={`↔ ${it.label}`} title={`${it.label}: 앞 Step에서 이어짐 (유지)`} />
                          ))}
                        </span>
                      )}
                      {groups.map((g, gi) => {
                        if (!inView(l, g[0].v)) return null; // 확대해서 화면 밖
                        if (g.length === 1) {
                          const p = g[0];
                          return (
                            <span
                              key={gi}
                              data-hw-pt={p.item.field}
                              className="absolute -translate-x-1/2 -translate-y-1/2 flex p-[3px] cursor-help transition-opacity"
                              style={{ left: `${pct(l, p.v)}%`, top: '50%', zIndex: p.alarm ? 3 : 2, opacity: dim(g) ? 0.18 : 1 }}
                              onMouseEnter={e => showHover(e, idx, l, g)}
                              onMouseMove={e => showHover(e, idx, l, g)}
                              onMouseLeave={() => setHover(null)}
                            >
                              <Marker shape={p.item.shape} color={p.item.color} hollow={p.hollow} alarm={p.alarm} />
                            </span>
                          );
                        }
                        // 같은 시점 묶음: 작은 상자 안에 세로 3개씩 정리
                        const rows = Math.min(g.length, 3);
                        return (
                          <span
                            key={gi}
                            data-hw-cluster={g.length}
                            className="absolute -translate-x-1/2 -translate-y-1/2 grid gap-[2px] p-[2px] rounded-[4px] bg-white/90 border border-slate-300 cursor-help transition-opacity"
                            onMouseEnter={e => showHover(e, idx, l, g)}
                            onMouseMove={e => showHover(e, idx, l, g)}
                            onMouseLeave={() => setHover(null)}
                            style={{
                              opacity: dim(g) ? 0.18 : 1,
                              left: `${pct(l, g[0].v)}%`,
                              top: '50%',
                              zIndex: g.some(p => p.alarm) ? 3 : 2,
                              gridTemplateRows: `repeat(${rows}, 6px)`,
                              gridAutoFlow: 'column',
                              gridAutoColumns: '6px',
                            }}
                          >
                            {g.map((p, i) => (
                              <span
                                key={i}
                                data-hw-pt={p.item.field}
                                className="flex items-center justify-center"
                                onMouseEnter={e => { e.stopPropagation(); showHover(e, idx, l, [p], g); }}
                                onMouseMove={e => { e.stopPropagation(); showHover(e, idx, l, [p], g); }}
                              >
                                <Marker shape={p.item.shape} color={p.item.color} hollow={p.hollow} alarm={p.alarm} size={6} />
                              </span>
                            ))}
                          </span>
                        );
                      })}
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
        <div
          data-hw-card
          className="fixed z-[9999] pointer-events-none w-[290px] rounded-xl border border-slate-300 bg-white shadow-lg text-[11px] text-[#1E293B] overflow-hidden"
          style={{
            left: hover.x + 304 > window.innerWidth ? hover.x - 300 : hover.x + 14,
            top: Math.min(hover.y + 14, window.innerHeight - 40 - hover.pts.length * 70),
          }}
        >
          <div className="px-2.5 py-1.5 bg-[#F1F4F8] border-b border-slate-200 flex items-center justify-between gap-2">
            <span className="font-bold truncate">
              #{results[hover.idx].hwStart?.no} {results[hover.idx].hwStart?.rcpName}
            </span>
            <span className="text-[10px] text-[#64748B] whitespace-nowrap">{lanes.find(l => l.key === hover.laneKey)?.title}</span>
          </div>
          {hover.siblings.length > 0 && (
            <div className="px-2.5 pt-1.5 text-[10px] font-semibold text-[#475569]">같은 시점: {hover.siblings.join(', ')}</div>
          )}
          {hover.pts.length > 1 && (
            <div className="px-2.5 pt-1.5 text-[10px] font-semibold text-[#475569]">같은 시점 {hover.pts.length}개</div>
          )}
          {hover.pts.map((p, i) => {
            const cmp = compare(p, hover.idx);
            const judge = p.alarm ? p.why || ALARM_TEXT[p.item.field] || '주의·경보' : null;
            return (
              <div key={i} className="px-2.5 py-1.5 border-b border-slate-100 last:border-b-0">
                <div className="flex items-center gap-1.5">
                  <span className="inline-flex w-3 justify-center"><Marker shape={p.item.shape} color={p.item.color} hollow={p.hollow} size={8} /></span>
                  <b>{p.item.label}</b>
                  <span className="text-[#64748B]">{p.item.side === 'start' ? (p.item.shape === 'diamond' ? '제어 시작' : 'On') : p.item.shape === 'bar' ? '' : 'Off'}</span>
                  <span className="ml-auto font-bold tabular-nums">{fmt(p.v)}초</span>
                </div>
                <div className="pl-[18px] text-[#475569] leading-snug">
                  {describe(p.item, p.v)}
                  {p.hollow ? ' (BB·연속 전환)' : ''}
                </div>
                <div className={`pl-[18px] leading-snug font-semibold ${judge ? 'text-[#DC2626]' : 'text-[#059669]'}`}>
                  {judge ? `⚠ ${judge}` : '판정: 정상 ✓'}
                </div>
                {cmp && <div className="pl-[18px] text-[10px] text-[#64748B] leading-snug">{cmp}</div>}
              </div>
            );
          })}
        </div>,
        document.body
      )}
    </>
  );
};
