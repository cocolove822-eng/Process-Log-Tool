import { parseTimeStrToMs } from './csvParser';

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

/** 시각 글자 → ms. wrap: 시각이 한 바퀴 도는 주기(시각만 있으면 24시간, '분:초'만 있으면 1시간), 날짜까지 있으면 0 */
export function readTime(raw: string): { ms: number; wrap: number } | null {
  const s = (raw ?? '').toString().trim();
  if (!s) return null;
  const hasDate = /\d{4}[-/.]?\d{2}[-/.]?\d{2}\s/.test(s) || /^\d{2}[-/.]\d{1,2}[-/.]\d{1,2}\s/.test(s);
  // 오전/오후(AM/PM) 표기: "2026-08-04 오후 1:59:59.5"
  const ampm = s.match(/(오전|오후|AM|PM)\s*(\d{1,2}):(\d{1,2}):(\d{1,2})(?:\.(\d+))?/i);
  if (ampm) {
    const [, ap, hh, mm, ss, frac] = ampm;
    let h = parseInt(hh, 10) % 12;
    if (/오후|PM/i.test(ap)) h += 12;
    let ms = h * HOUR + parseInt(mm, 10) * 60000 + parseInt(ss, 10) * 1000 + parseInt((frac || '0').padEnd(3, '0').slice(0, 3), 10);
    const d = s.match(/(\d{4})[-/.]?(\d{1,2})[-/.]?(\d{1,2})/);
    if (d) ms += new Date(parseInt(d[1], 10), parseInt(d[2], 10) - 1, parseInt(d[3], 10)).getTime();
    return { ms, wrap: d ? 0 : DAY };
  }
  // '분:초.소수'만 있는 Log: "16:05.3"
  const minSec = s.match(/^(\d{1,2}):(\d{1,2})\.(\d+)$/);
  if (minSec) {
    const [, mm, ss, frac] = minSec;
    return { ms: parseInt(mm, 10) * 60000 + parseInt(ss, 10) * 1000 + parseInt(frac.padEnd(3, '0').slice(0, 3), 10), wrap: HOUR };
  }
  const ms = parseTimeStrToMs(s);
  if (!ms) return null;
  return { ms, wrap: hasDate || ms > 2 * DAY ? 0 : DAY };
}

/**
 * Log 시각 → 경과 초. 늘 앞으로만 가게 만듦.
 * - 자정(시각만 있는 Log)·정시(분:초만 있는 Log)를 넘으면 한 바퀴 더해 이어 줌
 * - 시각이 뒤로 튀는 행(기록 오류)과 못 읽은 행은 앞뒤 행 간격(보통 간격)으로 채움
 * - 시각을 하나도 못 읽으면 행 번호 × 0.1초
 */
export function elapsedFromTimes(times: string[], rowNos?: number[]): number[] {
  const n = times.length;
  const no = (i: number) => (rowNos ? rowNos[i] : i);
  const parsed = times.map(readTime);
  // 보통 간격: 연속한 정상 행 사이 간격의 중앙값
  const deltas: number[] = [];
  for (let i = 1; i < n; i++) {
    const a = parsed[i - 1];
    const b = parsed[i];
    if (!a || !b) continue;
    const d = (b.ms - a.ms) / Math.max(1, no(i) - no(i - 1));
    if (d > 0 && d < 60000) deltas.push(d);
  }
  deltas.sort((x, y) => x - y);
  const step = deltas.length ? deltas[Math.floor(deltas.length / 2)] : 100;

  const out = new Array<number>(n).fill(0);
  let lastI = -1; // 마지막으로 믿을 수 있는 시각을 가진 행
  let lastMs = 0;
  let offset = 0; // 자정·정시 넘김 누적
  for (let i = 0; i < n; i++) {
    const prevOut = i > 0 ? out[i - 1] : 0;
    const fill = i > 0 ? prevOut + (step * Math.max(1, no(i) - no(i - 1))) / 1000 : 0;
    const p = parsed[i];
    if (!p) {
      out[i] = fill;
      continue;
    }
    if (lastI < 0) {
      out[i] = i === 0 ? 0 : fill;
      lastI = i;
      lastMs = p.ms;
      continue;
    }
    let d = p.ms + offset - lastMs;
    if (d < 0 && p.wrap > 0 && d < -p.wrap / 2) {
      offset += p.wrap; // 한 바퀴 넘어감
      d += p.wrap;
    }
    if (d < 0) {
      // 시각이 뒤로 튐 → 이 행은 믿지 않음
      out[i] = fill;
      continue;
    }
    out[i] = Math.max(prevOut, out[lastI] + d / 1000);
    lastI = i;
    lastMs = p.ms + offset;
  }
  return out.map(v => Math.round(v * 1000) / 1000);
}
