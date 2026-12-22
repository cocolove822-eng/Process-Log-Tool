import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { copyTableToClipboard } from '../utils/exportUtils';
import { EpdParams, EpdResult } from '../utils/epd';
import { CopyImageButton } from './CopyImageButton';

/** Ⓑ Run 간 비교: Run별 EPD Time (+ Over Etch 적용 시간) 표 */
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
  const oeOn = params.overEtch > 0;
  const stat = (get: (r: EpdResult) => number | null) => {
    const vs = rows.map(r => (r.res ? get(r.res) : null)).filter((v): v is number => v !== null);
    if (vs.length < 2) return null;
    return { avg: vs.reduce((a, v) => a + v, 0) / vs.length, min: Math.min(...vs), max: Math.max(...vs) };
  };
  const sEpd = stat(r => r.epd);
  const sOe = stat(r => r.oeTarget);
  const oeHead = `Over Etch ${params.overEtch}% 시`;

  const copy = async () => {
    const head = ['No', 'Recipe', 'CLN Step', 'EPD Time (s)', ...(oeOn ? [`${oeHead} (s)`] : [])];
    const body: (string | number)[][] = rows.map(r => [r.no, r.name, r.res?.stepName ?? '-', r.res?.epd ?? '-', ...(oeOn ? [r.res?.oeTarget ?? '-'] : [])]);
    if (sEpd)
      (['avg', 'min', 'max'] as const).forEach(k =>
        body.push(['', k === 'avg' ? 'Avg.' : k === 'min' ? 'Min' : 'Max', '', Math.round(sEpd[k] * 10) / 10, ...(oeOn ? [sOe ? Math.round(sOe[k] * 10) / 10 : '-'] : [])]),
      );
    if (await copyTableToClipboard(head, body)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const th = 'px-3 py-1.5 border border-slate-300 font-bold text-[#0F172A] whitespace-nowrap';
  const td = 'px-3 py-1.5 border border-slate-300 text-center tabular-nums';
  return (
    <div data-epd-compare className="bg-white border border-slate-400 border-t-2 border-t-[#059669] rounded-2xl shadow-xs overflow-hidden">
      <div className="px-3 py-2 bg-[#F0FDF4] border-b border-slate-300 flex flex-wrap items-center gap-x-3 gap-y-1">
        <b className="text-[13px] text-[#047857]">P-EPD 비교</b>
        <span className="text-[11px] text-[#475569]">CLN Run {rows.length}개 · NF3가 가장 긴 CLN Step</span>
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
          <span className="ml-auto flex items-center gap-2">
            <CopyImageButton compact fileName="EPD_Compare.png" />
            <button type="button" data-copy-ignore onClick={copy} className="flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-300 bg-white text-[10.5px] font-semibold cursor-pointer">
              {copied ? <Check className="w-3 h-3 text-[#059669]" /> : <Copy className="w-3 h-3 text-[#64748B]" />}
              {copied ? '복사 완료' : '표 복사'}
            </button>
          </span>
        )}
      </div>
      {on && (
        <div className="p-2 overflow-x-auto">
          <table className="border-collapse text-[11.5px]">
            <thead>
              <tr className="bg-[#E2E8F0]">
                <th className={th}>No</th>
                <th className={`${th} text-left`}>Recipe</th>
                <th className={`${th} text-[#047857]`}>EPD Time</th>
                {oeOn && <th className={`${th} text-[#C2410C]`}>{oeHead}</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map(r => {
                const e = r.res;
                return (
                  <tr key={r.fileId} className="odd:bg-white even:bg-[#F8FAFC]">
                    <td className={td}>
                      <span className="inline-flex items-center gap-1 font-bold" style={{ color: r.color }}>
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: r.color }} />#{r.no}
                      </span>
                    </td>
                    <td className="px-3 py-1.5 border border-slate-300 font-semibold whitespace-nowrap">
                      {r.name}
                      {e && <span className="ml-1 text-[10px] font-medium text-[#64748B]">{e.stepName}</span>}
                    </td>
                    <td className={`${td} font-bold text-[#047857]`}>
                      {e?.epd !== null && e?.epd !== undefined ? `${f1(e.epd)} sec` : <span className="text-[#DC2626] font-semibold">{e?.noSignal ? 'Pressure 변화 없음' : '찾지 못함'}</span>}
                    </td>
                    {oeOn && <td className={`${td} font-bold text-[#C2410C]`}>{e?.oeTarget !== null && e?.oeTarget !== undefined ? `${f1(e.oeTarget)} sec` : '-'}</td>}
                  </tr>
                );
              })}
              {sEpd &&
                (['avg', 'min', 'max'] as const).map(k => (
                  <tr key={k} className="bg-[#F0FDF4]">
                    <td className={td} />
                    <td className="px-3 py-1.5 border border-slate-300 font-bold">{k === 'avg' ? 'Avg.' : k === 'min' ? 'Min' : 'Max'}</td>
                    <td className={`${td} font-semibold text-[#047857]`}>{f1(sEpd[k])} sec</td>
                    {oeOn && <td className={`${td} font-semibold text-[#C2410C]`}>{sOe ? `${f1(sOe[k])} sec` : '-'}</td>}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
