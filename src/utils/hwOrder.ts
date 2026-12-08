/**
 * H/W Control 동작 순서 판정 (Depo · PL 공통)
 *
 * 켤 때(Start, 같은 Stable Step 안):  Gas → T/V → RF Power
 *   - T/V(Pressure 제어 시작)가 Gas보다 먼저 켜지면 위반 → T/V에 표시
 *   - RF Power는 다음 Step(Depo./PL)에서 켜지므로 Stable Step의 Gas·T/V보다 항상 뒤 → 별도 판정 없음
 *
 * 끌 때(End, 0 = RF Off):  SiH4 Off → RF Power Off → T/V Off → Gas Off
 *   - SiH4가 RF Power보다 늦게 꺼짐 → SiH4에 표시
 *   - T/V가 RF Power보다 먼저 꺼짐 → T/V에 표시
 *   - 다른 Gas가 T/V보다(T/V 값이 없으면 RF Power보다) 먼저 꺼짐 → 그 Gas에 표시
 *
 * - 같은 시각(0.1초 단위 동일)은 순서 지킴으로 봄
 * - BB / 연속 Depo의 '유지'·'전환' 칸은 판정 제외 (기존 주의·경보와 동일)
 */
import { AnalysisFileResult } from '../types/pecvd';
import { hwStatusOf } from './hwStatus';

export type HwSide = 'start' | 'end';
/** key = `${side}:${field}` → 위반 사유 */
export type HwOrderMap = Record<string, string>;

const EPS = 0.05;

type Row = Record<string, unknown> & { cellStatus?: Partial<Record<string, 'keep' | 'trans'>> };

const get = (row: Row, field: string): number | null => {
  if (hwStatusOf(row as never, field)) return null; // 유지·전환 칸 제외
  const v = row?.[field];
  return typeof v === 'number' && isFinite(v) ? v : null;
};

const f1 = (v: number) => (v > 0 ? '+' : '') + v.toFixed(1);

export const hwOrderViolations = (r: AnalysisFileResult): HwOrderMap => {
  const out: HwOrderMap = {};
  const s = r.hwStart as unknown as Row;
  const e = r.hwEndRF as unknown as Row;
  if (!s || !e) return out;

  // ── Start: Gas → T/V (같은 Stable Step)
  const startCheck = (gases: [string, string][], tvField: string, where: string) => {
    const tv = get(s, tvField);
    if (tv === null) return;
    const later = gases
      .map(([f, n]) => ({ n, v: get(s, f) }))
      .filter(g => g.v !== null && (g.v as number) > tv + EPS);
    if (later.length > 0) {
      out[`start:${tvField}`] =
        `순서 위반 (${where}): T/V가 Gas보다 먼저 켜짐 — T/V ${f1(tv)}초, ` +
        later.map(g => `${g.n} ${f1(g.v as number)}초`).join(', ') +
        ' (정상: Gas → T/V → RF Power)';
    }
  };
  startCheck(
    [
      ['depoStable_pyroAr', 'Ar'],
      ['depoStable_pyroN2O', 'N2O'],
      ['depoStable_pyroNH3', 'NH3'],
      ['depoStable_pyroPN2', 'PN2'],
      ['depoStable_pyroH2', 'H2'],
      ['depoStable_pyroSiH4', 'SiH4'],
    ],
    'depoStable_tvCtrlMode',
    'Depo. Stable'
  );
  startCheck(
    [
      ['plStable_pyroAr', 'Ar'],
      ['plStable_pyroH2', 'H2'],
    ],
    'plStable_tvCtrlMode',
    'PL Stable'
  );

  // ── End: SiH4 → RF Power → T/V → Gas
  const endCheck = (pfx: 'depo' | 'pl', gases: [string, string][], sih4Field: string | null, where: string) => {
    const pw = get(e, `${pfx}_rfForwardAct`);
    const tv = get(e, `${pfx}_tvCtrlMode`);
    const NORMAL = ' (정상: SiH4 → RF Power → T/V → Gas)';
    if (sih4Field) {
      const si = get(e, sih4Field);
      if (si !== null && pw !== null && si > pw + EPS) {
        out[`end:${sih4Field}`] = `순서 위반 (${where}): SiH4가 RF Power보다 늦게 꺼짐 — SiH4 ${f1(si)}초, RF Power ${f1(pw)}초${NORMAL}`;
      }
    }
    if (tv !== null && pw !== null && tv < pw - EPS) {
      out[`end:${pfx}_tvCtrlMode`] = `순서 위반 (${where}): T/V가 RF Power보다 먼저 꺼짐 — T/V ${f1(tv)}초, RF Power ${f1(pw)}초${NORMAL}`;
    }
    const ref = tv ?? pw;
    const refName = tv !== null ? 'T/V' : 'RF Power';
    if (ref === null) return;
    gases.forEach(([f, n]) => {
      const g = get(e, f);
      if (g !== null && g < ref - EPS) {
        out[`end:${f}`] = `순서 위반 (${where}): ${n}이(가) ${refName}보다 먼저 꺼짐 — ${n} ${f1(g)}초, ${refName} ${f1(ref)}초${NORMAL}`;
      }
    });
  };
  endCheck(
    'depo',
    [
      ['depo_pyroAr', 'Ar'],
      ['depo_pyroN2O', 'N2O'],
      ['depo_pyroNH3', 'NH3'],
      ['depo_pyroPN2', 'PN2'],
      ['depo_pyroH2', 'H2'],
    ],
    'depo_pyroSiH4',
    'Depo. End'
  );
  endCheck(
    'pl',
    [
      ['pl_pyroAr', 'Ar'],
      ['pl_pyroH2', 'H2'],
    ],
    null,
    'PL End'
  );
  return out;
};
