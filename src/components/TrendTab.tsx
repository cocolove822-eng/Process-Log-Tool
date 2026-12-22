import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { RefreshCw, SlidersHorizontal, Check, Globe, Layers, ChevronDown, ChevronUp, X, ArrowDown01, ArrowDownWideNarrow, Ruler, Copy } from 'lucide-react';
import { AnalysisFileResult, ParsedLogFile, RawLogRow } from '../types/pecvd';
import { ManagerPortal, ManagerHeader } from './ManagerShell';
import { changedSince, useStoredState } from '../utils/trendStore';
import { EpdOverlay, MultiParamChart, MultiSeries, MultiStep } from './MultiParamChart';
import { isOnText, rawKey } from '../utils/cleaning';
import { computeEpd, EPD_DEFAULT, EpdParams, epdParamsOf } from '../utils/epd';
import { EpdCompareCard, EpdCompareRow } from './EpdCompareCard';
import { autoAxisLayout } from '../utils/multiAxis';
import { copyTextAndTables } from '../utils/richCopy';
import { CopyImageButton } from './CopyImageButton';
import { ExcelSaveButton } from './ExcelSaveButton';
import { axisFormat, niceAxis, XChartSpec, XSeries } from '../utils/excelChart';

export interface AlignedStepSegment {
  step: number;
  stepName: string;
  durationSec: number;
  rawStartSec: number;
  rawEndSec: number;
  alignedStart: number;
  alignedEnd: number;
}

export const STEP_PALETTE = [
  { bg: '#E2E8F0', border: '#94A3B8', text: '#1E293B', badgeClass: 'bg-slate-200/95 border-slate-400 text-slate-800' },
  { bg: '#FEF3C7', border: '#F59E0B', text: '#92400E', badgeClass: 'bg-amber-100/95 border-amber-400 text-amber-900 font-semibold' },
  { bg: '#DBEAFE', border: '#3B82F6', text: '#1E40AF', badgeClass: 'bg-blue-100/95 border-blue-500 text-blue-900 font-bold' },
  { bg: '#DCFCE7', border: '#10B981', text: '#065F46', badgeClass: 'bg-emerald-100/95 border-emerald-500 text-emerald-900 font-bold' },
  { bg: '#F3E8FF', border: '#A855F7', text: '#6B21A8', badgeClass: 'bg-purple-100/95 border-purple-400 text-purple-900 font-semibold' },
  { bg: '#FFEDD5', border: '#F97316', text: '#9A3412', badgeClass: 'bg-orange-100/95 border-orange-400 text-orange-900 font-semibold' },
  { bg: '#FCE7F3', border: '#EC4899', text: '#9D174D', badgeClass: 'bg-pink-100/95 border-pink-400 text-pink-900 font-semibold' },
  { bg: '#E0F2FE', border: '#0284C7', text: '#0369A1', badgeClass: 'bg-cyan-100/95 border-cyan-400 text-cyan-900 font-semibold' },
  { bg: '#CCFBF1', border: '#14B8A6', text: '#115E59', badgeClass: 'bg-teal-100/95 border-teal-400 text-teal-900 font-semibold' },
  { bg: '#E0E7FF', border: '#6366F1', text: '#3730A3', badgeClass: 'bg-indigo-100/95 border-indigo-400 text-indigo-900 font-semibold' },
];

interface TrendTabProps {
  files: ParsedLogFile[];
  results: AnalysisFileResult[];
  /** App이 만든 왼쪽 매니저 자리 (공정 분석 매니저와 같은 위치·모양) */
  managerHost?: HTMLElement | null;
}

const RECIPE_COLORS = [
  '#2563EB', // Blue
  '#059669', // Emerald
  '#D97706', // Amber
  '#DC2626', // Red
  '#7C3AED', // Violet
  '#0891B2', // Cyan
  '#EA580C', // Orange
  '#4F46E5', // Indigo
  '#DB2777', // Pink
  '#0D9488', // Teal
];

/**
 * 레시피 필터에서 고른 Run 전용 색 (고른 순서대로) — 서로 확실히 구분되는 8가지
 * 9번째부터는 같은 계열의 진한 색으로 한 바퀴 더
 */
const SELECT_PALETTE = ['#2563EB', '#EA580C', '#16A34A', '#DC2626', '#7C3AED', '#0891B2', '#92400E', '#DB2777'];
const SELECT_PALETTE_DARK = ['#1E3A8A', '#9A3412', '#14532D', '#7F1D1D', '#4C1D95', '#155E75', '#451A03', '#831843'];

/**
 * Run 색: 고른 Run이 있으면 고른 순서대로 SELECT_PALETTE, 아무것도 고르지 않았으면 파일 순서대로 기본 색
 * (모든 그래프·범례·값 표·구간 통계·왼쪽 레시피 필터가 같은 색을 쓰도록 이 함수 하나로 결정)
 */
export const runColor = (fileId: string, fileIdx: number, selectedIds: string[]): string => {
  const pos = selectedIds.indexOf(fileId);
  if (pos >= 0) {
    const pal = Math.floor(pos / SELECT_PALETTE.length) % 2 === 0 ? SELECT_PALETTE : SELECT_PALETTE_DARK;
    return pal[pos % SELECT_PALETTE.length];
  }
  return RECIPE_COLORS[fileIdx % RECIPE_COLORS.length];
};

interface MetricDefinition {
  id: string;
  name: string;
  unit: string;
  category: 'RF' | 'Reflect' | 'Matcher' | 'Pressure' | 'Gas' | 'Heater' | 'Lift' | 'RPSC';
  getter: (r: RawLogRow) => number;
}

export const CATEGORY_STYLES: Record<MetricDefinition['category'], {
  name: string;
  dotColor: string;
  badgeBg: string;
  badgeBorder: string;
  textColor: string;
  lightTextColor: string;
}> = {
  RF: {
    name: 'RF Power',
    dotColor: '#2563EB',
    badgeBg: '#EFF6FF',
    badgeBorder: '#BFDBFE',
    textColor: '#1D4ED8',
    lightTextColor: '#1D4ED8',
  },
  Reflect: {
    name: 'RF Reflect',
    dotColor: '#E11D48',
    badgeBg: '#FFE4E6',
    badgeBorder: '#FECDD3',
    textColor: '#BE123C',
    lightTextColor: '#BE123C',
  },
  Matcher: {
    name: 'Matcher',
    dotColor: '#059669',
    badgeBg: '#ECFDF5',
    badgeBorder: '#A7F3D0',
    textColor: '#047857',
    lightTextColor: '#047857',
  },
  Pressure: {
    name: 'T/V & Pres.',
    dotColor: '#D97706',
    badgeBg: '#FFFBEB',
    badgeBorder: '#FDE68A',
    textColor: '#B45309',
    lightTextColor: '#B45309',
  },
  Gas: {
    name: 'Gas MFC',
    dotColor: '#EA580C',
    badgeBg: '#FFF7ED',
    badgeBorder: '#FED7AA',
    textColor: '#C2410C',
    lightTextColor: '#C2410C',
  },
  Heater: {
    name: 'Heater',
    dotColor: '#DC2626',
    badgeBg: '#FEF2F2',
    badgeBorder: '#FECACA',
    textColor: '#B91C1C',
    lightTextColor: '#B91C1C',
  },
  RPSC: {
    name: 'RPSC',
    dotColor: '#0284C7',
    badgeBg: '#E0F2FE',
    badgeBorder: '#7DD3FC',
    textColor: '#0369A1',
    lightTextColor: '#0369A1',
  },
  Lift: {
    name: 'Lift Spacing',
    dotColor: '#4F46E5',
    badgeBg: '#EEF2FF',
    badgeBorder: '#C7D2FE',
    textColor: '#4338CA',
    lightTextColor: '#4338CA',
  },
};

const STANDARD_METRICS: MetricDefinition[] = [
  { id: 'rfForwardAct', name: 'RF Forward Power(Act)', unit: 'W', category: 'RF', getter: r => r.rfForwardPowerAct },
  { id: 'rfReflect', name: 'RF Reflect Power', unit: 'W', category: 'Reflect', getter: r => r.rfReflectPower },
  { id: 'tvPressure', name: 'T/V Pressure', unit: 'mTorr', category: 'Pressure', getter: r => r.tvPressure },
  { id: 'tvPosition', name: 'T/V Position', unit: '%', category: 'Pressure', getter: r => r.tvPosition },
  { id: 'matcherLoad', name: 'Matcher Load', unit: '%', category: 'Matcher', getter: r => r.matcherLoad },
  { id: 'matcherTune', name: 'Matcher Tune', unit: '%', category: 'Matcher', getter: r => r.matcherTune },
  { id: 'matcherVpp', name: 'Matcher Vpp', unit: 'V', category: 'Matcher', getter: r => r.matcherVpp },
  { id: 'matcherIrms', name: 'Matcher Irms', unit: 'A', category: 'Matcher', getter: r => r.matcherIrms },
  { id: 'matcherDCBias', name: 'Matcher DC Bias', unit: 'V', category: 'Matcher', getter: r => r.matcherDCBias },
  { id: 'pyroSiH4', name: 'Pyro.SiH4', unit: 'sccm', category: 'Gas', getter: r => r.pyroSiH4 },
  { id: 'pyroN2O', name: 'Pyro.N2O', unit: 'sccm', category: 'Gas', getter: r => r.pyroN2O },
  { id: 'pyroNH3', name: 'Pyro.NH3', unit: 'sccm', category: 'Gas', getter: r => r.pyroNH3 },
  { id: 'pyroPN2', name: 'Pyro.PN2', unit: 'sccm', category: 'Gas', getter: r => r.pyroPN2 },
  { id: 'pyroAr', name: 'Pyro.Ar', unit: 'sccm', category: 'Gas', getter: r => r.pyroAr },
  { id: 'pyroH2', name: 'Pyro.H2', unit: 'sccm', category: 'Gas', getter: r => r.pyroH2 },
  { id: 'oxyNF3', name: 'Oxy.NF3', unit: 'sccm', category: 'Gas', getter: r => r.oxyNF3 },
  { id: 'oxyAr', name: 'Oxy.Ar', unit: 'sccm', category: 'Gas', getter: r => r.oxyAr },
  { id: 'rpscForward', name: 'RPSC Forward Power', unit: 'W', category: 'RPSC', getter: r => r.rpscForward },
  { id: 'rpscReflect', name: 'RPSC Reflect Power', unit: 'W', category: 'RPSC', getter: r => r.rpscReflect },
  { id: 'gateIn1', name: 'Gate In 1 (Temp)', unit: '℃', category: 'Heater', getter: r => r.gateIn1 },
  { id: 'windowIn3', name: 'Window In 3 (Temp)', unit: '℃', category: 'Heater', getter: r => r.windowIn3 },
  { id: 'liftSpacing', name: 'Lift Spacing', unit: 'mils', category: 'Lift', getter: r => r.liftSpacing },
  // Log에 열이 없으면 NaN → 선을 그리지 않음 (0으로 깔리지 않게)
  { id: 'liftVelocity', name: 'Lift Velocity', unit: 'mils/sec', category: 'Lift', getter: r => r.liftVelocity ?? NaN },
  { id: 'liftAccDec', name: 'Lift Acc/Dec', unit: 'mils/sec²', category: 'Lift', getter: r => r.liftAccDec ?? NaN },
];

/** 통합 그래프: Parameter별 고정 색 (서로 잘 구분되게) */
const MULTI_COLORS: Record<string, string> = {
  rfForwardAct: '#DC2626',
  rfReflect: '#DB2777',
  tvPressure: '#1D4ED8',
  tvPosition: '#0891B2',
  matcherLoad: '#059669',
  matcherTune: '#65A30D',
  matcherVpp: '#7C3AED',
  matcherIrms: '#9333EA',
  matcherDCBias: '#0F766E',
  pyroSiH4: '#16A34A',
  pyroN2O: '#0EA5E9',
  pyroNH3: '#EAB308',
  pyroPN2: '#A16207',
  pyroAr: '#64748B',
  pyroH2: '#F97316',
  oxyNF3: '#CA8A04',
  oxyAr: '#059669',
  rpscForward: '#DC2626',
  rpscReflect: '#BE123C',
  gateIn1: '#B91C1C',
  windowIn3: '#BE185D',
  liftSpacing: '#4F46E5',
  liftVelocity: '#0891B2',
  liftAccDec: '#65A30D',
};
/** 가스 외 항목 최대 개수 (Recipe 사용 가스는 개수와 상관없이 처음에 모두 표시, 뺄 수 있음) */
const MULTI_MAX = 6;
/** Recipe 사용 가스 판정용 Set 값 (Set 열이 없는 로그는 Act로 판단) */
const GAS_SET_GETTERS: Record<string, (r: RawLogRow) => number> = {
  pyroSiH4: r => r.pyroSiH4Set,
  pyroN2O: r => r.pyroN2OSet,
  pyroNH3: r => r.pyroNH3Set,
  pyroPN2: r => r.pyroPN2Set,
  pyroAr: r => r.pyroArSet,
  pyroH2: r => r.pyroH2Set,
  oxyNF3: r => r.oxyNF3Set,
  oxyAr: r => r.oxyArSet,
};
const isGasMetric = (id: string) => id in GAS_SET_GETTERS;
/**
 * Recipe에서 사용하는 가스: 어느 행이든 Set > 0, 또는 실제 유량 ≥ 10 sccm이 3행 이상
 * (앞 공정 잔류 유량 몇 sccm은 사용으로 보지 않음)
 */
export function recipeUsedGasIds(file: ParsedLogFile): string[] {
  return Object.keys(GAS_SET_GETTERS).filter(id => {
    const m = STANDARD_METRICS.find(x => x.id === id);
    if (!m) return false;
    const setOf = GAS_SET_GETTERS[id];
    let actRows = 0;
    for (const r of file.rows) {
      if ((setOf(r) ?? 0) > 0) return true;
      if ((m.getter(r) ?? 0) >= 10 && ++actRows >= 3) return true;
    }
    return false;
  });
}
/* ------------------------------------------------------------------ */
/* 그래프 두 종류: Ⓐ Run 상세 분석(보라) · Ⓑ Run 간 비교(파랑) · 공통(회색)    */
/* ------------------------------------------------------------------ */
type GraphTone = 'common' | 'a' | 'b';
const TONE: Record<GraphTone, { box: string; head: string; title: string; dot: string; mark: string }> = {
  common: { box: 'border-slate-300', head: 'bg-[#E0E6EE] border-slate-300', title: 'text-[#334155]', dot: 'bg-[#64748B]', mark: '⚙' },
  a: { box: 'border-[#C4B5FD]', head: 'bg-[#E9E1FF] border-[#C4B5FD]', title: 'text-[#5B21B6]', dot: 'bg-[#7C3AED]', mark: 'A' },
  b: { box: 'border-[#93C5FD]', head: 'bg-[#D8E7FA] border-[#93C5FD]', title: 'text-[#1D4ED8]', dot: 'bg-[#2563EB]', mark: 'B' },
};
/** Ⓐ · Ⓑ 표시 동그라미 */
export const ToneMark: React.FC<{ tone: GraphTone; size?: number }> = ({ tone, size = 18 }) => (
  <span
    className={`inline-flex shrink-0 rounded-full text-white font-bold items-center justify-center ${TONE[tone].dot}`}
    style={{ width: size, height: size, fontSize: Math.round(size * 0.58) }}
    aria-hidden="true"
  >
    {TONE[tone].mark}
  </span>
);
/** 그래프 분석 매니저의 묶음 상자 (접기/펼치기) */
const ManagerGroup: React.FC<{ tone: GraphTone; title: string; sub?: string; right?: React.ReactNode; children: React.ReactNode }> = ({
  tone,
  title,
  sub,
  right,
  children,
}) => {
  const [open, setOpen] = useStoredState<boolean>(`trend.group.${tone}`, true);
  const t = TONE[tone];
  return (
    <div data-manager-group={tone} className={`rounded-xl border bg-[#E2E6EC] overflow-hidden ${t.box}`}>
      <div className={`flex items-center gap-1.5 px-2 py-1.5 ${open ? 'border-b' : ''} ${t.head}`}>
        <button
          type="button"
          data-group-toggle
          onClick={() => setOpen(o => !o)}
          aria-expanded={open}
          className="flex items-center gap-1.5 min-w-0 cursor-pointer"
          title={open ? '접기' : '펼치기'}
        >
          <ToneMark tone={tone} />
          <span className={`text-[11.5px] font-bold whitespace-nowrap ${t.title}`}>{title}</span>
          {open ? <ChevronUp className="w-3 h-3 text-[#94A3B8] shrink-0" /> : <ChevronDown className="w-3 h-3 text-[#94A3B8] shrink-0" />}
        </button>
        {right && <span className="ml-auto shrink-0">{right}</span>}
      </div>
      {sub && open && <div className="px-2 pt-1 text-[9.5px] text-[#64748B]">{sub}</div>}
      {open && <div className="p-2 pt-1.5 space-y-2 [&>div:first-child]:border-t-0 [&>div:first-child]:pt-0">{children}</div>}
    </div>
  );
};
/** 그래프 영역의 구역 제목 띠 */
/** EPD 조건 숫자 칸: 입력 중에는 글자 그대로 두고, 올바른 숫자일 때만 반영 (칸이 넓어 값이 잘리지 않음) */
const EpdNumInput: React.FC<{ value: number; onCommit: (v: number) => void; unitPad?: boolean }> = ({ value, onCommit, unitPad = false }) => {
  const [draft, setDraft] = useState<string>(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  return (
    <input
      type="text"
      inputMode="decimal"
      value={draft}
      onChange={e => {
        setDraft(e.target.value);
        const v = parseFloat(e.target.value);
        if (Number.isFinite(v) && v >= 0) onCommit(v);
      }}
      onBlur={() => setDraft(String(value))}
      className={`flex-1 w-full min-w-0 h-full ${unitPad ? 'pl-0.5 pr-0' : 'px-0.5'} border-0 bg-transparent text-[11px] font-semibold tabular-nums text-center text-[#0F172A] focus:outline-none`}
    />
  );
};

const SectionBand: React.FC<{ tone: 'a' | 'b'; title: string; detail?: string; desc: string }> = ({ tone, title, detail, desc }) => {
  const t = TONE[tone];
  return (
    <div data-graph-band={tone} className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-1.5 rounded-xl border-l-4 border ${t.box} ${t.head}`} style={{ borderLeftColor: tone === 'a' ? '#7C3AED' : '#2563EB' }}>
      <ToneMark tone={tone} size={20} />
      <span className={`text-[14px] font-bold ${t.title}`}>{title}</span>
      {detail && <span className="px-2 py-0.5 rounded-md bg-white border border-slate-300 text-[11px] font-bold text-[#0F172A]">{detail}</span>}
      <span className="text-[11.5px] text-[#475569]">{desc}</span>
    </div>
  );
};

/** 통합 그래프 기본 항목 (Depo 기본): T/V Pressure · RF Forward Power + Recipe 사용 Gas 전부 */
const MULTI_DEFAULT_IDS = ['tvPressure', 'rfForwardAct'];
/** CLN(NF3 Cleaning) Run 기본 항목 (통합 그래프: Gas는 Recipe 기준 자동) */
const MULTI_CLN_DEFAULT_IDS = ['tvPressure', 'rpscForward'];
/** CLN Run 통합 그래프에 넣는 Gas (Recipe에서 쓰는 것만) */
const MULTI_CLN_GAS_IDS = ['oxyNF3', 'oxyAr'];
/** CLN Run 통합 그래프 기본 축: T/V Pressure는 우측 */
const MULTI_CLN_DEFAULT_SIDE: Record<string, 'L' | 'R'> = { tvPressure: 'R' };
const CLN_METRIC_IDS = ['rpscForward', 'rpscReflect', 'tvPressure', 'tvPosition'];
/** CLN Step 이름 (좁은 Step 띠에서도 번호 대신 이름 표시) */
const CLN_STEP_RE = /^(CLN|AR_?IGN)/i;
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every(x => b.includes(x));
/** Parameter 선택 기본 4종 */
const DEFAULT_METRIC_IDS = ['rfForwardAct', 'rfReflect', 'tvPressure', 'pyroSiH4'];

export interface ExcelAxisFormat {
  // X-Axis (Time)
  xMin: number | null; // null = auto
  xMax: number | null; // null = auto
  xStep: number | null; // null = default 10s
  xMinorStep: number | null; // null = auto minor step (e.g. 2s)
  showVGrid: boolean;
  showVMinorGrid: boolean;

  // Y-Axis (Value)
  yMin: number | null; // null = auto
  yMax: number | null; // null = auto
  yStep: number | null; // null = auto
  yMinorStep: number | null;
  showHGrid: boolean;
  showHMinorGrid: boolean;

  // Scale & Formatting
  isLogScale: boolean;
  decimalPlaces: 'auto' | 0 | 1 | 2;
  displayUnit: 'auto' | 'k';

  // Lines & Baseline
  showZeroBaseline: boolean;
  targetLine: number | null;
  showTickMarks: boolean;
}

export function getRfOnOffsetSec(file: ParsedLogFile, res?: AnalysisFileResult): number {
  // 0. NF3 Cleaning Run: RPSC On Set이 처음 On이 되는 시점을 0초로 (열이 없으면 NF3 On)
  if (res?.isCleaning) {
    const kOn = rawKey(file, 'RPSC On Set', 'RPSC On');
    const rpscOn = kOn ? file.rows.find(r => isOnText(r.allValues?.[kOn])) : undefined;
    if (rpscOn) return rpscOn.elapsedSec;
    const nf3On = file.rows.find(r => (r.oxyNF3Set ?? 0) > 0);
    if (nf3On) return nf3On.elapsedSec;
  }
  // 1. 해당 res가 가리키는 스텝이 실제로 실질적인 RF 방전(>= 50W)을 포함하는 유효 스텝인 경우 우선 채택
  const depoStep = res?.depoStep ?? file.manualDepoStep;
  const depoRows = depoStep !== undefined && depoStep !== null ? file.rows.filter(r => r.step === depoStep) : [];
  const depoHasRf = depoRows.some(r => r.rfForwardPowerAct >= 50);

  if (depoHasRf && res?.rfOnElapsedSec !== undefined && res?.rfOnElapsedSec !== null && res.rfOnElapsedSec > 0) {
    return res.rfOnElapsedSec;
  }

  // 2. depoRows 내에서 RF가 10W 이상으로 켜진 첫 시점
  const firstOnInDepo = depoRows.find(r => r.rfForwardPowerAct >= 10);
  if (firstOnInDepo) return firstOnInDepo.elapsedSec;

  // 3. 만약 감지/지정된 스텝에 RF가 없거나(예: PUMP/대기 스텝 등),
  // 파일 전체에서 실질적인 주 RF 플라즈마 방전(가장 방전 에너지가 큰 스텝)의 시작 시점을 기준점으로 사용!
  const rfSteps = Array.from(new Set(file.rows.filter(r => r.rfForwardPowerAct >= 50).map(r => r.step)));
  if (rfSteps.length > 0) {
    let bestStep = rfSteps[0];
    let maxRfSum = 0;
    rfSteps.forEach(s => {
      const sRows = file.rows.filter(r => r.step === s);
      const sSum = sRows.reduce((acc, r) => acc + (r.rfForwardPowerAct || 0), 0);
      if (sSum > maxRfSum) {
        maxRfSum = sSum;
        bestStep = s;
      }
    });
    const bestRows = file.rows.filter(r => r.step === bestStep);
    const bestFirstOn = bestRows.find(r => r.rfForwardPowerAct >= 10) || bestRows[0];
    if (bestFirstOn) return bestFirstOn.elapsedSec;
  }

  // 4. 전역 첫 RF On 시점
  const globalFirstOn = file.rows.find(r => r.rfForwardPowerAct >= 10);
  if (globalFirstOn) return globalFirstOn.elapsedSec;

  if (depoRows.length > 0) return depoRows[0].elapsedSec;
  if (file.rows.length > 0) return file.rows[0].elapsedSec;
  return 0;
}

// Recipe 선택 상태: 탭을 옮겨 TrendTab이 다시 그려져도 유지되도록 모듈 변수에 보관
let persistedRecipeSelection: string[] = [];

export const TrendTab: React.FC<TrendTabProps> = ({ files, results, managerHost = null }) => {
  // 설정은 보관소(useStoredState)에 저장 → 다른 탭에 다녀와도 유지
  const [isManagerCollapsed, setIsManagerCollapsed] = useStoredState<boolean>('trend.managerCollapsed', false);
  const [timeAlignment, setTimeAlignment] = useStoredState<'elapsed' | 'rfOn'>('trend.timeAlignment', 'rfOn');
  // 그래프 배치: 한 행에 1·2·3개 (보는 사람 브라우저에 기억, 처음·저장이 안 되는 환경이면 기본 1열)
  //  - 기본값을 1열로 바꾸면서 저장 이름을 새로 함 (예전에 저장된 2열이 남아 있지 않게)
  const CHART_COLS_KEY = 'pecvd.trend.chartCols.v2';
  const [chartCols, setChartColsState] = useState<1 | 2 | 3>(() => {
    try {
      const v = Number(window.localStorage.getItem(CHART_COLS_KEY));
      return v === 2 || v === 3 ? v : 1;
    } catch {
      return 1;
    }
  });
  const setChartCols = (v: 1 | 2 | 3) => {
    setChartColsState(v);
    try {
      window.localStorage.setItem(CHART_COLS_KEY, String(v));
    } catch {
      /* 저장 불가 환경은 무시 */
    }
  };
  // Parameter 선택: 처음에는 기본 4종 (RF Forward Power · RF Reflect Power · T/V Pressure · SiH4)
  const [selectedMetricsStored, setSelectedMetricsStored] = useStoredState<string[]>('trend.selectedMetrics', DEFAULT_METRIC_IDS);
  // 선택한 Recipe id 목록 (처음에는 아무것도 선택 안 함). 비어 있으면 전체 표시, 있으면 선택한 Recipe만 그래프에 표시
  const [selectedRecipeIds, setSelectedRecipeIdsState] = useState<string[]>(() => persistedRecipeSelection);
  const setSelectedRecipeIds = (next: string[] | ((prev: string[]) => string[])) => {
    setSelectedRecipeIdsState(prev => {
      const v = typeof next === 'function' ? next(prev) : next;
      persistedRecipeSelection = v;
      return v;
    });
  };
  // 파일이 바뀌면 없어진 Recipe만 선택에서 뺌 (선택은 유지)
  useEffect(() => {
    setSelectedRecipeIds(prev => {
      const ids = new Set(files.map(f => f.id));
      const kept = prev.filter(id => ids.has(id));
      return kept.length === prev.length ? prev : kept;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files]);
  const visibleFileIds = useMemo(() => {
    const sel = new Set(selectedRecipeIds);
    const out: Record<string, boolean> = {};
    files.forEach(f => {
      out[f.id] = sel.size === 0 || sel.has(f.id);
    });
    return out;
  }, [files, selectedRecipeIds]);
  const setRecipeSelected = (id: string, on: boolean) =>
    setSelectedRecipeIds(prev => (on ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter(x => x !== id)));
  const toggleRecipeSelect = (id: string) =>
    setSelectedRecipeIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  const clearRecipeSelection = () => setSelectedRecipeIds([]);
  const [resetAllKey, setResetAllKey] = useStoredState<number>('trend.resetAllKey', 0);
  // 구간 통계: 한 그래프에서 고른 시간 구간을 모든 그래프에 함께 적용 [시작, 끝] (그래프 x축 기준 초)
  const [statRange, setStatRange] = useStoredState<[number, number] | null>('trend.statRange', null);
  // 구간 선택 모드 (모든 그래프 공통): 켜면 드래그 = 구간 선택, 꺼져 있어도 Shift+드래그
  const [rangeSelectMode, setRangeSelectMode] = useStoredState<boolean>('trend.rangeSelectMode', false);
  // 겹쳐 보기: 그래프(파라미터)별 두 번째 파라미터 { 그래프 id: 겹칠 id }
  // 통합 그래프 (Run 1개의 여러 Parameter를 한 그래프에, 좌·우 2축)
  const [multiOn, setMultiOn] = useStoredState<boolean>('trend.multiOn', true);
  const [multiRunId, setMultiRunId] = useStoredState<string>('trend.multiRunId', '');
  // Depo Run · CLN Run 설정을 따로 보관 (Run을 바꾸면 그 종류의 설정으로)
  const [multiMetricsDepo, setMultiMetricsDepo] = useStoredState<string[]>('trend.multiMetrics.v2', MULTI_DEFAULT_IDS);
  const [multiMetricsCln, setMultiMetricsCln] = useStoredState<string[]>('trend.multiMetricsCln', MULTI_CLN_DEFAULT_IDS);
  /** 사용자가 직접 바꾼 축 (없으면 좌측) */
  const [multiSideDepo, setMultiSideDepo] = useStoredState<Record<string, 'L' | 'R'>>('trend.multiSideManual.v2', {});
  const [multiSideCln, setMultiSideCln] = useStoredState<Record<string, 'L' | 'R'>>('trend.multiSideManualCln', MULTI_CLN_DEFAULT_SIDE);
  /** 뺀 Gas (Recipe 사용 Gas는 처음에 모두 표시, 빼면 여기에 저장) */
  const [multiGasHiddenDepo, setMultiGasHiddenDepo] = useStoredState<string[]>('trend.multiGasHidden.v2', []);
  const [multiGasHiddenCln, setMultiGasHiddenCln] = useStoredState<string[]>('trend.multiGasHiddenCln', []);
  const [showStepTimeline, setShowStepTimeline] = useStoredState<boolean>('trend.showStepTimeline', true);
  // 그래프 오른쪽 커서 값 표: 보기 방식(개별/묶어 보기)과 정렬은 모든 그래프 카드에 함께 적용
  const [valueSort, setValueSort] = useStoredState<ValueSort>('trend.valueSort', 'no');
  const [stepRefFileId, setStepRefFileId] = useStoredState<string>('trend.stepRefFileId', files[0]?.id || '');
  // A Run 상세 분석 그래프의 구간 (매니저 '구간 통계'에도 표시)
  const [multiRange, setMultiRange] = useStoredState<[number, number] | null>('trend.multiRange', null);
  // Recipe 선택에서 처음 고른 Recipe가 바뀌면 타임라인 기준을 그 Recipe로 (이후 타임라인 표시에서 직접 바꾸면 그대로 따름)
  const firstSelectedRecipe = selectedRecipeIds[0] ?? null;
  useEffect(() => {
    if (!changedSince('trend.refFromRecipe', firstSelectedRecipe)) return;
    if (firstSelectedRecipe && files.some(f => f.id === firstSelectedRecipe)) setStepRefFileId(firstSelectedRecipe);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstSelectedRecipe]);

  // Visible files list
  const visibleFiles = useMemo(() => {
    return files.filter(f => visibleFileIds[f.id] !== false);
  }, [files, visibleFileIds]);
  // NF3 Cleaning Run 여부 (파일의 첫 분석 결과 기준)
  // CLN Recipe 구분: NF3 Gas 사용 (어느 행이든 Oxy.NF3 Set > 0)
  const nf3Files = useMemo(() => new Set(files.filter(f => f.rows.some(r => (r.oxyNF3Set ?? 0) > 0)).map(f => f.id)), [files]);
  const isClnFile = (id: string | undefined) => !!id && nf3Files.has(id);
  // Parameter 기본 4종: 보이는 Run이 모두 CLN이면 CLN 기본 (RPSC Forward · RPSC Reflect · T/V Pressure · T/V Position)
  const allClnVisible = visibleFiles.length > 0 && visibleFiles.every(f => isClnFile(f.id));
  const selectedMetrics = allClnVisible && sameSet(selectedMetricsStored, DEFAULT_METRIC_IDS) ? CLN_METRIC_IDS : selectedMetricsStored;
  const setSelectedMetrics = (next: string[] | ((prev: string[]) => string[])) =>
    setSelectedMetricsStored(typeof next === 'function' ? next(selectedMetrics) : next);

  // Step 기준 Run은 Recipe 선택과 상관없이 유지 (없는 파일일 때만 첫 파일로)
  useEffect(() => {
    if (files.length > 0 && (!stepRefFileId || !files.some(f => f.id === stepRefFileId))) {
      setStepRefFileId(files[0].id);
    }
  }, [files, stepRefFileId]);

  // Global X axis sync when user requests "Apply X axis to all graphs"
  const [globalXFormat, setGlobalXFormat] = useStoredState<{
    xMin: number | null;
    xMax: number | null;
    xStep: number | null;
    xMinorStep?: number | null;
    showVGrid?: boolean;
    showVMinorGrid?: boolean;
    showTickMarks?: boolean;
    key: number;
  } | null>('trend.globalXFormat', null);

  // When alignment mode changes, clear global manual X bounds to let auto bounds recompute
  useEffect(() => {
    // 실제로 바뀌었을 때만 (탭에 다시 들어왔을 때는 그대로 유지)
    if (!changedSince('trend.timeAlignment', timeAlignment)) return;
    setGlobalXFormat(null);
    setStatRange(null); // 시간 기준이 바뀌면 구간의 의미가 달라지므로 해제
  }, [timeAlignment]);

  // Reset card zoom & custom axis bounds when visible files change so charts automatically fit the newly visible recipe!
  useEffect(() => {
    // 보이는 Recipe가 실제로 바뀌었을 때만 (탭에 다시 들어왔을 때는 확대·축 서식 유지)
    if (!changedSince('trend.visibleFileIds', visibleFileIds)) return;
    setGlobalXFormat(null);
    setResetAllKey(k => k + 1);
  }, [visibleFileIds]);


  // Step reference file:
  // 1. If currently selected stepRefFileId is visible, use it.
  // 2. Otherwise use the first visible file.
  // 3. Fallback to stepRefFileId or first file.
  const refFile = useMemo(() => files.find(f => f.id === stepRefFileId) || files[0], [files, stepRefFileId]);

  // Aligned Step timing segments relative to current timeAlignment
  const alignedSteps: AlignedStepSegment[] = useMemo(() => {
    if (!refFile) return [];
    const refRes = results.find(r => r.fileId === refFile.id);
    const tOnOffset = timeAlignment === 'rfOn' ? getRfOnOffsetSec(refFile, refRes) : 0;

    let rawSteps = refFile.stepsSummary;
    if (!rawSteps || rawSteps.length === 0) {
      const map = new Map<number, { step: number; stepName: string; start: number; end: number }>();
      refFile.rows.forEach(r => {
        if (!map.has(r.step)) {
          map.set(r.step, { step: r.step, stepName: r.stepName, start: r.elapsedSec, end: r.elapsedSec });
        } else {
          const cur = map.get(r.step)!;
          cur.end = Math.max(cur.end, r.elapsedSec);
        }
      });
      rawSteps = Array.from(map.values()).map(s => ({
        step: s.step,
        stepName: s.stepName,
        rowCount: 0,
        durationSec: Math.round((s.end - s.start) * 10) / 10,
        startElapsedSec: s.start,
        endElapsedSec: s.end,
      }));
    }

    return rawSteps.map(s => ({
      step: s.step,
      stepName: s.stepName,
      durationSec: s.durationSec,
      rawStartSec: s.startElapsedSec,
      rawEndSec: s.endElapsedSec,
      alignedStart: Math.round((s.startElapsedSec - tOnOffset) * 10) / 10,
      alignedEnd: Math.round((s.endElapsedSec - tOnOffset) * 10) / 10,
    }));
  }, [refFile, results, timeAlignment]);

  // ---------------- 통합 그래프 데이터 ----------------
  const multiFile = useMemo(
    () => files.find(f => f.id === multiRunId) || visibleFiles[0] || files[0],
    [files, multiRunId, visibleFiles],
  );
  // 통합 그래프 기본: CLN Run이면 T/V Pressure · T/V Position · RPSC Forward (+ Recipe Gas)
  const multiIsCln = isClnFile(multiFile?.id);
  const multiMetrics = multiIsCln ? multiMetricsCln : multiMetricsDepo;
  const setMultiMetrics = multiIsCln ? setMultiMetricsCln : setMultiMetricsDepo;
  const multiSideOverride = multiIsCln ? multiSideCln : multiSideDepo;
  const setMultiSideOverride = multiIsCln ? setMultiSideCln : setMultiSideDepo;
  const multiGasHidden = multiIsCln ? multiGasHiddenCln : multiGasHiddenDepo;
  const setMultiGasHidden = multiIsCln ? setMultiGasHiddenCln : setMultiGasHiddenDepo;
  // NF3 Cleaning EPD (CLN Run · NF3가 가장 긴 CLN Step)
  const [epdOn, setEpdOn] = useStoredState<boolean>('trend.epdOn', true);
  const [epdParamsRaw, setEpdParams] = useStoredState<EpdParams>('trend.epdParams', EPD_DEFAULT);
  const epdP = useMemo(() => epdParamsOf(epdParamsRaw), [epdParamsRaw]);
  const epdParams = epdP;
  const epdOverlay = useMemo<EpdOverlay | null>(() => {
    if (!multiIsCln || !epdOn || !multiFile) return null;
    const e = computeEpd(multiFile, epdParams);
    if (!e) return null;
    const res = results.find(r => r.fileId === multiFile.id);
    const off = timeAlignment === 'rfOn' ? getRfOnOffsetSec(multiFile, res) : 0;
    const X = (t: number) => Math.round((e.stepStart + t - off) * 1000) / 1000;
    return {
      stepName: e.stepName,
      smooth: e.smooth.map(([t, v]) => [X(t), v] as [number, number]),
      diff: e.diff.map(([t, v]) => [X(t), v] as [number, number]),
      lead: e.lead.map(([t, v]) => [X(t), v] as [number, number]),
      epdX: e.epd !== null ? X(e.epd) : null,
      oeX: e.oeTarget !== null ? X(e.oeTarget) : null,
      startX: X(0),
      endX: X(e.stepDur),
      baseX: X(e.params.base),
      epd: e.epd,
      oeTarget: e.oeTarget,
      noSignal: e.noSignal,
      params: e.params,
    };
  }, [multiIsCln, epdOn, multiFile, epdParams, results, timeAlignment]);
  // Ⓑ Run 간 비교 EPD: 보이는 CLN Run 전부 (A와 같은 조건)
  const epdRows = useMemo<EpdCompareRow[]>(
    () =>
      files
        .map((f, idx) => ({ f, idx }))
        .filter(({ f }) => visibleFileIds[f.id] !== false && nf3Files.has(f.id))
        .map(({ f, idx }) => {
          const res = results.find(r => r.fileId === f.id);
          return {
            fileId: f.id,
            no: idx + 1,
            name: shortRecipeName(f.meta.recipeName || res?.rcpName || f.fileName),
            color: runColor(f.id, idx, selectedRecipeIds),
            res: computeEpd(f, epdParams),
          };
        }),
    [files, visibleFileIds, nf3Files, results, selectedRecipeIds, epdParams],
  );
  /** T/V Pressure 그래프의 Run별 EPD 세로선 (그래프 x축 값) */
  const epdMarks = useMemo<Record<string, { x: number; epd: number }>>(() => {
    const out: Record<string, { x: number; epd: number }> = {};
    if (!epdOn) return out;
    epdRows.forEach(r => {
      const e = r.res;
      if (!e || e.epd === null) return;
      const f = files.find(x => x.id === r.fileId)!;
      const off = timeAlignment === 'rfOn' ? getRfOnOffsetSec(f, results.find(x => x.fileId === f.id)) : 0;
      out[r.fileId] = { x: e.stepStart + e.epd - off, epd: e.epd };
    });
    return out;
  }, [epdOn, epdRows, files, results, timeAlignment]);
  const multiData = useMemo(() => {
    if (!multiFile) return null;
    const res = results.find(r => r.fileId === multiFile.id);
    const off = timeAlignment === 'rfOn' ? getRfOnOffsetSec(multiFile, res) : 0;
    // Recipe 사용 가스는 처음에 모두 표시(뺀 가스 제외) + 가스 외 항목은 선택한 것
    const recipeGasIds = recipeUsedGasIds(multiFile).filter(id => !multiIsCln || MULTI_CLN_GAS_IDS.includes(id));
    const gasIds = recipeGasIds.filter(id => !multiGasHidden.includes(id));
    const ids = [...gasIds, ...multiMetrics.filter(id => !isGasMetric(id))];
    const raw = ids
      .map(id => STANDARD_METRICS.find(m => m.id === id))
      .filter((m): m is MetricDefinition => !!m)
      .map(m => {
        const pts: [number, number][] = [];
        multiFile.rows.forEach(r => {
          const v = m.getter(r);
          if (typeof v === 'number' && Number.isFinite(v)) pts.push([Math.round((r.elapsedSec - off) * 1000) / 1000, v]);
        });
        return { m, pts };
      });
    // 좌·우 축: 모두 좌측이 기본, 직접 '우'로 바꾼 항목만 우측 (자동 배치 없음 — 축 범위만 계산)
    const layout = autoAxisLayout(
      raw.map(x => ({ id: x.m.id, unit: x.m.unit, points: x.pts })),
      Object.fromEntries(raw.map(x => [x.m.id, multiSideOverride[x.m.id] ?? 'L'])),
    );
    // 값이 변하지 않는 항목(예: 모두 0)은 있는 축에 붙임
    const fallbackSide: 'L' | 'R' = layout.axes.L ? 'L' : 'R';
    const series: MultiSeries[] = raw.map(x => {
      let side = layout.sides[x.m.id] ?? 'L';
      if (!layout.axes[side]) side = fallbackSide;
      return {
        id: x.m.id,
        name: x.m.name.replace(/\(Act\)$/, ''),
        unit: x.m.unit,
        color: MULTI_COLORS[x.m.id] || '#334155',
        side,
        points: x.pts,
      };
    });
    const steps: MultiStep[] = (multiFile.stepsSummary || []).map(st => ({
      step: st.step,
      stepName: st.stepName,
      start: Math.round((st.startElapsedSec - off) * 10) / 10,
      end: Math.round((st.endElapsedSec - off) * 10) / 10,
    }));
    const idx = files.findIndex(f => f.id === multiFile.id);
    const rcp = res?.rcpName || multiFile.meta.recipeName || multiFile.fileName;
    return { series, steps, axes: layout.axes, gasIds, hiddenGasIds: recipeGasIds.filter(id => multiGasHidden.includes(id)), label: `#${idx + 1} ${rcp}` };
  }, [multiFile, multiIsCln, multiMetrics, multiSideOverride, multiGasHidden, results, timeAlignment, files]);
  // 가스 외 선택 항목 (예전에 저장된 가스 id는 무시 — 가스는 Recipe 기준 자동)
  const multiExtra = multiMetrics.filter(id => !isGasMetric(id));
  const toggleMultiMetric = (id: string) => {
    // Gas: 빼기 / 다시 넣기
    if (isGasMetric(id)) {
      setMultiGasHidden(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
      return;
    }
    setMultiMetrics(prev => {
      const extra = prev.filter(x => !isGasMetric(x));
      return extra.includes(id) ? extra.filter(x => x !== id) : extra.length >= MULTI_MAX ? extra : [...extra, id];
    });
  };
  const setMultiSide = (id: string, side: 'L' | 'R') => setMultiSideOverride(prev => ({ ...prev, [id]: side }));

  const { minGlobalX, maxGlobalX } = useMemo(() => {
    let minX = Infinity;
    let maxX = -Infinity;

    files.forEach((f, idx) => {
      if (visibleFileIds[f.id] === false) return;
      const res = results.find(r => r.fileId === f.id) || results[idx];
      const offset = timeAlignment === 'rfOn' ? getRfOnOffsetSec(f, res) : 0;

      if (f.rows.length > 0) {
        const first = f.rows[0].elapsedSec - offset;
        const last = f.rows[f.rows.length - 1].elapsedSec - offset;
        minX = Math.min(minX, first);
        maxX = Math.max(maxX, last);
      }
    });

    if (minX === Infinity) {
      minX = 0;
      maxX = 100;
    }

    return { minGlobalX: Math.floor(minX), maxGlobalX: Math.ceil(maxX) };
  }, [files, results, timeAlignment, visibleFileIds]);

  const toggleMetric = (id: string) => {
    setSelectedMetrics(prev =>
      prev.includes(id) ? prev.filter(m => m !== id) : [...prev, id]
    );
  };


  const handleApplyGlobalXFormat = (fmt: {
    xMin: number | null;
    xMax: number | null;
    xStep: number | null;
    xMinorStep?: number | null;
    showVGrid?: boolean;
    showVMinorGrid?: boolean;
    showTickMarks?: boolean;
  }) => {
    setGlobalXFormat({
      ...fmt,
      key: Date.now(),
    });
  };

  if (files.length === 0) {
    return (
      <div className="p-16 text-center text-[#64748B] bg-white border border-[#CBD5E1] rounded-2xl shadow-xs">
        등록된 공정 데이터가 없습니다. 상단에서 로그 파일을 추가하세요.
      </div>
    );
  }

  return (
    <div className="flex flex-col lg:flex-row gap-3 items-start w-full">
      {/* 1. 그래프 분석 매니저: 화면 왼쪽 끝 전체 높이 패널 (공정 분석 매니저와 같은 틀) */}
      <ManagerPortal
        host={managerHost}
        collapsed={isManagerCollapsed}
        dataAttr="data-graph-manager"
        header={
          <ManagerHeader
            icon={<SlidersHorizontal className="w-3.5 h-3.5" />}
            title="그래프 분석 매니저"
            collapsed={isManagerCollapsed}
            onToggleCollapse={() => setIsManagerCollapsed(v => !v)}
          />
        }
      >
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-2.5 space-y-3 scrollbar-thin">
        {/* ── ⚙ 공통 설정: 두 종류 그래프에 모두 적용 ── */}
        <ManagerGroup tone="common" title="공통 설정" sub="A · B 그래프 모두 적용" right={
            <button
            onClick={() => {
              setGlobalXFormat(null);
              setResetAllKey(k => k + 1);
            }}
            className="flex items-center gap-1 px-1.5 py-0.5 text-[#0F172A] hover:bg-slate-200 bg-white border border-slate-300 rounded-lg transition-all cursor-pointer text-[10px] font-semibold"
            title="모든 그래프 줌/이동 전체 초기화"
          >
            <RefreshCw className="w-3 h-3 text-[#475569]" />
            <span>전체 초기화</span>
          </button>
          }>
        {/* Section 2: 시간축 기준 설정 */}
        <div className="space-y-1 pt-1 border-t border-slate-300">
          <span className="text-[10.5px] font-bold text-[#334155] block">시간축 기준 설정</span>
          <div className="grid grid-cols-1 gap-1 bg-[#E0E6EE] p-0.5 rounded-xl border border-slate-300">
            <button
              type="button"
              onClick={() => setTimeAlignment('elapsed')}
              className={`px-2 py-1 text-[10.5px] font-semibold rounded-lg text-left transition-all cursor-pointer ${
                timeAlignment === 'elapsed'
                  ? 'bg-white text-[#2563EB] font-bold shadow-2xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              경과 시간 (0.0s = 파일 시작)
            </button>
            <button
              type="button"
              onClick={() => setTimeAlignment('rfOn')}
              title="[Depo] RF Power On = 0.0sec 기준 · [CLN] RPSC On = 0.0sec 기준"
              className={`px-2 py-1 text-[10.5px] font-semibold rounded-lg text-left transition-all cursor-pointer ${
                timeAlignment === 'rfOn'
                  ? 'bg-white text-[#2563EB] font-bold shadow-2xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <span className="block">RF or RPSC On 정렬</span>
              <span className="block mt-0.5 text-[10px] font-semibold leading-snug">(0.0s = Depo. or CLN)</span>
            </button>
          </div>
        </div>

        {/* Section 5: 구간 통계 (구간 선택 모드 · 현재 구간) */}
        <div className="space-y-1 pt-1 border-t border-slate-300">
          <div className="flex items-center justify-between text-[10.5px]">
            <label htmlFor="range-select-toggle" className="font-bold text-[#334155] cursor-pointer select-none">
              구간 통계
            </label>
            <label className="flex items-center gap-1 cursor-pointer select-none" title="켜면 그래프를 드래그해 구간을 고릅니다 (꺼져 있어도 Shift+드래그)">
              <span className={`text-[10px] font-semibold ${rangeSelectMode ? 'text-[#B45309]' : 'text-[#64748B]'}`}>구간 선택</span>
              <span className="relative inline-flex">
                <input
                  id="range-select-toggle"
                  type="checkbox"
                  role="switch"
                  checked={rangeSelectMode}
                  onChange={e => setRangeSelectMode(e.target.checked)}
                  className="peer sr-only"
                />
                <span className="w-7 h-4 rounded-full bg-slate-300 peer-checked:bg-[#F59E0B] transition-colors" />
                <span className="absolute top-0.5 left-0.5 w-3 h-3 rounded-full bg-white shadow-2xs transition-transform peer-checked:translate-x-3" />
              </span>
            </label>
          </div>
          {/* A · B 구간 (각각 따로 고름) */}
          {([
            ['a', multiRange, () => setMultiRange(null), 'A Run 상세 분석 구간 해제'],
            ['b', statRange, () => setStatRange(null), 'B Run 간 비교 구간 해제 (모든 그래프)'],
          ] as const).map(([tone, r, clear, tip]) =>
            r ? (
              <div key={tone} className="flex items-center justify-between gap-1 px-2 py-1 rounded-lg border border-[#FCD34D] bg-[#FFFBEB] text-[10.5px]" data-range-summary={tone}>
                <span className="min-w-0 flex items-center gap-1">
                  <ToneMark tone={tone} size={14} />
                  <span className="font-bold text-[#0F172A] tabular-nums">
                    {r[0].toFixed(1)} ~ {r[1].toFixed(1)} s
                  </span>
                  <span className="text-[#B45309] tabular-nums">({(r[1] - r[0]).toFixed(1)} s)</span>
                </span>
                <button
                  type="button"
                  onClick={clear}
                  className="shrink-0 flex items-center gap-0.5 px-1 py-[1px] rounded border border-slate-300 bg-white text-[10px] font-semibold text-[#475569] hover:text-[#DC2626] hover:border-[#FCA5A5] cursor-pointer"
                  title={tip}
                >
                  <X className="w-3 h-3" />
                  해제
                </button>
              </div>
            ) : null,
          )}
        </div>

        </ManagerGroup>

        {/* ── Ⓐ Run 상세 분석: 한 Run의 여러 Parameter (통합 그래프) ── */}
        <ManagerGroup tone="a" title="Run 상세 분석" sub="한 Run의 여러 Parameter">
        {/* Section 1: 통합 그래프 (Run 1개의 여러 Parameter를 한 그래프에, 좌·우 2축) */}
        <div className="space-y-1.5 rounded-xl border border-[#D6CCF7] bg-[#E8E2F9] p-2" data-multi-manager>
          <div className="flex items-center justify-between text-[10.5px]">
            <span className="flex items-center gap-1.5 font-bold text-[#5B21B6]">
              <span className="w-1 h-3.5 rounded-full bg-[#7C3AED]" />
              통합 그래프 설정
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={multiOn}
              aria-label="통합 그래프 켜기"
              onClick={() => setMultiOn(v => !v)}
              className={`relative w-[30px] h-[16px] rounded-full transition-colors cursor-pointer ${multiOn ? 'bg-[#7C3AED]' : 'bg-slate-300'}`}
              title={multiOn ? '통합 그래프 끄기' : '통합 그래프 켜기'}
            >
              <span className={`absolute top-[2px] w-[12px] h-[12px] rounded-full bg-white shadow transition-all ${multiOn ? 'left-[16px]' : 'left-[2px]'}`} />
            </button>
          </div>
          {multiOn && (
            <>
              <select
                aria-label="통합 그래프 Run"
                value={multiFile?.id ?? ''}
                onChange={e => setMultiRunId(e.target.value)}
                className="w-full h-[24px] px-1 bg-white border border-slate-300 rounded-md text-[10.5px] font-semibold text-[#0F172A] cursor-pointer focus:outline-none focus:border-[#7C3AED]"
                title="통합 그래프로 볼 Run (한 번에 1개)"
              >
                {files.map((f, i) => (
                  <option key={f.id} value={f.id}>
                    #{i + 1} {results.find(r => r.fileId === f.id)?.rcpName || f.meta.recipeName || f.fileName}
                  </option>
                ))}
              </select>
              <div className="space-y-0.5" data-multi-list>
                {[...(multiData?.gasIds ?? []), ...multiExtra].map(id => {
                  const m = STANDARD_METRICS.find(x => x.id === id);
                  if (!m) return null;
                  const side = multiData?.series.find(x => x.id === id)?.side ?? 'L';
                  const manual = multiSideOverride[id] !== undefined;
                  return (
                    <div key={id} data-multi-item={id} className="flex items-center gap-1 h-[22px] px-1 bg-white border border-slate-300 rounded-md">
                      <span className="w-2.5 h-[3px] rounded shrink-0" style={{ backgroundColor: MULTI_COLORS[id] || '#334155' }} />
                      <span className="flex-1 min-w-0 truncate text-[10px] font-semibold text-[#0F172A]" title={`${m.name} [${m.unit}]`}>
                        {m.name.replace(/\(Act\)$/, '')}
                      </span>
                      <span className="flex shrink-0 rounded border border-slate-300 overflow-hidden" role="radiogroup" aria-label={`${m.name} 축`}>
                        {(['L', 'R'] as const).map(sd => (
                          <button
                            key={sd}
                            type="button"
                            role="radio"
                            aria-checked={side === sd}
                            onClick={() => setMultiSide(id, sd)}
                            className={`w-[18px] h-[16px] text-[9.5px] font-bold cursor-pointer ${
                              side === sd ? (sd === 'L' ? 'bg-[#475569] text-white' : 'bg-[#7C3AED] text-white') : 'bg-white text-[#94A3B8] hover:text-[#334155]'
                            }`}
                            title={`${sd === 'L' ? '왼쪽' : '오른쪽'} 축${!manual && side === sd ? ' (기본)' : ''}`}
                          >
                            {sd === 'L' ? '좌' : '우'}
                          </button>
                        ))}
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleMultiMetric(id)}
                        className="shrink-0 p-0.5 text-[#94A3B8] hover:text-[#DC2626] cursor-pointer"
                        title="빼기"
                        aria-label={`${m.name} 빼기`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
              {(multiExtra.length < MULTI_MAX || (multiData?.hiddenGasIds.length ?? 0) > 0) && (
                <select
                  aria-label="통합 그래프 Parameter 추가"
                  value=""
                  onChange={e => e.target.value && toggleMultiMetric(e.target.value)}
                  className="w-full h-[22px] px-1 bg-white border border-dashed border-slate-400 rounded-md text-[10px] font-semibold text-[#7C3AED] cursor-pointer focus:outline-none"
                >
                  <option value="">+ Parameter 추가 ({multiExtra.length}/{MULTI_MAX})</option>
                  {(multiData?.hiddenGasIds.length ?? 0) > 0 && (
                    <optgroup label="뺀 Gas 다시 넣기">
                      {multiData!.hiddenGasIds.map(id => {
                        const m = STANDARD_METRICS.find(x => x.id === id);
                        return m ? (
                          <option key={id} value={id}>
                            {m.name} [{m.unit}]
                          </option>
                        ) : null;
                      })}
                    </optgroup>
                  )}
                  {multiExtra.length < MULTI_MAX && (
                    <optgroup label="Parameter">
                      {STANDARD_METRICS.filter(m => !isGasMetric(m.id) && !multiExtra.includes(m.id)).map(m => (
                        <option key={m.id} value={m.id}>
                          {m.name} [{m.unit}]
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              )}
              {Object.keys(multiSideOverride).length > 0 && (
                <button
                  type="button"
                  onClick={() => setMultiSideOverride({})}
                  className="text-[10px] font-semibold text-[#64748B] hover:text-[#7C3AED] cursor-pointer"
                >
                  모두 좌측으로 되돌리기
                </button>
              )}
            </>
          )}
        </div>
        {/* NF3 Cleaning EPD (CLN Run만) */}
        {multiOn && multiIsCln && (
          <div data-epd-manager className="mt-2 rounded-xl border border-[#9EE3BD] bg-[#D8E9DE] overflow-hidden">
            <div className={`flex items-center justify-between px-2 py-1.5 bg-[#D3EBDC] ${epdOn ? 'border-b border-[#9EE3BD]' : ''}`}>
              <label htmlFor="epd-toggle" className="flex items-center gap-1.5 text-[10.5px] font-bold text-[#047857] cursor-pointer select-none" title="A4 EPD 분석 엑셀 '방법1(미분)'과 같은 계산 · NF3가 가장 긴 CLN Step">
                <span className="w-1 h-3.5 rounded-full bg-[#059669]" />
                P-EPD 산출 설정
              </label>
              <button
                id="epd-toggle"
                type="button"
                role="switch"
                aria-checked={epdOn}
                onClick={() => setEpdOn(v => !v)}
                className={`relative w-8 h-4 rounded-full transition-colors cursor-pointer ${epdOn ? 'bg-[#059669]' : 'bg-slate-300'}`}
              >
                <span className={`absolute top-0.5 w-3 h-3 rounded-full bg-white shadow transition-all ${epdOn ? 'left-[18px]' : 'left-0.5'}`} />
              </button>
            </div>
            {epdOn && (
              <div className="p-2 space-y-1.5">
                <div data-epd-params className="grid grid-cols-6 gap-1.5">
                  {([
                    ['base', 'Base EPD Time', 's', 'EPD를 찾기 시작하는 시간 (CLN Step 시작 기준)', 'col-span-3'],
                    ['smooth', 'Graph Smooth', 's', 'Pressure 평균 구간', 'col-span-3'],
                    ['range', '미분 범위', 's', '1차 미분 범위: 기울기 = (지금 평균 − 이 시간 전 평균) ÷ 이 시간', 'col-span-2'],
                    ['round', 'ROUND', '', '기울기 반올림 소수 자리', 'col-span-2'],
                    ['overEtch', 'Over Etch', '%', 'Over Etch 시 = EPD × (1 + Over Etch ÷ 100) · 0이면 안 씀', 'col-span-2'],
                  ] as const).map(([k, label, unit, tip, span]) => (
                    <label key={k} className={`${span} block min-w-0 px-0.5 pt-1 pb-0.5 rounded-lg border border-[#B5E6C8] bg-[#DFE7E1]`} title={tip}>
                      <span className="block px-0.5 text-[9.5px] font-semibold text-[#475569] whitespace-nowrap">{label}</span>
                      {/* 값과 단위를 나란히 (겹치지 않게): 단위는 입력칸 밖 오른쪽에 따로 */}
                      <span className="mt-0.5 flex items-center h-[22px] border border-slate-300 rounded-md bg-white overflow-hidden focus-within:border-[#059669] focus-within:ring-1 focus-within:ring-[#059669]">
                        <EpdNumInput value={epdP[k]} unitPad={!!unit} onCommit={v => setEpdParams(prev => ({ ...epdParamsOf(prev), [k]: k === 'round' ? Math.round(v) : v }))} />
                        {unit && <span className="pointer-events-none shrink-0 pr-1 text-[9px] font-semibold text-[#94A3B8]">{unit}</span>}
                      </span>
                    </label>
                  ))}
                </div>
                <div className="text-[9.5px] leading-snug text-[#64748B]">EPD = Base 이후 기울기가 처음 0이 되는 시점 · Over Etch 시 = EPD × (1 + %)</div>
                {JSON.stringify(epdP) !== JSON.stringify(EPD_DEFAULT) && (
                  <button type="button" onClick={() => setEpdParams(EPD_DEFAULT)} className="text-[10px] font-semibold text-[#64748B] hover:text-[#047857] cursor-pointer">
                    기본 조건으로 (100·10·30·3·0%)
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        </ManagerGroup>

        {/* ── Ⓑ Run 간 비교: Parameter별 여러 Run (개별 그래프) ── */}
        <ManagerGroup tone="b" title="Run 간 비교" sub="Parameter별 여러 Run">
        {/* Section 2: 그래프 배치 (한 행에 1·2·3개) */}
        <div className="space-y-1 pt-1 border-t border-slate-300">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10.5px] font-bold text-[#334155] whitespace-nowrap">그래프 배치</span>
          </div>
          <div className="grid grid-cols-3 gap-1 bg-[#E0E6EE] p-0.5 rounded-xl border border-slate-300" role="radiogroup" aria-label="그래프 배치">
            {([1, 2, 3] as const).map(n => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={chartCols === n}
                onClick={() => setChartCols(n)}
                title={n === 1 ? '한 행에 그래프 1개 (가장 크게)' : `한 행에 그래프 ${n}개`}
                className={`flex items-center justify-center gap-1 px-1 py-1 text-[10.5px] font-semibold rounded-lg transition-all cursor-pointer ${
                  chartCols === n ? 'bg-white text-[#2563EB] font-bold shadow-2xs' : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                <span className="flex gap-[2px]" aria-hidden="true">
                  {Array.from({ length: n }).map((_, i) => (
                    <span key={i} className={`h-2.5 rounded-[2px] ${chartCols === n ? 'bg-[#2563EB]' : 'bg-[#94A3B8]'}`} style={{ width: n === 1 ? 12 : n === 2 ? 6 : 4 }} />
                  ))}
                </span>
                {n}열
              </button>
            ))}
          </div>
        </div>

        {/* Section 3: 타임라인 표시 */}
        <div className="space-y-1 pt-1 border-t border-slate-300">
          <div className="flex items-center justify-between text-[10.5px]">
            <label htmlFor="step-timeline-toggle" className="font-bold text-[#334155] cursor-pointer select-none">
              타임라인 표시
            </label>
            <span className="flex items-center gap-1.5">
              {showStepTimeline && alignedSteps.length > 0 && (
                <span
                  className="text-[9.5px] font-bold text-[#2563EB] tabular-nums"
                  title="기준 Run의 Step 수"
                >
                  {alignedSteps.length} Step
                </span>
              )}
              <input
                id="step-timeline-toggle"
                type="checkbox"
                checked={showStepTimeline}
                onChange={e => setShowStepTimeline(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-slate-400 text-[#2563EB] focus:ring-0 cursor-pointer"
              />
            </span>
          </div>

          {showStepTimeline && files.length > 1 && (
            <select
              aria-label="Step 기준 Run"
              title="Step 기준 Run: 이 Run의 Step 구간으로 위쪽 Step 띠와 구분선을 그립니다"
              value={refFile?.id || stepRefFileId}
              onChange={e => {
                const nextId = e.target.value;
                setStepRefFileId(nextId);
              }}
              className="w-full bg-white border border-slate-300 text-[#0F172A] text-[10px] rounded-lg px-1.5 py-1 font-medium focus:outline-none focus:border-[#2563EB]"
            >
              {files.map((f, idx) => {
                const isVis = visibleFileIds[f.id] !== false;
                const rcpName = results.find(r => r.fileId === f.id)?.rcpName || f.meta.recipeName || f.fileName;
                return (
                  <option key={f.id} value={f.id}>
                    기준 #{idx + 1} {rcpName} {!isVis ? '(숨김)' : ''}
                  </option>
                );
              })}
            </select>
          )}
        </div>

        {/* Section 4: Recipe 선택 */}
        <div className="space-y-1 pt-1 border-t border-slate-300">
          <div className="flex items-center justify-between text-[10.5px]">
            <span className="font-bold text-[#334155]">
              Recipe 선택 ({selectedRecipeIds.length > 0 ? `선택 ${selectedRecipeIds.length}` : '전체'}/{files.length})
            </span>
            {selectedRecipeIds.length > 0 && (
              <button
                type="button"
                onClick={clearRecipeSelection}
                className="text-[9.5px] text-[#2563EB] font-semibold hover:underline cursor-pointer"
                title="선택을 모두 해제하고 전체 Recipe를 표시합니다"
              >
                전체 보기
              </button>
            )}
          </div>

          <div className="space-y-1 max-h-[170px] overflow-y-auto scrollbar-thin pr-0.5">
            {files.map((file, idx) => {
              const color = runColor(file.id, idx, selectedRecipeIds);
              const isSelected = selectedRecipeIds.includes(file.id);
              const isVisible = visibleFileIds[file.id] !== false;
              const rcpName =
                results.find(r => r.fileId === file.id)?.rcpName ||
                file.meta.recipeName ||
                file.fileName;
              const isStepRef = refFile?.id === file.id;

              return (
                <button
                  type="button"
                  key={file.id}
                  onClick={() => toggleRecipeSelect(file.id)}
                  aria-pressed={isSelected}
                  className={`w-full flex items-center justify-between gap-1 px-2 py-1 text-[10.5px] rounded-lg border transition-all cursor-pointer text-left ${
                    isSelected
                      ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1E40AF] shadow-2xs font-bold'
                      : isVisible
                      ? 'bg-white border-slate-300 text-[#334155] font-semibold hover:border-[#2563EB]'
                      : 'bg-slate-200/60 border-slate-300 text-[#94A3B8] hover:border-[#2563EB]'
                  }`}
                  title={`${rcpName} (클릭: 선택/해제)`}
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: isVisible ? color : '#94A3B8' }}
                    />
                    <span className="truncate">
                      #{idx + 1} {rcpName}
                    </span>
                    {isStepRef && (
                      <span className="text-[8px] bg-blue-100 text-blue-700 font-bold px-1 py-0.2 rounded shrink-0">
                        기준
                      </span>
                    )}
                  </span>
                  {isSelected && <Check className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>

        {/* Section 7: Parameter 선택 */}
        <div className="space-y-1 pt-1 border-t border-slate-300">
          <div className="flex items-center justify-between text-[10.5px]">
            <span className="font-bold text-[#334155]">
              Parameter 선택 ({selectedMetrics.length})
            </span>
            <div className="flex items-center gap-1 text-[9.5px]">
              <button
                type="button"
                onClick={() => setSelectedMetricsStored(DEFAULT_METRIC_IDS)}
                title={allClnVisible ? 'RPSC Forward · RPSC Reflect · T/V Pressure · T/V Position (CLN)' : 'RF Forward Power · RF Reflect Power · T/V Pressure · SiH4'}
                className="text-[#2563EB] hover:underline cursor-pointer font-bold"
              >
                기본 4종
              </button>
              <span className="text-slate-300">|</span>
              <button
                type="button"
                onClick={() => {
                  if (selectedMetrics.length === STANDARD_METRICS.length) {
                    setSelectedMetrics([]);
                  } else {
                    setSelectedMetrics(STANDARD_METRICS.map(m => m.id));
                  }
                }}
                className="text-[#2563EB] hover:underline cursor-pointer"
              >
                {selectedMetrics.length === STANDARD_METRICS.length ? '해제' : '전체'}
              </button>
            </div>
          </div>

          <div className="space-y-1 max-h-[380px] overflow-y-auto scrollbar-thin pr-0.5">
            {STANDARD_METRICS.map(m => {
              const isSelected = selectedMetrics.includes(m.id);
              const catStyle = CATEGORY_STYLES[m.category];
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => toggleMetric(m.id)}
                  className={`w-full flex items-center justify-between px-2 py-1 text-[10px] rounded-lg border transition-all cursor-pointer ${
                    isSelected
                      ? 'border-opacity-100 shadow-2xs font-bold'
                      : 'bg-white border-slate-300 text-[#475569] hover:text-[#0F172A]'
                  }`}
                  style={
                    isSelected
                      ? {
                          backgroundColor: catStyle.badgeBg,
                          borderColor: catStyle.badgeBorder,
                          color: catStyle.lightTextColor,
                        }
                      : undefined
                  }
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: isSelected ? catStyle.dotColor : '#94A3B8' }}
                    />
                    <span className="truncate">{m.name}</span>
                  </div>
                  <span className="text-[9px] font-mono opacity-75 shrink-0 ml-1">
                    [{m.unit}]
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        </ManagerGroup>
      </div>
      </ManagerPortal>

      {/* 2. Right Chart Area (그래프 배치: 한 행에 1·2·3개) */}
      <div className="flex-1 min-w-0 space-y-3.5">
        {/* Ⓐ Run 상세 분석: 통합 그래프 (개별 그래프 위, 화면 폭 전체) */}
        {multiOn && multiData && multiData.series.length > 0 && (
          <SectionBand tone="a" title="Run 상세 분석" detail={multiData.label} desc="한 Run의 Gas · 압력 · Power를 한 그래프에서 시점 비교" />
        )}
        {multiOn && multiData && multiData.series.length > 0 && (
          <MultiParamChart
            epd={epdOverlay}
            runLabel={multiData.label}
            series={multiData.series}
            axes={multiData.axes}
            steps={multiData.steps}
            showSteps
            selectMode={rangeSelectMode}
            range={multiRange}
            onRangeChange={setMultiRange}
            stepColors={STEP_PALETTE}
            timeLabel="Time (sec)"
          />
        )}
        {/* Ⓑ Run 간 비교: Parameter별 개별 그래프 */}
        <SectionBand
          tone="b"
          title="Run 간 비교"
          detail={`Parameter ${selectedMetrics.length}개 · Run ${visibleFiles.length}개`}
          desc="Parameter별로 여러 Run을 겹쳐 차이 · 재현성 비교"
        />
        {epdRows.length > 0 && <EpdCompareCard rows={epdRows} on={epdOn} onToggle={() => setEpdOn(v => !v)} params={epdParams} />}
        {selectedMetrics.length === 0 ? (
          <div className="p-12 text-center text-[#64748B] bg-white border border-[#CBD5E1] rounded-2xl shadow-xs">
            선택된 파라미터가 없습니다. 좌측 제어 설정에서 그래프를 확인할 파라미터를 선택하세요.
          </div>
        ) : (
          <div
            className={`grid gap-3.5 items-start ${
              chartCols === 1 ? 'grid-cols-1' : chartCols === 2 ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'
            }`}
          >
            {selectedMetrics.map(metricId => {
              const metric = STANDARD_METRICS.find(m => m.id === metricId);
              if (!metric) return null;
              return (
                <TrendChartCard
                  key={metric.id}
                  metric={metric}
                  chartHeight={chartCols === 1 ? 420 : 272}
                  panelBelow={chartCols === 3}
                  files={files}
                  results={results}
                  visibleFileIds={visibleFileIds}
                  timeAlignment={timeAlignment}
                  globalXRange={[minGlobalX, maxGlobalX]}
                  resetKey={resetAllKey}
                  globalXFormat={globalXFormat}
                  onApplyGlobalXFormat={handleApplyGlobalXFormat}
                  showStepTimeline={showStepTimeline}
                  alignedSteps={alignedSteps}
                  refFile={refFile}
                  valueSort={valueSort}
                  onChangeValueSort={setValueSort}
                  selectedRecipeIds={selectedRecipeIds}
                  onToggleRecipe={toggleRecipeSelect}
                  onSetRecipeSelected={setRecipeSelected}
                  onClearRecipeSelection={clearRecipeSelection}
                  statRange={statRange}
                  onSetStatRange={setStatRange}
                  selectMode={rangeSelectMode}
                  overlayId=""
                  epdMarks={metric.id === 'tvPressure' ? epdMarks : undefined}
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

interface TrendChartCardProps {
  metric: MetricDefinition;
  /** 그래프 높이(px): 1열 배치일 때 크게 */
  chartHeight?: number;
  /** 3열 배치: 커서 값 표를 그래프 아래로 (그래프 폭 확보) */
  panelBelow?: boolean;
  files: ParsedLogFile[];
  results: AnalysisFileResult[];
  visibleFileIds: Record<string, boolean>;
  timeAlignment: 'elapsed' | 'rfOn';
  globalXRange: [number, number];
  resetKey: number;
  globalXFormat: {
    xMin: number | null;
    xMax: number | null;
    xStep: number | null;
    xMinorStep?: number | null;
    showVGrid?: boolean;
    showVMinorGrid?: boolean;
    showTickMarks?: boolean;
    key: number;
  } | null;
  onApplyGlobalXFormat: (fmt: {
    xMin: number | null;
    xMax: number | null;
    xStep: number | null;
    xMinorStep?: number | null;
    showVGrid?: boolean;
    showVMinorGrid?: boolean;
    showTickMarks?: boolean;
  }) => void;
  showStepTimeline: boolean;
  alignedSteps: AlignedStepSegment[];
  refFile?: ParsedLogFile;
  valueSort: ValueSort;
  onChangeValueSort: (v: ValueSort) => void;
  selectedRecipeIds: string[];
  onToggleRecipe: (id: string) => void;
  onSetRecipeSelected: (id: string, on: boolean) => void;
  onClearRecipeSelection: () => void;
  /** 구간 통계 구간 (모든 그래프 공통) */
  statRange: [number, number] | null;
  onSetStatRange: (r: [number, number] | null) => void;
  /** 구간 선택 모드 (그래프 분석 매니저에서 설정, 모든 그래프 공통) */
  selectMode: boolean;
  /** 겹쳐 보기 항목 id (그래프 분석 매니저에서 설정, ''이면 끔) */
  overlayId: string;
  /** NF3 Cleaning EPD 세로선 (Run별, 그래프 x축 값) */
  epdMarks?: Record<string, { x: number; epd: number }>;
}

type ValueSort = 'no' | 'value';

interface CursorValue {
  /** 값 표에 보여 줄 짧은 이름 (로그 4번째 행 Recipe Name 기준) */
  shortName: string;
  fileId: string;
  fileIdx: number;
  fileNo: number;
  rcpName: string;
  color: string;
  formatted: string;
  numVal: number;
  /** 겹쳐 보기 항목의 값 (겹쳐 보기를 켰을 때만) */
  formatted2?: string;
}

/**
 * 값 표에 보여 줄 Recipe 대표 이름 키워드.
 * 로그 4번째 행 "Recipe Name"에 이 단어가 들어 있으면 그 단어만 표시한다.
 * (긴 단어부터 확인하므로 YILD2_B → YILD2, YILD_B → YILD)
 * 새 키워드가 생기면 이 목록에 추가하면 된다.
 */
export const RECIPE_KEYWORDS = [
  'BBN', 'TBO', 'BGO', 'BLO', 'BLN', 'TLN',
  'YILD', 'YILD2', 'YMTL', 'YCNT',
  'GI_SIN', 'GI_SIO', 'a-Si', '3Layer',
];

/**
 * 우선 키워드: 한 Recipe Name에 여러 키워드가 함께 있으면 이 목록을 먼저 확인한다.
 * 예) A4_a-Si_3layer_sih4 → a-Si (3Layer보다 우선)
 * 나머지 키워드는 긴 단어부터 확인한다 (YILD2_B → YILD2).
 */
export const RECIPE_KEYWORD_PRIORITY = ['a-Si', 'GI_SIN', 'GI_SIO'];

/** 키워드 안의 '-', '.' 같은 문자를 정규식에서 글자 그대로 찾도록 처리 */
const escapeRegExp = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const RECIPE_KEYWORD_RES = [
  ...RECIPE_KEYWORD_PRIORITY,
  ...RECIPE_KEYWORDS.filter(k => !RECIPE_KEYWORD_PRIORITY.includes(k)).sort((x, y) => y.length - x.length),
]
  .map(k => ({ k, re: new RegExp(`(?<![A-Za-z])${escapeRegExp(k)}(?![A-Za-z])`, 'i') }));

/**
 * Recipe 짧은 이름
 * 1) 키워드(BBN, TBO, YILD2 …)가 들어 있으면 그 단어 (영단어 속에 우연히 섞인 경우는 제외: BLOCK ≠ BLO)
 * 2) 없으면 경로를 뗀 Recipe Name 전체
 */
export function shortRecipeName(name: string): string {
  const base = ((name || '').split(/[\\/]/).pop() || name || '').trim();
  for (const { k, re } of RECIPE_KEYWORD_RES) if (re.test(base)) return k;
  return base;
}

// ============================================================================
// 그래프 오른쪽 커서 값 표 (Run별 한 줄)
// ============================================================================
interface CursorValuePanelProps {
  /** 그래프와 같은 높이(px) */
  height?: number;
  /** true = 그래프 아래 전체 폭 배치 (3열) */
  below?: boolean;
  /** 겹쳐 보기 항목 단위 (켰을 때만) */
  unit2?: string;
  files: ParsedLogFile[];
  results: AnalysisFileResult[];
  visibleFileIds: Record<string, boolean>;
  values: CursorValue[] | null; // null = 아직 커서를 올린 적 없음
  timeLabel: string | null; // 예: "61.4 s · Step 2"
  live: boolean; // true = 지금 마우스가 그래프 위에 있음, false = 마지막 위치 값 유지 중
  unit?: string;
  sort: ValueSort;
  onChangeSort: (v: ValueSort) => void;
  highlightFileId: string | null;
  onHighlight: (id: string | null) => void;
  selectedIds: string[];
  onToggle: (id: string) => void;
  onSetSelected: (id: string, on: boolean) => void;
  onClearSelection: () => void;
}

const SegBtn: React.FC<{ active: boolean; onClick: () => void; children: React.ReactNode; title?: string }> = ({
  active,
  onClick,
  children,
  title,
}) => (
  <button
    type="button"
    onClick={onClick}
    title={title}
    aria-pressed={active}
    className={`flex-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold transition-all cursor-pointer whitespace-nowrap ${
      active ? 'bg-white text-[#2563EB] shadow-2xs border border-[#BFDBFE]' : 'text-[#475569] hover:text-[#0F172A] border border-transparent'
    }`}
  >
    {children}
  </button>
);

const CursorValuePanel: React.FC<CursorValuePanelProps> = ({
  height = 272,
  below = false,
  unit2,
  files,
  results,
  visibleFileIds,
  values,
  timeLabel,
  live,
  unit,
  sort,
  onChangeSort,
  highlightFileId,
  onHighlight,
  selectedIds,
  onToggle,
  onSetSelected,
  onClearSelection,
}) => {
  const hasSelection = selectedIds.length > 0;
  // 드래그 선택: 처음 누른 행이 선택 안 됨이면 '선택', 선택됨이면 '해제' 모드로 지나가는 행 모두 적용
  const dragModeRef = useRef<boolean | null>(null);
  useEffect(() => {
    const end = () => {
      dragModeRef.current = null;
    };
    window.addEventListener('mouseup', end);
    return () => window.removeEventListener('mouseup', end);
  }, []);
  // 모든 Recipe를 표시 (선택 안 된 Recipe는 흐리게 → 다시 클릭해 추가 가능) (커서 값이 없을 때도 행 자리를 유지)
  const rows: CursorValue[] = useMemo(() => {
    const byId = new Map((values ?? []).map(v => [v.fileId, v]));
    const list: CursorValue[] = [];
    files.forEach((file, idx) => {
      const res = results.find(r => r.fileId === file.id) || results[idx];
      const hit = visibleFileIds[file.id] === false ? undefined : byId.get(file.id);
      list.push(
        hit ?? {
          shortName: shortRecipeName(file.meta.recipeName || res?.rcpName || file.fileName),
          fileId: file.id,
          fileIdx: idx,
          fileNo: idx + 1,
          rcpName: res?.rcpName || file.meta.recipeName || file.fileName,
          color: runColor(file.id, idx, selectedIds),
          formatted: '–',
          numVal: NaN,
        }
      );
    });
    if (sort === 'value') {
      list.sort((a, b) => {
        const av = Number.isFinite(a.numVal) ? a.numVal : -Infinity;
        const bv = Number.isFinite(b.numVal) ? b.numVal : -Infinity;
        return bv - av || a.fileNo - b.fileNo;
      });
    }
    return list;
  }, [files, results, visibleFileIds, values, sort, selectedIds]);


  return (
    <div className="shrink-0 bg-white border border-slate-400 rounded-lg flex flex-col overflow-hidden" style={below ? { width: '100%', height: 150 } : { width: 160, height }} title={unit ? `단위: ${unit}` : undefined}>
      {/* 머리글: 시점 + 정렬 / 선택 상태 */}
      <div className="px-1 py-1 bg-[#E2E8F0] border-b border-slate-300 space-y-1">
        <div className="flex items-center gap-1">
          <span
            className="flex-1 flex items-center gap-1 min-w-0 px-0.5 text-[10px] font-bold text-[#0F172A]"
            title={live ? '현재 커서 위치' : '마지막 커서 위치의 값을 유지하고 있습니다'}
          >
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${live ? 'bg-[#2563EB]' : 'bg-slate-400'}`} />
            <span className="truncate tabular-nums">{timeLabel ?? '커서 위치 값'}</span>
          </span>
          <button
            type="button"
            onClick={() => onChangeSort(sort === 'no' ? 'value' : 'no')}
            title={sort === 'no' ? '현재: 번호순 (누르면 값 큰 순)' : '현재: 값 큰 순 (누르면 번호순)'}
            aria-label="정렬 바꾸기"
            className="shrink-0 h-[20px] flex items-center gap-0.5 px-1 rounded-md bg-white border border-slate-300 text-[9.5px] font-semibold text-[#334155] hover:border-[#2563EB] hover:text-[#2563EB] cursor-pointer"
          >
            {sort === 'no' ? <ArrowDown01 className="w-3 h-3" /> : <ArrowDownWideNarrow className="w-3 h-3" />}
            {sort === 'no' ? '번호' : '값'}
          </button>
        </div>
        {/* 선택 상태 줄: 선택이 없어도 자리를 유지해 행 위치가 밀리지 않음 (드래그 선택 중 오선택 방지) */}
        <button
          type="button"
          onClick={onClearSelection}
          disabled={!hasSelection}
          className={`w-full flex items-center justify-between px-1.5 py-[1px] rounded-md border text-[9.5px] font-bold ${
            hasSelection
              ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8] hover:bg-[#DBEAFE] cursor-pointer'
              : 'bg-transparent border-transparent text-[#94A3B8] cursor-default'
          }`}
          title={hasSelection ? '선택을 모두 해제하고 전체 Recipe를 표시합니다' : '행을 클릭하거나 누른 채 끌어서 Recipe를 선택합니다'}
        >
          {hasSelection ? (
            <>
              <span>선택 {selectedIds.length}개</span>
              <span className="flex items-center gap-0.5">
                전체 보기 <X className="w-3 h-3" />
              </span>
            </>
          ) : (
            <span>클릭·드래그로 선택</span>
          )}
        </button>
      </div>

      {/* 본문 */}
      <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin" onMouseLeave={() => onHighlight(null)}>
        {(
          <table className="w-full border-collapse table-fixed text-[10.5px]">
            <tbody>
              {rows.map((v, i) => {
                const hi = highlightFileId === v.fileId;
                const sel = selectedIds.includes(v.fileId);
                const dim = hasSelection && !sel;
                return (
                  <tr
                    key={v.fileId}
                    onMouseEnter={() => {
                      onHighlight(dim ? null : v.fileId);
                      if (dragModeRef.current !== null) onSetSelected(v.fileId, dragModeRef.current);
                    }}
                    onMouseDown={e => {
                      if (e.button !== 0) return;
                      e.preventDefault(); // 드래그 중 글자 선택 방지
                      dragModeRef.current = !sel;
                      onSetSelected(v.fileId, !sel);
                    }}
                    aria-selected={sel}
                    className={`cursor-pointer select-none ${dim ? 'opacity-45' : ''} ${
                      sel ? 'bg-[#DBEAFE]' : hi ? 'bg-[#EFF6FF]' : i % 2 ? 'bg-[#F1F5F9]' : 'bg-white'
                    }`}
                    title={`#${v.fileNo} ${v.rcpName} (클릭: ${sel ? '선택 해제' : '선택'} · 누른 채 위아래로 끌면 여러 개)`}
                  >
                    <td className="pl-1 py-[2px] border-b border-slate-200 whitespace-nowrap overflow-hidden">
                      <span className="flex items-center gap-1 min-w-0">
                        {/* 선택해도 Run 색은 그대로: 색 원 안에 흰 체크 + 바깥 테두리로 선택 표시 */}
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0 flex items-center justify-center"
                          style={{
                            // 고른 Run이 있을 때 고르지 않은 Run은 회색 (고른 Run 색과 헷갈리지 않게)
                            backgroundColor: hasSelection && !sel ? '#CBD5E1' : v.color,
                            boxShadow: sel ? `0 0 0 1.5px #FFFFFF, 0 0 0 2.5px ${v.color}` : undefined,
                          }}
                        >
                          {sel && <Check className="w-2 h-2 text-white" strokeWidth={4.5} />}
                        </span>
                        <span className="font-bold text-[#334155] tabular-nums shrink-0">#{v.fileNo}</span>
                        <span className="font-semibold text-[#475569] truncate">{v.shortName}</span>
                      </span>
                    </td>
                    <td className="w-[68px] pr-1 py-[2px] border-b border-slate-200 text-right font-bold text-[#0F172A] tabular-nums whitespace-nowrap">
                      {v.formatted}
                      {unit && Number.isFinite(v.numVal) && (
                        <span className="ml-0.5 text-[9px] font-semibold text-[#64748B]">{unit}</span>
                      )}
                      {v.formatted2 !== undefined && (
                        <div className="text-[9.5px] leading-tight font-semibold text-[#7C3AED]" title="동시 비교 항목 값">
                          {v.formatted2}
                          {unit2 && <span className="ml-0.5 text-[8.5px] text-[#8B5CF6]">{unit2}</span>}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

    </div>
  );
};

// ============================================================================
// 축 서식 팝오버용 작은 입력 부품
// ============================================================================
const AXIS_INPUT =
  'w-full min-w-0 bg-white border border-slate-300 rounded px-1.5 py-[3px] text-[11px] font-semibold tabular-nums text-[#0F172A] focus:outline-none focus:border-[#2563EB]';

/** 한 줄: 왼쪽 항목 이름 + 오른쪽 입력들 */
const AxisRow: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-1.5">
    <span className="text-[10.5px] font-semibold text-[#475569] truncate" title={label}>
      {label}
    </span>
    <div className="flex items-center gap-1 flex-wrap min-w-0 [&>*]:flex-1">{children}</div>
  </div>
);

/** 숫자 칸: 빈칸 = 자동(null). 입력 중인 글자('-', '1.' 등)는 그대로 유지 */
const AxisNum: React.FC<{ value: number | null; placeholder: string; onChange: (v: number | null) => void; accent?: boolean }> = ({
  value,
  placeholder,
  onChange,
  accent,
}) => {
  const [text, setText] = useState<string>(value === null ? '' : String(value));
  useEffect(() => {
    const cur = text.trim() === '' ? null : parseFloat(text);
    if (value !== cur && !(value === null && cur !== null && isNaN(cur))) setText(value === null ? '' : String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input
      type="text"
      inputMode="decimal"
      placeholder={placeholder}
      value={text}
      onChange={e => {
        const t = e.target.value;
        setText(t);
        if (t.trim() === '') return onChange(null);
        const v = parseFloat(t);
        if (!isNaN(v)) onChange(v);
      }}
      className={`${AXIS_INPUT} ${accent ? 'border-[#FDBA74] text-[#C2410C] focus:border-[#EA580C]' : ''}`}
    />
  );
};

const AxisCheck: React.FC<{ checked: boolean; onChange: (c: boolean) => void; children: React.ReactNode }> = ({
  checked,
  onChange,
  children,
}) => (
  <label className="!flex-none flex items-center gap-1 text-[10.5px] text-[#334155] cursor-pointer whitespace-nowrap">
    <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="rounded accent-[#2563EB]" />
    {children}
  </label>
);

/** 구간 통계·겹쳐 보기 값 표시: 크기에 맞춰 소수 자릿수 */
const formatStatNum = (v: number): string => {
  if (!Number.isFinite(v)) return '-';
  const a = Math.abs(v);
  if (a >= 1000) return Math.round(v).toLocaleString();
  if (a >= 10) return (Math.round(v * 10) / 10).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return (Math.round(v * 100) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

interface RangeStat {
  fileId: string;
  fileNo: number;
  name: string;
  color: string;
  n: number;
  avg: number;
  min: number;
  max: number;
  sd: number;
  unif: number | null;
}

/** 구간 [lo, hi] 안의 행으로 Run별 통계 (그래프와 같은 시간 기준: elapsedSec − RF On 기준점) */
const computeRangeStats = (
  m: MetricDefinition,
  files: ParsedLogFile[],
  results: AnalysisFileResult[],
  visibleFileIds: Record<string, boolean>,
  timeAlignment: 'elapsed' | 'rfOn',
  lo: number,
  hi: number,
  selectedIds: string[]
): RangeStat[] => {
  const out: RangeStat[] = [];
  files.forEach((file, idx) => {
    if (visibleFileIds[file.id] === false) return;
    const res = results.find(r => r.fileId === file.id) || results[idx];
    const off = timeAlignment === 'rfOn' ? getRfOnOffsetSec(file, res) : 0;
    let n = 0, sum = 0, sum2 = 0, mn = Infinity, mx = -Infinity;
    for (const r of file.rows) {
      const x = r.elapsedSec - off;
      if (x < lo - 1e-9 || x > hi + 1e-9) continue;
      const v = m.getter(r);
      if (!Number.isFinite(v)) continue;
      n++; sum += v; sum2 += v * v;
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    if (n === 0) return;
    const avg = sum / n;
    const sd = Math.sqrt(Math.max(0, sum2 / n - avg * avg));
    // Unif.% = (Max − Min) ÷ (Max + Min) × 100 (공정 종합 분석과 같은 식), 분모 0이면 평균 기준
    const unif = mx + mn !== 0 ? ((mx - mn) / Math.abs(mx + mn)) * 100 : Math.abs(avg) > 1e-9 ? ((mx - mn) / (2 * Math.abs(avg))) * 100 : null;
    out.push({
      fileId: file.id,
      fileNo: idx + 1,
      name: shortRecipeName(file.meta.recipeName || res?.rcpName || file.fileName),
      color: runColor(file.id, idx, selectedIds),
      n, avg, min: mn, max: mx, sd, unif,
    });
  });
  return out;
};

const TrendChartCard: React.FC<TrendChartCardProps> = ({
  metric,
  chartHeight = 272,
  panelBelow = false,
  files,
  results,
  visibleFileIds,
  timeAlignment,
  globalXRange,
  resetKey,
  globalXFormat,
  onApplyGlobalXFormat,
  showStepTimeline,
  alignedSteps,
  refFile,
  valueSort,
  onChangeValueSort,
  selectedRecipeIds,
  onToggleRecipe,
  onSetRecipeSelected,
  onClearRecipeSelection,
  statRange,
  onSetStatRange,
  selectMode,
  overlayId,
  epdMarks,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // 겹쳐 보기: 두 번째 파라미터 (오른쪽 Y축, 점선) — 그래프 분석 매니저에서 설정
  const overlayMetric = useMemo(() => STANDARD_METRICS.find(m => m.id === overlayId && m.id !== metric.id) ?? null, [overlayId, metric.id]);
  // 구간 선택 모드(selectMode): 켜면 드래그 = 구간 선택 (꺼져 있어도 Shift+드래그로 선택) — 그래프 분석 매니저에서 설정
  const [rangeDraft, setRangeDraft] = useState<[number, number] | null>(null);
  const [isSelecting, setIsSelecting] = useState<boolean>(false);
  const rangeStartRef = useRef<number>(0);
  /** 그래프 오른쪽 여백: 겹쳐 보기를 켜면 오른쪽 Y축 눈금 자리를 확보 */
  const PAD_R = overlayMetric ? 58 : 18;
  const containerRef = useRef<HTMLDivElement>(null);

  // Independent Zoom & Pan state for THIS card only
  const [cardXRange, setCardXRange] = useStoredState<[number, number] | null>(`trend.card.${metric.id}.xRange`, null);

  // Track when web fonts (Pretendard) are ready
  const [fontsLoaded, setFontsLoaded] = useState<boolean>(false);
  useEffect(() => {
    if (document.fonts) {
      document.fonts.ready.then(() => setFontsLoaded(true));
    }
  }, []);

  // Excel-style Axis Formatting state
  const [isFormatOpen, setIsFormatOpen] = useState<boolean>(false);
  const [formatTab, setFormatTab] = useState<'x' | 'y'>('x');

  const [axisConfig, setAxisConfig] = useStoredState<ExcelAxisFormat>(`trend.card.${metric.id}.axis`, {
    xMin: null,
    xMax: null,
    xStep: 10.0, // Default 10.0s interval as requested
    xMinorStep: null,
    showVGrid: true,
    showVMinorGrid: false,
    yMin: null,
    yMax: null,
    yStep: null,
    yMinorStep: null,
    showHGrid: true,
    showHMinorGrid: false,
    isLogScale: false,
    decimalPlaces: 'auto',
    displayUnit: 'auto',
    showZeroBaseline: true,
    targetLine: null,
    showTickMarks: true,
  });

  // Track if applied to all banner confirmation
  const [justAppliedToAll, setJustAppliedToAll] = useState<boolean>(false);

  // Legend dropdown popover state & click-outside handling
  const [isLegendOpen, setIsLegendOpen] = useState<boolean>(false);
  const legendRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isLegendOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (legendRef.current && !legendRef.current.contains(e.target as Node)) {
        setIsLegendOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsLegendOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isLegendOpen]);

  // Drag & Pan state
  const [isDragging, setIsDragging] = useState(false);
  const dragStartXRef = useRef<number>(0);
  const dragStartRangeRef = useRef<[number, number]>(globalXRange);

  // Hover crosshair state
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  // 값 표의 행에 마우스를 올리면 그 Recipe 선을 그래프에서 강조
  const [highlightFileId, setHighlightFileId] = useState<string | null>(null);
  // Step 띠를 그래프 실제 영역(padLeft ~ padRight)에 정확히 맞추기 위한 측정값
  const bandRowRef = useRef<HTMLDivElement>(null);
  const plotWrapRef = useRef<HTMLDivElement>(null);
  const [trackPos, setTrackPos] = useState<{ left: number; right: number } | null>(null);
  const [sizeTick, setSizeTick] = useState(0);
  useEffect(() => {
    const el = plotWrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let last = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== last) {
        last = el.clientWidth;
        setSizeTick(t => t + 1); // 폭이 바뀌면 그래프를 다시 그림
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // 마지막으로 마우스가 있던 시점 (값 표 유지용)
  const [lastHoverTime, setLastHoverTime] = useState<number | null>(null);

  // Filter visible files list with computed colors and recipe names
  const visibleFiles = useMemo(() => {
    return files
      .map((file, idx) => {
        const isVisible = visibleFileIds[file.id] !== false;
        const color = runColor(file.id, idx, selectedRecipeIds);
        const res = results.find(r => r.fileId === file.id);
        const rcpName = res?.rcpName || file.meta.recipeName || file.fileName;
        return { file, idx, isVisible, color, rcpName };
      })
      .filter(item => item.isVisible);
  }, [files, visibleFileIds, results, selectedRecipeIds]);

  // Sync when globalXFormat propagates from another card
  useEffect(() => {
    // 다른 그래프에서 '모든 그래프에 적용'을 새로 눌렀을 때만 (탭에 다시 들어왔을 때는 이 그래프의 확대 유지)
    if (!changedSince(`trend.card.${metric.id}.globalX`, globalXFormat?.key ?? null)) return;
    if (globalXFormat) {
      setAxisConfig(prev => ({
        ...prev,
        xMin: globalXFormat.xMin,
        xMax: globalXFormat.xMax,
        xStep: globalXFormat.xStep !== null ? globalXFormat.xStep : prev.xStep,
        xMinorStep: globalXFormat.xMinorStep !== undefined ? globalXFormat.xMinorStep : prev.xMinorStep,
        showVGrid: globalXFormat.showVGrid !== undefined ? globalXFormat.showVGrid : prev.showVGrid,
        showVMinorGrid: globalXFormat.showVMinorGrid !== undefined ? globalXFormat.showVMinorGrid : prev.showVMinorGrid,
        showTickMarks: globalXFormat.showTickMarks !== undefined ? globalXFormat.showTickMarks : prev.showTickMarks,
      }));
      setCardXRange(null);
    }
  }, [globalXFormat]);

  // When timeAlignment or resetKey changes, reset this card's zoom and custom X bounds
  useEffect(() => {
    // 시간 기준·전체 초기화가 실제로 바뀌었을 때만 (탭에 다시 들어왔을 때는 유지)
    if (!changedSince(`trend.card.${metric.id}.reset`, [timeAlignment, resetKey])) return;
    setCardXRange(null);
    setAxisConfig(prev => ({
      ...prev,
      xMin: null,
      xMax: null,
    }));
  }, [timeAlignment, resetKey]);

  // Determine auto range
  const [autoMinX, autoMaxX] = globalXRange;

  // Compute auto Y range for this metric
  const { autoMinY, autoMaxY } = useMemo(() => {
    let minY = Infinity;
    let maxY = -Infinity;

    files.forEach((f) => {
      if (visibleFileIds[f.id] === false) return;
      f.rows.forEach(r => {
        const v = metric.getter(r);
        if (!isNaN(v)) {
          minY = Math.min(minY, v);
          maxY = Math.max(maxY, v);
        }
      });
    });

    if (minY === Infinity || minY === maxY) {
      return { autoMinY: 0, autoMaxY: 100 };
    }
    const padY = (maxY - minY) * 0.1 || 1;
    return {
      autoMinY: Math.round((minY - padY) * 10) / 10,
      autoMaxY: Math.round((maxY + padY) * 10) / 10,
    };
  }, [files, visibleFileIds, metric]);

  // 겹쳐 보기 항목의 자동 Y 범위 (오른쪽 축)
  const overlayYRange = useMemo<[number, number] | null>(() => {
    if (!overlayMetric) return null;
    let minY = Infinity;
    let maxY = -Infinity;
    files.forEach(f => {
      if (visibleFileIds[f.id] === false) return;
      f.rows.forEach(r => {
        const v = overlayMetric.getter(r);
        if (Number.isFinite(v)) {
          if (v < minY) minY = v;
          if (v > maxY) maxY = v;
        }
      });
    });
    if (minY === Infinity) return [0, 100];
    if (minY === maxY) return [minY - 1, maxY + 1];
    const pad = (maxY - minY) * 0.1;
    return [minY - pad, maxY + pad];
  }, [overlayMetric, files, visibleFileIds]);

  // Effective X Range taking Axis Format inputs or zoom into account
  const effectiveXRange: [number, number] = useMemo(() => {
    if (cardXRange) return cardXRange;
    const min = axisConfig.xMin !== null ? axisConfig.xMin : autoMinX;
    const max = axisConfig.xMax !== null ? axisConfig.xMax : autoMaxX;
    return [min, max > min ? max : min + 10];
  }, [cardXRange, axisConfig.xMin, axisConfig.xMax, autoMinX, autoMaxX]);

  // Effective Y Range taking Axis Format inputs into account
  const effectiveYRange: [number, number] = useMemo(() => {
    const min = axisConfig.yMin !== null ? axisConfig.yMin : autoMinY;
    const max = axisConfig.yMax !== null ? axisConfig.yMax : autoMaxY;
    return [min, max > min ? max : min + 1];
  }, [axisConfig.yMin, axisConfig.yMax, autoMinY, autoMaxY]);

  // Check if zoomed or custom-bound
  const isCustomOrZoomed =
    cardXRange !== null ||
    axisConfig.xMin !== null ||
    axisConfig.xMax !== null ||
    axisConfig.xStep !== 10.0 ||
    axisConfig.xMinorStep !== null ||
    axisConfig.yMin !== null ||
    axisConfig.yMax !== null ||
    axisConfig.yStep !== null ||
    axisConfig.yMinorStep !== null ||
    axisConfig.isLogScale ||
    axisConfig.decimalPlaces !== 'auto' ||
    axisConfig.displayUnit !== 'auto' ||
    axisConfig.targetLine !== null ||
    !axisConfig.showVGrid ||
    axisConfig.showVMinorGrid ||
    !axisConfig.showHGrid ||
    axisConfig.showHMinorGrid ||
    !axisConfig.showZeroBaseline ||
    !axisConfig.showTickMarks;

  const handleResetCard = () => {
    setCardXRange(null);
    setAxisConfig({
      xMin: null,
      xMax: null,
      xStep: 10.0,
      xMinorStep: null,
      showVGrid: true,
      showVMinorGrid: false,
      yMin: null,
      yMax: null,
      yStep: null,
      yMinorStep: null,
      showHGrid: true,
      showHMinorGrid: false,
      isLogScale: false,
      decimalPlaces: 'auto',
      displayUnit: 'auto',
      showZeroBaseline: true,
      targetLine: null,
      showTickMarks: true,
    });
  };

  // 1. Mouse Wheel Zoom Listener
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const padLeft = 54;
      const padRight = PAD_R;
      const plotW = rect.width - padLeft - padRight;
      if (plotW <= 0) return;

      const [curMin, curMax] = effectiveXRange;
      const [gMin, gMax] = globalXRange;
      const gSpan = Math.max(5, gMax - gMin);
      const curSpan = curMax - curMin;

      const clampedX = Math.max(padLeft, Math.min(padLeft + plotW, mouseX));
      const ratio = (clampedX - padLeft) / plotW;
      const mouseTime = curMin + ratio * curSpan;

      const zoomFactor = e.deltaY < 0 ? 0.75 : 1.33;
      const newSpan = Math.max(2, Math.min(gSpan, curSpan * zoomFactor));

      let newMin = mouseTime - ratio * newSpan;
      let newMax = newMin + newSpan;

      if (newMin < gMin) {
        newMin = gMin;
        newMax = Math.min(gMax, newMin + newSpan);
      }
      if (newMax > gMax) {
        newMax = gMax;
        newMin = Math.max(gMin, newMax - newSpan);
      }

      setCardXRange([Math.round(newMin * 10) / 10, Math.round(newMax * 10) / 10]);
    };

    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      canvas.removeEventListener('wheel', onWheel);
    };
  }, [effectiveXRange, globalXRange, PAD_R]);

  // 2. Mouse Drag Pan Listener
  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const padLeft = 54;
    const padRight = PAD_R;
    const plotW = rect.width - padLeft - padRight;
    if (mouseX < padLeft || mouseX > padLeft + plotW) return;

    // 구간 선택: '구간' 버튼을 켰거나 Shift를 누른 채 드래그
    if (selectMode || e.shiftKey) {
      e.preventDefault();
      const t = effectiveXRange[0] + ((mouseX - padLeft) / plotW) * (effectiveXRange[1] - effectiveXRange[0]);
      rangeStartRef.current = t;
      setRangeDraft([t, t]);
      setIsSelecting(true);
      return;
    }

    setIsDragging(true);
    dragStartXRef.current = e.clientX;
    dragStartRangeRef.current = [...effectiveXRange];
  };

  // 구간 선택 드래그: 놓으면 0.2초 이상일 때 모든 그래프에 구간 적용
  useEffect(() => {
    if (!isSelecting) return;
    const timeAt = (clientX: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return rangeStartRef.current;
      const rect = canvas.getBoundingClientRect();
      const padLeft = 54;
      const plotW = rect.width - padLeft - PAD_R;
      const x = Math.max(padLeft, Math.min(padLeft + plotW, clientX - rect.left));
      return effectiveXRange[0] + ((x - padLeft) / plotW) * (effectiveXRange[1] - effectiveXRange[0]);
    };
    const onMove = (e: MouseEvent) => setRangeDraft([rangeStartRef.current, timeAt(e.clientX)]);
    const onUp = (e: MouseEvent) => {
      const a = rangeStartRef.current;
      const b = timeAt(e.clientX);
      const lo = Math.round(Math.min(a, b) * 10) / 10;
      const hi = Math.round(Math.max(a, b) * 10) / 10;
      if (hi - lo >= 0.2) onSetStatRange([lo, hi]);
      setRangeDraft(null);
      setIsSelecting(false);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isSelecting, effectiveXRange, PAD_R, onSetStatRange]);

  useEffect(() => {
    if (!isDragging) return;

    const handleWindowMouseMove = (e: MouseEvent) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const padLeft = 54;
      const padRight = PAD_R;
      const plotW = rect.width - padLeft - padRight;
      if (plotW <= 0) return;

      const dx = e.clientX - dragStartXRef.current;
      const [startMin, startMax] = dragStartRangeRef.current;
      const [gMin, gMax] = globalXRange;
      const span = startMax - startMin;
      const dt = -(dx / plotW) * span;

      let newMin = startMin + dt;
      let newMax = startMax + dt;

      if (newMin < gMin) {
        newMin = gMin;
        newMax = Math.min(gMax, newMin + span);
      }
      if (newMax > gMax) {
        newMax = gMax;
        newMin = Math.max(gMin, newMax - span);
      }

      setCardXRange([Math.round(newMin * 10) / 10, Math.round(newMax * 10) / 10]);
    };

    const handleWindowMouseUp = () => {
      setIsDragging(false);
    };

    window.addEventListener('mousemove', handleWindowMouseMove);
    window.addEventListener('mouseup', handleWindowMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleWindowMouseMove);
      window.removeEventListener('mouseup', handleWindowMouseUp);
    };
  }, [isDragging, globalXRange]);

  // Hover tracking
  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (isDragging) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const padLeft = 54;
    const padRight = PAD_R;
    const plotW = rect.width - padLeft - padRight;
    if (mouseX < padLeft || mouseX > padLeft + plotW) {
      setHoverTime(null);
      return;
    }
    const ratio = (mouseX - padLeft) / plotW;
    const time = effectiveXRange[0] + ratio * (effectiveXRange[1] - effectiveXRange[0]);
    setHoverTime(Math.round(time * 10) / 10);
    setLastHoverTime(Math.round(time * 10) / 10);
  };

  const handleMouseLeave = () => {
    if (!isDragging) {
      setHoverTime(null);
    }
  };

  // Docked hover information calculation (방안 A: 상단 고정 도킹형 상태바)
  // 특정 시점(t)의 Step과 Recipe별 값 계산 (상단 상태바 · 오른쪽 값 표 공용)
  const computeCursorInfo = useCallback((t: number | null) => {
    if (t === null || t < effectiveXRange[0] || t > effectiveXRange[1]) {
      return null;
    }

    // 1. Current active Step at hover timestamp: "Step 4(SIN)"
    const curStep = alignedSteps.find(s => t >= s.alignedStart && t <= s.alignedEnd);
    const stepStr = curStep
      ? (curStep.stepName ? `Step ${curStep.step}(${curStep.stepName})` : `Step ${curStep.step}`)
      : '';

    // 2. Y-values across visible files at hover timestamp
    const visibleFiles = files.filter(f => visibleFileIds[f.id] !== false);
    const fileValues: CursorValue[] = [];

    visibleFiles.forEach(file => {
      const fileIdx = files.indexOf(file);
      const color = runColor(file.id, fileIdx, selectedRecipeIds);
      const res = results.find(r => r.fileId === file.id) || results[fileIdx];
      const tOnOffset = timeAlignment === 'rfOn' ? getRfOnOffsetSec(file, res) : 0;
      const targetSec = t + tOnOffset;

      let closestRow: RawLogRow | null = null;
      let minDiff = Infinity;
      for (const r of file.rows) {
        const diff = Math.abs(r.elapsedSec - targetSec);
        if (diff < minDiff) {
          minDiff = diff;
          closestRow = r;
          if (diff < 0.05) break;
        }
      }

      if (closestRow && minDiff <= 3.0) {
        const yVal = metric.getter(closestRow);
        if (!isNaN(yVal)) {
          const formatted = Math.abs(yVal) >= 1000
            ? Math.round(yVal).toLocaleString()
            : Math.abs(yVal) >= 10
            ? (Math.round(yVal * 10) / 10).toLocaleString()
            : (Math.round(yVal * 100) / 100).toLocaleString();

          const rcpName = res?.rcpName || file.meta.recipeName || file.fileName;

          let formatted2: string | undefined;
          if (overlayMetric) {
            const y2 = overlayMetric.getter(closestRow);
            formatted2 = Number.isFinite(y2) ? formatStatNum(y2) : '-';
          }
          fileValues.push({
            shortName: shortRecipeName(file.meta.recipeName || rcpName),
            fileId: file.id,
            fileIdx,
            fileNo: fileIdx + 1,
            rcpName,
            color,
            formatted,
            numVal: yVal,
            formatted2,
          });
        }
      }
    });

    return {
      timeFormatted: `${t.toFixed(1)}`,
      fileValues,
      stepStr,
    };
  }, [effectiveXRange, alignedSteps, files, results, visibleFileIds, timeAlignment, metric, overlayMetric, selectedRecipeIds]);

  const hoverInfo = useMemo(() => computeCursorInfo(hoverTime), [computeCursorInfo, hoverTime]);
  // 오른쪽 값 표는 마우스가 그래프를 벗어나도 마지막 커서 위치의 값을 유지
  const panelInfo = useMemo(() => computeCursorInfo(hoverTime ?? lastHoverTime), [computeCursorInfo, hoverTime, lastHoverTime]);

  // 3. Canvas Render
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.parentElement?.clientWidth || 450;
    const height = chartHeight; // 기본 272px, 1열 배치는 더 크게 (오른쪽 값 표와 같은 높이)
    // Enforce minimum 2x Retina supersampling so text & lines are razor-sharp on all screens
    const dpr = Math.max(window.devicePixelRatio || 1, 2);

    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const padLeft = 54;
    const padRight = PAD_R;
    const padTop = 20;
    const padBottom = 38; // Extra room for Axis Title 'Time (sec)'

    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    // Dashboard unified font family: Pretendard
    const DASHBOARD_FONT_FAMILY = '"Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont, system-ui, Roboto, "Helvetica Neue", "Segoe UI", "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif';
    const FONT_NUM = `600 11px ${DASHBOARD_FONT_FAMILY}`;
    const FONT_LABEL = `700 11.5px ${DASHBOARD_FONT_FAMILY}`;
    const FONT_TAG = `700 10px ${DASHBOARD_FONT_FAMILY}`;
    const FONT_BADGE = `700 10.5px ${DASHBOARD_FONT_FAMILY}`;

    // Soft tech slate background to reduce glare and make grid lines clearly visible
    ctx.fillStyle = '#F4F6F9';
    ctx.fillRect(0, 0, width, height);

    // Plot inner area background
    ctx.fillStyle = '#EDF0F4';
    ctx.fillRect(padLeft, padTop, plotW, plotH);

    const [minX, maxX] = effectiveXRange;
    const spanX = Math.max(0.1, maxX - minX);

    const [minY, maxY] = effectiveYRange;
    const spanY = Math.max(0.001, maxY - minY);

    // Number format helper for Y axis labels (supporting decimalPlaces & displayUnit 'k')
    const formatYValue = (val: number): string => {
      let v = val;
      let suffix = '';
      if (axisConfig.displayUnit === 'k') {
        v = val / 1000;
        suffix = 'k';
      }
      if (axisConfig.decimalPlaces === 0) {
        return `${Math.round(v).toLocaleString()}${suffix}`;
      } else if (axisConfig.decimalPlaces === 1) {
        return `${v.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}${suffix}`;
      } else if (axisConfig.decimalPlaces === 2) {
        return `${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${suffix}`;
      }
      // auto
      if (Math.abs(v) >= 1000) {
        return `${Math.round(v).toLocaleString()}${suffix}`;
      } else if (Math.abs(v) >= 10) {
        return `${(Math.round(v * 10) / 10).toLocaleString()}${suffix}`;
      } else {
        return `${(Math.round(v * 100) / 100).toLocaleString()}${suffix}`;
      }
    };

    const isLog = axisConfig.isLogScale && maxY > 0;
    const safeLogMin = Math.max(0.001, minY > 0 ? minY : 0.1);
    const safeLogMax = Math.max(safeLogMin * 10, maxY > safeLogMin ? maxY : safeLogMin * 10);
    const logSpan = Math.log10(safeLogMax) - Math.log10(safeLogMin);

    const mapX = (x: number) => padLeft + ((x - minX) / spanX) * plotW;
    const mapY = (y: number) => {
      if (isLog) {
        const clampedY = Math.max(safeLogMin, y);
        return padTop + plotH - ((Math.log10(clampedY) - Math.log10(safeLogMin)) / logSpan) * plotH;
      }
      return padTop + plotH - ((y - minY) / spanY) * plotH;
    };

    // 0. Top-left Y-axis Unit Label on Canvas
    ctx.save();
    ctx.font = FONT_LABEL;
    ctx.fillStyle = '#1E3A8A';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    const unitText = `단위: [${metric.unit}${axisConfig.displayUnit === 'k' ? ' · k' : ''}${isLog ? ' · Log₁₀' : ''}]`;
    ctx.fillText(unitText, padLeft, padTop - 5);
    ctx.restore();

    // 1. Horizontal Y-Axis Grid Lines & Ticks
    ctx.fillStyle = '#0F172A';
    ctx.font = FONT_NUM;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    if (isLog) {
      // Logarithmic Decades: 10^floor ~ 10^ceil
      const startDecade = Math.floor(Math.log10(safeLogMin));
      const endDecade = Math.ceil(Math.log10(safeLogMax));

      // Minor Log Gridlines (2, 3, 4, 5, 6, 7, 8, 9 * 10^d)
      if (axisConfig.showHMinorGrid) {
        ctx.save();
        ctx.strokeStyle = '#D3DAE3';
        ctx.lineWidth = 0.8;
        ctx.setLineDash([2, 2]);
        for (let d = startDecade; d <= endDecade; d++) {
          for (let m = 2; m <= 9; m++) {
            const minorVal = m * Math.pow(10, d);
            if (minorVal >= safeLogMin && minorVal <= safeLogMax) {
              const yPos = Math.round(mapY(minorVal)) + 0.5;
              ctx.beginPath();
              ctx.moveTo(padLeft, yPos);
              ctx.lineTo(padLeft + plotW, yPos);
              ctx.stroke();
            }
          }
        }
        ctx.restore();
      }

      // Major Log Decades (10^d)
      ctx.strokeStyle = '#C2CCD8';
      ctx.lineWidth = 1;
      for (let d = startDecade; d <= endDecade; d++) {
        const majorVal = Math.pow(10, d);
        if (majorVal >= safeLogMin * 0.99 && majorVal <= safeLogMax * 1.01) {
          const yPos = mapY(majorVal);
          const snappedY = Math.round(yPos) + 0.5;
          if (axisConfig.showHGrid) {
            ctx.beginPath();
            ctx.moveTo(padLeft, snappedY);
            ctx.lineTo(padLeft + plotW, snappedY);
            ctx.stroke();
          }
          if (axisConfig.showTickMarks) {
            ctx.beginPath();
            ctx.moveTo(padLeft - 3, snappedY);
            ctx.lineTo(padLeft, snappedY);
            ctx.stroke();
          }
          ctx.fillText(formatYValue(majorVal), padLeft - 7, Math.round(yPos));
        }
      }
    } else {
      // Linear Y-Axis
      const yStep = axisConfig.yStep !== null && axisConfig.yStep > 0 ? axisConfig.yStep : spanY / 4;
      const minorYStep = axisConfig.yMinorStep !== null && axisConfig.yMinorStep > 0 ? axisConfig.yMinorStep : yStep / 2;

      // 1-1. Minor Y Gridlines (dotted lines)
      if (axisConfig.showHMinorGrid && minorYStep > 0 && spanY / minorYStep <= 40) {
        ctx.save();
        ctx.strokeStyle = '#D3DAE3';
        ctx.lineWidth = 0.8;
        ctx.setLineDash([2, 2]);
        const firstMinorY = Math.ceil(minY / minorYStep) * minorYStep;
        for (let yVal = firstMinorY; yVal <= maxY + 0.0001; yVal += minorYStep) {
          // Skip if close to a major tick
          const remainder = Math.abs((yVal - Math.round(yVal / yStep) * yStep));
          if (remainder > minorYStep * 0.15) {
            const yPos = Math.round(mapY(yVal)) + 0.5;
            ctx.beginPath();
            ctx.moveTo(padLeft, yPos);
            ctx.lineTo(padLeft + plotW, yPos);
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      // 1-2. Major Y Gridlines & Ticks
      ctx.strokeStyle = '#C2CCD8';
      ctx.lineWidth = 1;
      const firstY = Math.ceil(minY / yStep) * yStep;
      for (let yVal = firstY; yVal <= maxY + 0.0001; yVal += yStep) {
        const yPos = mapY(yVal);
        const snappedY = Math.round(yPos) + 0.5;
        if (axisConfig.showHGrid) {
          ctx.beginPath();
          ctx.moveTo(padLeft, snappedY);
          ctx.lineTo(padLeft + plotW, snappedY);
          ctx.stroke();
        }
        if (axisConfig.showTickMarks) {
          ctx.beginPath();
          ctx.moveTo(padLeft - 3, snappedY);
          ctx.lineTo(padLeft, snappedY);
          ctx.stroke();
        }
        ctx.fillText(formatYValue(yVal), padLeft - 7, Math.round(yPos));
      }

      // 1-3. 0.0 Baseline Highlight
      if (axisConfig.showZeroBaseline && minY <= 0 && maxY >= 0) {
        const zeroY = Math.round(mapY(0)) + 0.5;
        ctx.save();
        ctx.strokeStyle = '#64748B';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(padLeft, zeroY);
        ctx.lineTo(padLeft + plotW, zeroY);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 2. Vertical X-Axis Time Ticks
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const xStep = axisConfig.xStep !== null && axisConfig.xStep > 0 ? axisConfig.xStep : 10.0;
    const tickCount = spanX / xStep;
    // 눈금 숫자 사이가 최소 40px은 떨어지도록 그래프 폭에 맞춰 건너뛰기 (값 표 때문에 그래프가 좁아져도 겹치지 않게)
    const pxPerTick = tickCount > 0 ? plotW / tickCount : plotW;
    const stepMultiplier = Math.max(tickCount > 30 ? Math.ceil(tickCount / 20) : 1, Math.ceil(40 / Math.max(pxPerTick, 1)));
    const actualStep = xStep * stepMultiplier;
    const actualMinorStep = axisConfig.xMinorStep !== null && axisConfig.xMinorStep > 0
      ? axisConfig.xMinorStep
      : actualStep / 2;

    // 2-1. Minor Vertical X Gridlines
    if (axisConfig.showVMinorGrid && actualMinorStep > 0 && spanX / actualMinorStep <= 80) {
      ctx.save();
      ctx.strokeStyle = '#D3DAE3';
      ctx.lineWidth = 0.8;
      ctx.setLineDash([2, 2]);
      const firstMinorX = Math.ceil(minX / actualMinorStep) * actualMinorStep;
      for (let xVal = firstMinorX; xVal <= maxX + 0.0001; xVal += actualMinorStep) {
        const rem = Math.abs(xVal - Math.round(xVal / actualStep) * actualStep);
        if (rem > actualMinorStep * 0.15) {
          const xPos = Math.round(mapX(xVal)) + 0.5;
          ctx.beginPath();
          ctx.moveTo(xPos, padTop);
          ctx.lineTo(xPos, padTop + plotH);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // 2-2. Major Vertical X Gridlines & Ticks
    ctx.strokeStyle = '#C2CCD8';
    ctx.lineWidth = 1;
    const firstX = Math.ceil(minX / actualStep) * actualStep;
    for (let xVal = firstX; xVal <= maxX + 0.0001; xVal += actualStep) {
      const xPos = mapX(xVal);
      const snappedX = Math.round(xPos) + 0.5;
      if (axisConfig.showVGrid) {
        ctx.beginPath();
        ctx.moveTo(snappedX, padTop);
        ctx.lineTo(snappedX, padTop + plotH);
        ctx.stroke();
      }
      if (axisConfig.showTickMarks) {
        ctx.beginPath();
        ctx.moveTo(snappedX, padTop + plotH);
        ctx.lineTo(snappedX, padTop + plotH + 4);
        ctx.stroke();
      }
      const roundedX = Math.abs(Math.round(xVal)) < 0.001 ? 0 : Math.round(xVal);
      ctx.fillStyle = '#0F172A';
      ctx.fillText(`${roundedX}`, Math.round(xPos), padTop + plotH + 6);
    }

    // 3. X-Axis Title: 'Time (sec)'
    ctx.save();
    ctx.font = FONT_LABEL;
    ctx.fillStyle = '#0F172A';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const axisLabel = 'Time (sec)';
    ctx.fillText(axisLabel, Math.round(padLeft + plotW / 2), height - 4);
    ctx.restore();

    // =========================================================================
    // 4. Plot Area Clipping:
    // Strictly clip drawing to (padLeft, padTop, plotW, plotH) so zoomed/panned curves,
    // step dividers, and indicators NEVER leak outside the chart boundaries!
    // =========================================================================
    ctx.save();
    ctx.beginPath();
    ctx.rect(padLeft, padTop, plotW, plotH);
    ctx.clip();

    // 구간 통계 구간 (선택 중이면 드래그 중인 구간) — 선 아래에 옅은 호박색 띠
    const bandRange = rangeDraft ?? statRange;
    if (bandRange) {
      const b0 = Math.min(bandRange[0], bandRange[1]);
      const b1 = Math.max(bandRange[0], bandRange[1]);
      const x0 = mapX(b0);
      const x1 = mapX(b1);
      ctx.save();
      ctx.fillStyle = rangeDraft ? 'rgba(245, 158, 11, 0.16)' : 'rgba(245, 158, 11, 0.12)';
      ctx.fillRect(x0, padTop, Math.max(1, x1 - x0), plotH);
      ctx.strokeStyle = '#D97706';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([]);
      [x0, x1].forEach(x => {
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, padTop);
        ctx.lineTo(Math.round(x) + 0.5, padTop + plotH);
        ctx.stroke();
      });
      ctx.restore();
    }

    // Plot series for each visible file (강조된 Recipe는 맨 나중에 그려 위로 올림)
    const drawOrder = files.map((file, idx) => ({ file, idx }));
    // 선 끝 이름표용: Run별로 화면 안 마지막 점
    const lastPts = new Map<string, { px: number; py: number; color: string; no: number }>();
    if (highlightFileId) drawOrder.sort((a, b) => Number(a.file.id === highlightFileId) - Number(b.file.id === highlightFileId));
    drawOrder.forEach(({ file, idx }) => {
      if (visibleFileIds[file.id] === false) return;
      const color = runColor(file.id, idx, selectedRecipeIds);
      const res = results.find(r => r.fileId === file.id) || results[idx];
      const tOnOffset = timeAlignment === 'rfOn' ? getRfOnOffsetSec(file, res) : 0;
      const isHi = highlightFileId === file.id;
      const isDim = highlightFileId !== null && !isHi;

      ctx.globalAlpha = isDim ? 0.22 : 1;
      ctx.strokeStyle = color;
      ctx.lineWidth = isHi ? 3.2 : 2.0;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();

      let started = false;
      const marginX = Math.max(1.0, spanX * 0.05);
      file.rows.forEach(r => {
        const xVal = r.elapsedSec - tOnOffset;
        if (xVal < minX - marginX || xVal > maxX + marginX) {
          started = false;
          return;
        }

        const yVal = metric.getter(r);
        if (isNaN(yVal) || yVal === null) {
          started = false;
          return;
        }

        const px = mapX(xVal);
        const py = mapY(yVal);
        if (xVal >= minX && xVal <= maxX) lastPts.set(file.id, { px, py, color, no: idx + 1 });

        if (!started) {
          ctx.moveTo(px, py);
          started = true;
        } else {
          ctx.lineTo(px, py);
        }
      });

      ctx.stroke();
    });
    ctx.globalAlpha = 1;

    // NF3 Cleaning EPD: Run 색 세로 점선 + 위쪽 이름표 (겹치면 아래로 내림)
    if (epdMarks) {
      const tags: { x: number; row: number }[] = [];
      files.forEach((file, idx) => {
        const m = epdMarks[file.id];
        if (!m || visibleFileIds[file.id] === false || m.x < minX || m.x > maxX) return;
        const color = runColor(file.id, idx, selectedRecipeIds);
        const isDim = highlightFileId !== null && highlightFileId !== file.id;
        const x = Math.round(mapX(m.x)) + 0.5;
        ctx.save();
        ctx.globalAlpha = isDim ? 0.25 : 1;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        ctx.moveTo(x, padTop);
        ctx.lineTo(x, padTop + plotH);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = FONT_TAG;
        const label = `#${idx + 1} EPD ${m.epd.toFixed(1)}s`;
        const lw = ctx.measureText(label).width + 8;
        let row = 0;
        while (tags.some(t => t.row === row && Math.abs(t.x - x) < lw)) row++;
        tags.push({ x, row });
        const bx = Math.max(padLeft + 2, Math.min(padLeft + plotW - lw - 2, x + 3));
        const by = padTop + 20 + row * 16;
        ctx.fillStyle = 'rgba(255,255,255,0.95)';
        ctx.fillRect(Math.round(bx), by, Math.round(lw), 14);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.strokeRect(Math.round(bx) + 0.5, by + 0.5, Math.round(lw), 14);
        ctx.fillStyle = color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, Math.round(bx) + 4, by + 7.5);
        ctx.restore();
      });
    }

    // 겹쳐 보기 항목: 같은 Run 색의 점선, 오른쪽 Y축 기준
    const ov = overlayMetric && overlayYRange ? { m: overlayMetric, lo: overlayYRange[0], hi: overlayYRange[1] } : null;
    if (ov) {
      const span2 = Math.max(1e-9, ov.hi - ov.lo);
      const mapY2 = (y: number) => padTop + plotH - ((y - ov.lo) / span2) * plotH;
      files.forEach((file, idx) => {
        if (visibleFileIds[file.id] === false) return;
        const res = results.find(r => r.fileId === file.id) || results[idx];
        const off = timeAlignment === 'rfOn' ? getRfOnOffsetSec(file, res) : 0;
        const isDim = highlightFileId !== null && highlightFileId !== file.id;
        ctx.save();
        ctx.globalAlpha = isDim ? 0.2 : 0.95;
        ctx.strokeStyle = runColor(file.id, idx, selectedRecipeIds);
        ctx.lineWidth = highlightFileId === file.id ? 2.4 : 1.6;
        ctx.setLineDash([6, 3]);
        ctx.beginPath();
        let started = false;
        const marginX = Math.max(1.0, spanX * 0.05);
        file.rows.forEach(r => {
          const x = r.elapsedSec - off;
          if (x < minX - marginX || x > maxX + marginX) { started = false; return; }
          const y = ov.m.getter(r);
          if (!Number.isFinite(y)) { started = false; return; }
          const px = mapX(x);
          const py = mapY2(y);
          if (!started) { ctx.moveTo(px, py); started = true; } else ctx.lineTo(px, py);
        });
        ctx.stroke();
        ctx.restore();
      });
    }

    // 선 끝 이름표 (#번호, Run 색): 화면에 보이는 Run이 5개 이하일 때만, 겹치지 않게 위아래로 비켜 배치
    if (lastPts.size > 0 && lastPts.size <= 5) {
      ctx.save();
      ctx.setLineDash([]);
      ctx.font = FONT_TAG;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      const tags = [...lastPts.values()].map(t => {
        const label = `#${t.no}`;
        const w = ctx.measureText(label).width + 8;
        return { ...t, label, w, y: t.py };
      });
      tags.sort((a, b) => a.y - b.y);
      const H = 14;
      const yMin = padTop + H / 2 + 1;
      const yMax = padTop + plotH - H / 2 - 1;
      tags.forEach((t, i) => {
        t.y = Math.max(yMin, Math.min(yMax, t.y));
        if (i > 0 && t.y < tags[i - 1].y + H + 1) t.y = tags[i - 1].y + H + 1;
      });
      for (let i = tags.length - 1; i >= 0; i--) {
        if (tags[i].y > yMax) tags[i].y = yMax;
        if (i < tags.length - 1 && tags[i].y > tags[i + 1].y - H - 1) tags[i].y = tags[i + 1].y - H - 1;
      }
      tags.forEach(t => {
        const x = Math.max(padLeft + 2, Math.min(padLeft + plotW - t.w - 2, t.px + 5));
        ctx.fillStyle = t.color;
        ctx.beginPath();
        const r = 3;
        const y0 = Math.round(t.y - H / 2);
        ctx.moveTo(x + r, y0);
        ctx.arcTo(x + t.w, y0, x + t.w, y0 + H, r);
        ctx.arcTo(x + t.w, y0 + H, x, y0 + H, r);
        ctx.arcTo(x, y0 + H, x, y0, r);
        ctx.arcTo(x, y0, x + t.w, y0, r);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(t.label, x + 4, Math.round(t.y) + 0.5);
      });
      ctx.restore();
    }

    // 4-0. If Step Timeline is enabled, draw linked vertical dashed divider lines & top step tags
    if (showStepTimeline && alignedSteps.length > 0) {
      alignedSteps.forEach(step => {
        // Vertical dashed divider line at step transition
        if (step.alignedStart > minX && step.alignedStart < maxX) {
          const xPos = mapX(step.alignedStart);
          const snappedX = Math.round(xPos) + 0.5;
          ctx.save();
          ctx.strokeStyle = '#7B8AA0'; // distinct slate-400
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(snappedX, padTop);
          ctx.lineTo(snappedX, padTop + plotH);
          ctx.stroke();
          ctx.restore();
        }

        // (그래프 안 S1·S2 등 Step 글자는 표시하지 않음: 위쪽 Step 띠와 점선 구분선으로 충분)
      });
    }

    // 4-1. If RF On alignment mode, draw a vertical reference dashed line at 0.0s (RF Ignition point)
    if (timeAlignment === 'rfOn' && minX <= 0 && maxX >= 0) {
      const zeroX = mapX(0);
      const snappedZero = Math.round(zeroX) + 0.5;
      ctx.save();
      ctx.strokeStyle = '#DC2626'; // Distinct Red accent line for RF On (0.0s)
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(snappedZero, padTop);
      ctx.lineTo(snappedZero, padTop + plotH);
      ctx.stroke();

      // Top badge label: "0.0s RF On"
      ctx.setLineDash([]);
      ctx.font = FONT_BADGE;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const visRes = files.filter(f => visibleFileIds[f.id] !== false).map(f => results.find(r => r.fileId === f.id));
      const nCln = visRes.filter(r => r?.isCleaning).length;
      const label = nCln === 0 ? '0.0 RF On' : nCln === visRes.length ? '0.0 RPSC On' : '0.0 RF On · RPSC On';
      const lw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(254, 242, 242, 0.98)';
      ctx.fillRect(Math.round(zeroX - lw / 2 - 5), padTop + 3, Math.round(lw + 10), 16);
      ctx.strokeStyle = '#DC2626';
      ctx.lineWidth = 1;
      ctx.strokeRect(Math.round(zeroX - lw / 2 - 5) + 0.5, padTop + 3.5, Math.round(lw + 10), 16);
      ctx.fillStyle = '#DC2626';
      ctx.fillText(label, Math.round(zeroX), padTop + 11);
      ctx.restore();
    }

    // 5. Hover vertical crosshair & dynamic tooltip pill
    if (hoverTime !== null && hoverTime >= minX && hoverTime <= maxX) {
      const hoverPx = mapX(hoverTime);
      const snappedHover = Math.round(hoverPx) + 0.5;
      ctx.save();
      ctx.strokeStyle = '#2563EB';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(snappedHover, padTop);
      ctx.lineTo(snappedHover, padTop + plotH);
      ctx.stroke();

      // Find current active Step at hover timestamp
      const curStep = alignedSteps.find(s => hoverTime >= s.alignedStart && hoverTime <= s.alignedEnd);
      const stepStr = curStep
        ? (curStep.stepName ? `Step ${curStep.step}(${curStep.stepName})` : `Step ${curStep.step}`)
        : '';

      // Compute Y-value(s) at hoverTime across visible files
      const visibleFiles = files.filter(f => visibleFileIds[f.id] !== false);
      const yValPoints: { label: string; px: number; py: number; color: string }[] = [];

      visibleFiles.forEach(file => {
        const fileIdx = files.indexOf(file);
        const color = runColor(file.id, fileIdx, selectedRecipeIds);
        const res = results.find(r => r.fileId === file.id) || results[fileIdx];
        const tOnOffset = timeAlignment === 'rfOn' ? getRfOnOffsetSec(file, res) : 0;
        const targetSec = hoverTime + tOnOffset;

        let closestRow: RawLogRow | null = null;
        let minDiff = Infinity;
        for (const r of file.rows) {
          const diff = Math.abs(r.elapsedSec - targetSec);
          if (diff < minDiff) {
            minDiff = diff;
            closestRow = r;
            if (diff < 0.05) break;
          }
        }

        if (closestRow && minDiff <= 3.0) {
          const yVal = metric.getter(closestRow);
          if (!isNaN(yVal)) {
            const formatted = Math.abs(yVal) >= 1000
              ? Math.round(yVal).toLocaleString()
              : Math.abs(yVal) >= 10
              ? (Math.round(yVal * 10) / 10).toLocaleString()
              : (Math.round(yVal * 100) / 100).toLocaleString();

            const fileNo = fileIdx + 1;
            const labelStr = visibleFiles.length > 1 ? `#${fileNo}: ${formatted}` : formatted;

            yValPoints.push({
              label: labelStr,
              px: mapX(hoverTime),
              py: mapY(yVal),
              color,
            });
          }
        }
      });

      // Format Y-value string with unit
      let yValStr = '';
      if (yValPoints.length > 0) {
        const valCombined = yValPoints.map(p => p.label).join(' | ');
        yValStr = metric.unit ? `${valCombined} ${metric.unit}` : valCombined;
      }

      // Draw indicator circle on curve at hover position
      ctx.setLineDash([]);
      yValPoints.forEach(pt => {
        if (pt.py >= padTop && pt.py <= padTop + plotH) {
          ctx.beginPath();
          ctx.arc(Math.round(pt.px), Math.round(pt.py), 3.5, 0, Math.PI * 2);
          ctx.fillStyle = pt.color;
          ctx.fill();
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      });
      ctx.restore();
    }

    // 4-2. 공정 목표/스펙 기준선 (Target / Spec Line)
    if (axisConfig.targetLine !== null && !isNaN(axisConfig.targetLine)) {
      const targetY = mapY(axisConfig.targetLine);
      if (targetY >= padTop && targetY <= padTop + plotH) {
        ctx.save();
        ctx.strokeStyle = '#EA580C';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        ctx.moveTo(padLeft, Math.round(targetY) + 0.5);
        ctx.lineTo(padLeft + plotW, Math.round(targetY) + 0.5);
        ctx.stroke();

        // Target badge
        ctx.setLineDash([]);
        ctx.font = FONT_BADGE;
        const formattedTarget = formatYValue(axisConfig.targetLine);
        const badgeLabel = `Target: ${formattedTarget}`;
        const bw = ctx.measureText(badgeLabel).width;
        const bx = padLeft + plotW - bw - 12;
        const by = Math.max(padTop + 3, Math.min(padTop + plotH - 18, targetY - 14));

        ctx.fillStyle = '#FFF7ED';
        ctx.fillRect(bx, by, bw + 8, 14);
        ctx.strokeStyle = '#EA580C';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx + 0.5, by + 0.5, bw + 8, 14);
        ctx.fillStyle = '#C2410C';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeLabel, bx + 4, by + 7);
        ctx.restore();
      }
    }

    // End of clipped plot area
    ctx.restore();

    // Outer Border (drawn on top of clipped plot area for crisp borders)
    ctx.strokeStyle = isDragging ? '#2563EB' : '#94A3B8';
    ctx.lineWidth = isDragging ? 1.5 : 1.2;
    ctx.strokeRect(padLeft, padTop, plotW, plotH);

    // 겹쳐 보기 오른쪽 Y축 눈금 + 단위
    if (ov) {
      const span2 = Math.max(1e-9, ov.hi - ov.lo);
      ctx.save();
      ctx.font = FONT_NUM;
      ctx.fillStyle = '#6D28D9';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      for (let k = 0; k <= 4; k++) {
        const v = ov.lo + (span2 * k) / 4;
        const y = padTop + plotH - (plotH * k) / 4;
        ctx.strokeStyle = '#A78BFA';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padLeft + plotW, Math.round(y) + 0.5);
        ctx.lineTo(padLeft + plotW + 3, Math.round(y) + 0.5);
        ctx.stroke();
        ctx.fillText(formatStatNum(v).replace(/\.0+$/, ''), padLeft + plotW + 5, Math.round(y));
      }
      ctx.font = FONT_LABEL;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      const fullLabel = `점선: ${ov.m.name} [${ov.m.unit}]`;
      ctx.fillText(ctx.measureText(fullLabel).width > plotW * 0.55 ? `점선: [${ov.m.unit}]` : fullLabel, padLeft + plotW + PAD_R - 2, padTop - 5);
      ctx.restore();
    }

    // 구간 길이 표시 (띠 위쪽)
    const bandR = rangeDraft ?? statRange;
    if (bandR) {
      const b0 = Math.max(minX, Math.min(bandR[0], bandR[1]));
      const b1 = Math.min(maxX, Math.max(bandR[0], bandR[1]));
      if (b1 > b0) {
        const label = `구간 ${Math.abs(bandR[1] - bandR[0]).toFixed(1)}s`;
        ctx.save();
        ctx.font = FONT_TAG;
        const lw = ctx.measureText(label).width;
        const cx = Math.max(padLeft + lw / 2 + 4, Math.min(padLeft + plotW - lw / 2 - 4, (mapX(b0) + mapX(b1)) / 2));
        ctx.fillStyle = 'rgba(255, 251, 235, 0.95)';
        ctx.fillRect(Math.round(cx - lw / 2 - 4), padTop + 2, Math.round(lw + 8), 14);
        ctx.strokeStyle = '#D97706';
        ctx.lineWidth = 1;
        ctx.strokeRect(Math.round(cx - lw / 2 - 4) + 0.5, padTop + 2.5, Math.round(lw + 8), 14);
        ctx.fillStyle = '#92400E';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, Math.round(cx), padTop + 9.5);
        ctx.restore();
      }
    }

    // 위쪽 Step 띠가 그래프 영역과 같은 위치·폭을 갖도록 실제 위치를 측정
    const row = bandRowRef.current;
    if (row) {
      const rr = row.getBoundingClientRect();
      const cr = canvas.getBoundingClientRect();
      const next = {
        left: Math.round(cr.left - rr.left + padLeft),
        right: Math.round(rr.right - cr.right + padRight),
      };
      setTrackPos(p => (p && p.left === next.left && p.right === next.right ? p : next));
    }
  }, [
    sizeTick,
    files,
    results,
    metric,
    visibleFileIds,
    timeAlignment,
    effectiveXRange,
    effectiveYRange,
    axisConfig,
    hoverTime,
    isDragging,
    showStepTimeline,
    alignedSteps,
    fontsLoaded,
    highlightFileId,
    chartHeight,
    overlayMetric,
    overlayYRange,
    statRange,
    rangeDraft,
    PAD_R,
    selectedRecipeIds,
    epdMarks,
  ]);

  const catStyle = CATEGORY_STYLES[metric.category];

  /** '엑셀 저장': 화면과 같은 데이터 · 색 · 축 범위로 엑셀 차트 만들기 */
  const buildExcelSpec = (): XChartSpec | null => {
    const toPts = (file: ParsedLogFile, off: number, get: (r: RawLogRow) => number) => {
      const pts: [number, number][] = [];
      file.rows.forEach(r => {
        const v = get(r);
        if (Number.isFinite(v)) pts.push([Math.round((r.elapsedSec - off) * 1000) / 1000, v]);
      });
      return pts;
    };
    const series: XSeries[] = [];
    visibleFiles.forEach(({ file, idx, color, rcpName }) => {
      const res = results.find(r => r.fileId === file.id) || results[idx];
      const off = timeAlignment === 'rfOn' ? getRfOnOffsetSec(file, res) : 0;
      series.push({ name: `#${idx + 1} ${rcpName}`, unit: metric.unit, color, points: toPts(file, off, metric.getter), side: 'L' });
      if (overlayMetric)
        series.push({
          name: `#${idx + 1} ${rcpName} · ${overlayMetric.name}`,
          unit: overlayMetric.unit,
          color,
          points: toPts(file, off, overlayMetric.getter),
          side: 'R',
        });
    });
    if (series.every(x => x.points.length === 0)) return null;
    // X: 확대·직접 입력이면 그대로, 아니면 보기 좋은 범위
    const [x0, x1] = effectiveXRange;
    const xCustom = cardXRange !== null || axisConfig.xMin !== null || axisConfig.xMax !== null;
    const xn = niceAxis(x0, x1, 8);
    const xStepUser = axisConfig.xStep && axisConfig.xStep > 0 && (x1 - x0) / axisConfig.xStep <= 12 ? axisConfig.xStep : null;
    const x = {
      min: xCustom ? Math.round(x0 * 10) / 10 : xn.min,
      max: xCustom ? Math.round(x1 * 10) / 10 : xn.max,
      major: xStepUser ?? xn.major,
      title: timeAlignment === 'rfOn' ? 'Time (sec, RF On = 0)' : 'Time (sec)',
      grid: axisConfig.showVGrid,
    };
    // Y: 직접 입력이면 그대로, 아니면 보기 좋은 범위
    const [y0, y1] = effectiveYRange;
    const yCustom = axisConfig.yMin !== null || axisConfig.yMax !== null;
    // 값이 0 아래로 내려가지 않으면 0부터 (화면의 위·아래 여백은 엑셀에서 빼기)
    const dataMin = Math.min(...series.filter(s2 => s2.side !== 'R').flatMap(s2 => s2.points.map(p => p[1])));
    const yn = niceAxis(dataMin >= 0 ? 0 : y0, y1 <= 0 ? y1 : Math.max(...series.filter(s2 => s2.side !== 'R').flatMap(s2 => s2.points.map(p => p[1]))) * 1.04, 6);
    const yMajor = axisConfig.yStep && axisConfig.yStep > 0 ? axisConfig.yStep : yn.major;
    const dec = axisConfig.decimalPlaces === 'auto' ? null : axisConfig.decimalPlaces;
    const yL = {
      min: yCustom ? y0 : yn.min,
      max: yCustom ? y1 : yn.max,
      major: yMajor,
      title: `${metric.name} [${metric.unit}]`,
      format: axisFormat(yMajor, dec),
      log: axisConfig.isLogScale && y1 > 0,
      grid: axisConfig.showHGrid,
    };
    if (yL.log && yL.min <= 0) yL.min = Math.max(0.001, Math.min(...series.flatMap(s2 => s2.points.map(p => p[1]).filter(v => v > 0))) || 0.1);
    let yR: XChartSpec['yR'] = null;
    if (overlayMetric) {
      const vals = series.filter(s2 => s2.side === 'R').flatMap(s2 => s2.points.map(p => p[1]));
      const rn = niceAxis(Math.min(0, ...vals), Math.max(...vals, 1), 6);
      yR = { ...rn, title: `${overlayMetric.name} [${overlayMetric.unit}]`, format: axisFormat(rn.major), grid: false };
    }
    return {
      title: `${metric.name} [${metric.unit}]${overlayMetric ? ` + ${overlayMetric.name}` : ''}`,
      series,
      x,
      yL,
      yR,
      steps: showStepTimeline ? alignedSteps.map(st => ({ step: st.step, name: st.stepName, start: st.alignedStart, end: st.alignedEnd })) : [],
      cursorT: Math.round(((x.min + x.max) / 2) * 10) / 10,
      fileName: `${metric.name}_Excel_Chart.xlsx`,
    };
  };

  return (
    <div
      ref={containerRef}
      className="bg-[#F8FAFC] border border-slate-400 rounded-2xl overflow-hidden shadow-xs border-t-2 flex flex-col select-none relative"
      style={{ borderTopColor: catStyle.dotColor }}
    >
      {/* 1. Card Header */}
      <div className="px-3 py-2 bg-[#E2E8F0] border-b border-slate-300 flex items-center justify-between gap-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <span title="Ⓑ Run 간 비교 그래프" data-tone-mark="b" className="inline-flex"><ToneMark tone="b" size={16} /></span>
          <span
            className="text-[9.5px] font-bold px-1.5 py-0.2 rounded border shrink-0"
            style={{
              backgroundColor: catStyle.badgeBg,
              borderColor: catStyle.badgeBorder,
              color: catStyle.lightTextColor,
            }}
          >
            {catStyle.name}
          </span>
          <span className="text-xs font-bold text-[#0F172A] truncate" title={metric.name}>
            {metric.name}
          </span>
          <span className="text-[10px] text-[#475569] font-mono shrink-0">
            [{metric.unit}]
          </span>
          {overlayMetric && (
            <span
              className="text-[9.5px] font-semibold px-1 py-[1px] rounded border border-[#C4B5FD] bg-[#F5F3FF] text-[#6D28D9] truncate min-w-0"
              title={`점선(오른쪽 축): ${overlayMetric.name} [${overlayMetric.unit}]`}
            >
              + {overlayMetric.name}
            </span>
          )}
        </div>

        {/* Action Buttons: 그래프 복사 + 줌 리셋 + 축 서식 (구간 선택·겹쳐 보기는 그래프 분석 매니저) */}
        <div className="flex items-center gap-1 shrink-0">
          <CopyImageButton compact target={() => containerRef.current} fileName={`${metric.name}.png`} />
          <ExcelSaveButton compact getSpec={buildExcelSpec} />
          {isCustomOrZoomed && (
            <button
              onClick={handleResetCard}
              className="px-1.5 py-0.5 text-[9.5px] font-bold text-[#2563EB] hover:bg-blue-50 bg-white border border-[#BFDBFE] rounded shadow-2xs transition-all cursor-pointer"
              title="이 그래프 범위/축 설정 초기화"
            >
              초기화
            </button>
          )}

          {/* 엑셀 스타일 [축 서식] 설정 토글 버튼 */}
          <button
            onClick={() => setIsFormatOpen(prev => !prev)}
            className={`flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded-lg shadow-2xs transition-all active:scale-[0.98] cursor-pointer ${
              isFormatOpen
                ? 'bg-[#2563EB] text-white border border-[#2563EB]'
                : 'text-[#0F172A] hover:bg-slate-200 bg-white border border-slate-300'
            }`}
            title="Excel과 동일한 축 서식 설정 (경계 최소/최대값, 눈금 간격 10초 설정)"
          >
            <SlidersHorizontal className="w-3 h-3" />
            <span>축 서식</span>
          </button>
        </div>
      </div>

      {/* 2. Chart Legend (한 줄 고정 + 클릭 시 드롭다운 팝오버) */}
      <div className="px-2.5 py-1 bg-[#F1F5F9] border-b border-slate-300 flex items-center justify-between gap-2 text-[9.5px] relative min-h-[30px] select-none">
        {/* Left: Legend Dropdown Toggle Button + Inline representative chips */}
        <div className="flex items-center gap-1.5 min-w-0 overflow-hidden flex-1">
          {/* Dropdown Toggle Button */}
          <button
            type="button"
            onClick={() => setIsLegendOpen(prev => !prev)}
            className={`flex items-center gap-1 px-2 py-0.5 rounded border text-[9px] font-bold transition-all shadow-2xs shrink-0 cursor-pointer ${
              isLegendOpen
                ? 'bg-[#2563EB] text-white border-[#2563EB]'
                : 'bg-white hover:bg-slate-100 text-[#0F172A] border-slate-300'
            }`}
            title="클릭하여 전체 범례 드롭다운 열기/닫기"
          >
            <span>범례 ({visibleFiles.length})</span>
            {isLegendOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>

          {/* Inline Preview Chips (최대 2개 노출 후 +N개 더보기 버튼 표시) */}
          <div className="flex items-center gap-1 overflow-hidden min-w-0">
            {visibleFiles.slice(0, 2).map(item => (
              <div
                key={item.file.id}
                onClick={() => setIsLegendOpen(prev => !prev)}
                className="flex items-center gap-1 font-mono text-[9px] text-[#0F172A] bg-white hover:bg-blue-50/50 px-1.5 py-0.2 rounded border border-slate-300 hover:border-blue-400 shrink-0 cursor-pointer transition-colors"
                title={`${item.rcpName} (클릭 시 전체 범례 드롭다운 열기)`}
              >
                <span className="w-2 h-1.5 rounded-xs shrink-0" style={{ backgroundColor: item.color }} />
                <span className="font-semibold truncate max-w-[120px]">
                  #{item.idx + 1} {item.rcpName}
                </span>
              </div>
            ))}

            {visibleFiles.length > 2 && (
              <button
                type="button"
                onClick={() => setIsLegendOpen(true)}
                className="px-1.5 py-0.2 rounded bg-white hover:bg-blue-50 border border-slate-300 hover:border-[#2563EB] text-[#2563EB] text-[8.5px] font-bold shrink-0 cursor-pointer transition-all shadow-2xs"
                title="모든 범례 목록 드롭다운 보기"
              >
                +{visibleFiles.length - 2}개 더보기 ▾
              </button>
            )}
          </div>
        </div>

        {/* Right: Axis Helper Text */}
        <span className="text-[8.5px] text-[#475569] font-mono shrink-0 hidden sm:inline whitespace-nowrap">
          간격: {axisConfig.xStep || 10}s · 휠: 줌 · {selectMode ? '드래그: 구간 선택' : '드래그: 이동 · Shift+드래그: 구간'}
        </span>

        {/* Dropdown Floating Popover */}
        {isLegendOpen && (
          <div
            ref={legendRef}
            className="absolute top-[31px] left-2 right-2 sm:right-auto sm:w-[580px] max-w-[calc(100%-16px)] bg-white/98 backdrop-blur-md border border-slate-400 rounded-xl shadow-xl z-40 p-2.5 space-y-2 animate-in fade-in zoom-in-95 duration-100"
            style={{ maxHeight: '310px' }}
          >
            {/* Popover Header */}
            <div className="flex items-center justify-between pb-1.5 border-b border-slate-200">
              <div className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#2563EB]" />
                <span className="text-[11px] font-bold text-[#0F172A]">
                  공정 범례 목록 (표시 {visibleFiles.length}개 / 전체 {files.length}개)
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsLegendOpen(false)}
                className="p-1 rounded text-[#64748B] hover:text-[#0F172A] hover:bg-slate-100 transition-all cursor-pointer"
                title="닫기"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Popover Items Grid (Responsive columns with scrollbar) */}
            <div className="max-h-[220px] overflow-y-auto scrollbar-thin pr-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
              {visibleFiles.map(item => (
                <div
                  key={item.file.id}
                  className="flex items-center gap-1.5 font-mono text-[9px] text-[#0F172A] bg-[#F8FAFC] hover:bg-blue-50/60 px-2 py-1 rounded-lg border border-slate-300 transition-colors"
                  title={item.rcpName}
                >
                  <span
                    className="w-2.5 h-2 rounded-xs shrink-0 shadow-2xs"
                    style={{ backgroundColor: item.color }}
                  />
                  <span className="font-bold text-[#2563EB] shrink-0">
                    #{item.idx + 1}
                  </span>
                  <span className="font-medium truncate text-[#1E293B]" title={item.rcpName}>
                    {item.rcpName}
                  </span>
                </div>
              ))}
            </div>

            {/* Popover Footer */}
            <div className="pt-1.5 border-t border-slate-200 flex items-center justify-between text-[9px] text-[#64748B]">
              <span>좌측 사이드바에서 개별 Run을 ON/OFF하거나 단독 보기할 수 있습니다.</span>
              <button
                type="button"
                onClick={() => setIsLegendOpen(false)}
                className="px-2 py-0.5 bg-slate-100 hover:bg-slate-200 text-[#334155] rounded text-[9.5px] font-bold transition-all cursor-pointer"
              >
                닫기
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 2-1. Step Sequence Timeline Band Bar (Top Step Indicator) */}
      {showStepTimeline && alignedSteps.length > 0 && (
        <div ref={bandRowRef} className="bg-[#EAEFF5] border-b border-slate-300 px-2 py-1 flex items-center select-none relative h-[31px]">
          {/* 왼쪽 라벨: 그래프 Y축 숫자 영역 폭에 맞춤 */}
          <div
            className="shrink-0 flex items-center gap-1 text-[9px] font-bold text-[#334155] pr-1"
            style={{ width: trackPos ? Math.max(40, trackPos.left - 8 - 4) : 52 }}
            title={
              refFile
                ? `Step 기준: #${files.findIndex(f => f.id === refFile.id) + 1} ${
                    results.find(r => r.fileId === refFile.id)?.rcpName ||
                    refFile.meta.recipeName ||
                    refFile.fileName
                  } (${alignedSteps.length}개 Step)`
                : 'Step 순서'
            }
          >
            <Layers className="w-3 h-3 text-[#2563EB] shrink-0" />
            <span className="truncate">
              Step{refFile ? ` #${files.findIndex(f => f.id === refFile.id) + 1}` : ''}
            </span>
          </div>

          {/* Step 띠: 측정한 그래프 영역(left/right)에 맞춰 배치 → 그래프 안의 Step 구분선과 정확히 일치 */}
          <div
            className={`h-[21px] rounded overflow-hidden bg-slate-300/60 ${
              trackPos
                ? 'absolute top-1/2 -translate-y-1/2 ring-1 ring-slate-400' /* ring은 폭을 줄이지 않아 Step 위치가 그래프와 1px도 어긋나지 않음 */
                : 'flex-1 relative mr-[10px] border border-slate-400'
            }`}
            style={trackPos ? { left: trackPos.left, right: trackPos.right, boxSizing: 'border-box' } : undefined}
          >
            {alignedSteps.map((step, si) => {
              const [minX, maxX] = effectiveXRange;
              const spanX = Math.max(0.1, maxX - minX);
              const visStart = Math.max(minX, step.alignedStart);
              // 다음 Step 시작 시점까지 이어서 그림 → 샘플 간격 틈 없이 그래프 구분선과 같은 위치에서 바뀜
              const nextStart = alignedSteps[si + 1]?.alignedStart;
              const blockEnd = nextStart !== undefined && nextStart > step.alignedStart ? nextStart : step.alignedEnd;
              const visEnd = Math.min(maxX, blockEnd);
              if (visEnd <= minX || visStart >= maxX) return null;

              const leftPct = ((visStart - minX) / spanX) * 100;
              const widthPct = Math.max(0.4, ((visEnd - visStart) / spanX) * 100);
              // Step 번호가 0·음수·숫자가 아니어도 색 목록 범위를 벗어나지 않도록 보정
              const stepIdx = Number.isFinite(step.step) ? Math.round(step.step) - 1 : 0;
              const palette =
                STEP_PALETTE[((stepIdx % STEP_PALETTE.length) + STEP_PALETTE.length) % STEP_PALETTE.length] ?? STEP_PALETTE[0];

              return (
                <div
                  key={step.step}
                  onClick={() => {
                    const pad = Math.max(1, step.durationSec * 0.05);
                    setCardXRange([
                      Math.round((step.alignedStart - pad) * 10) / 10,
                      Math.round((step.alignedEnd + pad) * 10) / 10,
                    ]);
                  }}
                  title={`Step ${step.step}: ${step.stepName} · ${step.durationSec}s (${step.alignedStart.toFixed(1)}s ~ ${step.alignedEnd.toFixed(1)}s) [클릭 시 Step 구간으로 줌]`}
                  className={`absolute top-0 bottom-0 flex items-center justify-center ${
                    si > 0 && step.alignedStart > minX ? 'border-l' : ''
                  } transition-all cursor-pointer hover:brightness-95 active:scale-[0.99] ${palette.badgeClass}`}
                  style={{
                    left: `${leftPct}%`,
                    width: `${widthPct}%`,
                  }}
                >
                  <span className="truncate px-0.5 text-[8.5px] font-semibold leading-none pointer-events-none">
                    {widthPct > 15
                      ? `Step ${step.step} (${step.stepName})`
                      : widthPct > 6
                      ? CLN_STEP_RE.test(step.stepName || '') ? step.stepName : `Step ${step.step}`
                      : `S${step.step}`}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 3. Canvas Area + 오른쪽 커서 값 표 */}
      <div className={`p-2 bg-[#EEF2F6] flex-1 flex ${panelBelow ? 'flex-col' : ''} items-stretch gap-1.5 relative`} style={{ minHeight: chartHeight }}>
        <div ref={plotWrapRef} className="flex-1 min-w-0 flex items-center justify-center">
        <canvas
          ref={canvasRef}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseLeave={handleMouseLeave}
          onDoubleClick={handleResetCard}
          style={{ imageRendering: 'auto' }}
          className={`w-full block ${
            isSelecting || selectMode
              ? 'cursor-col-resize'
              : isDragging
              ? 'cursor-grabbing'
              : isCustomOrZoomed
              ? 'cursor-grab'
              : 'cursor-crosshair'
          }`}
          title={selectMode ? '드래그: 구간 선택 (모든 그래프에 적용) | 마우스 휠: 확대/축소 | 더블클릭: 줌 초기화' : '마우스 휠: 개별 확대/축소 | 좌클릭 드래그: 개별 좌우 이동 | Shift+드래그: 구간 선택 | 더블클릭: 줌 초기화'}
        />
        </div>

        <CursorValuePanel
          height={chartHeight}
          below={panelBelow}
          unit2={overlayMetric?.unit}
          files={files}
          results={results}
          visibleFileIds={visibleFileIds}
          values={panelInfo?.fileValues ?? null}
          timeLabel={
            panelInfo
              ? `${panelInfo.timeFormatted} s${panelInfo.stepStr ? ' · ' + panelInfo.stepStr.replace(/\(.*\)$/, '') : ''}`
              : null
          }
          live={hoverInfo !== null}
          unit={metric.unit}
          sort={valueSort}
          onChangeSort={onChangeValueSort}
          highlightFileId={highlightFileId}
          onHighlight={setHighlightFileId}
          selectedIds={selectedRecipeIds}
          onToggle={onToggleRecipe}
          onSetSelected={onSetRecipeSelected}
          onClearSelection={onClearRecipeSelection}
        />

        {/* 4. [축 서식] 컴팩트 팝오버 (그래프 오른쪽 위, 그래프를 가리지 않는 작은 창) */}
        {isFormatOpen && (
          <div
            className="absolute right-2 top-2 z-30 w-[300px] max-w-[calc(100%-16px)] bg-white rounded-lg shadow-lg border border-slate-400 text-[11px] text-[#0F172A] animate-in fade-in zoom-in-95 duration-100"
            onMouseDown={e => e.stopPropagation()}
          >
            {/* 머리: 탭 + 닫기 */}
            <div className="flex items-center gap-1 px-1.5 py-1 bg-[#E2E8F0] border-b border-slate-300 rounded-t-lg">
              <SlidersHorizontal className="w-3 h-3 text-[#2563EB] shrink-0" />
              <div className="flex-1 flex gap-0.5 bg-[#CBD5E1]/60 p-0.5 rounded-md">
                <SegBtn active={formatTab === 'x'} onClick={() => setFormatTab('x')}>
                  가로축 (시간)
                </SegBtn>
                <SegBtn active={formatTab === 'y'} onClick={() => setFormatTab('y')}>
                  세로축 (값)
                </SegBtn>
              </div>
              <button
                type="button"
                onClick={() => setIsFormatOpen(false)}
                aria-label="축 서식 닫기"
                className="p-0.5 rounded text-[#64748B] hover:text-[#0F172A] hover:bg-slate-300/60 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="p-2 space-y-1.5">
              {formatTab === 'x' ? (
                <>
                  <AxisRow label="경계 (s)">
                    <AxisNum value={axisConfig.xMin} placeholder="최소 자동" onChange={v => setAxisConfig(p => ({ ...p, xMin: v }))} />
                    <AxisNum value={axisConfig.xMax} placeholder="최대 자동" onChange={v => setAxisConfig(p => ({ ...p, xMax: v }))} />
                  </AxisRow>
                  <AxisRow label="눈금 간격 (s)">
                    <AxisNum
                      value={axisConfig.xStep}
                      placeholder="주 10"
                      onChange={v => setAxisConfig(p => ({ ...p, xStep: v !== null && v > 0 ? v : 10.0 }))}
                    />
                    <AxisNum
                      value={axisConfig.xMinorStep}
                      placeholder="보조 자동"
                      onChange={v => setAxisConfig(p => ({ ...p, xMinorStep: v !== null && v > 0 ? v : null }))}
                    />
                  </AxisRow>
                  <AxisRow label="눈금선">
                    <AxisCheck checked={axisConfig.showVGrid} onChange={c => setAxisConfig(p => ({ ...p, showVGrid: c }))}>
                      주
                    </AxisCheck>
                    <AxisCheck checked={axisConfig.showVMinorGrid} onChange={c => setAxisConfig(p => ({ ...p, showVMinorGrid: c }))}>
                      보조
                    </AxisCheck>
                    <AxisCheck checked={axisConfig.showTickMarks} onChange={c => setAxisConfig(p => ({ ...p, showTickMarks: c }))}>
                      눈금 틱
                    </AxisCheck>
                  </AxisRow>
                  <button
                    type="button"
                    onClick={() => {
                      onApplyGlobalXFormat({
                        xMin: axisConfig.xMin,
                        xMax: axisConfig.xMax,
                        xStep: axisConfig.xStep,
                        xMinorStep: axisConfig.xMinorStep,
                        showVGrid: axisConfig.showVGrid,
                        showVMinorGrid: axisConfig.showVMinorGrid,
                        showTickMarks: axisConfig.showTickMarks,
                      });
                      setJustAppliedToAll(true);
                      setTimeout(() => setJustAppliedToAll(false), 2000);
                    }}
                    className="w-full flex items-center justify-center gap-1 py-1 bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1E40AF] border border-[#BFDBFE] rounded text-[10.5px] font-bold cursor-pointer"
                    title="이 가로축 설정을 모든 그래프에 똑같이 적용합니다"
                  >
                    {justAppliedToAll ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-600" />
                        <span className="text-emerald-700">모든 그래프에 적용됨</span>
                      </>
                    ) : (
                      <>
                        <Globe className="w-3 h-3" />
                        <span>모든 그래프에 가로축 적용</span>
                      </>
                    )}
                  </button>
                </>
              ) : (
                <>
                  <AxisRow label={`경계${metric.unit ? ` (${metric.unit})` : ''}`}>
                    <AxisNum value={axisConfig.yMin} placeholder="최소 자동" onChange={v => setAxisConfig(p => ({ ...p, yMin: v }))} />
                    <AxisNum value={axisConfig.yMax} placeholder="최대 자동" onChange={v => setAxisConfig(p => ({ ...p, yMax: v }))} />
                  </AxisRow>
                  <AxisRow label="눈금 간격">
                    <AxisNum
                      value={axisConfig.yStep}
                      placeholder="주 자동"
                      onChange={v => setAxisConfig(p => ({ ...p, yStep: v !== null && v > 0 ? v : null }))}
                    />
                    <AxisNum
                      value={axisConfig.yMinorStep}
                      placeholder="보조 자동"
                      onChange={v => setAxisConfig(p => ({ ...p, yMinorStep: v !== null && v > 0 ? v : null }))}
                    />
                  </AxisRow>
                  <AxisRow label="표시 형식">
                    <select
                      aria-label="소수 자릿수"
                      value={axisConfig.decimalPlaces}
                      onChange={e => {
                        const val = e.target.value;
                        setAxisConfig(p => ({ ...p, decimalPlaces: val === 'auto' ? 'auto' : (parseInt(val, 10) as 0 | 1 | 2) }));
                      }}
                      className={AXIS_INPUT}
                    >
                      <option value="auto">소수 자동</option>
                      <option value="0">정수</option>
                      <option value="1">소수 1자리</option>
                      <option value="2">소수 2자리</option>
                    </select>
                    <select
                      aria-label="표시 단위"
                      value={axisConfig.displayUnit}
                      onChange={e => setAxisConfig(p => ({ ...p, displayUnit: e.target.value as 'auto' | 'k' }))}
                      className={AXIS_INPUT}
                    >
                      <option value="auto">원래 값</option>
                      <option value="k">천 단위 (k)</option>
                    </select>
                  </AxisRow>
                  <AxisRow label="눈금 · 선">
                    <AxisCheck checked={axisConfig.showHGrid} onChange={c => setAxisConfig(p => ({ ...p, showHGrid: c }))}>
                      주
                    </AxisCheck>
                    <AxisCheck checked={axisConfig.showHMinorGrid} onChange={c => setAxisConfig(p => ({ ...p, showHMinorGrid: c }))}>
                      보조
                    </AxisCheck>
                    <AxisCheck checked={axisConfig.showZeroBaseline} onChange={c => setAxisConfig(p => ({ ...p, showZeroBaseline: c }))}>
                      0 기준선
                    </AxisCheck>
                    <AxisCheck checked={axisConfig.isLogScale} onChange={c => setAxisConfig(p => ({ ...p, isLogScale: c }))}>
                      로그
                    </AxisCheck>
                  </AxisRow>
                  <AxisRow label="목표선">
                    <AxisNum
                      value={axisConfig.targetLine}
                      placeholder="예: 4700 (없음)"
                      onChange={v => setAxisConfig(p => ({ ...p, targetLine: v }))}
                      accent
                    />
                  </AxisRow>
                </>
              )}
            </div>

            {/* 아래: 기본값 복원 */}
            <div className="flex items-center justify-between px-2 py-1 border-t border-slate-200 bg-[#F8FAFC] rounded-b-lg">
              <button
                type="button"
                onClick={handleResetCard}
                className="text-[10px] text-[#64748B] hover:text-[#DC2626] font-semibold cursor-pointer"
              >
                기본값 복원
              </button>
              <span className="text-[9.5px] text-[#94A3B8]">빈칸 = 자동</span>
            </div>
          </div>
        )}
      </div>

      {/* 5. 구간 통계 (모든 그래프 공통 구간) */}
      {statRange && (
        <RangeStatsTable
          range={statRange}
          sections={[
            { metric, stats: computeRangeStats(metric, files, results, visibleFileIds, timeAlignment, statRange[0], statRange[1], selectedRecipeIds) },
            ...(overlayMetric
              ? [{ metric: overlayMetric, stats: computeRangeStats(overlayMetric, files, results, visibleFileIds, timeAlignment, statRange[0], statRange[1], selectedRecipeIds), overlay: true }]
              : []),
          ]}
          highlightFileId={highlightFileId}
          onHighlight={setHighlightFileId}
          onClear={() => onSetStatRange(null)}
        />
      )}
    </div>
  );
};

/** 그래프 아래 구간 통계 표: Recipe별 Avg.·Min·Max·Max−Min·STD·Unif. (겹쳐 보기 항목은 아래 묶음) */
const RangeStatsTable: React.FC<{
  range: [number, number];
  sections: { metric: MetricDefinition; stats: RangeStat[]; overlay?: boolean }[];
  highlightFileId: string | null;
  onHighlight: (id: string | null) => void;
  onClear: () => void;
}> = ({ range, sections, highlightFileId, onHighlight, onClear }) => {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const head = ['항목', 'No.', 'Recipe', 'Avg.', 'Min', 'Max', 'Max-Min', 'STD', 'Unif.(%)'];
    const lines = [`구간\t${range[0].toFixed(1)} ~ ${range[1].toFixed(1)} s (${(range[1] - range[0]).toFixed(1)} s)`, head.join('\t')];
    sections.forEach(sec =>
      sec.stats.forEach(st =>
        lines.push(
          [
            `${sec.metric.name} [${sec.metric.unit}]`,
            st.fileNo,
            st.name,
            formatStatNum(st.avg),
            formatStatNum(st.min),
            formatStatNum(st.max),
            formatStatNum(st.max - st.min),
            formatStatNum(st.sd),
            st.unif === null ? '-' : st.unif.toFixed(2),
          ].join('\t')
        )
      )
    );
    // 값 + 화면 표 서식(엑셀에서 색·테두리 그대로) 함께 복사
    if (await copyTextAndTables(lines.join('\n'))) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };
  const th = 'px-1 py-[3px] border border-slate-400 bg-[#DDE3EA] text-[#334155] font-bold whitespace-nowrap text-center align-middle';
  const td = 'px-1 py-[2px] border border-slate-400 tabular-nums text-center align-middle whitespace-nowrap';
  return (
    <div className="border-t border-slate-300 bg-white" data-range-stats onMouseLeave={() => onHighlight(null)}>
      <div className="flex items-center justify-between gap-2 px-2.5 py-1 bg-[#FFFBEB] border-b border-[#FDE68A] text-[10.5px]">
        <span className="flex items-center gap-1.5 min-w-0">
          <Ruler className="w-3 h-3 text-[#D97706] shrink-0" />
          <span className="font-bold text-[#92400E] whitespace-nowrap">구간 통계</span>
          <span className="font-semibold text-[#0F172A] tabular-nums whitespace-nowrap">
            {range[0].toFixed(1)} ~ {range[1].toFixed(1)} s
          </span>
          <span className="text-[#B45309] tabular-nums whitespace-nowrap">({(range[1] - range[0]).toFixed(1)} s)</span>
          <span className="text-[9.5px] text-[#94A3B8] truncate hidden md:inline">· 모든 그래프에 같은 구간</span>
        </span>
        <span className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={copy}
            className="flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-slate-300 bg-white text-[10px] font-semibold text-[#2563EB] hover:border-[#2563EB] cursor-pointer"
            title="엑셀에 붙여 넣을 수 있게 표 복사"
          >
            <Copy className="w-3 h-3" />
            {copied ? '복사됨' : '복사'}
          </button>
          <button
            type="button"
            onClick={onClear}
            className="flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-slate-300 bg-white text-[10px] font-semibold text-[#475569] hover:text-[#DC2626] hover:border-[#FCA5A5] cursor-pointer"
            title="구간 해제 (모든 그래프)"
          >
            <X className="w-3 h-3" />
            해제
          </button>
        </span>
      </div>
      <div className="max-h-[220px] overflow-auto scrollbar-thin">
        <table className="w-full border-collapse text-[10.5px]">
          <thead className="sticky top-0 z-10">
            <tr>
              <th className={`${th} text-left pl-2`}>Recipe</th>
              <th className={th}>Avg.</th>
              <th className={th}>Min</th>
              <th className={th}>Max</th>
              <th className={th}>Max−Min</th>
              <th className={th}>STD</th>
              <th className={th}>Unif.(%)</th>
            </tr>
          </thead>
          <tbody>
            {sections.map(sec => (
              <React.Fragment key={sec.metric.id}>
                {sections.length > 1 && (
                  <tr>
                    <td
                      colSpan={7}
                      className={`px-2 py-[2px] border border-slate-400 font-bold text-[10px] ${sec.overlay ? 'bg-[#F5F3FF] text-[#6D28D9]' : 'bg-[#EFF6FF] text-[#1E3A8A]'}`}
                    >
                      {sec.overlay ? '점선 · ' : '실선 · '}
                      {sec.metric.name} [{sec.metric.unit}]
                    </td>
                  </tr>
                )}
                {sec.stats.length === 0 ? (
                  <tr>
                    <td colSpan={7} className={`${td} text-[#94A3B8]`}>
                      이 구간에 데이터가 없습니다
                    </td>
                  </tr>
                ) : (
                  sec.stats.map((st, i) => (
                    <tr
                      key={st.fileId}
                      onMouseEnter={() => onHighlight(st.fileId)}
                      className={highlightFileId === st.fileId ? 'bg-[#DBEAFE]' : i % 2 ? 'bg-[#EDF2F7]' : 'bg-white'}
                    >
                      <td className={`${td} text-left pl-2 max-w-[150px] overflow-hidden`}>
                        <span className="flex items-center gap-1 min-w-0">
                          <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: st.color }} />
                          <span className="font-bold text-[#334155] shrink-0">#{st.fileNo}</span>
                          <span className="font-semibold text-[#475569] truncate">{st.name}</span>
                        </span>
                      </td>
                      <td className={`${td} font-bold text-[#0F172A]`}>{formatStatNum(st.avg)}</td>
                      <td className={td}>{formatStatNum(st.min)}</td>
                      <td className={td}>{formatStatNum(st.max)}</td>
                      <td className={`${td} font-semibold`}>{formatStatNum(st.max - st.min)}</td>
                      <td className={td}>{formatStatNum(st.sd)}</td>
                      <td className={td}>{st.unif === null ? '-' : st.unif.toFixed(2)}</td>
                    </tr>
                  ))
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
