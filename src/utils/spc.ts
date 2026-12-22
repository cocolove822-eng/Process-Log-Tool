/**
 * Run별 추세 관리도 (SPC) 계산
 *
 * - 한 Run(Depo)에 값 1개 → 개별값 관리도 (I-MR chart)
 * - 중심선 CL = 기준 구간 값들의 평균
 * - σ = 이동범위 평균(MR̄) ÷ 1.128  (이동범위 = 이웃한 두 값의 차이 절대값, d2 = 1.128)
 * - 관리 한계 UCL / LCL = CL ± 3σ
 * - 판정 규칙
 *   1) 관리선 밖: UCL 초과 또는 LCL 미만
 *   2) (사용 안 함) 7점 연속 한쪽: 7개 이상 연속으로 CL 위(또는 아래)
 *   3) 7점 연속 상승·하강: 7개 이상 연속으로 계속 커짐(또는 계속 작아짐) — 같은 값은 연속을 끊음
 */
import { displayRecipeName } from './recipeName';
import { AnalysisFileResult, ParsedLogFile, ProcessDataSetRow } from '../types/pecvd';

export type SpcRule = 'beyond' | 'side' | 'trend';

export const SPC_RULE_LABEL: Record<SpcRule, string> = {
  beyond: '관리선 밖',
  side: '7점 연속 한쪽',
  trend: '7점 연속 상승·하강',
};

/** '7점 연속 한쪽' 규칙 사용 여부 (사용자 요청으로 끔 — 관리선 밖 · 연속 상승·하강만 판정) */
export const SPC_USE_SIDE_RULE = false;
/** 연속 판정에 필요한 점 수 */
export const SPC_RUN_LENGTH = 7;
/** 개별값 관리도 상수 d2 (n=2) */
export const SPC_D2 = 1.128;

export interface SpcMetricDef {
  id: string;
  name: string;
  unit: string;
  digits: number;
  /** 항목 묶음 (선택칩 정렬용) */
  group: 'RF' | 'Matcher' | 'Pressure' | 'Time' | 'Gas' | 'Heater' | 'Timing' | 'CLN';
  /** H/W 시점 항목: 묶음(Step 구간) 이름 */
  sub?: string;
  get: (r: AnalysisFileResult) => number | null | undefined;
  /** 값이 없을 때 안내 */
  emptyHint?: string;
}

const num = (v: number | null | undefined): number | null =>
  v === null || v === undefined || !Number.isFinite(v) ? null : v;

export const SPC_METRICS: SpcMetricDef[] = [
  { id: 'reflectMax', name: 'RF Reflect Max', unit: 'W', digits: 1, group: 'RF', get: r => r.monitoringData?.rfReflectPowerMax },
  {
    id: 'rfRamp',
    name: 'RF 도달 소요시간',
    unit: 's',
    digits: 1,
    group: 'Time',
    get: r => (r.tReach !== null && r.tReach !== undefined && r.tOn !== null && r.tOn !== undefined ? r.tReach - r.tOn : null),
  },
  { id: 'dcBiasAvg', name: 'Vdc', unit: 'V', digits: 1, group: 'Matcher', get: r => r.monitoringData?.matcherDCBiasAvg },
  { id: 'irmsAvg', name: 'Irms', unit: 'A', digits: 2, group: 'Matcher', get: r => r.monitoringData?.matcherIrmsAvg },
  { id: 'loadAvg', name: 'Load', unit: '%', digits: 1, group: 'Matcher', get: r => r.monitoringData?.matcherLoadAvg },
  { id: 'tuneAvg', name: 'Tune', unit: '%', digits: 1, group: 'Matcher', get: r => r.monitoringData?.matcherTuneAvg },
  { id: 'tvPosAvg', name: 'T/V Position', unit: '%', digits: 1, group: 'Pressure', get: r => r.monitoringData?.tvPositionAvg },
  // 요청 순서 목록에 없던 항목: 삭제하지 않고 맨 뒤에 유지
  { id: 'vppAvg', name: 'Vpp', unit: 'V', digits: 1, group: 'Matcher', get: r => r.monitoringData?.matcherVppAvg },
];

/** 드롭다운으로 추가할 수 있는 Parameter (Depo 구간 평균값 등, Run마다 값 1개) */
const devAvg = (k: keyof AnalysisFileResult['deviation']) => (r: AnalysisFileResult) => {
  const st = r.deviation?.[k] as { avg?: number | null } | undefined;
  return st?.avg ?? null;
};
/** H/W Control 시점 (초) — H/W Control 시점 분석과 같은 값 ('유지' 칸은 값 없음) */
type HwTimingSide = 'start' | 'end';
const hwTiming = (side: HwTimingSide, field: string) => (r: AnalysisFileResult) => {
  const row = (side === 'start' ? r.hwStart : r.hwEndRF) as unknown as
    | (Record<string, unknown> & { cellStatus?: Partial<Record<string, string>> })
    | null
    | undefined;
  if (!row || row.cellStatus?.[field] === 'keep') return null;
  const v = row[field];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};
const TIMING_LANES: { sub: string; side: HwTimingSide; items: [string, string][] }[] = [
  {
    sub: 'Depo. Stable', side: 'start',
    items: [['depoStable_pyroAr', 'Ar On'], ['depoStable_pyroN2O', 'N2O On'], ['depoStable_pyroNH3', 'NH3 On'], ['depoStable_pyroPN2', 'PN2 On'], ['depoStable_pyroH2', 'H2 On'], ['depoStable_pyroSiH4', 'SiH4 On'], ['depoStable_tvCtrlMode', 'T/V 제어 시작']],
  },
  { sub: 'Depo.', side: 'start', items: [['depo_rfForwardAct', 'Power On']] },
  {
    sub: 'Depo. End', side: 'end',
    items: [['depo_rfForwardAct', 'Power Off'], ['depo_rfOffToStep', 'Step 전환'], ['depo_tvCtrlMode', 'T/V Off'], ['depo_pyroSiH4', 'SiH4 Off'], ['depo_pyroAr', 'Ar Off'], ['depo_pyroN2O', 'N2O Off'], ['depo_pyroNH3', 'NH3 Off'], ['depo_pyroPN2', 'PN2 Off'], ['depo_pyroH2', 'H2 Off']],
  },
  { sub: 'PL Stable', side: 'start', items: [['plStable_pyroAr', 'Ar On'], ['plStable_pyroH2', 'H2 On'], ['plStable_tvCtrlMode', 'T/V 제어 시작']] },
  { sub: 'PL', side: 'start', items: [['pl_rfForwardAct', 'Power On']] },
  {
    sub: 'PL End', side: 'end',
    items: [['pl_rfForwardAct', 'Power Off'], ['pl_rfOffToStep', 'Step 전환'], ['pl_tvCtrlMode', 'T/V Off'], ['pl_pyroAr', 'Ar Off'], ['pl_pyroH2', 'H2 Off']],
  },
];
/** H/W 시점 묶음 이름 순서 (드롭다운) */
export const SPC_TIMING_SUBS = TIMING_LANES.map(l => l.sub);
function buildTimingMetrics(): SpcMetricDef[] {
  return TIMING_LANES.flatMap(l =>
    l.items.map(([field, what]) => ({
      id: `t_${l.side}_${field}`,
      name: `${l.sub} · ${what}`,
      unit: 's',
      digits: 1,
      group: 'Timing' as const,
      sub: l.sub,
      get: hwTiming(l.side, field),
      emptyHint: l.side === 'start' ? 'Step 시작 기준 시점 (이 Run에 해당 동작 없음)' : 'RF Off 기준 시점 (이 Run에 해당 동작 없음)',
    })),
  );
}

export const SPC_EXTRA_METRICS: SpcMetricDef[] = [
  { id: 'x_rfFwd', name: 'RF Forward', unit: 'W', digits: 1, group: 'RF', get: devAvg('rfForward') },
  { id: 'x_rsdPower', name: 'RSD Power', unit: 'W', digits: 1, group: 'RF', get: r => r.monitoringData?.rsdPower },
  { id: 'x_rsdTime', name: 'RSD Time', unit: 's', digits: 2, group: 'RF', get: r => r.monitoringData?.rsdTime },
  { id: 'x_r', name: 'R', unit: 'Ω', digits: 2, group: 'Matcher', get: r => r.monitoringData?.rfChR },
  { id: 'x_x', name: 'X', unit: 'Ω', digits: 2, group: 'Matcher', get: r => r.monitoringData?.rfChX },
  { id: 'x_tvPress', name: 'T/V Pressure', unit: 'mTorr', digits: 1, group: 'Pressure', get: devAvg('tvPressure') },
  { id: 'x_spacing', name: 'Lift Spacing', unit: 'mils', digits: 1, group: 'Pressure', get: devAvg('liftSpacing') },
  { id: 'x_sih4', name: 'SiH4', unit: 'sccm', digits: 1, group: 'Gas', get: devAvg('pyroSiH4') },
  { id: 'x_nh3', name: 'NH3', unit: 'sccm', digits: 1, group: 'Gas', get: devAvg('pyroNH3') },
  { id: 'x_n2o', name: 'N2O', unit: 'sccm', digits: 1, group: 'Gas', get: devAvg('pyroN2O') },
  { id: 'x_pn2', name: 'PN2', unit: 'sccm', digits: 1, group: 'Gas', get: devAvg('pyroPN2') },
  { id: 'x_ar', name: 'Ar', unit: 'sccm', digits: 1, group: 'Gas', get: devAvg('pyroAr') },
  { id: 'x_h2', name: 'H2', unit: 'sccm', digits: 1, group: 'Gas', get: devAvg('pyroH2') },
  { id: 'x_nf3', name: 'NF3', unit: 'sccm', digits: 1, group: 'Gas', get: devAvg('oxyNF3') },
  { id: 'x_gateIn1', name: 'Gate In1', unit: '℃', digits: 1, group: 'Heater', get: devAvg('gateIn1') },
  { id: 'x_gateOut2', name: 'Gate Out2', unit: '℃', digits: 1, group: 'Heater', get: devAvg('gateOut2') },
  { id: 'x_winIn3', name: 'Window In3', unit: '℃', digits: 1, group: 'Heater', get: devAvg('windowIn3') },
  { id: 'x_winOut4', name: 'Window Out4', unit: '℃', digits: 1, group: 'Heater', get: devAvg('windowOut4') },
  { id: 'x_side5', name: 'Side1 In5', unit: '℃', digits: 1, group: 'Heater', get: devAvg('side1In5') },
  ...buildTimingMetrics(),
];
/** NF3 Cleaning Step 전용 (CLN 묶음을 고르면 이 목록이 기본) */
export const SPC_CLN_METRICS: SpcMetricDef[] = [
  { id: 'c_rpscFwd', name: 'RPSC Power', unit: 'W', digits: 0, group: 'CLN', get: r => r.cln?.rpscFwdAvg, emptyHint: 'Log에 RPSC Forward 값 없음' },
  { id: 'c_rpscRef', name: 'RPSC Ref. Max', unit: 'W', digits: 1, group: 'CLN', get: r => r.cln?.rpscRefMax, emptyHint: 'Log에 RPSC Reflect 값 없음' },
  { id: 'c_nf3', name: 'NF3 실제', unit: 'sccm', digits: 1, group: 'CLN', get: r => r.cln?.nf3Act },
  { id: 'c_oxyAr', name: 'Oxy.Ar 실제', unit: 'sccm', digits: 1, group: 'CLN', get: r => r.cln?.oxyArAct },
  { id: 'c_plasma', name: 'RPSC Plasma On', unit: '%', digits: 1, group: 'CLN', get: r => r.cln?.plasmaOnPct },
  { id: 'c_time', name: 'CLN Time', unit: 's', digits: 1, group: 'CLN', get: r => r.cln?.timeAct },
  { id: 'c_epd', name: 'EPD Time', unit: 's', digits: 1, group: 'CLN', get: r => r.cln?.epdTime, emptyHint: 'EPD를 찾지 못함 (T/V Pressure)' },
  { id: 'c_overClean', name: 'Over Clean', unit: 's', digits: 1, group: 'CLN', get: r => r.cln?.overClean, emptyHint: 'EPD를 찾지 못함' },
  { id: 'c_overCleanPct', name: 'Over Clean 비율', unit: '%', digits: 1, group: 'CLN', get: r => r.cln?.overCleanPct, emptyHint: 'EPD를 찾지 못함' },
  { id: 'c_ignP', name: 'Ignition RPSC Power', unit: 'W', digits: 0, group: 'CLN', get: r => r.cln?.ignPowerAvg, emptyHint: 'Log에 RPSC Forward 값 없음' },
];
export const SPC_CLN_DEFAULT = ['c_rpscFwd', 'c_nf3', 'c_time', 'tvPosAvg', 'c_epd', 'c_overClean'];

/** 기본 목록 + 추가 목록 */
export const SPC_ALL_METRICS: SpcMetricDef[] = [...SPC_METRICS, ...SPC_EXTRA_METRICS, ...SPC_CLN_METRICS];
/** 화면 이름: 'Vdc (V)' */
export const spcMetricLabel = (m: SpcMetricDef) => `${m.name} (${m.unit})`;

export const SPC_DEFAULT_METRICS = ['reflectMax', 'rfRamp', 'dcBiasAvg', 'tvPosAvg'];

export const getSpcMetric = (id: string): SpcMetricDef | undefined => SPC_ALL_METRICS.find(m => m.id === id);

export const readMetric = (m: SpcMetricDef, r: AnalysisFileResult): number | null => {
  try {
    return num(m.get(r));
  } catch {
    return null;
  }
};

/* ------------------------------------------------------------------ */
/* Run 순서 · Recipe 묶음                                               */
/* ------------------------------------------------------------------ */

export interface SpcRun {
  /** results 배열 안 위치 (선택 연동용) */
  resultIdx: number;
  result: AnalysisFileResult;
  /** Run 시작 시각 (ms, 모르면 null) */
  startMs: number | null;
  /** 화면 표시용 시각 'YYYY-MM-DD HH:mm' (모르면 날짜 문자열) */
  startLabel: string;
  /** 묶음 키: Main Depo 조건(RF Power · Pressure · Spacing · Process Gas Set) — Recipe·Layer 이름은 보지 않음 */
  groupKey: string;
  groupLabel: string;
  /** 이 묶음에 들어 있는 'Recipe · Layer' 이름들 (많은 순) */
  groupNames: string[];
  /** Depo Layer 이름 */
  layer: string;
  /** Main Depo Step 조건 Set 값 (묶음 구분용) */
  cond: Record<string, number | null>;
}

/** 같은 Recipe로 보려면 모두 같아야 하는 Main Depo Step 조건 (Set 값) */
export const SPC_COND_FIELDS: { key: keyof ProcessDataSetRow; name: string; unit: string }[] = [
  { key: 'rfForwardSetValue', name: 'RF Power', unit: 'W' },
  { key: 'tvPressureSet', name: 'Pressure', unit: 'mTorr' },
  { key: 'liftSpacingSet', name: 'Spacing', unit: 'mils' },
  { key: 'pyroSiH4Set', name: 'SiH4', unit: 'sccm' },
  { key: 'pyroN2OSet', name: 'N2O', unit: 'sccm' },
  { key: 'pyroNH3Set', name: 'NH3', unit: 'sccm' },
  { key: 'pyroPN2Set', name: 'PN2', unit: 'sccm' },
  { key: 'pyroArSet', name: 'Ar', unit: 'sccm' },
  { key: 'pyroH2Set', name: 'H2', unit: 'sccm' },
  { key: 'oxyNF3Set', name: 'NF3', unit: 'sccm' },
  { key: 'oxyArSet', name: 'Oxy.Ar', unit: 'sccm' },
];
const condOf = (r: AnalysisFileResult): Record<string, number | null> => {
  const out: Record<string, number | null> = {};
  SPC_COND_FIELDS.forEach(f => {
    const v = r.processData?.[f.key];
    // 소수 1자리로 맞춰 비교 (계산 오차로 갈라지지 않게), 없음·0은 0으로
    out[f.key] = typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10) / 10 : null;
  });
  return out;
};
const condKeyOf = (c: Record<string, number | null>) => SPC_COND_FIELDS.map(f => c[f.key] ?? 0).join('|');
const fmtCond = (v: number | null) => (v === null ? '-' : v.toLocaleString(undefined, { maximumFractionDigits: 1 }));

const pad2 = (n: number) => String(n).padStart(2, '0');
const fmtMs = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

const fileStartMs = (f: ParsedLogFile | undefined): number | null => {
  if (!f) return null;
  const t = f.rows?.[0]?.timestampMs;
  if (typeof t === 'number' && Number.isFinite(t) && t > 0) return t;
  const parsed = f.meta?.date ? Date.parse(f.meta.date.replace(/\./g, '-')) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
};

/** Depo Layer 이름 (같은 Recipe 안의 Depo 1·2… 구분) */
const layerName = (r: AnalysisFileResult): string => {
  if (r.depoStepName && !/^Step\s*\d+$/i.test(r.depoStepName.trim())) return r.depoStepName.trim();
  return `Step ${r.depoStep}`;
};

/**
 * Run을 시간 순으로 정렬
 * - 시작 시각(파일 첫 행) → 같은 파일이면 Depo 순서(subIndex) → 원래 순서
 * - 시각을 모르는 Run은 맨 뒤에 원래 순서대로
 */
export const buildSpcRuns = (results: AnalysisFileResult[], files: ParsedLogFile[]): SpcRun[] => {
  const runs = results.map((r, i) => {
    const f = files.find(x => x.id === r.fileId);
    const startMs = fileStartMs(f);
    const rcp = (r.processData?.rcpName || r.rcpName || r.fileName || '').trim();
    const layer = layerName(r);
    const cond = condOf(r);
    return {
      resultIdx: i,
      result: r,
      startMs,
      startLabel: startMs !== null ? fmtMs(startMs) : r.date || '',
      // 같은 Recipe = Main Depo Step 조건 Set 값 11개가 모두 같음 (Recipe 이름 · Layer 이름은 달라도 됨)
      groupKey: condKeyOf(cond),
      groupLabel: `${displayRecipeName(rcp)} · ${layer}`,
      groupNames: [] as string[],
      layer,
      cond,
    } as SpcRun;
  });
  // 묶음 이름: 가장 많은 'Recipe · Layer' 이름 (여러 이름이면 '외 N종')
  const byKey = new Map<string, SpcRun[]>();
  runs.forEach(r => {
    if (!byKey.has(r.groupKey)) byKey.set(r.groupKey, []);
    byKey.get(r.groupKey)!.push(r);
  });
  const labelOf = new Map<string, string>();
  const namesOf = new Map<string, string[]>();
  byKey.forEach((list, key) => {
    const cnt = new Map<string, number>();
    list.forEach(r => cnt.set(r.groupLabel, (cnt.get(r.groupLabel) ?? 0) + 1));
    const names = [...cnt.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
    namesOf.set(key, names);
    labelOf.set(key, names.length > 1 ? `${names[0]} 외 ${names.length - 1}종` : names[0]);
  });
  // 이름이 같은데 조건이 다른 묶음: 이름 뒤에 서로 다른 조건 값을 붙여 구분
  const byLabel = new Map<string, string[]>();
  labelOf.forEach((label, key) => {
    if (!byLabel.has(label)) byLabel.set(label, []);
    byLabel.get(label)!.push(key);
  });
  byLabel.forEach(keys => {
    if (keys.length < 2) return;
    const reps = keys.map(k => byKey.get(k)![0]);
    const diff = SPC_COND_FIELDS.filter(f => new Set(reps.map(x => x.cond[f.key] ?? 0)).size > 1);
    reps.forEach(x =>
      labelOf.set(x.groupKey, `${labelOf.get(x.groupKey)} · ${diff.map(f => `${f.name} ${fmtCond(x.cond[f.key])}${f.unit === 'sccm' ? '' : ` ${f.unit}`}`).join(', ')}`),
    );
  });
  runs.forEach(r => {
    r.groupLabel = labelOf.get(r.groupKey) ?? r.groupLabel;
    r.groupNames = namesOf.get(r.groupKey) ?? [];
  });
  return runs.sort((a, b) => {
    const ta = a.startMs ?? Number.POSITIVE_INFINITY;
    const tb = b.startMs ?? Number.POSITIVE_INFINITY;
    if (ta !== tb) return ta - tb;
    if (a.result.fileId === b.result.fileId) return (a.result.subIndex ?? 0) - (b.result.subIndex ?? 0) || a.resultIdx - b.resultIdx;
    return a.resultIdx - b.resultIdx;
  });
};

export interface SpcGroup {
  key: string;
  label: string;
  count: number;
  /** 묶음 안 'Recipe · Layer' 이름들 */
  names: string[];
}

/** Recipe · Layer 묶음 목록 (Run 많은 순, 같으면 먼저 나온 순) */
export const buildSpcGroups = (runs: SpcRun[]): SpcGroup[] => {
  const map = new Map<string, SpcGroup>();
  runs.forEach(r => {
    const g = map.get(r.groupKey);
    if (g) g.count += 1;
    else map.set(r.groupKey, { key: r.groupKey, label: r.groupLabel, count: 1, names: r.groupNames });
  });
  return [...map.values()].sort((a, b) => b.count - a.count);
};

/* ------------------------------------------------------------------ */
/* 관리선 · 판정                                                        */
/* ------------------------------------------------------------------ */

export interface SpcPoint {
  run: SpcRun;
  /** 그래프 가로 위치 (0부터, 값 없는 Run도 자리 차지) */
  x: number;
  value: number | null;
  rules: SpcRule[];
}

export interface SpcSegment {
  rule: SpcRule;
  /** points 배열 위치 (값 있는 점 기준 처음·끝) */
  from: number;
  to: number;
  /** 'up' | 'down' (한쪽: 위·아래 / 추세: 상승·하강) */
  dir: 'up' | 'down';
}

export interface SpcChart {
  metric: SpcMetricDef;
  points: SpcPoint[];
  /** 값 있는 점 수 */
  n: number;
  /** 기준 구간에 쓴 값 수 */
  baseN: number;
  cl: number | null;
  ucl: number | null;
  lcl: number | null;
  sigma: number | null;
  mrBar: number | null;
  segments: SpcSegment[];
  /** 규칙에 걸린 점 수 (중복 제외) */
  flagged: number;
}

const EPS = 1e-9;

/** 개별값 관리도 한계 계산 (기준 구간 값들) — 값 2개 미만이면 null */
export const computeIMR = (base: number[]) => {
  if (base.length < 2) return null;
  const mean = base.reduce((s, v) => s + v, 0) / base.length;
  let mrSum = 0;
  for (let i = 1; i < base.length; i++) mrSum += Math.abs(base[i] - base[i - 1]);
  const mrBar = mrSum / (base.length - 1);
  const sigma = mrBar / SPC_D2;
  return { cl: mean, ucl: mean + 3 * sigma, lcl: mean - 3 * sigma, sigma, mrBar };
};

/** 관리선을 그리려면 값이 최소 몇 개 필요한지 */
export const SPC_MIN_POINTS = 3;

/**
 * 관리도 계산
 * @param baseCount 관리선 기준 구간: 값 있는 점 중 앞에서부터 몇 개 (0 또는 n 이상이면 전체)
 */
export const computeSpcChart = (metric: SpcMetricDef, runs: SpcRun[], baseCount = 0): SpcChart => {
  const points: SpcPoint[] = runs.map((run, x) => ({ run, x, value: readMetric(metric, run.result), rules: [] }));
  const valued = points.filter(p => p.value !== null) as (SpcPoint & { value: number })[];
  const n = valued.length;
  const baseN = baseCount > 0 && baseCount < n ? baseCount : n;
  const empty: SpcChart = { metric, points, n, baseN, cl: null, ucl: null, lcl: null, sigma: null, mrBar: null, segments: [], flagged: 0 };
  if (n < SPC_MIN_POINTS || baseN < SPC_MIN_POINTS) return empty;

  const lim = computeIMR(valued.slice(0, baseN).map(p => p.value));
  if (!lim) return empty;
  const { cl, ucl, lcl, sigma, mrBar } = lim;
  const tol = Math.max(EPS, Math.abs(cl) * 1e-12);
  const segments: SpcSegment[] = [];
  const add = (p: SpcPoint, rule: SpcRule) => {
    if (!p.rules.includes(rule)) p.rules.push(rule);
  };

  // 1) 관리선 밖
  valued.forEach((p, i) => {
    if (p.value > ucl + tol || p.value < lcl - tol) {
      add(p, 'beyond');
      segments.push({ rule: 'beyond', from: i, to: i, dir: p.value > ucl ? 'up' : 'down' });
    }
  });

  // 2) 7점 연속 한쪽 (CL과 같은 값은 연속을 끊음)
  const side = (v: number) => (v > cl + tol ? 1 : v < cl - tol ? -1 : 0);
  for (let i = 0; SPC_USE_SIDE_RULE && i < n; ) {
    const s0 = side(valued[i].value);
    if (s0 === 0) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < n && side(valued[j + 1].value) === s0) j++;
    if (j - i + 1 >= SPC_RUN_LENGTH) {
      for (let k = i; k <= j; k++) add(valued[k], 'side');
      segments.push({ rule: 'side', from: i, to: j, dir: s0 > 0 ? 'up' : 'down' });
    }
    i = j + 1;
  }

  // 3) 7점 연속 상승·하강 (점 7개 = 변화 6번이 모두 같은 방향, 같은 값은 연속을 끊음)
  const dirOf = (a: number, b: number) => (b > a + tol ? 1 : b < a - tol ? -1 : 0);
  for (let i = 0; i < n - 1; ) {
    const d = dirOf(valued[i].value, valued[i + 1].value);
    if (d === 0) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j + 1 < n && dirOf(valued[j].value, valued[j + 1].value) === d) j++;
    if (j - i + 1 >= SPC_RUN_LENGTH) {
      for (let k = i; k <= j; k++) add(valued[k], 'trend');
      segments.push({ rule: 'trend', from: i, to: j, dir: d > 0 ? 'up' : 'down' });
    }
    // 꼭짓점은 다음 연속의 시작이 될 수 있음
    i = j;
  }

  const flagged = valued.filter(p => p.rules.length > 0).length;
  segments.sort((a, b) => a.from - b.from || a.rule.localeCompare(b.rule));
  // segments의 from/to는 값 있는 점 순서 → points 위치로 바꿔 둠
  const toX = (i: number) => valued[i].x;
  return {
    metric,
    points,
    n,
    baseN,
    cl,
    ucl,
    lcl,
    sigma,
    mrBar,
    segments: segments.map(s => ({ ...s, from: toX(s.from), to: toX(s.to) })),
    flagged,
  };
};

/** 숫자 표시 */
export const fmtSpc = (v: number | null | undefined, digits: number): string => {
  if (v === null || v === undefined || !Number.isFinite(v)) return '-';
  return v.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
};
