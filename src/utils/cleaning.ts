import type { ParsedLogFile, RawLogRow } from '../types/pecvd';
import { detectCleaningSteps } from './analyzer';
import { toYYMMDD } from './dateFormat';

/** NF3 Cleaning Log 분석 (NF3가 들어가는 Step = Main Cleaning Step) */

export type ClnVerdict = 'ok' | 'warn' | 'fail' | 'na';

export interface ClnStepStat {
  step: number;
  name: string;
  /** Set 값 (Step 안에서 가장 많이 나온 값) */
  timeSet: number | null;
  timeAct: number;
  nf3Set: number;
  oxyArSet: number;
  pyroArSet: number;
  tvMode: string;
  tvPosSet: number | null;
  pSet: number;
  spacingSet: number | null;
  rpscOnSet: string;
  /** 실제 값 (Step 시작 3초 뒤 ~ Step 끝, NF3 Set이 켜진 행) */
  nf3Act: number | null;
  nf3Err: number | null;
  arAct: number | null;
  pAvg: number | null;
  pMin: number | null;
  pMax: number | null;
  tvPosAvg: number | null;
  spacingAct: number | null;
  foreAvg: number | null;
  rpscFwdAvg: number | null;
  rpscRefMax: number | null;
  plasmaOnPct: number | null;
  epdAvg: number | null;
  epdDiff: number | null;
}

export interface ClnEvent {
  label: string;
  row: number;
  t: number;
  step: number;
  stepName: string;
}

export interface CleaningRun {
  fileId: string;
  fileNo: number;
  recipe: string;
  date: string;
  steps: ClnStepStat[];
  events: ClnEvent[];
  start: { verdict: ClnVerdict; text: string; order: { label: string; row: number | null; t: number | null }[] };
  /** 끝 순서: NF3 Off → RPSC On Set Off → RPSC Plasma Off */
  end: { verdict: ClnVerdict; text: string; order: { label: string; row: number | null; t: number | null }[] };
  rpscLogged: boolean;
  plasmaLogged: boolean;
}

const norm = (s: string) => s.toLowerCase().replace(/[\s._\-()]/g, '');

/** allValues에서 열 이름으로 값 찾기 (띄어쓰기·대소문자 무시) */
function rawGetter(file: ParsedLogFile) {
  const keys = Object.keys(file.rows[0]?.allValues ?? {});
  const find = (...names: string[]) => {
    for (const n of names) {
      const k = keys.find(x => norm(x) === norm(n));
      if (k) return k;
    }
    return null;
  };
  return { find };
}

const isOnText = (v: unknown) => /^(on|1|true|enable|enabled)$/i.test(String(v ?? '').trim());
const toNum = (v: unknown) => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const round = (v: number | null, d = 1) => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d + 0);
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

export function analyzeCleaning(file: ParsedLogFile, fileNo: number): CleaningRun | null {
  const rows = file.rows;
  const clnSteps = detectCleaningSteps(file);
  if (!rows.length || clnSteps.length === 0) return null;
  const { find } = rawGetter(file);
  const kRpscOn = find('RPSC On Set', 'RPSC On');
  const kPlasma = find('RPSC Plasma ON', 'RPSC Plasma');
  const kFore = find('Fore Pressure', 'Foreline Pressure');
  const kEpdAvg = find('Pressure EPD Avg');
  const kEpdDiff = find('Pressure EPD Differential');
  const raw = (r: RawLogRow, k: string | null) => (k ? r.allValues?.[k] : undefined);
  const rpscLogged = rows.some(r => (r.rpscForward ?? 0) > 0);
  const plasmaLogged = !!kPlasma && rows.some(r => isOnText(raw(r, kPlasma)));

  const steps: ClnStepStat[] = clnSteps.map(s => {
    const sr = rows.filter(r => r.step === s);
    const t0 = sr[0].elapsedSec;
    const name = mode(sr.map(r => r.stepName)) ?? '';
    const stable = sr.filter(r => r.elapsedSec - t0 >= 3 && (r.oxyNF3Set ?? 0) > 0);
    const use = stable.length >= 5 ? stable : sr.filter(r => (r.oxyNF3Set ?? 0) > 0);
    const nf3Set = mode(sr.map(r => r.oxyNF3Set ?? 0).filter(v => v > 0)) ?? 0;
    const nf3Act = avg(use.map(r => r.oxyNF3 ?? 0));
    const arAct = avg(use.map(r => (r.oxyAr ?? 0) + (r.pyroAr ?? 0)));
    const ps = use.map(r => r.tvPressure ?? 0);
    const fore = kFore ? use.map(r => toNum(raw(r, kFore))).filter((v): v is number => v !== null) : [];
    const plasma = kPlasma ? use.filter(r => isOnText(raw(r, kPlasma))).length : 0;
    const lastNonZero = (k: string | null) => {
      if (!k) return null;
      for (let i = sr.length - 1; i >= 0; i--) {
        const v = toNum(raw(sr[i], k));
        if (v !== null && v !== 0) return v;
      }
      return null;
    };
    const spSet = mode(sr.map(r => r.liftSpacingSet ?? 0).filter(v => v > 0));
    return {
      step: s,
      name,
      timeSet: mode(sr.map(r => r.stepTimeSet ?? 0).filter(v => v > 0)),
      timeAct: round(sr[sr.length - 1].elapsedSec - t0 + (sr.length > 1 ? (sr[sr.length - 1].elapsedSec - t0) / (sr.length - 1) : 0)) ?? 0,
      nf3Set,
      oxyArSet: mode(sr.map(r => r.oxyArSet ?? 0)) ?? 0,
      pyroArSet: mode(sr.map(r => r.pyroArSet ?? 0)) ?? 0,
      tvMode: mode(sr.map(r => String(r.tvCtrlMode ?? r.tvCtrlModeSet ?? '').trim()).filter(Boolean)) ?? '-',
      tvPosSet: mode(sr.map(r => r.tvPositionSet ?? 0)),
      pSet: mode(sr.map(r => r.tvPressureSet ?? 0)) ?? 0,
      spacingSet: spSet,
      rpscOnSet: kRpscOn ? (mode(sr.map(r => isOnText(raw(r, kRpscOn)))) ? 'On' : 'Off') : '-',
      nf3Act: round(nf3Act, 0),
      nf3Err: nf3Act !== null && nf3Set > 0 ? round(((nf3Act - nf3Set) / nf3Set) * 100, 2) : null,
      arAct: round(arAct, 0),
      pAvg: round(avg(ps)),
      pMin: ps.length ? Math.min(...ps) : null,
      pMax: ps.length ? Math.max(...ps) : null,
      tvPosAvg: round(avg(use.map(r => r.tvPosition ?? 0))),
      spacingAct: round(avg(use.map(r => r.liftSpacing ?? 0)), 0),
      foreAvg: round(avg(fore)),
      rpscFwdAvg: rpscLogged ? round(avg(use.map(r => r.rpscForward ?? 0)), 0) : null,
      rpscRefMax: rpscLogged ? Math.max(...use.map(r => r.rpscReflect ?? 0)) : null,
      plasmaOnPct: kPlasma && use.length ? round((plasma / use.length) * 100) : null,
      epdAvg: lastNonZero(kEpdAvg),
      epdDiff: lastNonZero(kEpdDiff),
    };
  });

  // ---- 시점 (첫 Cleaning Step 시작 기준 초) ----
  const c0 = rows.findIndex(r => r.step === clnSteps[0]);
  const cLast = (() => {
    const last = clnSteps[clnSteps.length - 1];
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i].step === last) return i;
    return rows.length - 1;
  })();
  const ref = rows[c0].elapsedSec;
  const ev = (label: string, i: number): ClnEvent | null =>
    i >= 0 && i < rows.length ? { label, row: rows[i].rowIndex, t: round(rows[i].elapsedSec - ref, 1) ?? 0, step: rows[i].step, stepName: rows[i].stepName } : null;
  const first = (from: number, to: number, f: (r: RawLogRow, i: number) => boolean) => {
    for (let i = Math.max(0, from); i <= Math.min(rows.length - 1, to); i++) if (f(rows[i], i)) return i;
    return -1;
  };
  const nf3On = first(0, rows.length - 1, r => (r.oxyNF3Set ?? 0) > 0);
  const arOn = first(0, nf3On, r => (r.oxyArSet ?? 0) > 0 || (r.pyroArSet ?? 0) > 0);
  const rpscOn = kRpscOn ? first(0, nf3On + 50, r => isOnText(raw(r, kRpscOn))) : -1;
  const plasmaOn = kPlasma ? first(0, nf3On + 50, r => isOnText(raw(r, kPlasma))) : -1;
  const nf3Reach = first(nf3On, cLast, r => (r.oxyNF3Set ?? 0) > 0 && (r.oxyNF3 ?? 0) >= (r.oxyNF3Set ?? 0) * 0.9);
  const tvCtrl = first(nf3On, cLast, r => !/^(open|unknown|)$/i.test(String(r.tvCtrlMode ?? '').trim()));
  // 끝 동작: 마지막 Cleaning Step 뒤 2개 Step(PUMP 등)까지 '마지막으로 켜져 있던 행 다음'
  //  (RPSC Plasma Off는 CLN 뒤 PUMP Step까지 밀려서 꺼지는 경우가 많음)
  let endLimit = rows.length;
  let changes = 0;
  for (let i = cLast + 1; i < rows.length; i++) {
    if (rows[i].step !== rows[i - 1].step && ++changes >= 3) {
      endLimit = i;
      break;
    }
  }
  const sub = (from: number, to: number, f: (r: RawLogRow) => boolean) => {
    let li = -1;
    for (let i = from; i < to; i++) if (f(rows[i])) li = i;
    return li >= 0 && li + 1 < rows.length ? li + 1 : -1;
  };
  const nf3Off = sub(nf3On, endLimit, r => (r.oxyNF3Set ?? 0) > 0);
  const rpscOff = kRpscOn && rpscOn >= 0 ? sub(rpscOn, endLimit, r => isOnText(raw(r, kRpscOn))) : -1;
  const plasmaOff = kPlasma && plasmaOn >= 0 ? sub(plasmaOn, endLimit, r => isOnText(raw(r, kPlasma))) : -1;

  const list: (ClnEvent | null)[] = [
    ev('Ar On (점화 Gas)', arOn),
    ev('RPSC On Set On', rpscOn),
    ev('RPSC Plasma On', plasmaOn),
    ev('NF3 On', nf3On),
    ev('NF3 유량 도달 (Set 90%)', nf3Reach),
    ev('T/V 제어 시작 (Open → ' + (tvCtrl >= 0 ? String(rows[tvCtrl].tvCtrlMode ?? '').trim() : '') + ')', tvCtrl),
    ...clnSteps.map(s => ev(`Step ${s} 시작`, rows.findIndex(r => r.step === s))),
    ev('RPSC On Set Off', rpscOff),
    ev('NF3 Off', nf3Off),
    ev('RPSC Plasma Off', plasmaOff),
  ];
  const events = list.filter((e): e is ClnEvent => !!e).sort((a, b) => a.row - b.row);

  // ---- 시작 순서: Ar(점화) On → RPSC Plasma On → NF3 On ----
  const order = [
    { label: 'Ar On', i: arOn },
    { label: 'RPSC Plasma On', i: plasmaOn },
    { label: 'NF3 On', i: nf3On },
  ].map(o => ({ label: o.label, row: o.i >= 0 ? rows[o.i].rowIndex : null, t: o.i >= 0 ? round(rows[o.i].elapsedSec - ref, 1) : null }));
  let start: CleaningRun['start'];
  if (arOn < 0 || nf3On < 0) start = { verdict: 'warn', text: `${arOn < 0 ? 'Ar On' : 'NF3 On'}을 찾지 못했습니다`, order };
  else if (plasmaOn < 0) start = { verdict: 'warn', text: 'RPSC Plasma On 신호가 Log에 없어 확인할 수 없습니다', order };
  else if (plasmaOn < arOn) start = { verdict: 'fail', text: 'RPSC Plasma On이 Ar On보다 먼저입니다', order };
  else if (nf3On < plasmaOn) start = { verdict: 'fail', text: 'NF3가 RPSC Plasma On보다 먼저 들어갔습니다', order };
  else start = { verdict: 'ok', text: 'Ar On → RPSC Plasma On → NF3 On 순서 정상', order };

  // ---- 끝 순서: NF3 Off → RPSC On Set Off → RPSC Plasma Off (같은 행은 정상) ----
  const endOrder = [
    { label: 'NF3 Off', i: nf3Off },
    { label: 'RPSC On Set Off', i: rpscOff },
    { label: 'RPSC Plasma Off', i: plasmaOff },
  ].map(o => ({ label: o.label, row: o.i >= 0 ? rows[o.i].rowIndex : null, t: o.i >= 0 ? round(rows[o.i].elapsedSec - ref, 1) : null }));
  const gap = (a: number, b: number) => `${Math.abs(round(rows[b].elapsedSec - rows[a].elapsedSec, 1) ?? 0).toFixed(1)}초`;
  let end: CleaningRun['end'];
  const missing = endOrder.filter(o => o.row === null).map(o => o.label);
  if (nf3Off < 0) end = { verdict: 'warn', text: 'NF3 Off를 찾지 못했습니다', order: endOrder };
  else if (!kRpscOn || !kPlasma) end = { verdict: 'warn', text: `${!kRpscOn ? 'RPSC On Set' : 'RPSC Plasma ON'} 열이 Log에 없어 확인할 수 없습니다`, order: endOrder };
  else if (missing.length) end = { verdict: 'warn', text: `${missing.join(', ')}를 찾지 못했습니다`, order: endOrder };
  else if (rpscOff < nf3Off) end = { verdict: 'fail', text: `RPSC On Set Off가 NF3 Off보다 ${gap(rpscOff, nf3Off)} 먼저입니다`, order: endOrder };
  else if (plasmaOff < rpscOff) end = { verdict: 'fail', text: `RPSC Plasma Off가 RPSC On Set Off보다 ${gap(plasmaOff, rpscOff)} 먼저입니다`, order: endOrder };
  else if (plasmaOff < nf3Off) end = { verdict: 'fail', text: `RPSC Plasma Off가 NF3 Off보다 ${gap(plasmaOff, nf3Off)} 먼저입니다`, order: endOrder };
  else end = { verdict: 'ok', text: 'NF3 Off → RPSC On Set Off → RPSC Plasma Off 순서 정상', order: endOrder };

  return {
    fileId: file.id,
    fileNo,
    recipe: file.meta.recipeName || file.fileName,
    date: toYYMMDD(file.meta.date),
    steps,
    events,
    start,
    end,
    rpscLogged,
    plasmaLogged,
  };
}

/** 같은 조건 묶음 키 (Cleaning Step Set 값) */
export const clnCondKey = (s: ClnStepStat) =>
  [s.nf3Set, s.oxyArSet + s.pyroArSet, s.timeSet ?? '-', s.spacingSet ?? '-', s.tvMode, s.tvPosSet ?? '-', s.pSet].join('|');
