import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CopyImageButton } from './CopyImageButton';
import { ExcelSaveButton } from './ExcelSaveButton';
import { axisFormat, niceAxis, XChartSpec } from '../utils/excelChart';
import { Check, ChevronDown, ChevronRight, Copy, RefreshCw, Ruler, X } from 'lucide-react';
import { changedSince, useStoredState } from '../utils/trendStore';
import { copyTableToClipboard } from '../utils/exportUtils';

/**
 * 통합 그래프: Run 1개의 여러 Parameter를 한 그래프에 (좌·우 2축)
 * - 값이 작은 항목은 왼쪽 축, 큰 항목은 오른쪽 축 (그래프 분석 매니저에서 항목별로 바꿀 수 있음)
 * - 커서 위치의 모든 값, Step 타임라인 띠, 휠 확대 · 드래그 이동, Shift+드래그 구간 통계
 */

export interface MultiSeries {
  id: string;
  name: string;
  unit: string;
  color: string;
  side: 'L' | 'R';
  /** [시간(초), 값] — 시간 순 */
  points: [number, number][];
}

export interface MultiStep {
  step: number;
  stepName: string;
  start: number;
  end: number;
}

/** NF3 Cleaning EPD 표시 (x는 그래프 시간축 값) */
export interface EpdOverlay {
  stepName: string;
  smooth: [number, number][];
  diff: [number, number][];
  /** 앞 구간 참고선 (점선) */
  lead?: [number, number][];
  /** EPD · EPD + Over Etch (그래프 x) */
  epdX: number | null;
  oeX: number | null;
  startX: number;
  endX: number;
  baseX: number;
  /** Step 기준 초 */
  epd: number | null;
  oeTarget: number | null;
  noSignal?: boolean;
  params: { base: number; smooth: number; range: number; round: number; overEtch: number };
}

interface Props {
  epd?: EpdOverlay | null;
  runLabel: string;
  series: MultiSeries[];
  /** 자동 배치에서 정한 좌·우 축 범위 (없으면 데이터로 계산) */
  axes?: { L: { lo: number; hi: number; step: number } | null; R: { lo: number; hi: number; step: number } | null };
  steps: MultiStep[];
  showSteps: boolean;
  stepColors: { bg: string; border: string; text: string }[];
  timeLabel: string;
  /** 매니저 '구간 선택' 켬: 그냥 드래그 = 구간 선택 (꺼져 있으면 Shift+드래그) */
  selectMode?: boolean;
  /** 구간(밖에서 관리하면 매니저에도 표시) */
  range?: [number, number] | null;
  onRangeChange?: (r: [number, number] | null) => void;
}

const H = 360;
const PAD_L = 62;
const PAD_R = 64;
const PAD_T = 24; // 위쪽: 축 단위 제목 자리 (눈금 숫자와 겹치지 않게)
const PAD_B = 34;

const niceStep = (span: number, count: number) => {
  const raw = span / Math.max(1, count);
  const mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  return ([1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) ?? 10 * mag) || 1;
};
const fmtVal = (v: number) => {
  const a = Math.abs(v);
  const d = a >= 1000 ? 0 : a >= 100 ? 1 : a >= 10 ? 1 : 2;
  return v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
};
const fmtTick = (v: number, step: number) => {
  const d = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
  return v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
};
/** 정렬된 시간 배열에서 t에 가장 가까운 점 */
const nearestIdx = (pts: [number, number][], t: number) => {
  let lo = 0;
  let hi = pts.length - 1;
  if (hi < 0) return -1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (pts[m][0] <= t) lo = m;
    else hi = m;
  }
  return Math.abs(pts[lo][0] - t) <= Math.abs(pts[hi][0] - t) ? lo : hi;
};

/** 축 범위: 0을 포함하고 위쪽에 여유 */
const axisRange = (list: MultiSeries[]): { lo: number; hi: number; step: number } | null => {
  let lo = Infinity;
  let hi = -Infinity;
  list.forEach(s =>
    s.points.forEach(([, v]) => {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }),
  );
  if (!Number.isFinite(lo)) return null;
  lo = Math.min(0, lo);
  hi = Math.max(0, hi);
  if (hi - lo < 1e-9) hi = lo + 1;
  const step = niceStep((hi - lo) * 1.05, 5);
  return { lo: Math.floor(lo / step) * step, hi: Math.ceil((hi * 1.04) / step) * step, step };
};

const DH = 120; // EPD 기울기 패널 높이
const D_PAD_T = 12;
const D_PAD_B = 14;
const C_EPD = '#059669';
const C_OE = '#EA580C';
const PLOT_BG = '#EDF0F4';
const C_DIFF = '#7C3AED';
const C_SMOOTH = '#0F172A';

export const MultiParamChart: React.FC<Props> = ({ epd = null, runLabel, series, axes, steps, showSteps, stepColors, timeLabel, selectMode = false, range: rangeProp, onRangeChange }) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const diffRef = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(900);
  const [view, setView] = useState<[number, number] | null>(null);
  const [hoverT, setHoverT] = useState<number | null>(null);
  const [rangeLocal, setRangeLocal] = useState<[number, number] | null>(null);
  const range = rangeProp !== undefined ? rangeProp : rangeLocal;
  const setRange = onRangeChange ?? setRangeLocal;
  const [draft, setDraft] = useState<[number, number] | null>(null);
  const [copied, setCopied] = useState(false);
  // 접기/펼치기 (기본: 접힘, 탭을 다녀와도 유지)
  const [collapsed, setCollapsed] = useStoredState<boolean>('trend.multiCollapsed', false);
  const dragRef = useRef<{ mode: 'pan' | 'range'; x0: number; t0: number; view: [number, number] } | null>(null);

  // 전체 시간 범위
  const full = useMemo<[number, number]>(() => {
    let a = Infinity;
    let b = -Infinity;
    series.forEach(s => {
      if (s.points.length) {
        a = Math.min(a, s.points[0][0]);
        b = Math.max(b, s.points[s.points.length - 1][0]);
      }
    });
    return Number.isFinite(a) ? [Math.floor(a), Math.ceil(b)] : [0, 100];
  }, [series]);
  const [x0, x1] = view ?? full;
  // Run·항목이 바뀌면 확대·구간 해제
  const sig = series.map(s => s.id).join(',') + '|' + runLabel + '|' + full.join(',');
  //  - 그래프를 접었다 펴거나 탭을 다녀와서 다시 그릴 때는 그대로 (실제로 바뀌었을 때만)
  useEffect(() => {
    if (!changedSince('trend.multiSig', sig)) return;
    setView(null);
    setRange(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => setWidth(Math.max(320, Math.round(el.getBoundingClientRect().width)));
    update();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [collapsed]);

  const left = series.filter(s => s.side === 'L');
  const right = series.filter(s => s.side === 'R');
  const axL = useMemo(() => (left.length ? axes?.L ?? axisRange(left) : null), [series, axes]); // eslint-disable-line react-hooks/exhaustive-deps
  const axR = useMemo(() => (right.length ? axes?.R ?? axisRange(right) : null), [series, axes]); // eslint-disable-line react-hooks/exhaustive-deps
  const plotW = Math.max(50, width - PAD_L - PAD_R);
  const plotH = H - PAD_T - PAD_B;
  const xOf = (t: number) => PAD_L + ((t - x0) / Math.max(1e-9, x1 - x0)) * plotW;
  const tOf = (px: number) => x0 + ((px - PAD_L) / plotW) * (x1 - x0);
  const yOf = (v: number, ax: { lo: number; hi: number }) => PAD_T + plotH - ((v - ax.lo) / (ax.hi - ax.lo)) * plotH;

  // 그리기
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(width * dpr);
    cv.height = Math.round(H * dpr);
    const g = cv.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, H);
    g.font = '10px Inter, "Inter Embedded", sans-serif';

    // 그래프 안쪽 배경 (흰색보다 조금 어둡게 → 점선 · 눈금이 잘 보이게)
    g.fillStyle = PLOT_BG;
    g.fillRect(PAD_L, PAD_T, plotW, plotH);
    // 구간 배경
    const shade = draft ?? range;
    if (shade) {
      const a = Math.max(PAD_L, xOf(Math.min(shade[0], shade[1])));
      const b = Math.min(PAD_L + plotW, xOf(Math.max(shade[0], shade[1])));
      if (b > a) {
        // Run 간 비교(B) 그래프와 같은 노란 구간 + 양 끝 주황 선
        g.fillStyle = draft ? 'rgba(245, 158, 11, 0.16)' : 'rgba(245, 158, 11, 0.12)';
        g.fillRect(a, PAD_T, b - a, plotH);
        g.save();
        g.strokeStyle = '#D97706';
        g.lineWidth = 1.2;
        g.setLineDash([]);
        [a, b].forEach(x => {
          g.beginPath();
          g.moveTo(Math.round(x) + 0.5, PAD_T);
          g.lineTo(Math.round(x) + 0.5, PAD_T + plotH);
          g.stroke();
        });
        g.restore();
      }
    }
    // Step 경계 점선
    if (showSteps) {
      g.strokeStyle = '#8A97AB';
      g.setLineDash([3, 3]);
      steps.forEach(st => {
        const x = xOf(st.start);
        if (x > PAD_L + 1 && x < PAD_L + plotW - 1) {
          g.beginPath();
          g.moveTo(x, PAD_T);
          g.lineTo(x, PAD_T + plotH);
          g.stroke();
        }
      });
      g.setLineDash([]);
    }
    // 가로 눈금 (왼쪽 축 기준, 없으면 오른쪽)
    const main = axL ?? axR;
    if (main) {
      g.textBaseline = 'middle';
      for (let v = main.lo; v <= main.hi + main.step * 1e-6; v += main.step) {
        const y = yOf(v, main);
        g.strokeStyle = '#D0D8E2';
        g.beginPath();
        g.moveTo(PAD_L, y);
        g.lineTo(PAD_L + plotW, y);
        g.stroke();
      }
    }
    if (axL) {
      g.fillStyle = '#475569';
      g.textAlign = 'right';
      for (let v = axL.lo; v <= axL.hi + axL.step * 1e-6; v += axL.step) g.fillText(fmtTick(v, axL.step), PAD_L - 6, yOf(v, axL));
    }
    if (axR) {
      g.fillStyle = '#475569';
      g.textAlign = 'left';
      for (let v = axR.lo; v <= axR.hi + axR.step * 1e-6; v += axR.step) g.fillText(fmtTick(v, axR.step), PAD_L + plotW + 6, yOf(v, axR));
    }
    // 세로 눈금 (시간)
    const xs = niceStep(x1 - x0, Math.max(4, Math.floor(plotW / 90)));
    g.fillStyle = '#475569';
    g.textAlign = 'center';
    g.textBaseline = 'top';
    for (let t = Math.ceil(x0 / xs) * xs; t <= x1 + 1e-9; t += xs) {
      const x = xOf(t);
      g.strokeStyle = '#DCE2EA';
      g.beginPath();
      g.moveTo(x, PAD_T);
      g.lineTo(x, PAD_T + plotH);
      g.stroke();
      g.fillText(fmtTick(t, xs), x, PAD_T + plotH + 5);
    }
    g.fillText(timeLabel, PAD_L + plotW / 2, H - 13);
    g.strokeStyle = '#94A3B8';
    g.strokeRect(PAD_L + 0.5, PAD_T + 0.5, plotW - 1, plotH - 1);

    // 선
    g.save();
    g.beginPath();
    g.rect(PAD_L, PAD_T, plotW, plotH);
    g.clip();
    // EPD: Pressure Smooth (T/V Pressure와 같은 축, 검은 점선)
    if (epd) {
      const pres = series.find(s => s.id === 'tvPressure');
      const ax = pres ? (pres.side === 'L' ? axL : axR) : null;
      if (ax && epd.smooth.length) {
        g.strokeStyle = C_SMOOTH;
        g.lineWidth = 1.3;
        g.setLineDash([5, 3]);
        g.beginPath();
        epd.smooth.forEach(([t, v], i) => (i ? g.lineTo(xOf(t), yOf(v, ax)) : g.moveTo(xOf(t), yOf(v, ax))));
        g.stroke();
        g.setLineDash([]);
      }
    }
    series.forEach(s => {
      const ax = s.side === 'L' ? axL : axR;
      if (!ax || s.points.length === 0) return;
      g.strokeStyle = s.color;
      g.lineWidth = 1.6;
      g.beginPath();
      let started = false;
      // 화면 밖 점은 건너뛰되 경계 바로 바깥 점은 포함해 선이 끊기지 않게
      const i0 = Math.max(0, nearestIdx(s.points, x0) - 1);
      const i1 = Math.min(s.points.length - 1, nearestIdx(s.points, x1) + 1);
      for (let i = i0; i <= i1; i++) {
        const [t, v] = s.points[i];
        const x = xOf(t);
        const y = yOf(v, ax);
        if (!started) {
          g.moveTo(x, y);
          started = true;
        } else g.lineTo(x, y);
      }
      g.stroke();
    });
    // 커서
    if (hoverT !== null && hoverT >= x0 && hoverT <= x1) {
      const x = xOf(hoverT);
      g.strokeStyle = '#334155';
      g.lineWidth = 1;
      g.setLineDash([4, 3]);
      g.beginPath();
      g.moveTo(x, PAD_T);
      g.lineTo(x, PAD_T + plotH);
      g.stroke();
      g.setLineDash([]);
      series.forEach(s => {
        const ax = s.side === 'L' ? axL : axR;
        const i = nearestIdx(s.points, hoverT);
        if (!ax || i < 0) return;
        g.fillStyle = '#FFFFFF';
        g.strokeStyle = s.color;
        g.lineWidth = 2;
        g.beginPath();
        g.arc(xOf(s.points[i][0]), yOf(s.points[i][1], ax), 3.5, 0, Math.PI * 2);
        g.fill();
        g.stroke();
      });
    }
    g.restore();
    // EPD 세로선 · 이름표
    if (epd) {
      // align: 'c' 가운데 · 'r' 선 오른쪽 · 'l' 선 왼쪽
      const badge = (x: number, y: number, text: string, color: string, bg: string, align: 'c' | 'l' | 'r' = 'c') => {
        g.save();
        g.font = 'bold 10px Inter, "Inter Embedded", sans-serif';
        const lw = g.measureText(text).width;
        const want = align === 'r' ? x + 4 + lw / 2 + 4 : align === 'l' ? x - 4 - lw / 2 - 4 : x;
        const cx = Math.max(PAD_L + lw / 2 + 4, Math.min(PAD_L + plotW - lw / 2 - 4, want));
        g.fillStyle = bg;
        g.fillRect(Math.round(cx - lw / 2 - 4), y, Math.round(lw + 8), 14);
        g.strokeStyle = color;
        g.lineWidth = 1;
        g.strokeRect(Math.round(cx - lw / 2 - 4) + 0.5, y + 0.5, Math.round(lw + 8), 14);
        g.fillStyle = color;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(text, Math.round(cx), y + 7.5);
        g.restore();
      };
      const vline = (t: number, color: string, dash: number[], w: number) => {
        const x = xOf(t);
        if (x < PAD_L || x > PAD_L + plotW) return null;
        g.save();
        g.strokeStyle = color;
        g.lineWidth = w;
        g.setLineDash(dash);
        g.beginPath();
        g.moveTo(Math.round(x) + 0.5, PAD_T);
        g.lineTo(Math.round(x) + 0.5, PAD_T + plotH);
        g.stroke();
        g.restore();
        return x;
      };
      // EPD (초록 실선) · EPD + Over Etch (주황 점선) — 이름표는 서로 반대쪽으로
      if (epd.epdX !== null) {
        const x = vline(epd.epdX, C_EPD, [], 2);
        if (x !== null) badge(x, PAD_T + 4, `EPD : ${epd.epd?.toFixed(1)} sec`, '#047857', 'rgba(236,253,245,0.97)', epd.oeX !== null ? 'l' : 'r');
      }
      if (epd.oeX !== null) {
        const x = vline(epd.oeX, C_OE, [6, 3], 1.8);
        if (x !== null) badge(x, PAD_T + 4, `Over Etch ${epd.params.overEtch}% : ${epd.oeTarget?.toFixed(1)} sec`, '#C2410C', 'rgba(255,247,237,0.97)', 'r');
      }
    }
    // 구간 길이 이름표 (띠 위쪽, B 그래프와 같은 모양)
    if (shade) {
      const a = Math.max(x0, Math.min(shade[0], shade[1]));
      const b = Math.min(x1, Math.max(shade[0], shade[1]));
      if (b > a) {
        const label = `구간 ${Math.abs(shade[1] - shade[0]).toFixed(1)}s`;
        g.save();
        g.font = 'bold 10px Inter, "Inter Embedded", sans-serif';
        const lw = g.measureText(label).width;
        const cx = Math.max(PAD_L + lw / 2 + 4, Math.min(PAD_L + plotW - lw / 2 - 4, (xOf(a) + xOf(b)) / 2));
        g.fillStyle = 'rgba(255, 251, 235, 0.95)';
        g.fillRect(Math.round(cx - lw / 2 - 4), PAD_T + 2, Math.round(lw + 8), 14);
        g.strokeStyle = '#D97706';
        g.lineWidth = 1;
        g.strokeRect(Math.round(cx - lw / 2 - 4) + 0.5, PAD_T + 2.5, Math.round(lw + 8), 14);
        g.fillStyle = '#92400E';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(label, Math.round(cx), PAD_T + 9.5);
        g.restore();
      }
    }
  }, [series, width, x0, x1, hoverT, axL, axR, steps, showSteps, range, draft, timeLabel, epd]); // eslint-disable-line react-hooks/exhaustive-deps

  // EPD 기울기 패널 (아래, 같은 시간축)
  const diffAx = useMemo(() => {
    if (!epd || !epd.diff.length) return null;
    let lo = 0;
    let hi = 0;
    // 처음 급상승 구간은 빼고 (Base의 60% 이후) 범위를 잡아 0 근처를 잘 보이게 · 넘치는 선은 위로 잘림
    const from = epd.startX + epd.params.base * 0.6;
    epd.diff.forEach(([t, v]) => {
      if (t < x0 || t > x1 || t < from) return;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    });
    if (hi - lo < 1e-6) hi = lo + 0.1;
    hi = Math.max(hi, (hi - lo) * 0.25);
    lo = Math.min(lo, -(hi - lo) * 0.15);
    const step = niceStep((hi - lo) * 1.1, 3);
    return { lo: Math.floor(lo / step) * step, hi: Math.ceil(hi / step) * step, step };
  }, [epd, x0, x1]);
  useEffect(() => {
    const cv = diffRef.current;
    if (!cv || !epd || !diffAx) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(width * dpr);
    cv.height = Math.round(DH * dpr);
    const g = cv.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, DH);
    g.font = '10px Inter, "Inter Embedded", sans-serif';
    const ph = DH - D_PAD_T - D_PAD_B;
    const y = (v: number) => D_PAD_T + ph - ((v - diffAx.lo) / (diffAx.hi - diffAx.lo)) * ph;
    g.fillStyle = '#E3EEE7';
    g.fillRect(PAD_L, D_PAD_T, plotW, ph);
    // Base 이전 (EPD 찾지 않는 구간) 옅은 회색
    {
      const a = Math.max(PAD_L, xOf(epd.startX));
      const b = Math.min(PAD_L + plotW, xOf(epd.baseX));
      if (b > a) {
        g.fillStyle = 'rgba(100, 116, 139, 0.13)';
        g.fillRect(a, D_PAD_T, b - a, ph);
      }
    }
    g.textBaseline = 'middle';
    g.textAlign = 'right';
    g.fillStyle = '#475569';
    for (let v = diffAx.lo; v <= diffAx.hi + diffAx.step * 1e-6; v += diffAx.step) {
      g.strokeStyle = Math.abs(v) < 1e-9 ? '#64748B' : '#D0D8E2';
      g.lineWidth = Math.abs(v) < 1e-9 ? 1.2 : 1;
      g.beginPath();
      g.moveTo(PAD_L, Math.round(y(v)) + 0.5);
      g.lineTo(PAD_L + plotW, Math.round(y(v)) + 0.5);
      g.stroke();
      g.fillText(fmtTick(v, diffAx.step), PAD_L - 6, y(v));
    }
    g.strokeStyle = '#94A3B8';
    g.lineWidth = 1;
    g.strokeRect(PAD_L + 0.5, D_PAD_T + 0.5, plotW - 1, ph - 1);
    g.save();
    g.beginPath();
    g.rect(PAD_L, D_PAD_T, plotW, ph);
    g.clip();
    // 앞 구간 참고선 (옅은 점선, 축을 넘으면 위·아래 테두리에 붙여 그림)
    if (epd.lead && epd.lead.length > 1) {
      const yc = (v: number) => Math.max(D_PAD_T + 1, Math.min(D_PAD_T + ph - 1, y(v)));
      g.strokeStyle = 'rgba(124, 58, 237, 0.55)';
      g.lineWidth = 1.4;
      g.setLineDash([4, 3]);
      g.beginPath();
      let st = false;
      epd.lead.forEach(([t, v]) => {
        if (t < x0 - 2 || t > x1 + 2) return;
        if (!st) {
          g.moveTo(xOf(t), yc(v));
          st = true;
        } else g.lineTo(xOf(t), yc(v));
      });
      g.stroke();
      g.setLineDash([]);
      // 위로 넘친 구간이 있으면 작은 표시
      const over = epd.lead.find(([t, v]) => t >= x0 && t <= x1 && v > diffAx.hi);
      if (over) {
        g.font = '9px Inter, "Inter Embedded", sans-serif';
        g.fillStyle = 'rgba(109, 40, 217, 0.85)';
        g.textAlign = 'left';
        g.textBaseline = 'top';
        g.fillText(`▲ ${fmtTick(diffAx.hi, diffAx.step)} 넘음 (참고선)`, Math.max(PAD_L + 4, xOf(over[0]) + 2), D_PAD_T + 4);
      }
    }
    g.strokeStyle = C_DIFF;
    g.lineWidth = 1.5;
    g.beginPath();
    let started = false;
    epd.diff.forEach(([t, v]) => {
      if (t < x0 - 2 || t > x1 + 2) return;
      if (!started) {
        g.moveTo(xOf(t), y(v));
        started = true;
      } else g.lineTo(xOf(t), y(v));
    });
    g.stroke();
    const vl = (t: number, color: string, dash: number[], w: number) => {
      const x = xOf(t);
      if (x < PAD_L || x > PAD_L + plotW) return;
      g.strokeStyle = color;
      g.lineWidth = w;
      g.setLineDash(dash);
      g.beginPath();
      g.moveTo(Math.round(x) + 0.5, D_PAD_T);
      g.lineTo(Math.round(x) + 0.5, D_PAD_T + ph);
      g.stroke();
      g.setLineDash([]);
    };
    vl(epd.baseX, '#94A3B8', [2, 3], 1);
    if (epd.epdX !== null) vl(epd.epdX, C_EPD, [], 2);
    if (epd.oeX !== null) vl(epd.oeX, C_OE, [6, 3], 1.6);
    if (hoverT !== null && hoverT >= x0 && hoverT <= x1) vl(hoverT, '#334155', [4, 3], 1);
    g.restore();
    // 글자
    g.textAlign = 'left';
    g.textBaseline = 'top';
    g.font = 'bold 10px Inter, "Inter Embedded", sans-serif';
    g.fillStyle = C_DIFF;
    // 제목은 카드 머리줄에 있음 (그래프 안에는 단위만 작게)
    const titleEnd = PAD_L;
    const xb = xOf(epd.baseX);
    g.font = '10px Inter, "Inter Embedded", sans-serif';
    // Base 글자: 위쪽 (EPD 글자는 아래쪽이라 겹치지 않음), 제목과 겹치면 생략
    if (xb > titleEnd + 6 && xb < PAD_L + plotW - 60) {
      g.fillStyle = '#64748B';
      g.fillText(`Base ${epd.params.base}s`, xb + 4, D_PAD_T + 3);
    }
    // EPD · Over Etch 글자 (선 옆, 패널 아래쪽)
    g.font = 'bold 10px Inter, "Inter Embedded", sans-serif';
    g.textBaseline = 'bottom';
    const tag = (t: number, text: string, color: string, side: 'l' | 'r') => {
      const x = xOf(t);
      if (x < PAD_L || x > PAD_L + plotW) return;
      const w = g.measureText(text).width;
      const tx = side === 'l' ? Math.max(PAD_L + 2, x - 5 - w) : Math.min(PAD_L + plotW - w - 2, x + 5);
      g.fillStyle = 'rgba(255,255,255,0.9)';
      g.fillRect(tx - 2, D_PAD_T + ph - 15, w + 4, 13);
      g.fillStyle = color;
      g.textAlign = 'left';
      g.fillText(text, tx, D_PAD_T + ph - 3);
    };
    if (epd.epdX !== null) tag(epd.epdX, `${epd.epd?.toFixed(1)}s`, '#047857', epd.oeX !== null ? 'l' : 'r');
    if (epd.oeX !== null) tag(epd.oeX, `${epd.oeTarget?.toFixed(1)}s`, '#C2410C', 'r');
    if (epd.epdX === null) {
      g.textAlign = 'right';
      g.textBaseline = 'top';
      g.fillStyle = '#DC2626';
      g.fillText(epd.noSignal ? 'EPD : Pressure 변화 없음' : 'EPD : 찾지 못함', PAD_L + plotW - 6, D_PAD_T + 3);
    }
  }, [epd, diffAx, width, x0, x1, hoverT]); // eslint-disable-line react-hooks/exhaustive-deps

  // 마우스: 휠 = 확대, 드래그 = 이동, Shift+드래그 = 구간
  const pxOf = (e: React.MouseEvent | WheelEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return (e as MouseEvent).clientX - r.left;
  };
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const t = tOf(pxOf(e));
      const k = e.deltaY < 0 ? 0.8 : 1.25;
      let a = t - (t - x0) * k;
      let b = t + (x1 - t) * k;
      if (b - a >= full[1] - full[0]) {
        setView(null);
        return;
      }
      if (b - a < 1) return;
      if (a < full[0]) [a, b] = [full[0], full[0] + (b - a)];
      if (b > full[1]) [a, b] = [full[1] - (b - a), full[1]];
      setView([a, b]);
    };
    // 아래 P-EPD 기울기 그래프에서도 같은 확대·축소 (두 그래프는 같은 시간축)
    const dv = diffRef.current;
    cv.addEventListener('wheel', onWheel, { passive: false });
    dv?.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      cv.removeEventListener('wheel', onWheel);
      dv?.removeEventListener('wheel', onWheel);
    };
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const onDown = (e: React.MouseEvent) => {
    const px = pxOf(e);
    if (px < PAD_L || px > PAD_L + plotW) return;
    dragRef.current = { mode: e.shiftKey || selectMode ? 'range' : 'pan', x0: px, t0: tOf(px), view: [x0, x1] };
  };
  const onMove = (e: React.MouseEvent) => {
    const px = pxOf(e);
    const t = tOf(Math.max(PAD_L, Math.min(PAD_L + plotW, px)));
    setHoverT(px >= PAD_L && px <= PAD_L + plotW ? t : null);
    const d = dragRef.current;
    if (!d) return;
    if (d.mode === 'range') {
      setDraft([d.t0, t]);
    } else if (view) {
      const dt = ((px - d.x0) / plotW) * (d.view[1] - d.view[0]);
      let a = d.view[0] - dt;
      let b = d.view[1] - dt;
      if (a < full[0]) [a, b] = [full[0], full[0] + (b - a)];
      if (b > full[1]) [a, b] = [full[1] - (b - a), full[1]];
      setView([a, b]);
    }
  };
  const onUp = () => {
    const d = dragRef.current;
    dragRef.current = null;
    if (d?.mode === 'range' && draft) {
      const a = Math.min(draft[0], draft[1]);
      const b = Math.max(draft[0], draft[1]);
      setRange(b - a > 0.05 ? [Math.round(a * 10) / 10, Math.round(b * 10) / 10] : null);
    }
    setDraft(null);
  };

  // 커서 값 · 구간 통계
  const cursorVals = series.map(s => {
    const i = hoverT === null ? -1 : nearestIdx(s.points, hoverT);
    return i >= 0 ? s.points[i][1] : null;
  });
  const stats = useMemo(() => {
    if (!range) return null;
    return series.map(s => {
      const vs = s.points.filter(([t]) => t >= range[0] && t <= range[1]).map(([, v]) => v);
      if (vs.length === 0) return { s, n: 0, avg: null, min: null, max: null };
      const sum = vs.reduce((a, v) => a + v, 0);
      return { s, n: vs.length, avg: sum / vs.length, min: Math.min(...vs), max: Math.max(...vs) };
    });
  }, [range, series]);

  const copyStats = async () => {
    if (!stats || !range) return;
    const ok = await copyTableToClipboard(
      ['Parameter', '단위', '축', 'Avg.', 'Min', 'Max', 'Max−Min'],
      stats.map(x => [x.s.name, x.s.unit, x.s.side === 'L' ? '좌' : '우', x.avg ?? '-', x.min ?? '-', x.max ?? '-', x.max !== null && x.min !== null ? x.max - x.min : '-']),
    );
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const unitsOf = (list: MultiSeries[]) => [...new Set(list.map(s => s.unit))].join(' · ');

  /** '엑셀 저장': 같은 선 · 좌우 축 범위 · Step 경계로 엑셀 차트 (좌·우 2축) */
  const buildExcelSpec = (): XChartSpec | null => {
    if (series.length === 0) return null;
    const xn = niceAxis(x0, x1, 8);
    const zoomed = view !== null;
    const axis = (ax: { lo: number; hi: number; step: number } | null, list: MultiSeries[]) =>
      ax ? { min: ax.lo, max: ax.hi, major: ax.step, title: unitsOf(list), format: axisFormat(ax.step), grid: true } : null;
    const yL = axis(axL, left) ?? axis(axR, right);
    if (!yL) return null;
    const yR = axL && axR ? { ...axis(axR, right)!, grid: false } : null;
    return {
      title: `통합 그래프 · ${runLabel}`,
      series: series.map(s => ({ name: s.name, unit: s.unit, color: s.color, points: s.points, side: yR ? s.side : 'L' })),
      x: {
        min: zoomed ? Math.round(x0 * 10) / 10 : xn.min,
        max: zoomed ? Math.round(x1 * 10) / 10 : xn.max,
        major: xn.major,
        title: timeLabel,
        grid: true,
      },
      yL,
      yR,
      steps: showSteps ? steps.map(st => ({ step: st.step, name: st.stepName, start: st.start, end: st.end })) : [],
      cursorT: Math.round(((x0 + x1) / 2) * 10) / 10,
      fileName: `Multi_Graph_${runLabel.replace(/[^\x20-\x7E]/g, "").trim() || "Run"}_Excel_Chart.xlsx`,
    };
  };
  const visibleSteps = steps.filter(st => st.end > x0 && st.start < x1);

  return (
    <div data-multi-chart className="bg-white border border-slate-400 border-t-2 border-t-[#7C3AED] rounded-2xl shadow-xs overflow-hidden">
      {/* 머리줄: 접기 · 제목 · Run · 범례 */}
      <div className={`px-3 py-2 bg-[#F5F3FF] ${collapsed ? '' : 'border-b border-slate-300'} flex flex-wrap items-center gap-x-3 gap-y-1.5`}>
        <button
          type="button"
          data-copy-ignore
          data-multi-toggle
          onClick={() => setCollapsed(c => !c)}
          aria-expanded={!collapsed}
          title={collapsed ? '통합 그래프 펼치기' : '통합 그래프 접기'}
          className="flex items-center gap-1.5 text-[13px] font-bold text-[#0F172A] whitespace-nowrap cursor-pointer hover:text-[#6D28D9]"
        >
          {collapsed ? <ChevronRight className="w-4 h-4 text-[#7C3AED]" /> : <ChevronDown className="w-4 h-4 text-[#7C3AED]" />}
          <span data-tone-mark="a" title="Ⓐ Run 상세 분석 그래프" className="inline-flex w-4 h-4 rounded-full bg-[#7C3AED] text-white text-[9.5px] font-bold items-center justify-center">A</span>
          <span className="px-1.5 py-[1px] rounded border border-[#C4B5FD] bg-white text-[10px] font-semibold text-[#6D28D9]">{collapsed ? '펼치기' : '접기'}</span>
        </button>
        <span className="px-2 py-0.5 rounded-md bg-white border border-[#C4B5FD] text-[11px] font-bold text-[#5B21B6] whitespace-nowrap">{runLabel}</span>
        <div data-multi-legend className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {series.map(s => (
            <span key={s.id} className="flex items-center gap-1 text-[11px] font-semibold text-[#334155] whitespace-nowrap">
              <span className="w-3.5 h-[3px] rounded" style={{ backgroundColor: s.color }} />
              {s.name}
              <span className="text-[10px] text-[#94A3B8]">[{s.unit}]</span>
            </span>
          ))}
        </div>
        <span className="ml-auto flex items-center gap-2 text-[10.5px] text-[#64748B] whitespace-nowrap">
          {!collapsed && <CopyImageButton compact fileName="Multi_Graph.png" />}
          {!collapsed && <ExcelSaveButton compact getSpec={buildExcelSpec} />}
          {!collapsed && view && (
            <button
              type="button"
              onClick={() => setView(null)}
              className="flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-slate-300 bg-white text-[#334155] font-semibold cursor-pointer hover:bg-slate-50"
            >
              <RefreshCw className="w-3 h-3" />
              초기화
            </button>
          )}
          {!collapsed && '휠: 확대 · 드래그: 이동 · Shift+드래그: 구간'}
        </span>
      </div>
      {!collapsed && (<>
      <div className="p-2 flex gap-2">
        <div className="flex-1 min-w-0">
          {/* Step 타임라인 띠 */}
          {showSteps && visibleSteps.length > 0 && (
            <div className="relative h-[20px] mb-1" style={{ marginLeft: PAD_L, marginRight: PAD_R }}>
              {visibleSteps.map((st, i) => {
                const a = Math.max(0, ((Math.max(st.start, x0) - x0) / (x1 - x0)) * 100);
                const b = Math.min(100, ((Math.min(st.end, x1) - x0) / (x1 - x0)) * 100);
                const c = stepColors[steps.indexOf(st) % stepColors.length];
                return (
                  <div
                    key={`${st.step}-${i}`}
                    className="absolute top-0 h-full flex items-center justify-center overflow-hidden text-[9.5px] font-semibold border rounded-sm whitespace-nowrap"
                    style={{ left: `${a}%`, width: `${Math.max(0, b - a)}%`, backgroundColor: c.bg, borderColor: c.border, color: c.text }}
                    title={`Step ${st.step} ${st.stepName} (${st.start.toFixed(1)} ~ ${st.end.toFixed(1)} s)`}
                  >
                    {b - a > 6 ? (b - a <= 12 && /^(CLN|AR_?IGN)/i.test(st.stepName || '') ? st.stepName : `Step ${st.step}${b - a > 12 ? ` (${st.stepName})` : ''}`) : `S${st.step}`}
                  </div>
                );
              })}
            </div>
          )}
          <div ref={wrapRef} className="relative">
            {/* 축 제목 (단위) */}
            <span className="absolute left-0 top-0 text-[10px] font-bold text-[#475569]">{left.length ? unitsOf(left) : ''}</span>
            <span className="absolute right-0 top-0 text-[10px] font-bold text-[#6D28D9]">{right.length ? unitsOf(right) : ''}</span>
            <canvas
              ref={canvasRef}
              style={{ width, height: H, cursor: dragRef.current ? 'grabbing' : view ? 'grab' : 'crosshair' }}
              onMouseDown={onDown}
              onMouseMove={onMove}
              onMouseUp={onUp}
              onMouseLeave={() => {
                setHoverT(null);
                onUp();
              }}
              onDoubleClick={() => setView(null)}
            />
            {epd && (
              <div data-epd-panel className="mt-3 rounded-lg ring-1 ring-[#86D7AA] bg-[#EEF8F1] overflow-hidden" style={{ width }}>
                <div className="flex items-center gap-1.5 px-2 py-1 bg-[#D3ECDC] border-b border-[#86D7AA]">
                  <span className="w-1 h-3.5 rounded-full bg-[#059669] shrink-0" aria-hidden="true" />
                  <span className="text-[11px] font-bold text-[#065F46]">P-EPD 산출 그래프</span>
                  <span className="text-[10px] text-[#047857]">· {epd.stepName} Pressure 기울기 (mTorr/s · {epd.params.range}초 미분)</span>
                  <span className="ml-auto flex items-center gap-1 text-[10.5px] font-bold tabular-nums">
                    {epd.epd !== null ? (
                      <span className="px-1.5 py-px rounded bg-white border border-[#86D7AA] text-[#059669]">EPD {epd.epd.toFixed(1)} sec</span>
                    ) : (
                      <span className="px-1.5 py-px rounded bg-white border border-[#FCA5A5] text-[#DC2626]">EPD 찾지 못함</span>
                    )}
                    {epd.oeTarget !== null && (
                      <span className="px-1.5 py-px rounded bg-white border border-[#FDBA74] text-[#EA580C]">
                        Over Etch {epd.params.overEtch}% {epd.oeTarget.toFixed(1)} sec
                      </span>
                    )}
                  </span>
                </div>
              <canvas
                ref={diffRef}
                data-epd-diff
                style={{ width, height: DH, display: 'block', cursor: 'crosshair' }}
                onMouseMove={e => {
                  const r = diffRef.current!.getBoundingClientRect();
                  const px = e.clientX - r.left;
                  setHoverT(px >= PAD_L && px <= PAD_L + plotW ? tOf(px) : null);
                }}
                onMouseLeave={() => setHoverT(null)}
                onDoubleClick={() => setView(null)}
              />
              </div>
            )}
          </div>
        </div>
        {/* 커서 값 표 */}
        <div data-multi-values className="w-[210px] shrink-0 bg-white border border-slate-300 rounded-lg overflow-hidden self-start">
          <div className="px-2 py-1.5 bg-[#F8FAFC] border-b border-slate-200 text-[11px] font-bold text-[#334155]">
            {hoverT === null ? '커서 위치 값' : `${hoverT.toFixed(1)} s`}
            {hoverT !== null && (() => {
              const st = steps.find(s => hoverT >= s.start && hoverT <= s.end);
              return st ? <span className="ml-1 font-semibold text-[#64748B]">· Step {st.step}</span> : null;
            })()}
          </div>
          {epd && (
            <div data-epd-legend className="px-2 py-1.5 border-b border-slate-200 bg-[#F8FAFC] space-y-1 text-[11px]">
              <div className="flex items-center justify-between gap-1">
                <span className="flex items-center gap-1.5 font-semibold text-[#047857]">
                  <span className="w-3 h-[2px] bg-[#059669]" />
                  EPD Time
                </span>
                <b className="tabular-nums text-[#047857]">{epd.epd !== null ? `${epd.epd.toFixed(1)} sec` : '찾지 못함'}</b>
              </div>
              {epd.params.overEtch > 0 && (
                <div className="flex items-center justify-between gap-1">
                  <span className="flex items-center gap-1.5 font-semibold text-[#C2410C]">
                    <span className="w-3 border-t-2 border-dashed border-[#EA580C]" />
                    Over Etch {epd.params.overEtch}% 시
                  </span>
                  <b className="tabular-nums text-[#C2410C]">{epd.oeTarget !== null ? `${epd.oeTarget.toFixed(1)} sec` : '–'}</b>
                </div>
              )}
            </div>
          )}
          {epd && hoverT !== null && (() => {
            const si = nearestIdx(epd.smooth, hoverT);
            const di = nearestIdx(epd.diff, hoverT);
            const inStep = hoverT >= epd.startX && hoverT <= epd.endX;
            if (!inStep) return null;
            return (
              <>
                <div className="flex items-center justify-between gap-1 px-2 py-1 border-b border-slate-100 text-[11px] bg-[#F8FAFC]">
                  <span className="font-semibold text-[#0F172A]">Pressure Smooth</span>
                  <span className="tabular-nums font-bold">{si >= 0 ? fmtVal(epd.smooth[si][1]) : '–'}</span>
                </div>
                <div className="flex items-center justify-between gap-1 px-2 py-1 border-b border-slate-100 text-[11px] bg-[#F8FAFC]">
                  <span className="font-semibold" style={{ color: C_DIFF }}>기울기</span>
                  <span className="tabular-nums font-bold">{di >= 0 ? epd.diff[di][1].toFixed(epd.params.round) : '–'}</span>
                </div>
              </>
            );
          })()}
          {series.map((s, i) => (
            <div key={s.id} className="flex items-center justify-between gap-1 px-2 py-1 border-b border-slate-100 last:border-0 text-[11px]">
              <span className="flex items-center gap-1.5 min-w-0">
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                <span className="truncate font-semibold text-[#0F172A]" title={s.name}>{s.name}</span>
              </span>
              <span className="tabular-nums font-bold text-[#0F172A] whitespace-nowrap">
                {cursorVals[i] === null ? '–' : fmtVal(cursorVals[i] as number)}
                <span className="ml-0.5 text-[9.5px] font-semibold text-[#94A3B8]">{s.unit}</span>
              </span>
            </div>
          ))}
        </div>
      </div>
      {/* 구간 통계 */}
      {stats && range && (
        <div data-multi-stats className="mx-2 mb-2 border border-[#FDE68A] rounded-lg overflow-hidden">
          <div className="px-2 py-1 bg-[#FFFBEB] border-b border-[#FDE68A] flex items-center gap-2 text-[11px]">
            <Ruler className="w-3 h-3 text-[#D97706] shrink-0" />
            <b className="text-[#92400E]">구간 통계</b>
            <span className="tabular-nums text-[#0F172A] font-semibold">
              {range[0].toFixed(1)} ~ {range[1].toFixed(1)} s
            </span>
            <span className="tabular-nums text-[#B45309]">({(range[1] - range[0]).toFixed(1)} s)</span>
            <button type="button" onClick={copyStats} className="ml-auto flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-300 bg-white text-[10.5px] font-semibold cursor-pointer">
              {copied ? <Check className="w-3 h-3 text-[#059669]" /> : <Copy className="w-3 h-3 text-[#64748B]" />}
              {copied ? '복사 완료' : '복사'}
            </button>
            <button type="button" onClick={() => setRange(null)} className="flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-slate-300 bg-white text-[10.5px] font-semibold cursor-pointer">
              <X className="w-3 h-3" />
              해제
            </button>
          </div>
          <table className="w-full border-collapse text-[11px] tabular-nums">
            <thead>
              <tr className="bg-[#DDE3EA]">
                {['Parameter', '축', 'Avg.', 'Min', 'Max', 'Max−Min'].map(h => (
                  <th key={h} className="px-2 py-1 border border-slate-400 font-bold text-[#0F172A] whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {stats.map(x => (
                <tr key={x.s.id} className="odd:bg-white even:bg-[#EDF2F7]">
                  <td className="px-2 py-1 border border-slate-400 font-semibold text-left whitespace-nowrap">
                    <span className="inline-block w-2 h-2 rounded-full mr-1.5" style={{ backgroundColor: x.s.color }} />
                    {x.s.name} <span className="text-[#94A3B8]">[{x.s.unit}]</span>
                  </td>
                  <td className="px-2 py-1 border border-slate-400 text-center">{x.s.side === 'L' ? '좌' : '우'}</td>
                  {[x.avg, x.min, x.max, x.max !== null && x.min !== null ? x.max - x.min : null].map((v, k) => (
                    <td key={k} className="px-2 py-1 border border-slate-400 text-center font-semibold">{v === null ? '-' : fmtVal(v)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      </>)}
    </div>
  );
};
