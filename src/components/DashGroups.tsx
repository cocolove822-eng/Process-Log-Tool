/**
 * '공정 종합분석' 탭 묶음 표시
 * - 카드들을 4개 묶음(① Recipe 확인 · ② 공정 결과 · ③ Sequence·Timing · ④ 추세 관리)으로 나눔
 * - 맨 위 바로가기 줄(스크롤해도 붙어 있음) + 묶음마다 색 띠(누르면 접기) + 카드 왼쪽 색 줄
 * - 이상 건수: 묶음 안의 [data-issue] 표시 개수 + [data-issue-count] 값 합 (화면에서 직접 셈)
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, AlertTriangle } from 'lucide-react';
import { useStoredState } from '../utils/trendStore';

export type DashGroupId = 'recipe' | 'result' | 'seq' | 'trend';

interface GroupDef {
  id: DashGroupId;
  num: string;
  title: string;
  question: string;
  color: string;
  soft: string;
  line: string;
  text: string;
}

export const DASH_GROUPS: GroupDef[] = [
  { id: 'recipe', num: '1', title: 'Recipe 확인', question: '무엇을 돌렸나', color: '#475569', soft: '#F1F5F9', line: '#CBD5E1', text: '#1E293B' },
  { id: 'result', num: '2', title: '공정 결과', question: '제대로 나왔나', color: '#2563EB', soft: '#EFF6FF', line: '#BFDBFE', text: '#1E3A8A' },
  { id: 'seq', num: '3', title: 'Sequence·Timing', question: '순서와 타이밍은 맞나', color: '#7C3AED', soft: '#F5F3FF', line: '#DDD6FE', text: '#4C1D95' },
  { id: 'trend', num: '4', title: '추세 관리', question: 'Run마다 흔들리지 않나', color: '#0D9488', soft: '#F0FDFA', line: '#99F6E4', text: '#134E4A' },
];

/** 상단 고정 높이: 머리줄(57px) + 바로가기 줄 */
const NAV_TOP = 57;
const NAV_H = 44;

export interface DashSectionsProps {
  /** 묶음별 내용 (카드들) */
  content: Record<DashGroupId, React.ReactNode>;
  /** 이 값이 바뀌면 해당 묶음을 펼침 (예: 표 번호 칸 → 타임라인) */
  openSignal?: { id: DashGroupId; n: number };
}

const countIssues = (el: Element | null): number => {
  if (!el) return 0;
  let n = el.querySelectorAll('[data-issue]').length;
  el.querySelectorAll<HTMLElement>('[data-issue-count]').forEach(e => {
    n += Number(e.dataset.issueCount) || 0;
  });
  return n;
};

export const DashSections: React.FC<DashSectionsProps> = ({ content, openSignal }) => {
  // 처음에는 모든 묶음을 접은 상태로 시작
  const [collapsed, setCollapsed] = useStoredState<DashGroupId[]>('dash.collapsed', () => DASH_GROUPS.map(g => g.id));
  const refs = useRef<Record<string, HTMLDivElement | null>>({});
  const [issues, setIssues] = useState<Record<string, number>>({});
  const [cards, setCards] = useState<Record<string, number>>({});
  const [active, setActive] = useState<DashGroupId>('recipe');

  // 이상 건수 · 카드 수: 화면이 바뀔 때마다 다시 셈
  const recount = useCallback(() => {
    const iss: Record<string, number> = {};
    const cnt: Record<string, number> = {};
    for (const g of DASH_GROUPS) {
      const el = refs.current[g.id];
      iss[g.id] = countIssues(el);
      cnt[g.id] = el?.querySelector('[data-group-body]')?.children.length ?? 0;
    }
    setIssues(prev => (JSON.stringify(prev) === JSON.stringify(iss) ? prev : iss));
    setCards(prev => (JSON.stringify(prev) === JSON.stringify(cnt) ? prev : cnt));
  }, []);
  useEffect(() => {
    recount();
    let t = 0;
    const mo = new MutationObserver(() => {
      cancelAnimationFrame(t);
      t = requestAnimationFrame(recount);
    });
    for (const g of DASH_GROUPS) {
      const el = refs.current[g.id];
      if (el) mo.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-issue', 'data-issue-count'] });
    }
    return () => {
      mo.disconnect();
      cancelAnimationFrame(t);
    };
  }, [recount]);

  // 지금 보고 있는 묶음 (바로가기 칩 강조)
  useEffect(() => {
    const onScroll = () => {
      const edge = NAV_TOP + NAV_H + 24;
      let cur: DashGroupId = 'recipe';
      for (const g of DASH_GROUPS) {
        const el = refs.current[g.id];
        if (el && el.getBoundingClientRect().top <= edge) cur = g.id;
      }
      setActive(cur);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // 외부에서 펼치기 요청 (화면을 그리기 전에 펼쳐서, 이어지는 스크롤이 제자리로 가도록)
  useLayoutEffect(() => {
    if (!openSignal?.n) return;
    setCollapsed(c => c.filter(x => x !== openSignal.id));
  }, [openSignal?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id: DashGroupId) => setCollapsed(c => (c.includes(id) ? c.filter(x => x !== id) : [...c, id]));
  const jump = (id: DashGroupId) => {
    setCollapsed(c => c.filter(x => x !== id));
    requestAnimationFrame(() => {
      const el = refs.current[id];
      if (!el) return;
      const y = el.getBoundingClientRect().top + window.scrollY - (NAV_TOP + NAV_H + 6);
      window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
    });
  };

  return (
    <div data-dash-sections className="space-y-3">
      {/* 바로가기 줄 */}
      <nav
        data-dash-nav
        className="sticky z-[35] -mx-0.5 px-2 py-1.5 flex flex-wrap items-center gap-1.5 bg-[#F8FAFC]/95 backdrop-blur border border-slate-300 rounded-xl shadow-xs"
        style={{ top: NAV_TOP }}
      >
        <span className="text-[11px] font-bold text-[#475569] mr-0.5 whitespace-nowrap">바로가기</span>
        {DASH_GROUPS.map(g => {
          const on = active === g.id;
          const n = issues[g.id] ?? 0;
          return (
            <button
              key={g.id}
              type="button"
              data-dash-chip={g.id}
              data-active={on || undefined}
              onClick={() => jump(g.id)}
              className="flex items-center gap-1.5 h-[28px] px-2.5 rounded-lg border text-[12px] font-bold transition-colors cursor-pointer whitespace-nowrap"
              style={
                on
                  ? { backgroundColor: g.color, borderColor: g.color, color: '#fff' }
                  : { backgroundColor: g.soft, borderColor: g.line, color: g.text }
              }
            >
              <span>{g.num}</span>
              <span>{g.title}</span>
              {n > 0 && (
                <span
                  data-chip-issue
                  title={`경고·이상 표시 ${n}개`}
                  className="flex items-center gap-0.5 px-1 rounded-md text-[10.5px] font-bold"
                  style={on ? { backgroundColor: 'rgba(255,255,255,0.25)', color: '#fff' } : { backgroundColor: '#FEF3C7', color: '#B45309' }}
                >
                  <AlertTriangle className="w-3 h-3" />
                  {n}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {DASH_GROUPS.map(g => {
        const isCol = collapsed.includes(g.id);
        const n = issues[g.id] ?? 0;
        const c = cards[g.id] ?? 0;
        return (
          <div
            key={g.id}
            ref={el => {
              refs.current[g.id] = el;
            }}
            data-dash-group={g.id}
            className="space-y-1.5"
            style={{ ['--grp' as string]: g.color } as React.CSSProperties}
          >
            {/* 묶음 띠 (누르면 접기·펴기) */}
            <button
              type="button"
              data-dash-band={g.id}
              aria-expanded={!isCol}
              onClick={() => toggle(g.id)}
              className="w-full flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-1.5 rounded-xl border border-l-4 text-left cursor-pointer transition-colors hover:brightness-[0.98]"
              style={{ backgroundColor: g.soft, borderColor: g.line, borderLeftColor: g.color }}
            >
              <ChevronDown className={`w-4 h-4 transition-transform ${isCol ? '-rotate-90' : ''}`} style={{ color: g.color }} />
              <span
                className="w-[22px] h-[22px] rounded-full flex items-center justify-center text-white text-[12px] font-bold shrink-0"
                style={{ backgroundColor: g.color }}
              >
                {g.num}
              </span>
              <span className="text-[14px] font-bold" style={{ color: g.text }}>
                {g.title}
              </span>
              <span className="text-[11.5px] text-[#475569]">{g.question}</span>
              <span className="ml-auto flex items-center gap-1.5">
                {n > 0 && (
                  <span
                    data-band-issue
                    title="이 묶음 안의 경고·이상 표시 개수"
                    className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FEF3C7] border border-[#FCD34D] text-[11px] font-bold text-[#B45309]"
                  >
                    <AlertTriangle className="w-3 h-3" />
                    이상 {n}
                  </span>
                )}
                <span className="px-2 py-0.5 rounded-md bg-white border border-slate-300 text-[11px] font-bold text-[#0F172A]">
                  카드 {c}개{isCol ? ' · 접힘' : ''}
                </span>
              </span>
            </button>
            {/* 카드들 (접어도 화면에서 지우지 않음 → 설정 유지 · 이상 건수 계속 셈) */}
            <div data-group-body className={`dash-group-body space-y-1.5 ${isCol ? 'hidden' : ''}`}>
              {content[g.id]}
            </div>
          </div>
        );
      })}
    </div>
  );
};
