import React, { useState } from 'react';
import { BookOpen, ChevronRight, Sliders } from 'lucide-react';

interface SidebarGuidePanelProps {
  onOpenSettings?: () => void;
}

interface GuideSection {
  id: string;
  dot: string;
  title: string;
  summary: string;
  body: React.ReactNode;
}

/** 펼친 내용 안의 소제목 + 설명 한 덩어리 */
const Item: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="space-y-0.5">
    <div className="text-[10.5px] font-bold text-[#0F172A]">{title}</div>
    <div className="text-[10px] leading-relaxed text-[#475569]">{children}</div>
  </div>
);

const Formula: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="mt-0.5 px-1.5 py-0.5 rounded bg-slate-50 border border-slate-200 text-[9.5px] font-semibold text-[#1E3A8A] tabular-nums">
    {children}
  </div>
);


/** P-EPD 그림: 위 = Pressure, 아래 = 기울기 (쉽게 보는 예시) */
const EpdFigure: React.FC = () => (
  <svg viewBox="0 0 220 190" className="w-full h-auto rounded-md border border-[#A7DDBE] bg-white" role="img" aria-label="P-EPD 계산 그림">
    {/* 위: Pressure */}
    <text x="6" y="12" fontSize="8.5" fontWeight="700" fill="#1D4ED8">① Pressure (10초 평균으로 매끈하게)</text>
    <rect x="18" y="18" width="196" height="62" fill="#F1F5F9" />
    <path d="M18 76 C 40 40, 60 34, 90 30 S 130 27, 214 27" fill="none" stroke="#2563EB" strokeWidth="2" />
    <text x="30" y="72" fontSize="7.5" fill="#475569">계속 올라감 = 아직 막이 깎이는 중</text>
    <text x="128" y="40" fontSize="7.5" fill="#475569">평평 = 다 깎임</text>
    {/* 30초 창 */}
    <line x1="52" y1="44" x2="52" y2="80" stroke="#7C3AED" strokeDasharray="2 2" />
    <line x1="82" y1="31" x2="82" y2="80" stroke="#7C3AED" strokeDasharray="2 2" />
    <path d="M52 84 L82 84" stroke="#7C3AED" strokeWidth="1.2" markerStart="url(#ea)" markerEnd="url(#ea)" />
    <text x="56" y="92" fontSize="7" fill="#6D28D9">30초 사이</text>
    {/* 아래: 기울기 */}
    <text x="6" y="108" fontSize="8.5" fontWeight="700" fill="#6D28D9">② 기울기 = 30초 동안 오른 양 ÷ 30</text>
    <rect x="18" y="114" width="196" height="56" fill="#E3EEE7" />
    <rect x="18" y="114" width="72" height="56" fill="rgba(100,116,139,0.18)" />
    <text x="22" y="124" fontSize="7" fill="#475569">Base 100초 전 (안 봄)</text>
    <line x1="18" y1="156" x2="214" y2="156" stroke="#64748B" />
    <text x="8" y="158" fontSize="7" fill="#475569">0</text>
    <path d="M18 118 L 46 118" fill="none" stroke="rgba(124,58,237,0.55)" strokeWidth="1.4" strokeDasharray="4 3" />
    <path d="M46 118 C 70 120, 80 150, 100 154 S 130 156, 150 156 L 214 156" fill="none" stroke="#7C3AED" strokeWidth="1.6" />
    <line x1="138" y1="114" x2="138" y2="170" stroke="#059669" strokeWidth="2" />
    <line x1="160" y1="114" x2="160" y2="170" stroke="#EA580C" strokeWidth="1.5" strokeDasharray="4 2" />
    <text x="104" y="182" fontSize="8" fontWeight="700" fill="#059669">③ EPD</text>
    <text x="150" y="182" fontSize="8" fontWeight="700" fill="#EA580C">④ +Over Etch</text>
    <text x="22" y="140" fontSize="6.5" fill="#6D28D9">점선 = 처음 40초 참고선</text>
    <defs>
      <marker id="ea" viewBox="0 0 6 6" refX="3" refY="3" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
        <path d="M0 0 L6 3 L0 6 z" fill="#7C3AED" />
      </marker>
    </defs>
  </svg>
);

const SECTIONS: GuideSection[] = [
  {
    id: 'criteria',
    dot: 'bg-amber-500',
    title: '판정 기준',
    summary: '노랑 칸 = 주의, 빨강 칸 = 경보 기준값',
    body: (
      <>
        <Item title="주의 · 경보">
          분석 설정의 노란 칸을 넘으면 <b className="text-amber-700">주의</b>, 빨간 칸을 넘으면{' '}
          <b className="text-rose-700">경보</b> 배지가 표에 표시됩니다. 빈칸이면 판정하지 않습니다.
        </Item>
        <Item title="Set ± (양방향)">
          Set 대비 위아래로 벗어난 정도를 봅니다. RF Forward, T/V Pressure, Gas 유량, Heater에 적용됩니다.
          <Formula>편차% = (실측 − Set) ÷ Set × 100</Formula>
        </Item>
        <Item title="Max · Unif. (상한)">
          기준값 이상으로 올라갈 때만 표시합니다. RF Reflect(W), Matcher Vpp·Irms에 적용됩니다.
          <Formula>Unif.% = (Max − Min) ÷ (2 × |평균|) × 100</Formula>
        </Item>
        <Item title="Max − Min (상한)">
          분석 구간의 최댓값과 최솟값 차이로 판정합니다. Matcher Vdc(V, 기본 15·30 V), T/V Position(%, 기본 1·2 %)에
          적용됩니다.
          <Formula>편차 = Max − Min</Formula>
        </Item>
      </>
    ),
  },
  {
    id: 'window',
    dot: 'bg-[#2563EB]',
    title: '분석 구간 · RSD',
    summary: '98% 도달 + n초부터, RF Off·RSD 진입 n초 전까지',
    body: (
      <>
        <Item title="구간 시작">
          RF가 Set의 98%에 실제 도달한 시점 + <b>구간 시작</b> 값(기본 3초)부터 정상 방전으로 보고 수집합니다.
        </Item>
        <Item title="구간 종료">
          RF Off 또는 RSD 진입 시점에서 <b>구간 종료</b> 값(기본 1초)만큼 앞에서 멈춥니다.
        </Item>
        <Item title="RSD 판정">
          주방전 Set을 유지하다가 Fwd Set이 0이 아닌 낮은 값으로 내려가면 그 값이 <b>RSD Power</b>입니다. Fwd Act가
          RSD Power ± <b>RSD 판정</b> 값(기본 300W) 안에 들어온 시점부터 벗어난 시점까지가 RSD 시간입니다.
        </Item>
      </>
    ),
  },
  {
    id: 'timeline',
    dot: 'bg-[#059669]',
    title: 'H/W Control · 타임라인',
    summary: '각 부품의 제어 시작·종료 시점을 Step 기준으로 표시',
    body: (
      <>
        <Item title="Start 시점">0.0초 = 해당 Step 시작. 각 가스·T/V·RF가 제어를 시작한 시점입니다.</Item>
        <Item title="End 시점">0.0초 = RF Power Off. 각 부품이 차단된 시점입니다.</Item>
        <Item title="BB Mode (Depo 연속)">
          RF가 꺼지지 않고 다음 Depo Step으로 이어지면(로그의 <b>BB</b> 열 Enable) 행에 <b>BB</b> 배지가 붙고, End는{' '}
          <b>0.0초 = Step 전환 시점</b>으로 계산합니다. 다음 Step에서도 이어지는 가스·T/V는 <b>유지</b>, Power와 바뀐
          Pressure Set은 Set이 다음 Step 값으로 바뀐 시점을 <b>전환 x.x</b>로 표시합니다(미리 바뀌면 음수, Act 도달
          시간은 마우스를 올리면 표시). 다음 Depo의 Start도 이미 켜져 있던
          항목은 <b>유지</b>입니다. 유지·전환 칸은 주의·경보 판정에서 제외됩니다.
        </Item>
      </>
    ),
  },
  {
    id: 'ctcl',
    dot: 'bg-[#7C3AED]',
    title: 'CTCL · 내보내기',
    summary: 'Load/Tune으로 R·X 보간, 표는 엑셀로 복사·다운로드',
    body: (
      <>
        <Item title="CTCL 보간">
          CTCL Matrix 엑셀의 Load/Tune 격자에서 측정 평균 Load/Tune 위치의 R·X를 2차원 선형 보간으로 계산합니다.
          격자와 보간값은 <b>원본 Log Data 탭 맨 위 CTCL 패널</b>을 펼쳐서 확인합니다.
        </Item>
        <Item title="데이터 복사">각 표 오른쪽 위 ‘데이터 복사’를 누르면 엑셀에 바로 붙여 넣을 수 있게 복사됩니다.</Item>
        <Item title="전체 Excel 다운로드">화면 오른쪽 위 버튼으로 모든 표를 시트별로 나눈 엑셀 파일을 받습니다.</Item>
      </>
    ),
  },
  {
    id: 'pepd',
    dot: 'bg-[#059669]',
    title: 'P-EPD · 미분 분석',
    summary: 'Pressure가 더 이상 안 오르는 첫 순간 = Cleaning 끝',
    body: (
      <>
        <Item title="한 줄 원리">
          NF3 Cleaning 중에는 막이 깎이면서 Pressure가 <b>계속 올라갑니다</b>. 막이 다 없어지면 Pressure가{' '}
          <b>평평</b>해집니다. 이 <b className="text-[#059669]">평평해지는 첫 순간</b>이 EPD입니다.
        </Item>
        <EpdFigure />
        <Item title="① Smooth (기본 10초)">
          Pressure를 10초씩 평균 내서 잔떨림을 없앱니다.
        </Item>
        <Item title="② 기울기 = 미분 (기본 30초)">
          평균 Pressure가 30초 동안 얼마나 올랐는지를 30으로 나눕니다. 소수 3자리(ROUND)로 반올림합니다.
          <Formula>기울기 = (지금 평균 − 30초 전 평균) ÷ 30</Formula>
          처음 40초(10 + 30)는 데이터가 모자라서, 모인 데이터만으로 계산한 <b>옅은 점선</b>으로 그립니다. 점선은
          참고용이고 EPD 판정에는 쓰지 않습니다.
        </Item>
        <Item title="③ EPD Time">
          CLN Step 시작 후 <b>Base 100초</b>가 지난 다음, 기울기가 <b>처음 0.000</b>이 되는 시점입니다. Base 전에는
          급상승 구간이라 보지 않습니다.
        </Item>
        <Item title="④ Over Etch">
          EPD 뒤에 조금 더 Cleaning할 시간입니다.
          <Formula>Over Etch 시 = EPD × (1 + Over Etch % ÷ 100)</Formula>
        </Item>
        <Item title="어디서 보나">
          그래프 분석 → A Run 상세 분석의 아래 초록 카드(P-EPD 산출 그래프), B Run 간 비교의 P-EPD 비교 표,
          공정 종합 분석 표의 P-EPD 열. 조건은 그래프 분석 매니저 → P-EPD 산출 설정에서 바꿉니다.
        </Item>
      </>
    ),
  },
];

export const SidebarGuidePanel: React.FC<SidebarGuidePanelProps> = ({ onOpenSettings }) => {
  const [openSection, setOpenSection] = useState<string | null>(null);

  return (
    <div className="flex-1 overflow-y-auto p-2 space-y-1.5 scrollbar-thin text-xs text-[#0F172A] bg-[#E6EBF1]">
      {/* 머리글 */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#0F172A]">
          <BookOpen className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
          <span>공정 분석 가이드</span>
        </div>
        {onOpenSettings && (
          <button
            type="button"
            onClick={onOpenSettings}
            className="flex items-center gap-1 px-1.5 py-[1px] text-[9.5px] text-[#2563EB] hover:bg-blue-100 bg-blue-50 rounded-md border border-blue-200 font-bold cursor-pointer transition-colors"
          >
            <Sliders className="w-3 h-3" />
            분석 설정
          </button>
        )}
      </div>

      {/* 접는 목록: 제목 + 한 줄 요약, 누르면 펼침 */}
      <div className="bg-white rounded-xl border border-slate-300 shadow-2xs divide-y divide-slate-200 overflow-hidden">
        {SECTIONS.map((sec, i) => {
          const open = openSection === sec.id;
          return (
            <div key={sec.id}>
              <button
                type="button"
                onClick={() => setOpenSection(open ? null : sec.id)}
                aria-expanded={open}
                className={`w-full flex items-center gap-1.5 px-2 py-1.5 text-left cursor-pointer transition-colors ${
                  open ? 'bg-slate-50' : 'hover:bg-slate-50'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${sec.dot}`} />
                <span className="flex-1 min-w-0">
                  <span className="block text-[10.5px] font-bold text-[#0F172A] whitespace-nowrap">
                    {i + 1}. {sec.title}
                  </span>
                  <span className="block text-[9px] text-[#64748B] leading-snug">{sec.summary}</span>
                </span>
                <ChevronRight
                  className={`w-3.5 h-3.5 shrink-0 text-[#94A3B8] transition-transform ${open ? 'rotate-90' : ''}`}
                />
              </button>
              {open && <div className="px-2.5 pb-2 pt-1 space-y-1.5 bg-slate-50/60">{sec.body}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
};
