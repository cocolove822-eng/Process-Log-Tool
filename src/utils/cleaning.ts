import type { AnalysisFileResult, CleaningStepInfo, ClnTimeline, ClnTlPoint, ParsedLogFile, RawLogRow } from '../types/pecvd';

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
    rpscFwdMax: rpscLogged && use.length ? Math.max(...use.map(r => r.rpscForward ?? 0)) : null,
    plasmaOnPct: kPlasma && use.length ? r1((use.filter(r => isOnText(r.allValues?.[kPlasma])).length / use.length) * 100) : null,
    ignStep,
    ignStepName: ignRows.length ? (mode(ignRows.map(r => r.stepName)) ?? '') : '',
    ignPowerAvg: r1(ignPowerAvg),
    powerRatio: rpscFwdAvg !== null && ignPowerAvg ? r1(rpscFwdAvg / ignPowerAvg) : null,
    rpscLogged,
    plasmaLogged,
    tl: cleaningTimeline(file, step, ignStep, rpscFwdAvg),
  };
}

/** 같은 행(0.15초 안)은 동시로 봄 */
const SAME = 0.15;

/**
 * CLN 타임라인 시점
 *  - Ignition: Ar On → RPSC On Set → Plasma On (첫 CLN Step 줄에만)
 *  - Step 시작: NF3 On(또는 Set 변경) · RPSC Power 도달 · T/V 동작 · (이상) Plasma Off
 *  - Step 끝: 마지막 CLN Step이면 NF3 Off → RPSC On Set Off → Plasma Off (허용 없음, 다음 Pump Step까지 찾음)
 */
export function cleaningTimeline(file: ParsedLogFile, step: number, ignStep: number | null, rpscFwdAvg: number | null): ClnTimeline {
  const rows = file.rows;
  const kPlasma = rawKey(file, 'RPSC Plasma ON', 'RPSC Plasma');
  const kRpscOn = rawKey(file, 'RPSC On Set', 'RPSC On');
  const plasma = (r: RawLogRow) => !!kPlasma && isOnText(r.allValues?.[kPlasma]);
  const rpscOn = (r: RawLogRow) => !!kRpscOn && isOnText(r.allValues?.[kRpscOn]);
  const isAr = (r: RawLogRow) => (r.oxyArSet ?? 0) > 0 || (r.pyroArSet ?? 0) > 0;
  const isNf3 = (r: RawLogRow) => (r.oxyNF3Set ?? 0) > 0;
  const tvCtrl = (r: RawLogRow) => {
    const m = String(r.tvCtrlMode ?? r.tvCtrlModeSet ?? '').trim();
    return (r.tvPressureSet ?? 0) > 0 || (m !== '' && !/open|unknown|none/i.test(m) && /[a-z]/i.test(m));
  };
  const first = (st: number) => rows.findIndex(r => r.step === st);
  const last = (st: number) => {
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i].step === st) return i;
    return -1;
  };
  const rise = (c: (r: RawLogRow) => boolean, a: number, b: number) => {
    let hit = -1;
    for (let i = Math.max(1, a); i <= Math.min(b, rows.length - 1); i++) if (c(rows[i]) && !c(rows[i - 1])) hit = i;
    return hit;
  };
  const firstRise = (c: (r: RawLogRow) => boolean, a: number, b: number) => {
    for (let i = Math.max(1, a); i <= Math.min(b, rows.length - 1); i++) if (c(rows[i]) && !c(rows[i - 1])) return i;
    return -1;
  };
  const lastFall = (c: (r: RawLogRow) => boolean, a: number) => {
    let hit = -1;
    for (let i = Math.max(1, a); i < rows.length; i++) if (c(rows[i - 1]) && !c(rows[i])) hit = i;
    return hit;
  };
  const tOf = (i: number, ref: number) => (i >= 0 && ref >= 0 ? Math.round((rows[i].elapsedSec - rows[ref].elapsedSec) * 10) / 10 + 0 : null);
  const pt = (kind: string, label: string, i: number, ref: number, extra: Partial<ClnTlPoint> = {}): ClnTlPoint => ({
    kind,
    label,
    t: tOf(i, ref),
    row: i >= 0 ? rows[i].rowIndex : null,
    ...extra,
  });
  const clnSteps = detectCleaningSteps(file);
  const isFirst = step === clnSteps[0];
  const isLast = step === clnSteps[clnSteps.length - 1];
  const s0 = first(step);
  const s1 = last(step);
  const steps = Array.from(new Set(rows.map(r => r.step))).sort((a, b) => a - b);
  const nextStep = steps.find(x => x > step);
  const n0 = nextStep !== undefined ? first(nextStep) : s1;
  const nameOf = (st: number | undefined) => (st === undefined ? '' : mode(rows.filter(r => r.step === st).map(r => r.stepName)) ?? '');
  const ig0 = ignStep !== null ? first(ignStep) : -1;

  // ---- Ignition ----
  let ign: ClnTlPoint[] | null = null;
  if (isFirst && ig0 >= 0) {
    const ar = rise(isAr, 0, s0);
    const on = kRpscOn ? rise(rpscOn, 0, s1) : -1;
    const pl = kPlasma ? rise(plasma, 0, s1) : -1;
    ign = [pt('ar', 'Ar On', ar, ig0), pt('rpscOn', 'RPSC On Set', on, ig0), pt('plasma', 'Plasma On', pl, ig0)];
    // 순서: Ar → On Set → Plasma
    if (on >= 0 && ar >= 0 && on < ar && (ign[1].t ?? 0) < (ign[0].t ?? 0) - SAME) ign[1].alarm = 'RPSC On Set이 Ar On보다 먼저';
    if (pl >= 0 && on >= 0 && pl < on && (ign[2].t ?? 0) < (ign[1].t ?? 0) - SAME) ign[2].alarm = 'Plasma On이 RPSC On Set보다 먼저';
  }

  // ---- Step 시작 ----
  const start: ClnTlPoint[] = [];
  const prevLast = s0 - 1;
  if (isFirst || prevLast < 0 || !isNf3(rows[prevLast])) {
    const i = rise(isNf3, Math.max(0, ig0 >= 0 ? ig0 : s0 - 1), s1);
    start.push(i >= 0 ? pt('nf3', 'NF3 On', i, s0) : { kind: 'nf3', label: 'NF3 On', t: null, row: null, alarm: 'NF3 Flow On 없음 (필수)' });
  } else {
    // 앞 CLN Step에서 이어짐: Set 값이 바뀌면 그 시점, 같으면 유지
    const i = (() => {
      for (let k = Math.max(1, s0 - 2); k <= Math.min(s1, s0 + 30); k++) if ((rows[k].oxyNF3Set ?? 0) !== (rows[k - 1].oxyNF3Set ?? 0)) return k;
      return -1;
    })();
    start.push(i >= 0 ? pt('nf3', 'NF3 Set 변경', i, s0) : { kind: 'nf3', label: 'NF3', t: null, row: null, keep: true });
  }
  if (rpscFwdAvg && rpscFwdAvg > 0) {
    const i = (() => {
      for (let k = s0; k <= s1; k++) if (Math.abs((rows[k].rpscForward ?? 0) - rpscFwdAvg) <= rpscFwdAvg * 0.1) return k;
      return -1;
    })();
    start.push(pt('power', 'RPSC Power 도달', i, s0));
  }
  const tvI = firstRise(tvCtrl, s0 - 1, s1);
  const ctrlRows = rows.slice(s0, s1 + 1).filter(tvCtrl).length;
  const tvKeep = tvI < 0 && ctrlRows >= (s1 - s0 + 1) * 0.5;
  const tvNone = tvI < 0 && !tvKeep;
  if (tvI >= 0) {
    const gasI = [rise(isAr, 0, s0), firstRise(isNf3, Math.max(0, ig0), s1)].filter(x => x >= 0).sort((a, b) => a - b)[0] ?? -1;
    const p = pt('tv', 'T/V 동작', tvI, s0);
    if (gasI >= 0 && tvI < gasI && (tOf(tvI, gasI) ?? 0) < -SAME) p.alarm = 'T/V 동작이 Gas Flow On보다 먼저';
    start.push(p);
  } else if (tvKeep) start.push({ kind: 'tv', label: 'T/V', t: null, row: null, keep: true });
  if (kPlasma) {
    const i = firstRise(r => !plasma(r), s0, s1);
    if (i >= 0 && isNf3(rows[i])) start.push(pt('plasma', 'Plasma Off', i, s0, { off: true, alarm: 'CLN 중 RPSC Plasma Off (NF3는 계속 흐름)' }));
  }

  // ---- Step 끝 ----
  const end: ClnTlPoint[] = [];
  if (isLast) {
    const nf = lastFall(isNf3, first(clnSteps[0]));
    const on = kRpscOn ? lastFall(rpscOn, Math.max(0, ig0)) : -1;
    const pl = kPlasma ? lastFall(plasma, Math.max(0, ig0)) : -1;
    const a = pt('nf3', 'NF3 Off', nf, n0, { off: true });
    const b = pt('rpscOn', 'RPSC On Set Off', on, n0, { off: true });
    const c = pt('plasma', 'Plasma Off', pl, n0, { off: true });
    // 허용 없음: 행 순서와 시간 모두 앞서면 이상
    const before = (i: number, j: number) => i >= 0 && j >= 0 && i < j && rows[i].elapsedSec < rows[j].elapsedSec - SAME;
    if (before(on, nf)) b.alarm = 'RPSC On Set Off가 NF3 Off보다 먼저';
    if (before(pl, on)) c.alarm = 'Plasma Off가 RPSC On Set Off보다 먼저';
    else if (before(pl, nf)) c.alarm = 'Plasma Off가 NF3 Off보다 먼저';
    if (nf < 0) a.alarm = 'NF3 Off를 찾지 못함';
    end.push(a);
    if (kRpscOn) end.push(b);
    if (kPlasma) end.push(c);
  } else {
    end.push({ kind: 'nf3', label: 'NF3', t: null, row: null, keep: true });
    if (kPlasma && plasma(rows[s1])) end.push({ kind: 'plasma', label: 'Plasma', t: null, row: null, keep: true });
  }

  return { ign, ignStepName: ignStep !== null ? nameOf(ignStep) : '', start, end, nextStepName: nameOf(nextStep), isLast, tvNone };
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
