/**
 * 표 머리 색 규칙 (공정 종합분석 · 원본 Log Data 공통, 방안 B · 계열 5색 고정)
 * - 맨 위 파트 이름 줄(TH1)에만 계열 색 + 위쪽 3px 색 줄
 * - 세부 항목 줄(TH2)·단위 줄은 회색 한 가지
 * - 빨강·분홍은 머리에 쓰지 않음 (판정 전용)
 * - 머리 글자색은 진한 남색 한 가지
 */
const TH1_BASE = 'py-1 px-1 border border-slate-400 text-[#1E293B] font-bold text-[11px] font-sans align-middle';
const TH2_BASE = 'py-0.5 px-0.5 border border-slate-400 bg-[#E6EAF0] text-[#1E293B] font-bold text-[11px] font-sans align-middle';

// 공통 (No, RCP Name, Step, Time, 기본 정보) - 회색
export const TINT_FIXED_TH1 = `${TH1_BASE} bg-[#D3DAE3]`;
export const TINT_FIXED_TH2 = TH2_BASE;

// RF·전기 - 파랑
export const TINT_RF_TH1 = `${TH1_BASE} bg-[#CFDFF3] shadow-[inset_0_3px_0_#3B82F6]`;
export const TINT_RF_TH2 = TH2_BASE;

// 압력·기구 (Pres.·T/V·Spacing·Lift) - 청록
export const TINT_PRES_TH1 = `${TH1_BASE} bg-[#C6E6DE] shadow-[inset_0_3px_0_#0D9488]`;
export const TINT_PRES_TH2 = TH2_BASE;
export const TINT_LIFT_TH1 = TINT_PRES_TH1;
export const TINT_LIFT_TH2 = TH2_BASE;

// Matcher - 남보라
export const TINT_MATCHER_TH1 = `${TH1_BASE} bg-[#DAD7F3] shadow-[inset_0_3px_0_#6366F1]`;
export const TINT_MATCHER_TH2 = TH2_BASE;

// Gas - 호박색
export const TINT_GAS_TH1 = `${TH1_BASE} bg-[#F3DFB4] shadow-[inset_0_3px_0_#D97706]`;
export const TINT_GAS_TH2 = TH2_BASE;

// 온도 (Heater) - 회갈색
export const TINT_HEAT_TH1 = `${TH1_BASE} bg-[#E0D6CB] shadow-[inset_0_3px_0_#8C7560]`;
export const TINT_HEAT_TH2 = TH2_BASE;

// RPSC (NF3 Cleaning 전용: RPSC Power · RPSC 전용 MFC) - 하늘색
export const TINT_RPSC_TH1 = `${TH1_BASE} bg-[#CDE8F6] shadow-[inset_0_3px_0_#0284C7]`;
export const TINT_RPSC_TH2 = TH2_BASE;

// 단위 줄
export const TINT_UNIT_TH = 'py-[1px] px-0.5 border border-slate-400 bg-[#F1F4F8] text-[#475569] font-semibold text-[10px] font-sans align-middle';
