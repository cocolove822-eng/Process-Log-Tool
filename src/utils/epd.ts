import { ParsedLogFile } from '../types/pecvd';
import { detectCleaningSteps, rawKey } from './cleaning';

/**
 * NF3 Cleaning End Point Detection (A4 EPD 분석 엑셀 '방법1(미분)'과 같은 계산)
 *  - 대상: NF3가 가장 오래 흐르는 CLN Step (보통 CLN1)
 *  - t   = CLN Step 첫 행부터의 시간(초)
 *  - Smooth: E = t + S 에서 [E − S, E] 구간 T/V Pressure 평균 (엑셀 AVERAGEIFS)
 *  - 미분  : G = E + R 에서 (Smooth(G) − Smooth(G − R)) ÷ R, 소수 ROUND자리 반올림 (엑셀 VLOOKUP 근사)
 *  - EPD Time = G > Base EPD Time 이면서 미분이 음수(−)에서 0 이상(+)으로 바뀌는 시점의 G (음수였던 마지막 행)
 *      엑셀: INDEX(J, MATCH(1, (K<0)*(K다음행>=0)*(J>Base), 0))
 *  - Over Clean = CLN Step 시간 − EPD Time
 *  - Over Etch(%) 목표 종료 = EPD Time × (1 + Over Etch ÷ 100)
 */
export interface EpdParams {
  base: number;
  smooth: number;
  range: number;
  round: number;
  /** Over Etch (%) — 0이면 안 씀 */
  overEtch: number;
}
export const EPD_DEFAULT: EpdParams = { base: 100, smooth: 10, range: 30, round: 3, overEtch: 0 };
/** 예전에 저장된 조건(overEtch 없음)도 기본값으로 채움 */
export const epdParamsOf = (p: Partial<EpdParams> | null | undefined): EpdParams => ({ ...EPD_DEFAULT, ...(p ?? {}) });

export interface EpdResult {
  step: number;
  stepName: string;
  /** CLN Step 첫 행의 경과 시간(초) — 그래프 x = stepStart + (Step 기준 시간) */
  stepStart: number;
  /** CLN Step 길이(초) */
  stepDur: number;
  /** [Step 기준 시간 E, Smooth 값] */
  smooth: [number, number][];
  /** [Step 기준 시간 G, 미분 값] */
  diff: [number, number][];
  /** EPD Time (Step 기준 초) · 못 찾으면 null */
  epd: number | null;
  overClean: number | null;
  overCleanPct: number | null;
  /** 장비가 Log에 남긴 Pressure EPD 미분이 Base 뒤 처음 0이 된 시각 (Step 기준, 없으면 null) */
  equipEpd: number | null;
  /** CLN Step 동안 Pressure가 거의 변하지 않음 (1 mTorr 미만) → EPD 판단 불가 */
  noSignal: boolean;
  /** Over Etch 목표 종료 시간 (Step 기준 초, Over Etch 0이면 null) */
  oeTarget: number | null;
  /** 실제 CLN 시간 − 목표 (+면 목표보다 더 진행, −면 목표 전에 끝남) */
  oeMargin: number | null;
  /** Base 직후 바로 0 → Base 전에 이미 평탄 (Base 조정 검토) */
  atBase: boolean;
  params: EpdParams;
}

const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

/** NF3가 가장 오래 흐르는 CLN Step */
export function mainClnStep(file: ParsedLogFile): number | null {
  const steps = detectCleaningSteps(file);
  if (!steps.length) return null;
  let best = steps[0];
  let bestN = -1;
  steps.forEach(s => {
    const n = file.rows.filter(r => r.step === s && (r.oxyNF3Set ?? 0) > 0).length;
    if (n > bestN) {
      bestN = n;
      best = s;
    }
  });
  return best;
}

export function computeEpd(file: ParsedLogFile, p: EpdParams = EPD_DEFAULT): EpdResult | null {
  const step = mainClnStep(file);
  if (step === null) return null;
  const rows = file.rows.filter(r => r.step === step);
  if (rows.length < 10) return null;
  const S = Math.max(0, p.smooth);
  const R = Math.max(0.1, p.range);
  const k10 = Math.pow(10, Math.max(0, Math.min(6, Math.round(p.round))));
  const t0 = rows[0].elapsedSec;
  const T = rows.map(r => Math.round((r.elapsedSec - t0) * 1000) / 1000);
  const P = rows.map(r => r.tvPressure ?? 0);
  const n = rows.length;

  // Smooth: 행 i → [t_i, t_i + S] 평균, 위치 E_i = t_i + S
  const sm: number[] = new Array(n);
  let j = 0;
  let sum = 0;
  let cnt = 0;
  // 창 [i, j) : t_j ≤ t_i + S
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      sum -= P[i - 1];
      cnt--;
    }
    if (j < i) {
      j = i;
      sum = 0;
      cnt = 0;
    }
    while (j < n && T[j] <= T[i] + S + 1e-9) {
      sum += P[j];
      cnt++;
      j++;
    }
    sm[i] = cnt > 0 ? sum / cnt : P[i];
  }
  const E = T.map(t => t + S);

  // 미분: 행 i → (sm[k] − sm[i]) ÷ R, k = E_k ≤ E_i + R 인 마지막 행, 위치 G_i = E_i + R
  const diff: [number, number][] = [];
  const stepDur = T[n - 1];
  let k = 0;
  let epd: number | null = null;
  for (let i = 0; i < n; i++) {
    const G = E[i] + R;
    if (k < i) k = i;
    while (k + 1 < n && E[k + 1] <= G + 1e-9) k++;
    const d = Math.round(((sm[k] - sm[i]) / R) * k10) / k10;
    const g = Math.round(G * 1000) / 1000;
    // CLN Step 끝을 넘는 계산 창은 데이터가 잘려 기울기가 0으로 보이므로 제외
    if (g > stepDur + 1e-9) break;
    diff.push([g, d]);
  }
  // 음수 → 0 이상으로 바뀌는 첫 시점 (Base 이후)
  for (let i = 0; i + 1 < diff.length; i++) {
    if (diff[i][0] > p.base && diff[i][1] < 0 && diff[i + 1][1] >= 0) {
      epd = diff[i][0];
      break;
    }
  }
  const noSignal = Math.max(...P) - Math.min(...P) < 1;
  if (noSignal) epd = null;

  // 장비 기록 EPD (Pressure EPD Differential · End Time)
  let equipEpd: number | null = null;
  const kD = rawKey(file, 'Pressure EPD Differential');
  const kEnd = rawKey(file, 'Pressure EPD Differential End Time');
  if (kD && kEnd) {
    for (const r of rows) {
      const end = num(r.allValues?.[kEnd]);
      const d = num(r.allValues?.[kD]);
      if (end !== null && end > p.base && d !== null && d === 0) {
        equipEpd = end;
        break;
      }
    }
  }

  const oe = Math.max(0, p.overEtch ?? 0);
  const oeTarget = epd !== null && oe > 0 ? Math.round(epd * (1 + oe / 100) * 10) / 10 : null;
  const overClean = epd !== null ? Math.round((stepDur - epd) * 10) / 10 : null;
  return {
    step,
    stepName: rows[0].stepName,
    stepStart: t0,
    stepDur,
    smooth: E.map((e, i) => [Math.round(e * 1000) / 1000, sm[i]] as [number, number]).filter(([e]) => e <= stepDur + 1e-9),
    diff,
    epd,
    overClean,
    overCleanPct: overClean !== null && stepDur > 0 ? Math.round((overClean / stepDur) * 1000) / 10 : null,
    equipEpd,
    noSignal,
    oeTarget,
    oeMargin: oeTarget !== null ? Math.round((stepDur - oeTarget) * 10) / 10 : null,
    atBase: epd !== null && epd - p.base < 1,
    params: { ...p, overEtch: oe },
  };
}
