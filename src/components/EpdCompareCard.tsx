import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { copyTableToClipboard } from '../utils/exportUtils';
import { EpdParams, EpdResult } from '../utils/epd';
import { CopyImageButton } from './CopyImageButton';

/** Ⓑ Run 간 비교: Run별 NF3 Cleaning EPD 표 + CLN1 막대 (EPD 위치 · Over Clean) */
export interface EpdCompareRow {
  fileId: string;
  no: number;
  name: string;
  color: string;
  res: EpdResult | null;
}

interface Props {
  rows: EpdCompareRow[];
  on: boolean;
  onToggle: () => void;
  params: EpdParams;
}

const f1 = (v: number | null | undefined) => (v === null || v === undefined ? '-' : v.toFixed(1));

export const EpdCompareCard: React.FC<Props> = ({ rows, on, onToggle, params }) => {
  const [copied, setCopied] = useState(false);
  const ok = rows.filter(r => r.res && r.res.epd !== null);
  const maxDur = Math.max(1, ...rows.map(r => r.res?.stepDur ?? 0));
  const stat = (get: (r: EpdResult) => number | null) => {
    const vs = ok.map(r => get(r.res!)).filter((v): v is number => v !== null);
    if (!vs.length) return null;
    const avg = vs.reduce((a, v) => a + v, 0) / vs.length;
    return { avg, min: Math.min(...vs), max: Math.max(...vs) };
  };
  const sEpd = stat(r => r.epd);
  const sDur = stat(r => r.stepDur);
  const sOc = stat(r => r.overClean);
  const sPct = stat(r => r.overCleanPct);
  const sEq = stat(r => r.equipEpd);
  const gap = (r: EpdResult) => (r.epd !== null && r.equipEpd !== null ? Math.round((r.epd - r.equipEpd) * 10) / 10 : null);
  const sGap = stat(gap);
  const oeOn = (params.overEtch ?? 0) > 0;
  const sOe = stat(r => r.oeTarget);
  const sOm = stat(r => r.oeMargin);

  const HEAD = ['No', 'Recipe', 'CLN Step', 'EPD Time (s)', 'CLN 진행 (s)', 'Over Clean (s)', 'Over Clean (%)', ...(oeOn ? [`Over Etch ${params.overEtch}% 목표 (s)`, '실제−목표 (s)'] : []), '장비 EPD (s)', '차이 (계산−장비, s)'];
  const copy = async () => {
    const body = rows.map(r => [
      r.no, r.name, r.res?.stepName ?? '-', r.res?.epd ?? '-', r.res ? Math.round(r.res.stepDur * 10) / 10 : '-',
      r.res?.overClean ?? '-', r.res?.overCleanPct ?? '-', ...(oeOn ? [r.res?.oeTarget ?? '-', r.res?.oeMargin ?? '-'] : []), r.res?.equipEpd ?? '-', r.res ? gap(r.res) ?? '-' : '-',
    ]);
    const sr = (lab: string, k: 'avg' | 'min' | 'max') =>
      ['', lab, '', sEpd?.[k] ?? '-', sDur?.[k] ?? '-', sOc?.[k] ?? '-', sPct?.[k] ?? '-', ...(oeOn ? [sOe?.[k] ?? '-', sOm?.[k] ?? '-'] : []), sEq?.[k] ?? '-', sGap?.[k] ?? '-'];
    if (await copyTableToClipboard(HEAD, [...body, sr('Avg.', 'avg'), sr('Min', 'min'), sr('Max', 'max')])) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const td = 'px-2 py-1 border border-slate-400 text-center tabular-nums';
  return (
    <div data-epd-compare className="bg-white border border-slate-400 border-t-2 border-t-[#059669] rounded-2xl shadow-xs overflow-hidden">
      <div className="px-3 py-2 bg-[#ECFDF5] border-b border-slate-300 flex flex-wrap items-center gap-x-3 gap-y-1">
        <b className="text-[13px] text-[#047857]">NF3 Cleaning EPD 비교</b>
        <span className="text-[11px] text-[#334155]">CLN Run {rows.length}개 · NF3가 가장 긴 CLN Step</span>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          data-copy-ignore
          onClick={onToggle}
          title="EPD 켜기/끄기 (A 그래프와 같은 설정)"
          className={`relative w-8 h-4 rounded-full transition-colors cursor-pointer ${on ? 'bg-[#059669]' : 'bg-slate-300'}`}
        >
          <span className={`absolute top-0.5 w-3 h-3 rounded-full bg-white shadow transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
        </button>
        {on && (
          <span className="ml-auto flex items-center gap-2 text-[10.5px] text-[#475569]">
            조건: Base {params.base}s · Smooth {params.smooth}s · 미분 {params.range}s · ROUND {params.round}{oeOn ? ` · Over Etch ${params.overEtch}%` : ''}
            <CopyImageButton compact fileName="EPD_Compare.png" />
            <button type="button" data-copy-ignore onClick={copy} className="flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-300 bg-white font-semibold cursor-pointer">
              {copied ? <Check className="w-3 h-3 text-[#059669]" /> : <Copy className="w-3 h-3 text-[#64748B]" />}
              {copied ? '복사 완료' : '표 복사'}
            </button>
          </span>
        )}
      </div>
      {on && (
        <div className="p-2 overflow-x-auto">
          <table className="w-full border-collapse text-[11px]">
            <thead>
              <tr className="bg-[#DDE3EA]">
                {['No', 'Recipe', 'EPD Time', 'CLN 진행', 'Over Clean', ...(oeOn ? [`Over Etch ${params.overEtch}% 목표`, '실제−목표'] : []), '장비 EPD', '차이'].map(h => (
                  <th key={h} className="px-2 py-1 border border-slate-400 font-bold text-[#0F172A] whitespace-nowrap">{h}</th>
                ))}
                <th className="px-2 py-1 border border-slate-400 font-bold text-[#0F172A] min-w-[260px]">
                  CLN Step 진행 막대 <span className="font-semibold text-[#475569]">(초록 = EPD · 빨강 = Over Clean{oeOn ? ' · 주황 = Over Etch 목표' : ''})</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => {
                const e = r.res;
                const g = e ? gap(e) : null;
                return (
                  <tr key={r.fileId} className="odd:bg-white even:bg-[#F1F5F9]">
                    <td className={td}>
                      <span className="inline-flex items-center gap-1 font-bold" style={{ color: r.color }}>
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: r.color }} />#{r.no}
                      </span>
                    </td>
                    <td className="px-2 py-1 border border-slate-400 font-semibold whitespace-nowrap">
                      {r.name}
                      {e && <span className="ml-1 text-[10px] text-[#64748B]">({e.stepName})</span>}
                    </td>
                    <td className={`${td} font-bold text-[#047857] text-[12px]`}>
                      {e?.epd !== null && e?.epd !== undefined ? `${f1(e.epd)}s` : <span className="text-[#DC2626] text-[11px]">{e?.noSignal ? 'Pressure 변화 없음' : '못 찾음'}</span>}
                      {e?.atBase && <span title="Base 전에 이미 평탄 (Base 조정 검토)" className="ml-1 text-[10px] text-[#B45309]">⚠</span>}
                    </td>
                    <td className={td}>{e ? `${f1(e.stepDur)}s` : '-'}</td>
                    <td className={`${td} text-[#BE123C] font-semibold whitespace-nowrap`}>
                      {e?.overClean !== null && e?.overClean !== undefined ? `${f1(e.overClean)}s (${f1(e.overCleanPct)}%)` : '-'}
                    </td>
                    {oeOn && (
                      <>
                        <td className={`${td} text-[#C2410C] font-semibold`}>{e?.oeTarget !== null && e?.oeTarget !== undefined ? `${f1(e.oeTarget)}s` : '-'}</td>
                        <td className={`${td} font-semibold ${e?.oeMargin !== null && e?.oeMargin !== undefined && e.oeMargin < 0 ? 'text-[#DC2626]' : 'text-[#334155]'}`} title="+ : 목표보다 더 진행 · − : 목표 전에 끝남">
                          {e?.oeMargin !== null && e?.oeMargin !== undefined ? `${e.oeMargin > 0 ? '+' : ''}${e.oeMargin.toFixed(1)}s` : '-'}
                        </td>
                      </>
                    )}
                    <td className={td}>{e?.equipEpd !== null && e?.equipEpd !== undefined ? `${f1(e.equipEpd)}s` : <span className="text-[#94A3B8]">기록 없음</span>}</td>
                    <td className={td}>{g === null ? '-' : `${g > 0 ? '+' : ''}${g.toFixed(1)}s`}</td>
                    <td className="px-2 py-1 border border-slate-400">
                      {e && (
                        <div className="relative h-[14px] rounded-sm bg-[#E2E8F0]" style={{ width: `${(e.stepDur / maxDur) * 100}%` }} title={`${e.stepName} ${f1(e.stepDur)}s`}>
                          <div className="absolute inset-y-0 left-0 rounded-l-sm bg-[#BFDBFE]" style={{ width: `${e.epd !== null ? (e.epd / e.stepDur) * 100 : 100}%` }} />
                          {e.epd !== null && (
                            <>
                              <div className="absolute inset-y-0 right-0 rounded-r-sm bg-[#FECDD3]" style={{ left: `${(e.epd / e.stepDur) * 100}%` }} />
                              <div className="absolute -inset-y-[2px] w-[3px] bg-[#059669]" style={{ left: `calc(${(e.epd / e.stepDur) * 100}% - 1.5px)` }} />
                            </>
                          )}
                          {e.oeTarget !== null && (
                            <div className="absolute -inset-y-[2px] border-l-2 border-dashed border-[#EA580C]" style={{ left: `${Math.min(100, (e.oeTarget / e.stepDur) * 100)}%` }} title={`Over Etch 목표 ${f1(e.oeTarget)}s`} />
                          )}
                          {e.equipEpd !== null && e.equipEpd <= e.stepDur && (
                            <div className="absolute -inset-y-[2px] border-l-2 border-dashed border-[#475569]" style={{ left: `${(e.equipEpd / e.stepDur) * 100}%` }} title={`장비 EPD ${f1(e.equipEpd)}s`} />
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {ok.length >= 2 &&
                (['avg', 'min', 'max'] as const).map(k => (
                  <tr key={k} className="bg-[#F0FDF4]">
                    <td className={td} />
                    <td className="px-2 py-1 border border-slate-400 font-bold">{k === 'avg' ? 'Avg.' : k === 'min' ? 'Min' : 'Max'}</td>
                    <td className={`${td} font-bold text-[#047857]`}>{sEpd ? `${f1(sEpd[k])}s` : '-'}</td>
                    <td className={td}>{sDur ? `${f1(sDur[k])}s` : '-'}</td>
                    <td className={`${td} text-[#BE123C] font-semibold`}>{sOc ? `${f1(sOc[k])}s (${f1(sPct?.[k])}%)` : '-'}</td>
                    {oeOn && (
                      <>
                        <td className={`${td} text-[#C2410C] font-semibold`}>{sOe ? `${f1(sOe[k])}s` : '-'}</td>
                        <td className={td}>{sOm ? `${f1(sOm[k])}s` : '-'}</td>
                      </>
                    )}
                    <td className={td}>{sEq ? `${f1(sEq[k])}s` : '-'}</td>
                    <td className={td}>{sGap ? `${f1(sGap[k])}s` : '-'}</td>
                    <td className="px-2 py-1 border border-slate-400 text-[10.5px] text-[#475569]">
                      {k === 'avg' && sEpd && `EPD 편차 (Max−Min) ${(sEpd.max - sEpd.min).toFixed(1)}s`}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
