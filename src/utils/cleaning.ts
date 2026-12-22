import type { AnalysisFileResult, CleaningStepInfo, ParsedLogFile, RawLogRow } from '../types/pecvd';

/**
 * NF3 Cleaning Log 분석
 *  - NF3 Set이 Step 행의 절반 이상에서 켜져 있는 Step = Main Cleaning Step (CLN1, CLN2 … 모두)
 *  - Process Log와 같은 표에 Run으로 들어가고, RF·Matcher 칸은 '-' · RPSC 칸은 따로
 */

export function detectCleaningSteps(file: ParsedLogFile): number[] {
  const cnt = new Map<number, [number, number]>();
  (file.rows ?? []).forEach(r => {
    const c = cnt.get(r.step) ?? [0, 0];
    c[1]++;
    if ((r.oxyNF3Set ?? 0) > 0) c[0]++;
    cnt.set(r.step, c);
  });
  return [...cnt.entries()]
    .filter(([, [on, all]]) => on >= 10 && on >= all * 0.5)
    .map(([s]) => s)
    .sort((a, b) => a - b);
}

export const isCleaningLog = (file: ParsedLogFile) => detectCleaningSteps(file).length > 0;

const norm = (s: string) => s.toLowerCase().replace(/[\s._\-()]/g, '');
/** allValues 열 이름 찾기 (띄어쓰기·대소문자 무시) */
export function rawKey(file: ParsedLogFile, ...names: string[]): string | null {
  const keys = Object.keys(file.rows[0]?.allValues ?? {});
  for (const n of names) {
    const k = keys.find(x => norm(x) === norm(n));
    if (k) return k;
  }
  return null;
}
export const isOnText = (v: unknown) => /^(on|1|true|enable|enabled)$/i.test(String(v ?? '').trim());

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const r1 = (v: number | null) => (v === null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10 + 0);
const r2 = (v: number | null) => (v === null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100 + 0);
function mode<T>(xs: T[]): T | null {
  const m = new Map<T, number>();
  xs.forEach(x => m.set(x, (m.get(x) ?? 0) + 1));
  let best: T | null = null;
  let bc = -1;
  m.forEach((c, x) => {
    if (c > bc) {
      bc = c;
      best = x;
    }
  });
  return best;
}
const positiveMode = (xs: number[]) => mode(xs.filter(v => v > 0));

/** Cleaning Step 하나의 전용 값 */
export function cleaningStepInfo(file: ParsedLogFile, step: number): CleaningStepInfo {
  const rows = file.rows;
  const sr = rows.filter(r => r.step === step);
  const kPlasma = rawKey(file, 'RPSC Plasma ON', 'RPSC Plasma');
  const kRpscOn = rawKey(file, 'RPSC On Set', 'RPSC On');
  const rpscLogged = rows.some(r => (r.rpscForward ?? 0) > 0);
  const plasmaLogged = !!kPlasma && rows.some(r => isOnText(r.allValues?.[kPlasma]));
  const t0 = sr[0]?.elapsedSec ?? 0;
  const stable = sr.filter(r => r.elapsedSec - t0 >= 3 && (r.oxyNF3Set ?? 0) > 0);
  const use = stable.length >= 5 ? stable : sr.filter(r => (r.oxyNF3Set ?? 0) > 0);

  const nf3Set = positiveMode(sr.map(r => r.oxyNF3Set ?? 0));
  const nf3Act = avg(use.map(r => r.oxyNF3 ?? 0));
  const oxyArSet = mode(sr.map(r => r.oxyArSet ?? 0));
  const tvMode = mode(sr.map(r => String(r.tvCtrlMode ?? r.tvCtrlModeSet ?? '').trim()).filter(Boolean)) ?? '';
  const pSet = mode(sr.map(r => r.tvPressureSet ?? 0)) ?? 0;
  const posAvg = avg(use.map(r => r.tvPosition ?? 0));
  const tvFullOpen = (/^open$/i.test(tvMode) || !tvMode) && pSet <= 0 && (posAvg === null || posAvg >= 99.5);
  const rpscFwdAvg = rpscLogged ? avg(use.map(r => r.rpscForward ?? 0)) : null;

  // Ar Ignition Step: 첫 Cleaning Step 바로 앞에서 Ar Set이 켜진 Step (이 Step의 앞쪽 Step 중 가장 가까운 것)
  const clnSteps = detectCleaningSteps(file);
  const firstCln = clnSteps[0];
  const before = Array.from(new Set(rows.filter(r => r.step < firstCln).map(r => r.step))).sort((a, b) => b - a);
  const ignStep =
    before.find(s => rows.some(r => r.step === s && ((r.oxyArSet ?? 0) > 0 || (r.pyroArSet ?? 0) > 0) && (kRpscOn ? isOnText(r.allValues?.[kRpscOn]) : true))) ??
    before.find(s => rows.some(r => r.step === s && ((r.oxyArSet ?? 0) > 0 || (r.pyroArSet ?? 0) > 0))) ??
    null;
  const ignRows = ignStep === null ? [] : rows.filter(r => r.step === ignStep);
  const ignPlasma = kPlasma ? ignRows.filter(r => isOnText(r.allValues?.[kPlasma])) : ignRows;
  const ignPowerAvg = rpscLogged ? avg((ignPlasma.length ? ignPlasma : ignRows).map(r => r.rpscForward ?? 0).filter(v => v > 0)) : null;

  const stepDur = sr.length > 1 ? sr[sr.length - 1].elapsedSec - t0 + (sr[sr.length - 1].elapsedSec - t0) / (sr.length - 1) : null;

  return {
    stepName: mode(sr.map(r => r.stepName)) ?? '',
    timeAct: r1(stepDur),
    tvFullOpen,
    tvMode: tvMode || '-',
    tvPosSet: mode(sr.map(r => r.tvPositionSet ?? 0)),
    nf3Set,
    nf3Act: r1(nf3Act),
    nf3ErrPct: nf3Act !== null && nf3Set ? r2(((nf3Act - nf3Set) / nf3Set) * 100) : null,
    oxyArSet,
    oxyArAct: r1(avg(use.map(r => r.oxyAr ?? 0))),
    rpscFwdAvg: r1(rpscFwdAvg),
    rpscRefMax: rpscLogged && use.length ? Math.max(...use.map(r => r.rpscReflect ?? 0)) : null,
    plasmaOnPct: kPlasma && use.length ? r1((use.filter(r => isOnText(r.allValues?.[kPlasma])).length / use.length) * 100) : null,
    ignStep,
    ignStepName: ignRows.length ? (mode(ignRows.map(r => r.stepName)) ?? '') : '',
    ignPowerAvg: r1(ignPowerAvg),
    powerRatio: rpscFwdAvg !== null && ignPowerAvg ? r1(rpscFwdAvg / ignPowerAvg) : null,
    rpscLogged,
    plasmaLogged,
  };
}

/**
 * Process(Depo) 분석 결과를 Cleaning Step에 맞게 고침
 *  - Set 값: Step 안에서 가장 많이 나온 값 (RF Off 기준 시점이 없으므로)
 *  - RF · Matcher · RSD: 해당 없음(null → '-')
 */
export function applyCleaning(res: AnalysisFileResult, file: ParsedLogFile): AnalysisFileResult {
  const step = res.depoStep;
  const sr = file.rows.filter(r => r.step === step);
  if (sr.length === 0) return res;
  const info = cleaningStepInfo(file, step);
  const m = (get: (r: RawLogRow) => number | null | undefined) => mode(sr.map(r => get(r) ?? 0));
  const pm = (get: (r: RawLogRow) => number | null | undefined) => positiveMode(sr.map(r => get(r) ?? 0)) ?? 0;

  const p = res.processData;
  const processData = {
    ...p,
    stepTimeSet: positiveMode(sr.map(r => r.stepTimeSet ?? 0)) ?? p.stepTimeSet,
    depTimeWithRampUp: info.timeAct,
    depTimeSetReached: info.timeAct,
    depTimeStable: info.timeAct,
    rfOffsetHomeSpacing: null,
    rfForwardSetValue: null,
    rfForwardSetValueAct: null,
    rfRampUp: null,
    rfRampDown: null,
    rsdPower: null,
    rsdTime: null,
    rfRampValueUp: null,
    rfRampTimeUp: null,
    tvPressureSet: m(r => r.tvPressureSet),
    liftSpacingSet: pm(r => r.liftSpacingSet) || null,
    oxyNF3Set: info.nf3Set,
    oxyArSet: info.oxyArSet,
    pyroN2OSet: m(r => r.pyroN2OSet),
    pyroNH3Set: m(r => r.pyroNH3Set),
    pyroArSet: m(r => r.pyroArSet),
    pyroPN2Set: m(r => r.pyroPN2Set),
    pyroSiH4Set: m(r => r.pyroSiH4Set),
    pyroH2Set: m(r => r.pyroH2Set),
  };

  // 실제 값 구간 (Step 시작 3초 뒤 ~ 끝, NF3 Set 켜진 행)
  const t0 = sr[0].elapsedSec;
  const stable = sr.filter(r => r.elapsedSec - t0 >= 3 && (r.oxyNF3Set ?? 0) > 0);
  const use = stable.length >= 5 ? stable : sr;
  const posAvg = avg(use.map(r => r.tvPosition ?? 0));
  const monitoringData = {
    ...res.monitoringData,
    rfReflectPowerMax: null,
    rfReflectAlarmLevel: 'normal' as const,
    tvPositionAvg: r1(posAvg),
    tvPositionIsFullOpen: posAvg !== null && posAvg >= 99.5,
    matcherLoadAvg: null,
    matcherTuneAvg: null,
    rfChR: null,
    rfChX: null,
    matcherVppAvg: null,
    matcherIrmsAvg: null,
    matcherDCBiasAvg: null,
    matcherSignalWarning: false,
    matcherNoSignal: false,
    rsdPower: null,
    rsdTime: null,
    plStepStart: null,
    plStepEnd: null,
    plType: 'none' as const,
  };

  // 편차 표: RF · Matcher는 해당 없음
  const none = { min: null, max: null, minAlarmLevel: 'normal' as const, maxAlarmLevel: 'normal' as const, alarmLevel: 'normal' as const };
  const deviation = {
    ...res.deviation,
    rfForward: none,
    rfReflect: { ...none, isReflectW: true },
    matcherVpp: none,
    matcherIrms: none,
    matcherDCBias: none,
  };

  // Delay 표: RF · Matcher 없음 · CLN Step에서 쓰지 않는 Gas는 '-'
  const used = (get: (r: RawLogRow) => number | null | undefined) => sr.some(r => (get(r) ?? 0) > 0);
  const d = res.delays;
  const delays = d
    ? {
        ...d,
        rfDelay: null,
        matcherDelay: null,
        gasDelay_oxyNF3: d.gasDelay_oxyNF3,
        gasDelay_pyroAr: used(r => r.pyroArSet) || used(r => r.oxyArSet) ? d.gasDelay_pyroAr : null,
        gasDelay_pyroN2O: used(r => r.pyroN2OSet) ? d.gasDelay_pyroN2O : null,
        gasDelay_pyroNH3: used(r => r.pyroNH3Set) ? d.gasDelay_pyroNH3 : null,
        gasDelay_pyroPN2: used(r => r.pyroPN2Set) ? d.gasDelay_pyroPN2 : null,
        gasDelay_pyroSiH4: used(r => r.pyroSiH4Set) ? d.gasDelay_pyroSiH4 : null,
        gasDelay_pyroH2: used(r => r.pyroH2Set) ? d.gasDelay_pyroH2 : null,
      }
    : d;

  return {
    ...res,
    delays,
    deviation,
    depoStepName: info.stepName || res.depoStepName,
    plStepStart: null,
    plStepEnd: null,
    processData,
    monitoringData,
    isCleaning: true,
    cln: info,
  };
}
