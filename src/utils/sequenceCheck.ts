/**
 * Recipe Sequence 판정: BB Mode · Specific Gas 정상 적용 여부
 *
 * - Log의 Step별 설정(RF BB.mode / Specific Gas 열)을 읽고, 경계마다 기대 순서를 정함
 * - Log에서 실제 동작(SiH4 Off, RF RSD Down, RF Off, 압력 제어 Off, Gas Off, 동시 Set 등)의 시점을 찾음
 * - 기대 순서와 비교해 정상 / 확인 필요 / 미적용 + 이유
 *
 * 기준 (평가 시트 6차 4가지 Case + 5차 정상 공정 Rex)
 *  · Specific Gas 켜짐: Step 끝에서 SiH4 Off와 RF Power Down(RSD)이 함께 (정상 Rex 0.2초 차 → 0.35초까지 '함께')
 *  · BB Mode 켜짐(다음 Step): RF가 꺼지지 않고 경계를 넘고, 다음 Step 시작에서 Gas·압력·Power가 동시에 Set
 *  · BB Mode 꺼짐: 경계 전에 RF Off, 압력 제어는 유지, 다음 Step에서도 쓰는 Gas는 유지 · 안 쓰는 Gas는 Off
 *  · 공정 끝: RF Off → 압력 제어 Off → Gas Off (같은 행은 정상 — 정상 Case C2·C3도 같은 행으로 기록됨)
 */
import { ParsedLogFile, RawLogRow } from '../types/pecvd';
import { cleaningStepInfo, detectCleaningSteps, isOnText, rawKey } from './cleaning';

export type Verdict = 'ok' | 'warn' | 'fail' | 'na';
export const VERDICT_RANK: Record<Verdict, number> = { na: 0, ok: 1, warn: 2, fail: 3 };
export const worst = (...vs: Verdict[]): Verdict => vs.reduce<Verdict>((a, v) => (VERDICT_RANK[v] > VERDICT_RANK[a] ? v : a), 'na');

export type CheckKind = 'sequence' | 'bb' | 'sg' | 'rsd';

export interface EvidenceRow {
  /** true = 사이 행 생략(⋯) */
  gap?: boolean;
  /** Log 행 번호 */
  rowNo?: number;
  time?: string;
  /** 경계 기준 초 */
  t?: number;
  step?: number;
  /** 이 행에서 일어난 동작 (예: 'RF Off') */
  tag?: string;
  cells?: string[];
  /** 바로 앞 Log 행과 값이 달라진 칸 */
  changed?: boolean[];
}

/** 판정 근거가 된 원본 Log 행 */
export interface Evidence {
  cols: string[];
  rows: EvidenceRow[];
}

export interface CheckItem {
  kind: CheckKind;
  verdict: Verdict;
  /** 한 줄 설명 */
  text: string;
  evidence?: Evidence;
  /** 모아 보기 표의 칸 (bbRf · bbPress · bbSet · bbNone · rsdHold) */
  check?: string;
  /** 모아 보기 표 칸에 넣을 짧은 결과 (예: '11행 모두 On') */
  short?: string;
}

/** 순서 확인 표 한 줄: 기대 동작 · 실제 시점 · Log 행 · 확인 */
export interface OrderStep {
  label: string;
  /** 경계 기준 시점 (예: '−7.8 s', 둘이면 '−3.3 s / −3.4 s') */
  t: string;
  /** Log 행 번호 (예: '794', '1801 · 1800') */
  rows: string;
  verdict: Verdict;
  /** 앞 동작과의 간격 등 (예: 'Gas Flow On 뒤 0.9 s') */
  note: string;
}

export interface SeqEvent {
  label: string;
  /** 경계(다음 Step 첫 행) 기준 초, 없으면 null */
  t: number | null;
}

export interface BoundaryCheck {
  title: string;
  /** 예: 'BB 꺼짐 · Specific Gas 켜짐' */
  setting: string;
  expected: string[];
  events: SeqEvent[];
  items: CheckItem[];
  verdict: Verdict;
  /** 구역별 순서 확인 표 (Sequence · Specific Gas) */
  order?: Partial<Record<CheckKind, OrderStep[]>>;
}

export interface StepSetting {
  step: number;
  name: string;
  bb: boolean | null;
  sg: boolean | null;
}

export interface SequenceReport {
  fileId: string;
  settings: StepSetting[];
  hasBbCol: boolean;
  hasSgCol: boolean;
  boundaries: BoundaryCheck[];
  summary: Record<CheckKind, Verdict>;
  /** NF3 Cleaning Log (BB · Specific Gas · RSD 해당 없음) */
  isCleaning?: boolean;
}

/** 동시로 보는 시간 (같은 행 ~ 바로 다음 행) */
export const SAME_ROW_SEC = 0.15;
/** SiH4 Off ↔ RF Down '함께' 허용 (정상 Rex 0.2초) */
const SG_PAIR_OK = 0.35;
const SG_PAIR_WARN = 1.0;
/** 다음 Step 시작 '동시 Set' 허용 폭 */
const SET_SPAN_OK = 0.35;
const SET_SPAN_WARN = 0.7;

interface GasDef {
  id: string;
  name: string;
  set: (r: RawLogRow) => number;
  act: (r: RawLogRow) => number;
}
const GASES: GasDef[] = [
  { id: 'SiH4', name: 'SiH4', set: r => r.pyroSiH4Set, act: r => r.pyroSiH4 },
  { id: 'N2O', name: 'N2O', set: r => r.pyroN2OSet, act: r => r.pyroN2O },
  { id: 'NH3', name: 'NH3', set: r => r.pyroNH3Set, act: r => r.pyroNH3 },
  { id: 'PN2', name: 'PN2', set: r => r.pyroPN2Set, act: r => r.pyroPN2 },
  { id: 'Ar', name: 'Ar', set: r => r.pyroArSet, act: r => r.pyroAr },
  { id: 'H2', name: 'H2', set: r => r.pyroH2Set, act: r => r.pyroH2 },
  { id: 'NF3', name: 'NF3', set: r => r.oxyNF3Set, act: r => r.oxyNF3 },
  { id: 'OxyAr', name: 'Oxy.Ar', set: r => r.oxyArSet, act: r => r.oxyAr },
];
const num = (v: number | undefined | null) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const fmtT = (t: number | null) => (t === null ? '-' : `${t >= 0 ? '+' : '−'}${Math.abs(t).toFixed(1)}s`);
const fmtGap = (a: number, b: number) => `${Math.abs(a - b).toFixed(1)}초`;

/** Step의 대표 설정값 (가장 많이 나온 값) */
const dominantFlag = (rows: RawLogRow[], get: (r: RawLogRow) => boolean | null | undefined): boolean | null => {
  let t = 0;
  let f = 0;
  rows.forEach(r => {
    const v = get(r);
    if (v === true) t++;
    else if (v === false) f++;
  });
  if (t === 0 && f === 0) return null;
  return t > f;
};

export function checkSequence(file: ParsedLogFile, depoStepsIn: number[]): SequenceReport {
  const rows = file.rows;
  const steps = Array.from(new Set(rows.map(r => r.step))).sort((a, b) => a - b);
  const rowsOf = (s: number) => rows.filter(r => r.step === s);
  const hasBbCol = rows.some(r => r.bbMode !== null && r.bbMode !== undefined);
  const hasSgCol = rows.some(r => r.specificGasAdj !== null && r.specificGasAdj !== undefined);
  const settings: StepSetting[] = steps.map(s => {
    const rs = rowsOf(s);
    const names = new Map<string, number>();
    rs.forEach(r => names.set(r.stepName, (names.get(r.stepName) ?? 0) + 1));
    const name = [...names.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
    return { step: s, name, bb: dominantFlag(rs, r => r.bbMode), sg: dominantFlag(rs, r => r.specificGasAdj) };
  });
  const setOf = (s: number) => settings.find(x => x.step === s);
  const depoSteps = Array.from(new Set(depoStepsIn)).sort((a, b) => a - b);

  // ---- 공통 판정 도우미 ----
  const hasFlag = rows.some(r => /^(on|off|1|0|true|false)$/i.test((r.rfOn ?? '').trim()));
  const rfIsOn = (r: RawLogRow) => (hasFlag ? /^(on|1|true)$/i.test((r.rfOn ?? '').trim()) : num(r.rfForwardPowerAct) >= 50);
  const textMode = rows.some(r => /[a-z]/i.test(r.tvCtrlMode ?? ''));
  const isPressCtrl = (r: RawLogRow) =>
    num(r.tvPressureSet) > 0 && (!textMode || /press/i.test(r.tvCtrlMode ?? ''));
  // 시간: 경과 시간(elapsedSec) 기준 — 일부 Log는 시각이 '분:초'만 있어 timestamp를 못 읽음
  const tSec = (r: RawLogRow, ref: RawLogRow) => Math.round((num(r.elapsedSec) - num(ref.elapsedSec)) * 100) / 100;
  /** A가 B보다 확실히 먼저인가: Log 행 순서와 시간이 모두 앞설 때만 (시각이 틀어진 Log에서도 행 순서가 뒤면 먼저로 보지 않음) */
  const earlier = (iA: number, tA: number | null, iB: number, tB: number | null) =>
    iA >= 0 && iB >= 0 && tA !== null && tB !== null && iA < iB && tA < tB - SAME_ROW_SEC;
  const firstIdx = (s: number) => rows.findIndex(r => r.step === s);
  const lastIdx = (s: number) => {
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i].step === s) return i;
    return -1;
  };
  const usedIn = (s: number) => GASES.filter(g => rowsOf(s).some(r => num(g.set(r)) > 0));
  /** i0~i1 사이에서 조건이 처음 참이 되는 행 */
  const findFrom = (i0: number, i1: number, cond: (r: RawLogRow, i: number) => boolean) => {
    for (let i = Math.max(0, i0); i <= Math.min(rows.length - 1, i1); i++) if (cond(rows[i], i)) return i;
    return -1;
  };
  /** 기준 행에서 앞뒤 sec초 안의 행 범위 */
  const span = (ref: number, back: number, fwd: number) => {
    let a = ref;
    let b = ref;
    while (a > 0 && num(rows[ref].elapsedSec) - num(rows[a - 1].elapsedSec) <= back) a--;
    while (b < rows.length - 1 && num(rows[b + 1].elapsedSec) - num(rows[ref].elapsedSec) <= fwd) b++;
    return [a, b] as const;
  };

  // ---- 근거 원본 Log 행 ----
  const fv = (v: number | undefined | null) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return '-';
    return String(Math.round(v * 100) / 100);
  };
  const flag = (v: boolean | null | undefined) => (v === null || v === undefined ? '-' : v ? 'On' : 'Off');
  const COLS: Record<string, { label: string; get: (r: RawLogRow) => string }> = {
    bb: { label: 'BB Mode', get: r => flag(r.bbMode) },
    sg: { label: 'Specific Gas', get: r => flag(r.specificGasAdj) },
    rfOn: { label: 'RF On', get: r => (r.rfOn ?? '').trim() || '-' },
    rfSet: { label: 'RF Set', get: r => fv(r.rfForwardSetValue) },
    rfAct: { label: 'RF Act', get: r => fv(r.rfForwardPowerAct) },
    pSet: { label: 'Press Set', get: r => fv(r.tvPressureSet) },
    pAct: { label: 'Press Act', get: r => fv(r.tvPressure) },
    tvMode: { label: 'T/V Mode', get: r => (r.tvCtrlMode ?? r.tvCtrlModeSet ?? '').toString().trim() || '-' },
  };
  GASES.forEach(g => (COLS[`gas:${g.id}`] = { label: `${g.name} Set`, get: r => fv(g.set(r)) }));
  const gasCols = (gs: GasDef[]) => gs.map(g => `gas:${g.id}`);
  /** 창 안의 행: 짧으면 모두, 길면 양 끝 + 경계 앞뒤 */
  const windowRows = (w0: number, w1: number, center: number) => {
    const out: number[] = [];
    for (let i = w0; i <= w1; i++) if (w1 - w0 <= 6 || i === w0 || i === w1 || Math.abs(i - center) <= 2) out.push(i);
    return out;
  };
  const makeEv = (refIdx: number, keys: { idx: number; tag: string }[], colKeys: string[], extra: number[] = []): Evidence | undefined => {
    const tags = new Map<number, string[]>();
    keys.forEach(k => {
      if (k.idx < 0 || k.idx >= rows.length) return;
      tags.set(k.idx, [...(tags.get(k.idx) ?? []), k.tag]);
    });
    const set = new Set<number>(extra.filter(i => i >= 0 && i < rows.length));
    tags.forEach((_, i) => {
      set.add(i);
      if (i > 0) set.add(i - 1);
    });
    if (set.size === 0) return undefined;
    const idxs = [...set].sort((a, b) => a - b).slice(0, 18);
    const ref = rows[refIdx] ?? rows[idxs[0]];
    const ck = colKeys.filter((c, i, arr) => COLS[c] && arr.indexOf(c) === i && idxs.some(j => COLS[c].get(rows[j]) !== '-'));
    const out: EvidenceRow[] = [];
    idxs.forEach((i, n) => {
      if (n > 0 && i - idxs[n - 1] > 1) out.push({ gap: true });
      const r = rows[i];
      const cells = ck.map(c => COLS[c].get(r));
      const prev = i > 0 ? rows[i - 1] : null;
      out.push({
        rowNo: r.rowIndex,
        time: (r.timeStr ?? '').trim().split(/\s+/).pop() || '-',
        t: tSec(r, ref),
        step: r.step,
        tag: tags.get(i)?.join(' · '),
        cells,
        // 실측(Act)은 늘 조금씩 흔들리므로 Set·상태 칸만 '바뀜' 표시
        changed: ck.map((c, k) => (prev && !/Act$/.test(c) ? COLS[c].get(prev) !== cells[k] : false)),
      });
    });
    return { cols: ck.map(c => COLS[c].label), rows: out };
  };

  /** Depo Step 끝부분 동작: RSD Down, SiH4 Off, RF Off (경계 행 기준 시간) */
  const endActions = (d: number, bIdx: number) => {
    const d0 = firstIdx(d);
    const d1 = lastIdx(d);
    const ref = rows[bIdx];
    // RF Off: Depo 안에서 마지막으로 켜져 있던 행 다음 (경계 뒤 2초까지)
    const [, searchEnd] = span(bIdx, 0, 3);
    let lastOn = -1;
    for (let i = d0; i <= searchEnd; i++) {
      if (rfIsOn(rows[i])) lastOn = i;
      else if (lastOn >= 0 && i > d1) break;
    }
    const rfOffIdx = lastOn >= 0 && lastOn + 1 <= searchEnd && !rfIsOn(rows[lastOn + 1]) ? lastOn + 1 : -1;
    const rfOffT = rfOffIdx >= 0 ? tSec(rows[rfOffIdx], ref) : null;
    // 본 공정 RF Set (Depo에서 가장 많이 나온 값)
    const cnt = new Map<number, number>();
    rowsOf(d).forEach(r => {
      const v = num(r.rfForwardSetValue);
      if (v > 0) cnt.set(v, (cnt.get(v) ?? 0) + 1);
    });
    const mainSet = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
    // RSD Down: Depo 끝쪽에서 RF Set이 본 공정 값보다 낮은 양수로 바뀐 행 (RF가 켜져 있을 때)
    let rsdIdx = -1;
    for (let i = d0 + 1; i <= Math.min(d1, rfOffIdx >= 0 ? rfOffIdx : d1); i++) {
      const v = num(rows[i].rfForwardSetValue);
      const pv = num(rows[i - 1].rfForwardSetValue);
      if (v > 0 && v < mainSet * 0.9 && pv >= mainSet * 0.9 && rfIsOn(rows[i])) rsdIdx = i;
    }
    const rsdT = rsdIdx >= 0 ? tSec(rows[rsdIdx], ref) : null;
    const rsdLevel = rsdIdx >= 0 ? num(rows[rsdIdx].rfForwardSetValue) : null;
    // SiH4 Off: Depo 안에서 Set이 0으로 바뀐 행 (경계 뒤 1초까지)
    const [, gEnd] = span(bIdx, 0, 1);
    const sihIdx = findFrom(d0 + 1, gEnd, (r, i) => num(r.pyroSiH4Set) <= 0 && num(rows[i - 1].pyroSiH4Set) > 0);
    const sihT = sihIdx >= 0 ? tSec(rows[sihIdx], ref) : null;
    return { rfOffIdx, rfOffT, rsdIdx, rsdT, rsdLevel, sihIdx, sihT, mainSet };
  };

  // ---- 순서 확인 표 ----
  const fmtTs = (t: number) => fmtT(t).replace(/s$/, ' s');
  type OrderIn = { label: string; idx: number | number[]; verdict?: Verdict; note?: string };
  /** 순서대로 시점·행을 적고, 앞 동작보다 먼저면 미적용 · 못 찾으면 확인 필요 */
  const mkOrder = (refIdx: number, list: OrderIn[]): OrderStep[] => {
    const ref = rows[refIdx];
    let prevT: number | null = null;
    let prevI = -1;
    let prevLabel = '';
    return list.map(s => {
      const idxs = Array.isArray(s.idx) ? s.idx : [s.idx];
      const ts = idxs.map(i => (i >= 0 && i < rows.length ? tSec(rows[i], ref) : null));
      const found = ts.every(t => t !== null);
      const tMain = found ? Math.max(...(ts as number[])) : null;
      const iMain = found ? Math.max(...idxs) : -1;
      let verdict: Verdict;
      let note: string;
      if (!found) {
        verdict = 'warn';
        note = '찾지 못함';
      } else if (prevT !== null && earlier(iMain, tMain, prevI, prevT)) {
        verdict = 'fail';
        note = `${prevLabel}보다 먼저`;
      } else {
        verdict = 'ok';
        note = prevT === null ? '' : Math.abs(tMain! - prevT) <= SAME_ROW_SEC ? `${prevLabel}와 같은 시점` : `${prevLabel} 뒤 ${(tMain! - prevT).toFixed(1)} s`;
      }
      if (s.verdict) verdict = s.verdict;
      if (s.note !== undefined) note = s.note;
      if (found) {
        prevT = tMain;
        prevI = iMain;
        prevLabel = s.label;
      }
      return {
        label: s.label,
        t: ts.map(t => (t === null ? '-' : fmtTs(t))).join(' / '),
        rows: idxs.map(i => (i >= 0 && i < rows.length ? String(rows[i].rowIndex) : '-')).join(' · '),
        verdict,
        note,
      };
    });
  };
  /** Specific Gas 순서 표 (Step 끝) */
  const sgOrder = (sg: boolean | null, a: ReturnType<typeof endActions>, items: CheckItem[], bIdx: number, rfContinues = false): OrderStep[] | undefined => {
    const sgIt = items.filter(it => it.kind === 'sg');
    if (sgIt.length === 0 || sg === null) return undefined;
    const v = worst(...sgIt.map(it => it.verdict));
    if (sg === true) {
      const pairNote = a.sihT !== null && a.rsdT !== null ? `함께 (${fmtGap(a.sihT, a.rsdT)} 차)` : undefined;
      const pair: OrderIn = { label: 'SiH4 Off + RF RSD Down', idx: [a.sihIdx, a.rsdIdx], verdict: v, note: v === 'ok' ? pairNote : sgIt[0].text };
      // BB 켜진 경계는 RF가 꺼지지 않고 다음 Step으로 이어지므로 RF Off 줄 없음
      return mkOrder(bIdx, rfContinues ? [pair] : [pair, { label: 'RF Off', idx: a.rfOffIdx }]);
    }
    return mkOrder(bIdx, [
      { label: 'RF Off', idx: a.rfOffIdx },
      { label: 'SiH4 Off (RF Off 이후)', idx: a.sihIdx, verdict: v },
    ]);
  };

  /** Specific Gas 판정 (Step 끝) */
  const sgItems = (d: number, sg: boolean | null, a: ReturnType<typeof endActions>, out: CheckItem[], bIdx: number) => {
    const hasSih = rowsOf(d).some(r => num(r.pyroSiH4Set) > 0);
    if (!hasSih) return;
    const n0 = out.length;
    const sgKeys = [
      { idx: a.rsdIdx, tag: 'RSD Down' },
      { idx: a.sihIdx, tag: 'SiH4 Off' },
      { idx: a.rfOffIdx, tag: 'RF Off' },
    ];
    if (a.rsdIdx < 0 && a.sihIdx < 0) sgKeys.push({ idx: lastIdx(d), tag: 'Step 마지막 행' });
    const sgEv = makeEv(bIdx, sgKeys, ['sg', 'gas:SiH4', 'rfSet', 'rfOn', 'rfAct']);
    const rsdEv = makeEv(bIdx, [{ idx: a.rsdIdx, tag: 'RSD Down' }, { idx: a.rfOffIdx, tag: 'RF Off' }], ['rfSet', 'rfOn', 'rfAct']);
    const attach = () =>
      out.slice(n0).forEach(it => {
        it.evidence = it.kind === 'rsd' ? rsdEv : sgEv;
      });
    if (sg === true) {
      if (a.sihT === null || earlier(a.rfOffIdx, a.rfOffT, a.sihIdx, a.sihT)) {
        out.push({ kind: 'sg', verdict: 'fail', text: 'SiH4가 RF Off 전에 꺼지지 않았습니다 (Specific Gas 동작 없음)' });
      } else if (a.rsdT === null) {
        out.push({ kind: 'sg', verdict: 'fail', text: `SiH4는 ${fmtT(a.sihT)}에 꺼졌지만 RF가 RSD로 낮아지지 않았습니다` });
      } else {
        const gap = Math.abs(a.sihT - a.rsdT);
        const v: Verdict = gap <= SG_PAIR_OK ? 'ok' : gap <= SG_PAIR_WARN ? 'warn' : 'fail';
        out.push({
          kind: 'sg',
          verdict: v,
          text: v === 'ok' ? `SiH4 Off와 RF RSD Down이 함께 (${fmtGap(a.sihT, a.rsdT)} 차)` : `SiH4 Off(${fmtT(a.sihT)})와 RF RSD Down(${fmtT(a.rsdT)})이 ${fmtGap(a.sihT, a.rsdT)} 떨어져 있습니다`,
        });
        // RSD 유지
        if (a.rfOffT !== null) {
          const hold = a.rfOffT - a.rsdT;
          out.push({
            kind: 'rsd',
            verdict: hold >= 0.5 ? 'ok' : 'warn',
            text: `RSD ${a.rsdLevel?.toLocaleString()} W 유지 ${hold.toFixed(1)}초 후 RF Off`,
            check: 'rsdHold',
            short: `${a.rsdLevel?.toLocaleString()} W · ${hold.toFixed(1)} s 유지`,
          });
        }
      }
    } else if (sg === false) {
      if (earlier(a.sihIdx, a.sihT, a.rfOffIdx, a.rfOffT)) {
        out.push({ kind: 'sg', verdict: 'warn', text: `Specific Gas 꺼짐인데 SiH4가 RF Off보다 먼저(${fmtT(a.sihT)}) 꺼졌습니다` });
      } else {
        out.push({ kind: 'sg', verdict: 'ok', text: 'Specific Gas 꺼짐: SiH4가 RF Off 전까지 유지' });
      }
    } else {
      // 설정 열 없음: 실제 동작만 알려 줌
      const acted = a.sihT !== null && a.rsdT !== null && Math.abs(a.sihT - a.rsdT) <= SG_PAIR_WARN && !earlier(a.rfOffIdx, a.rfOffT, a.sihIdx, a.sihT);
      out.push({
        kind: 'sg',
        verdict: 'warn',
        text: acted
          ? 'Log에 Specific Gas 설정 열이 없습니다 (SiH4 Off · RF RSD Down 동작은 확인됨)'
          : 'Log에 Specific Gas 설정 열이 없습니다 · SiH4 Off / RF RSD Down 동작이 보이지 않습니다',
      });
    }
    attach();
  };

  // ================= NF3 Cleaning Log =================
  //  Ar Ignition → CLN1 (→ CLN2 → CLN3) · NF3가 들어가는 Step = Main Cleaning
  const clnSteps = detectCleaningSteps(file);
  if (clnSteps.length > 0) {
    const kPlasma = rawKey(file, 'RPSC Plasma ON', 'RPSC Plasma');
    const kRpscOn = rawKey(file, 'RPSC On Set', 'RPSC On');
    const plasmaOn = (r: RawLogRow) => !!kPlasma && isOnText(r.allValues?.[kPlasma]);
    const rpscOnSet = (r: RawLogRow) => !!kRpscOn && isOnText(r.allValues?.[kRpscOn]);
    const isAr = (r: RawLogRow) => num(r.oxyArSet) > 0 || num(r.pyroArSet) > 0;
    const isNf3 = (r: RawLogRow) => num(r.oxyNF3Set) > 0;
    const rawText = (k: string | null) => (r: RawLogRow) => (k ? String(r.allValues?.[k] ?? '').trim() || '-' : '-');
    COLS.rpscOn = { label: 'RPSC On Set', get: rawText(kRpscOn) };
    COLS.plasma = { label: 'RPSC Plasma', get: rawText(kPlasma) };
    COLS.rpscFwd = { label: 'RPSC Fwd', get: r => fv(r.rpscForward) };
    COLS.tvPosSet = { label: 'T/V Pos Set', get: r => fv(r.tvPositionSet) };
    COLS.tvPos = { label: 'T/V Pos', get: r => fv(r.tvPosition) };
    const C_IGN = ['gas:OxyAr', 'gas:Ar', 'rpscOn', 'plasma', 'rpscFwd'];
    const C_CLN = ['gas:OxyAr', 'gas:Ar', 'gas:NF3', 'rpscOn', 'plasma', 'rpscFwd'];
    const C_TV = ['gas:OxyAr', 'gas:Ar', 'gas:NF3', 'tvMode', 'pSet', 'tvPosSet', 'tvPos'];
    const C_END = ['gas:NF3', 'rpscOn', 'plasma', 'rpscFwd'];

    /** end 이전에서 마지막으로 꺼짐→켜짐 된 행 (처음부터 켜져 있으면 첫 켜진 행) */
    const riseBefore = (cond: (r: RawLogRow) => boolean, from: number, end: number) => {
      let hit = -1;
      for (let i = Math.max(1, from); i <= Math.min(end, rows.length - 1); i++) if (cond(rows[i]) && !cond(rows[i - 1])) hit = i;
      if (hit < 0) hit = findFrom(from, end, cond);
      return hit;
    };
    /** from~끝 사이에서 마지막으로 켜짐→꺼짐 된 행 */
    const lastFall = (cond: (r: RawLogRow) => boolean, from: number) => {
      let hit = -1;
      for (let i = Math.max(1, from); i < rows.length; i++) if (cond(rows[i - 1]) && !cond(rows[i])) hit = i;
      return hit;
    };

    const c1 = clnSteps[0];
    const cLast = clnSteps[clnSteps.length - 1];
    const info = cleaningStepInfo(file, c1);
    const ign = info.ignStep;
    const ignFirst = ign !== null ? firstIdx(ign) : Math.max(0, firstIdx(c1) - 1);
    const c1First = firstIdx(c1);
    const c1Last = lastIdx(c1);
    const cLastLast = lastIdx(cLast);
    const stepTitle = (st: number | null) => (st === null ? '-' : `Step ${st} ${setOf(st)?.name ?? ''}`.trim());
    const cbs: BoundaryCheck[] = [];
    const orderItem = (order: OrderStep[], okText: string): CheckItem => {
      const v = worst(...order.map(o => o.verdict));
      const bad = order.find(o => o.verdict === v && v !== 'ok');
      return { kind: 'sequence', verdict: v, text: v === 'ok' ? okText : `${bad?.label}: ${bad?.note}` };
    };

    // ---- 1) Ar Ignition: Ar Flow On → RPSC On Set → RPSC Plasma On ----
    const arOnIdx = riseBefore(isAr, 0, c1First);
    const rpscOnIdx = kRpscOn ? riseBefore(rpscOnSet, 0, c1Last) : -1;
    const plOnIdx = kPlasma ? riseBefore(plasmaOn, 0, c1Last) : -1;
    {
      const order = mkOrder(ignFirst, [
        { label: 'Ar Flow On', idx: arOnIdx },
        kRpscOn ? { label: 'RPSC On Set', idx: rpscOnIdx } : { label: 'RPSC On Set', idx: -1, verdict: 'warn', note: 'Log에 열 없음' },
        kPlasma ? { label: 'RPSC Plasma On', idx: plOnIdx } : { label: 'RPSC Plasma On', idx: -1, verdict: 'warn', note: 'Log에 열 없음' },
      ]);
      const it = orderItem(order, 'Ar Flow On → RPSC On Set → RPSC Plasma On 순서 정상');
      it.evidence = makeEv(ignFirst, [
        { idx: arOnIdx, tag: 'Ar On' },
        { idx: rpscOnIdx, tag: 'RPSC On Set' },
        { idx: plOnIdx, tag: 'Plasma On' },
      ], C_IGN);
      const ev: SeqEvent[] = order.map((o, k) => ({ label: o.label, t: [arOnIdx, rpscOnIdx, plOnIdx][k] >= 0 ? tSec(rows[[arOnIdx, rpscOnIdx, plOnIdx][k]], rows[ignFirst]) : null }));
      cbs.push({
        title: `Ar Ignition: ${stepTitle(ign)}`,
        setting: 'CLN 시작 전 점화',
        expected: ['Ar Flow On', 'RPSC On Set', 'RPSC Plasma On'],
        events: ev,
        items: [it],
        verdict: it.verdict,
        order: { sequence: order },
      });
    }

    // ---- 2) CLN 시작: NF3 Flow On(필수) · RPSC Power 상승 · Plasma 유지 · Ar 유지/Off(표시만) ----
    {
      const nf3OnIdx = riseBefore(isNf3, ignFirst, c1Last);
      const ignP = info.ignPowerAvg;
      const powIdx = info.rpscLogged && ignP ? findFrom(Math.max(0, nf3OnIdx), c1Last, r => num(r.rpscForward) >= ignP * 2) : -1;
      const items: CheckItem[] = [];
      const keys = [
        { idx: plOnIdx, tag: 'Plasma On' },
        { idx: nf3OnIdx, tag: 'NF3 On' },
        { idx: powIdx, tag: 'RPSC Power 상승' },
      ];
      const ev0 = makeEv(c1First, keys, C_CLN);
      items.push(
        nf3OnIdx >= 0
          ? { kind: 'sequence', verdict: 'ok', text: `NF3 Flow On (${fmtT(tSec(rows[nf3OnIdx], rows[c1First]))}, ${num(rows[nf3OnIdx].oxyNF3Set).toLocaleString()} sccm)`, evidence: ev0 }
          : { kind: 'sequence', verdict: 'fail', text: 'CLN 시작에서 NF3 Flow On을 찾지 못했습니다 (NF3는 반드시 켜져야 함)', evidence: ev0 },
      );
      if (!info.rpscLogged) {
        items.push({ kind: 'sequence', verdict: 'warn', text: 'Log에 RPSC Forward 값이 없어 Power 상승을 확인할 수 없습니다', evidence: ev0 });
      } else if (info.powerRatio !== null) {
        items.push({
          kind: 'sequence',
          verdict: info.powerRatio >= 2 ? 'ok' : 'warn',
          text: `RPSC Power: Ignition ${Math.round(ignP ?? 0).toLocaleString()} W → CLN ${Math.round(info.rpscFwdAvg ?? 0).toLocaleString()} W (×${info.powerRatio.toFixed(1)})${info.powerRatio >= 2 ? '' : ' · 2배 미만'}`,
          evidence: ev0,
        });
      }
      // Plasma 유지: CLN Step 동안 (NF3 켜진 행, Step 시작 3초 뒤부터)
      if (kPlasma) {
        const offIdx = findFrom(c1First, cLastLast, (r, i) => isNf3(r) && i > 0 && plasmaOn(rows[i - 1]) && !plasmaOn(r));
        const offAll = !rows.slice(c1First, cLastLast + 1).some(plasmaOn);
        const pEv = makeEv(c1First, [{ idx: nf3OnIdx, tag: 'NF3 On' }, { idx: offIdx, tag: 'Plasma Off' }], C_CLN);
        items.push(
          offAll
            ? { kind: 'sequence', verdict: 'fail', text: 'CLN 동안 RPSC Plasma가 꺼져 있습니다', evidence: pEv }
            : offIdx >= 0
              ? { kind: 'sequence', verdict: 'fail', text: `CLN 중 RPSC Plasma Off (Step ${rows[offIdx].step} ${setOf(rows[offIdx].step)?.name ?? ''}, Log ${rows[offIdx].rowIndex}행) · NF3는 계속 흐름`, evidence: pEv }
              : { kind: 'sequence', verdict: 'ok', text: 'CLN 동안 RPSC Plasma 유지', evidence: pEv },
        );
      }
      // Ar: 꺼질 수도, 같이 쓸 수도 있음 → 표시만
      const arInCln = rowsOf(c1).filter(isAr).length >= rowsOf(c1).length * 0.5;
      const arOffIdx = arInCln ? -1 : findFrom(ignFirst, c1Last, (r, i) => i > 0 && isAr(rows[i - 1]) && !isAr(r));
      items.push({
        kind: 'sequence',
        verdict: 'ok',
        text: arInCln
          ? `Ar 같이 사용 (CLN1에서도 Ar ${(() => {
              const cnt = new Map<number, number>();
              rowsOf(c1).forEach(r => {
                const v = num(r.oxyArSet) || num(r.pyroArSet);
                if (v > 0) cnt.set(v, (cnt.get(v) ?? 0) + 1);
              });
              return ([...cnt.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 0).toLocaleString();
            })()} sccm)`
          : 'CLN1 진입하며 Ar Off',
        evidence: makeEv(c1First, [{ idx: arOffIdx, tag: 'Ar Off' }, { idx: nf3OnIdx, tag: 'NF3 On' }], C_CLN),
      });
      const order = mkOrder(c1First, [
        kPlasma ? { label: 'RPSC Plasma On', idx: plOnIdx } : { label: 'RPSC Plasma On', idx: -1, verdict: 'warn', note: 'Log에 열 없음' },
        { label: 'NF3 Flow On', idx: nf3OnIdx, ...(nf3OnIdx < 0 ? { verdict: 'fail' as Verdict, note: '없음 (필수)' } : {}) },
        info.rpscLogged ? { label: 'RPSC Power 상승 (Ignition ×2)', idx: powIdx } : { label: 'RPSC Power 상승', idx: -1, verdict: 'warn', note: 'Log에 RPSC Forward 없음' },
      ]);
      cbs.push({
        title: `CLN 시작: ${stepTitle(ign)} → ${stepTitle(c1)}`,
        setting: arInCln ? 'Ar 같이 사용' : 'Ar Off',
        expected: ['RPSC Plasma On', 'NF3 Flow On (필수)', 'RPSC Power 상승'],
        events: [
          { label: 'NF3 Flow On', t: nf3OnIdx >= 0 ? tSec(rows[nf3OnIdx], rows[c1First]) : null },
          { label: 'RPSC Power 상승', t: powIdx >= 0 ? tSec(rows[powIdx], rows[c1First]) : null },
        ],
        items,
        verdict: worst(...items.map(i => i.verdict)),
        order: { sequence: order },
      });

      // ---- 3) T/V: Gas(Ar 또는 NF3) Flow 뒤에 동작 · 설정 없으면 Full Open ----
      const tvCtrl = (r: RawLogRow) => {
        const m = String(r.tvCtrlMode ?? r.tvCtrlModeSet ?? '').trim();
        return num(r.tvPressureSet) > 0 || (m !== '' && !/open|unknown|none/i.test(m) && /[a-z]/i.test(m));
      };
      const tvIdx = riseBefore(tvCtrl, ignFirst, cLastLast);
      const gasIdx = [arOnIdx, nf3OnIdx].filter(i => i >= 0).sort((a, b) => a - b)[0] ?? -1;
      const tvEv = makeEv(tvIdx >= 0 ? tvIdx : c1First, [{ idx: gasIdx, tag: 'Gas Flow On' }, { idx: tvIdx, tag: 'T/V 동작' }], C_TV, tvIdx < 0 ? [c1First, c1First + 1] : []);
      let tvItem: CheckItem;
      if (tvIdx < 0) {
        tvItem = { kind: 'sequence', verdict: 'ok', text: 'T/V 설정 없음 (Full Open으로 CLN 진행)', evidence: tvEv };
      } else if (gasIdx >= 0 && earlier(tvIdx, tSec(rows[tvIdx], rows[0]), gasIdx, tSec(rows[gasIdx], rows[0]))) {
        tvItem = { kind: 'sequence', verdict: 'fail', text: `T/V 동작(${String(rows[tvIdx].tvCtrlMode ?? '').trim() || '압력 제어'})이 Gas Flow On보다 먼저입니다`, evidence: tvEv };
      } else {
        const m = String(rows[tvIdx].tvCtrlMode ?? rows[tvIdx].tvCtrlModeSet ?? '').trim();
        tvItem = {
          kind: 'sequence',
          verdict: 'ok',
          text: `Gas Flow 뒤 T/V 동작 (${stepTitle(rows[tvIdx].step)}, ${m || 'Press'}${num(rows[tvIdx].tvPositionSet) > 0 ? ` ${num(rows[tvIdx].tvPositionSet)}%` : ''}${num(rows[tvIdx].tvPressureSet) > 0 ? ` ${num(rows[tvIdx].tvPressureSet)} mTorr` : ''})`,
          evidence: tvEv,
        };
      }
      cbs.push({
        title: 'T/V 동작',
        setting: tvIdx < 0 ? 'Full Open' : 'T/V 제어',
        expected: ['Gas(Ar · NF3) Flow On', 'T/V 동작 (없으면 Full Open)'],
        events: [],
        items: [tvItem],
        verdict: tvItem.verdict,
        order: {
          sequence: mkOrder(c1First, [
            { label: 'Gas Flow On', idx: gasIdx },
            tvIdx < 0 ? { label: 'T/V 동작', idx: -1, verdict: 'ok', note: '설정 없음 (Full Open)' } : { label: 'T/V 동작', idx: tvIdx },
          ]),
        },
      });
    }

    // ---- 4) CLN 끝: NF3 Off → RPSC On Set Off → RPSC Plasma Off (허용 없음 · 다음 Pump Step까지 찾음) ----
    {
      const nextStep = steps.find(st => st > cLast);
      const bIdx = nextStep !== undefined ? firstIdx(nextStep) : cLastLast;
      const nf3OffIdx = lastFall(isNf3, c1First);
      const rpscOffIdx = kRpscOn ? lastFall(rpscOnSet, ignFirst) : -1;
      const plOffIdx = kPlasma ? lastFall(plasmaOn, ignFirst) : -1;
      const order = mkOrder(bIdx, [
        { label: 'NF3 Off', idx: nf3OffIdx },
        kRpscOn ? { label: 'RPSC On Set Off', idx: rpscOffIdx } : { label: 'RPSC On Set Off', idx: -1, verdict: 'warn', note: 'Log에 열 없음' },
        kPlasma ? { label: 'RPSC Plasma Off', idx: plOffIdx } : { label: 'RPSC Plasma Off', idx: -1, verdict: 'warn', note: 'Log에 열 없음' },
      ]);
      const it = orderItem(order, 'NF3 Off → RPSC On Set Off → RPSC Plasma Off 순서 정상');
      if (it.verdict === 'ok' && plOffIdx >= 0 && rows[plOffIdx].step !== cLast) {
        it.text += ` (Plasma Off는 ${stepTitle(rows[plOffIdx].step)}에서)`;
      }
      it.evidence = makeEv(bIdx, [
        { idx: nf3OffIdx, tag: 'NF3 Off' },
        { idx: rpscOffIdx, tag: 'RPSC On Set Off' },
        { idx: plOffIdx, tag: 'Plasma Off' },
      ], C_END);
      cbs.push({
        title: `CLN 끝: ${stepTitle(cLast)} → ${stepTitle(nextStep ?? null)}`,
        setting: '끝 순서 (허용 없음)',
        expected: ['NF3 Off', 'RPSC On Set Off', 'RPSC Plasma Off'],
        events: [
          { label: 'NF3 Off', t: nf3OffIdx >= 0 ? tSec(rows[nf3OffIdx], rows[bIdx]) : null },
          { label: 'RPSC On Set Off', t: rpscOffIdx >= 0 ? tSec(rows[rpscOffIdx], rows[bIdx]) : null },
          { label: 'RPSC Plasma Off', t: plOffIdx >= 0 ? tSec(rows[plOffIdx], rows[bIdx]) : null },
        ],
        items: [it],
        verdict: it.verdict,
        order: { sequence: order },
      });
    }

    return {
      fileId: file.id,
      settings,
      hasBbCol: false,
      hasSgCol: false,
      boundaries: cbs,
      summary: { sequence: worst(...cbs.flatMap(b => b.items).map(i => i.verdict)), bb: 'na', sg: 'na', rsd: 'na' },
      isCleaning: true,
    };
  }

  const boundaries: BoundaryCheck[] = [];
  const settingText = (bb: boolean | null, sg: boolean | null) =>
    `BB ${bb === null ? '?' : bb ? '켜짐' : '꺼짐'} · Specific Gas ${sg === null ? '?' : sg ? '켜짐' : '꺼짐'}`;

  // ---------------- 1) 공정 시작: Gas On → 압력 제어 On → RF On ----------------
  if (depoSteps.length > 0) {
    const d = depoSteps[0];
    const d0 = firstIdx(d);
    const rfSteps = steps.filter(s => s < d && rowsOf(s).filter(r => num(r.rfForwardPowerAct) >= 50).length >= 10);
    const from = rfSteps.length ? lastIdx(rfSteps[rfSteps.length - 1]) + 1 : 0;
    const gases = usedIn(d);
    const rfOnIdxOf = (i0: number) => findFrom(i0, lastIdx(d), rfIsOn);
    const gasOnIdx = findFrom(from + 1, lastIdx(d), (r, i) => gases.some(g => num(g.set(r)) > 0 && num(g.set(rows[i - 1])) <= 0));
    // 압력 제어 On: 꺼져 있다가 켜지는 순간 (앞 Step에서 이어진 압력 제어는 제외), 없으면 처음 켜져 있는 행
    let pOnIdx = -1;
    for (let i = Math.max(1, from); i <= lastIdx(d); i++) if (isPressCtrl(rows[i]) && !isPressCtrl(rows[i - 1])) pOnIdx = i;
    if (pOnIdx > (rfOnIdxOf(d0) >= 0 ? rfOnIdxOf(d0) : lastIdx(d))) pOnIdx = -1;
    if (pOnIdx < 0) pOnIdx = findFrom(from, lastIdx(d), isPressCtrl);
    const rfOnIdx = rfOnIdxOf(d0);
    const ref = rows[d0];
    const ev: SeqEvent[] = [
      { label: 'Gas Flow On', t: gasOnIdx >= 0 ? tSec(rows[gasOnIdx], ref) : null },
      { label: '압력 제어 On', t: pOnIdx >= 0 ? tSec(rows[pOnIdx], ref) : null },
      { label: 'RF Power On', t: rfOnIdx >= 0 ? tSec(rows[rfOnIdx], ref) : null },
    ];
    const items: CheckItem[] = [];
    const [g, p, rf] = ev.map(e => e.t);
    if (g === null || p === null || rf === null) {
      items.push({ kind: 'sequence', verdict: 'warn', text: `시작 동작을 모두 찾지 못했습니다 (${ev.filter(e => e.t === null).map(e => e.label).join(', ')})` });
    } else if (!earlier(pOnIdx, p, gasOnIdx, g) && !earlier(rfOnIdx, rf, pOnIdx, p)) {
      items.push({ kind: 'sequence', verdict: 'ok', text: `Gas On → 압력 제어 On → RF On 순서 정상` });
    } else {
      const bad = earlier(pOnIdx, p, gasOnIdx, g) ? `Gas On(${fmtT(g)})이 압력 제어 On(${fmtT(p)})보다 늦습니다` : `압력 제어 On(${fmtT(p)})이 RF On(${fmtT(rf)})보다 늦습니다`;
      items.push({ kind: 'sequence', verdict: 'fail', text: bad });
    }
    items.forEach(
      it =>
        (it.evidence = makeEv(
          d0,
          [
            { idx: gasOnIdx, tag: 'Gas On' },
            { idx: pOnIdx, tag: '압력 제어 On' },
            { idx: rfOnIdx, tag: 'RF On' },
          ],
          [...gasCols(gases), 'pSet', 'tvMode', 'rfOn', 'rfSet', 'rfAct'],
        )),
    );
    const st = setOf(d);
    boundaries.push({
      title: `공정 시작 → Step ${d} ${st?.name ?? ''}`,
      setting: '시작 순서',
      expected: ['Gas Flow On', '압력 제어 On', 'RF Power On'],
      events: ev,
      items,
      verdict: worst(...items.map(i => i.verdict)),
      order: {
        sequence: mkOrder(d0, [
          { label: 'Gas Flow On', idx: gasOnIdx },
          { label: '압력 제어 On', idx: pOnIdx },
          { label: 'RF Power On', idx: rfOnIdx },
        ]),
      },
    });
  }

  // ---------------- 2) Depo → 다음 Step (연속 Depo · 공정 끝) ----------------
  depoSteps.forEach((d, k) => {
    const nextStep = steps.find(s => s > d);
    if (nextStep === undefined) return;
    const bIdx = firstIdx(nextStep);
    const ref = rows[bIdx];
    const isDepoNext = depoSteps[k + 1] === nextStep;
    const sDepo = setOf(d);
    const sNext = setOf(nextStep);
    const sg = sDepo?.sg ?? null;
    const a = endActions(d, bIdx);
    const items: CheckItem[] = [];
    const events: SeqEvent[] = [];
    if (a.rsdT !== null) events.push({ label: `RF RSD Down (${a.rsdLevel?.toLocaleString()} W)`, t: a.rsdT });
    if (a.sihT !== null) events.push({ label: 'SiH4 Off', t: a.sihT });

    if (isDepoNext) {
      // ----- 연속 Depo 경계 (BB) -----
      const bb = sNext?.bb ?? null;
      const [w0, w1] = span(bIdx, 0.5, 0.6);
      const rfContinuous = rows.slice(w0, w1 + 1).every(rfIsOn);
      const pressHeld = rows.slice(w0, w1 + 1).every(r => num(r.tvPressureSet) > 0);
      sgItems(d, sg, a, items, bIdx);
      const win = windowRows(w0, w1, bIdx);
      const bTag = { idx: bIdx, tag: 'Step 경계' };
      if (bb === true) {
        const rfEv = makeEv(bIdx, [bTag, { idx: a.rfOffIdx, tag: 'RF Off' }], ['bb', 'rfOn', 'rfSet', 'rfAct'], win);
        const pEv = makeEv(bIdx, [bTag], ['bb', 'pSet', 'pAct', 'tvMode'], win);
        items.push(
          rfContinuous
            ? { kind: 'bb', verdict: 'ok', text: 'BB Mode: RF가 꺼지지 않고 다음 Step으로 이어짐', evidence: rfEv, check: 'bbRf', short: `${w1 - w0 + 1}행 모두 On` }
            : { kind: 'bb', verdict: 'fail', text: `BB Mode 켜짐인데 경계에서 RF가 꺼졌습니다${a.rfOffT !== null ? ` (${fmtT(a.rfOffT)})` : ''}`, evidence: rfEv, check: 'bbRf', short: `RF 꺼짐${a.rfOffT !== null ? ` ${fmtTs(a.rfOffT)}` : ''}` },
        );
        items.push(
          pressHeld
            ? { kind: 'bb', verdict: 'ok', text: 'BB Mode: 압력 제어 유지', evidence: pEv, check: 'bbPress', short: `${num(rows[bIdx].tvPressureSet).toLocaleString()} mTorr 유지` }
            : { kind: 'bb', verdict: 'fail', text: 'BB Mode 켜짐인데 경계에서 압력 제어가 풀렸습니다', evidence: pEv, check: 'bbPress', short: '압력 제어 풀림' },
        );
        // 다음 Step 시작 '동시 Set': RF Set · 압력 Set · 바뀌는 Gas Set의 첫 변경 시점
        const prev = rows[bIdx - 1];
        const changeT: number[] = [];
        const [, c1] = span(bIdx, 0, 1.5);
        const chKeys: { idx: number; tag: string }[] = [{ idx: bIdx - 1, tag: '이전 Step 마지막' }];
        const chCols: string[] = ['rfSet', 'pSet'];
        const firstChange = (get: (r: RawLogRow) => number, tag: string, col: string) => {
          const i = findFrom(bIdx, c1, r => Math.abs(num(get(r)) - num(get(prev))) > Math.max(1, Math.abs(num(get(prev))) * 0.01));
          if (i >= 0) {
            chKeys.push({ idx: i, tag });
            if (!chCols.includes(col)) chCols.push(col);
          }
          return i >= 0 ? tSec(rows[i], ref) : null;
        };
        const tRf = firstChange(r => r.rfForwardSetValue, 'RF Set', 'rfSet');
        const tP = firstChange(r => r.tvPressureSet, '압력 Set', 'pSet');
        [tRf, tP, ...GASES.map(g => firstChange(g.set, `${g.name} Set`, `gas:${g.id}`))].forEach(t => t !== null && changeT.push(t));
        if (tRf !== null) events.push({ label: 'RF Set 변경', t: tRf });
        if (tP !== null) events.push({ label: '압력 Set 변경', t: tP });
        if (changeT.length >= 2) {
          const sp = Math.max(...changeT) - Math.min(...changeT);
          const v: Verdict = sp <= SET_SPAN_OK ? 'ok' : sp <= SET_SPAN_WARN ? 'warn' : 'fail';
          events.push({ label: 'Gas Set 변경(마지막)', t: Math.max(...changeT) });
          items.push({
            kind: 'bb',
            verdict: v,
            text: v === 'ok' ? `다음 Step 시작에서 Gas·압력·Power가 동시에 Set (${sp.toFixed(1)}초 안)` : `다음 Step의 Set 변경이 ${sp.toFixed(1)}초에 걸쳐 나뉘어 있습니다`,
            evidence: makeEv(bIdx, chKeys, chCols),
            check: 'bbSet',
            short: v === 'ok' ? `${sp.toFixed(1)} s 안` : `${sp.toFixed(1)} s에 나뉨`,
          });
        }
      } else if (bb === false) {
        if (a.rfOffT !== null) events.push({ label: 'RF Off', t: a.rfOffT });
        const offEv = makeEv(bIdx, [{ idx: a.rfOffIdx, tag: 'RF Off' }, bTag], ['bb', 'rfOn', 'rfSet', 'rfAct']);
        const pEv = makeEv(bIdx, [bTag], ['pSet', 'pAct', 'tvMode'], win);
        items.push(
          !rfContinuous && a.rfOffT !== null && a.rfOffT <= SAME_ROW_SEC
            ? { kind: 'sequence', verdict: 'ok', text: `BB Mode 꺼짐: 경계 전에 RF Off (${fmtT(a.rfOffT)})`, evidence: offEv }
            : { kind: 'sequence', verdict: 'fail', text: 'BB Mode 꺼짐인데 RF가 경계를 넘어 켜져 있습니다', evidence: offEv },
        );
        items.push(
          pressHeld
            ? { kind: 'sequence', verdict: 'ok', text: '압력 제어가 다음 Step까지 유지', evidence: pEv }
            : { kind: 'sequence', verdict: 'warn', text: '경계에서 압력 제어가 풀렸습니다 (유지 기대)', evidence: pEv },
        );
        // Gas: 다음 Step에서도 쓰면 유지, 안 쓰면 Off
        const nextUsed = new Set(usedIn(nextStep).map(g => g.id));
        const [, e1] = span(bIdx, 0, 1);
        const wrong: string[] = [];
        const gKeys: { idx: number; tag: string }[] = [bTag];
        const gUsed = usedIn(d).filter(g => g.id !== 'SiH4' || sg === false);
        gUsed.forEach(g => {
            const offIdx = findFrom(lastIdx(d) - 1, e1, (r, i) => num(g.set(r)) <= 0 && num(g.set(rows[i - 1])) > 0);
            if (offIdx >= 0) gKeys.push({ idx: offIdx, tag: `${g.name} Off` });
            if (nextUsed.has(g.id) && offIdx >= 0) wrong.push(`${g.name}(다음 Step에서도 쓰는데 꺼짐)`);
            if (!nextUsed.has(g.id) && offIdx < 0) wrong.push(`${g.name}(다음 Step에서 안 쓰는데 계속 흐름)`);
          });
        const gEv = makeEv(bIdx, gKeys, gasCols([...gUsed, ...usedIn(nextStep)]), [bIdx + 1]);
        items.push(
          wrong.length === 0
            ? { kind: 'sequence', verdict: 'ok', text: '같은 Gas는 유지 · 안 쓰는 Gas는 Off', evidence: gEv }
            : { kind: 'sequence', verdict: 'warn', text: `Gas 처리 확인: ${wrong.join(', ')}`, evidence: gEv },
        );
      } else {
        items.push({ kind: 'bb', verdict: 'warn', text: 'Log에 BB Mode 설정 열이 없어 판정할 수 없습니다', check: 'bbNone', short: 'Log에 BB 열 없음' });
      }
      boundaries.push({
        title: `Step ${d} ${sDepo?.name ?? ''} → Step ${nextStep} ${sNext?.name ?? ''}`,
        setting: settingText(bb, sg),
        expected:
          bb === true
            ? sg
              ? ['SiH4 Off + RF RSD Down (다른 Gas·압력 유지)', 'RF 꺼지지 않고 다음 Step으로', 'Gas·압력·Power 동시 Set']
              : ['Gas·압력·Power 유지', 'RF 꺼지지 않고 다음 Step으로', 'Gas·압력·Power 동시 Set']
            : sg
              ? ['SiH4 Off + RF RSD Down', 'RF Off', '압력 유지', '같은 Gas 유지 · 다른 Gas Off']
              : ['RF Off', '압력 유지', '같은 Gas 유지 · 다른 Gas Off'],
        events: events.sort((x, y) => (x.t ?? 0) - (y.t ?? 0)),
        items,
        verdict: worst(...items.map(i => i.verdict)),
        order: {
          sg: sgOrder(sg, a, items, bIdx, bb === true),
          sequence: bb === false ? mkOrder(bIdx, [{ label: 'RF Off', idx: a.rfOffIdx }, { label: 'Step 경계', idx: bIdx }]) : undefined,
        },
      });
    } else {
      // ----- 공정 끝: RF Off → 압력 제어 Off → Gas Off -----
      sgItems(d, sg, a, items, bIdx);
      const [, e1] = span(bIdx, 0, 3);
      const d1 = lastIdx(d);
      const pOffIdx = findFrom(d1 - 30, e1, (r, i) => i > 0 && isPressCtrl(rows[i - 1]) && !isPressCtrl(r));
      const gasesD = usedIn(d).filter(g => g.id !== 'SiH4' || sg !== true);
      const gasOffIdx = findFrom(d1 - 30, e1, (r, i) => i > 0 && gasesD.some(g => num(g.set(rows[i - 1])) > 0 && num(g.set(r)) <= 0));
      const pOffT = pOffIdx >= 0 ? tSec(rows[pOffIdx], ref) : null;
      const gasOffT = gasOffIdx >= 0 ? tSec(rows[gasOffIdx], ref) : null;
      const nEnd = items.length;
      if (a.rfOffT !== null) events.push({ label: 'RF Off', t: a.rfOffT });
      if (pOffT !== null) events.push({ label: '압력 제어 Off', t: pOffT });
      if (gasOffT !== null) events.push({ label: 'Gas Off', t: gasOffT });
      if (a.rfOffT === null || pOffT === null || gasOffT === null) {
        items.push({ kind: 'sequence', verdict: 'warn', text: `끝 동작을 모두 찾지 못했습니다 (${[a.rfOffT === null && 'RF Off', pOffT === null && '압력 제어 Off', gasOffT === null && 'Gas Off'].filter(Boolean).join(', ')})` });
      } else if (earlier(pOffIdx, pOffT, a.rfOffIdx, a.rfOffT)) {
        items.push({ kind: 'sequence', verdict: 'fail', text: `압력 제어 Off(${fmtT(pOffT)})가 RF Off(${fmtT(a.rfOffT)})보다 먼저입니다` });
      } else if (earlier(gasOffIdx, gasOffT, pOffIdx, pOffT)) {
        items.push({ kind: 'sequence', verdict: 'fail', text: `Gas Off(${fmtT(gasOffT)})가 압력 제어 Off(${fmtT(pOffT)})보다 먼저입니다` });
      } else {
        items.push({
          kind: 'sequence',
          verdict: 'ok',
          text: `RF Off → 압력 제어 Off → Gas Off 순서 정상${Math.abs(gasOffT - pOffT) <= SAME_ROW_SEC ? ' (압력·Gas Off 같은 시점)' : ''}`,
        });
      }
      const endEv = makeEv(
        bIdx,
        [
          { idx: a.rfOffIdx, tag: 'RF Off' },
          { idx: pOffIdx, tag: '압력 제어 Off' },
          { idx: gasOffIdx, tag: 'Gas Off' },
        ],
        ['rfOn', 'rfAct', 'pSet', 'tvMode', ...gasCols(gasesD)],
      );
      items.slice(nEnd).forEach(it => (it.evidence = endEv));
      boundaries.push({
        title: `공정 끝: Step ${d} ${sDepo?.name ?? ''} → Step ${nextStep} ${sNext?.name ?? ''}`,
        setting: settingText(null, sg).replace('BB ? · ', ''),
        expected: sg ? ['SiH4 Off + RF RSD Down', 'RF Off', '압력 제어 Off', 'Gas Off'] : ['RF Off', '압력 제어 Off', 'Gas Off'],
        events: events.sort((x, y) => (x.t ?? 0) - (y.t ?? 0)),
        items,
        verdict: worst(...items.map(i => i.verdict)),
        order: {
          sg: sgOrder(sg, a, items, bIdx),
          sequence: mkOrder(bIdx, [
            { label: 'RF Off', idx: a.rfOffIdx },
            { label: '압력 제어 Off', idx: pOffIdx },
            { label: 'Gas Off', idx: gasOffIdx },
          ]),
        },
      });
    }
  });

  // ---------------- 3) Depo 뒤 BB Step (PL 등): RF가 이어지는지 ----------------
  const lastDepo = depoSteps[depoSteps.length - 1] ?? Infinity;
  steps
    .filter(s => s > lastDepo + 1 && setOf(s)?.bb === true)
    .forEach(s => {
      const prevStep = steps[steps.indexOf(s) - 1];
      const bIdx = firstIdx(s);
      const [w0, w1] = span(bIdx, 0.5, 0.6);
      const prevOn = rowsOf(prevStep).some(rfIsOn);
      if (!prevOn) return;
      const ok = rows.slice(w0, w1 + 1).every(rfIsOn);
      const ev = makeEv(bIdx, [{ idx: bIdx, tag: 'Step 경계' }], ['bb', 'rfOn', 'rfSet', 'rfAct'], windowRows(w0, w1, bIdx));
      const item: CheckItem = ok
        ? { kind: 'bb', verdict: 'ok', text: 'BB Mode: RF가 꺼지지 않고 이어짐', evidence: ev, check: 'bbRf', short: `${w1 - w0 + 1}행 모두 On` }
        : { kind: 'bb', verdict: 'fail', text: 'BB Mode 켜짐인데 경계에서 RF가 꺼졌습니다', evidence: ev, check: 'bbRf', short: 'RF 꺼짐' };
      boundaries.push({
        title: `Step ${prevStep} ${setOf(prevStep)?.name ?? ''} → Step ${s} ${setOf(s)?.name ?? ''}`,
        setting: 'BB 켜짐',
        expected: ['RF 꺼지지 않고 다음 Step으로'],
        events: [],
        items: [item],
        verdict: item.verdict,
      });
    });

  const all = boundaries.flatMap(b => b.items);
  const sumOf = (k: CheckKind) => worst(...all.filter(i => i.kind === k).map(i => i.verdict));
  return {
    fileId: file.id,
    settings,
    hasBbCol,
    hasSgCol,
    boundaries,
    summary: { sequence: sumOf('sequence'), bb: sumOf('bb'), sg: sumOf('sg'), rsd: sumOf('rsd') },
  };
}
