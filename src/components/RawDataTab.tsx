import React, { useState, useMemo, useEffect, useRef } from 'react';
import { changedSince, peekStored, putStored, useStoredState } from '../utils/trendStore';
import {
  AlertTriangle,
  Layers,
  Filter,
  ChevronLeft,
  ChevronRight,
  X,
} from 'lucide-react';
import { AnalysisFileResult, HeaterChannelDef, ParsedLogFile, RawLogRow } from '../types/pecvd';
import { evaluateFind, FindCond, FindField, FindPositionBar, newCond, RawConditionFinder } from './RawConditionFinder';
import { resolveDynamicHeaterChannels } from '../utils/csvParser';
import { detectCleaningSteps, isOnText, rawKey } from '../utils/cleaning';
import { ManagerHeader, ManagerPortal, ManagerSectionTitle } from './ManagerShell';

interface RawDataTabProps {
  /** App이 만든 왼쪽 매니저 자리 (공정 분석 매니저와 같은 위치·모양) */
  managerHost?: HTMLElement | null;
  files: ParsedLogFile[];
  results?: AnalysisFileResult[];
  selectedRunIdx?: number | null;
  /** Log 분석 매니저에서 볼 Run(파일) 바꾸기 */
  onSelectRunIdx?: (idx: number | null) => void;
}

interface GasDef {
  key: string;
  name: string;
  setGetter: (r: RawLogRow) => number;
  actGetter: (r: RawLogRow) => number;
  unit: string;
}

const CANDIDATE_GASES: GasDef[] = [
  { key: 'pyroSiH4', name: 'SiH4', setGetter: r => r.pyroSiH4Set, actGetter: r => r.pyroSiH4, unit: 'sccm' },
  { key: 'pyroN2O', name: 'N2O', setGetter: r => r.pyroN2OSet, actGetter: r => r.pyroN2O, unit: 'sccm' },
  { key: 'pyroNH3', name: 'NH3', setGetter: r => r.pyroNH3Set, actGetter: r => r.pyroNH3, unit: 'sccm' },
  { key: 'pyroPN2', name: 'PN2', setGetter: r => r.pyroPN2Set, actGetter: r => r.pyroPN2, unit: 'sccm' },
  { key: 'pyroAr', name: 'Ar', setGetter: r => r.pyroArSet, actGetter: r => r.pyroAr, unit: 'sccm' },
  { key: 'pyroH2', name: 'H2', setGetter: r => r.pyroH2Set, actGetter: r => r.pyroH2, unit: 'sccm' },
  { key: 'oxyNF3', name: 'Oxy.NF3', setGetter: r => r.oxyNF3Set, actGetter: r => r.oxyNF3, unit: 'sccm' },
  { key: 'oxyAr', name: 'Oxy.Ar', setGetter: r => r.oxyArSet, actGetter: r => r.oxyAr, unit: 'sccm' },
];

const ROW_HEIGHT = 30; // Pixel-precise row height
// 열 너비: Step & Time 5열은 각자 너비, 나머지 묶음(Gas·Lift·T/V·Matcher·RF·Susceptor)의 모든 열은 같은 너비
const STEP_TIME_COL_WIDTHS = [140, 45, 45, 45, 60, 30]; // Time, Step Time, All Time, Time Set, Name, No.
// Step & Time 6열 틀 고정: 각 열의 왼쪽 위치(px) = 앞 열 너비의 합
const STEP_TIME_STICKY_LEFT = STEP_TIME_COL_WIDTHS.map((_, i) => STEP_TIME_COL_WIDTHS.slice(0, i).reduce((a, b) => a + b, 0));
const stickyStyle = (i: number): React.CSSProperties => ({ position: 'sticky', left: STEP_TIME_STICKY_LEFT[i] });
const UNIFORM_COL_WIDTH = 54;

/** T/V Mode 짧은 표시: PRESSURE → PRESS, POSITION → POS (원래 값은 툴팁) */
const shortTvMode = (m: string): string => {
  const u = (m || '').toUpperCase();
  if (u.includes('PRESS')) return 'PRESS';
  if (u.includes('POS')) return 'POS';
  return m || '-';
};
const OVERSCAN = 25;   // Pre-rendered buffer rows above & below viewport for 60fps scrolling

// ============================================================================
// [공정 종합 분석] 100% 동일한 삼성/SK하이닉스 실무 엔지니어링 엑셀 그리드 스타일 상수
// ============================================================================
// 표 머리 색: 공정 종합분석과 같은 규칙 (src/utils/tableTints.ts)
import {
  TINT_FIXED_TH1, TINT_FIXED_TH2, TINT_RF_TH1, TINT_RF_TH2, TINT_PRES_TH1, TINT_PRES_TH2,
  TINT_LIFT_TH1, TINT_LIFT_TH2, TINT_MATCHER_TH1, TINT_MATCHER_TH2, TINT_GAS_TH1, TINT_GAS_TH2,
  TINT_HEAT_TH1, TINT_HEAT_TH2, TINT_RPSC_TH1, TINT_RPSC_TH2,
} from '../utils/tableTints';

/**
 * Utility helper to format numbers with thousand-separator commas
 * and optional fixed decimal places.
 */
const fmtNum = (val: number | null | undefined, decimals?: number): string => {
  if (val === null || val === undefined || isNaN(val)) return '-';
  if (decimals !== undefined && decimals > 0) {
    return val.toLocaleString(undefined, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }
  return Math.round(val).toLocaleString();
};

export const RawDataTab: React.FC<RawDataTabProps> = ({
  files,
  results = [],
  selectedRunIdx = null,
  onSelectRunIdx,
  managerHost = null,
}) => {
  // 탭을 다녀와도 그대로 유지되도록 화면 밖 보관소에 저장 (useStoredState)
  const [searchTerm, setSearchTerm] = useStoredState<string>('raw:search', '');
  const [selectedStepFilter, setSelectedStepFilter] = useStoredState<string>('raw:step', 'all');
  // 마우스로 클릭해 선택한 행 (파란 테두리 + 연한 파란 배경, 다시 클릭하면 해제)
  const [selectedRowIndex, setSelectedRowIndex] = useStoredState<number | null>('raw:row', null);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useStoredState<boolean>('raw:sidebar', false);

  // Virtual Scrolling State
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useStoredState<number>('raw:scrollTop', 0);
  const [viewportHeight, setViewportHeight] = useState<number>(600);

  // Link active file with selected Run in '공정 분석 매니저'
  const activeFile = useMemo(() => {
    if (selectedRunIdx !== null && results && results[selectedRunIdx]) {
      const targetFileId = results[selectedRunIdx].fileId;
      const matched = files.find(f => f.id === targetFileId);
      if (matched) return matched;
    }
    if (selectedRunIdx !== null && files[selectedRunIdx]) {
      return files[selectedRunIdx];
    }
    return files[0] || null;
  }, [files, results, selectedRunIdx]);

  // When activeFile changes via '공정 분석 매니저', reset step filter to 'all'
  //  - 탭을 다녀왔을 때(같은 파일)는 그대로 두고, 실제로 파일이 바뀌었을 때만 초기화
  useEffect(() => {
    if (!changedSince('raw:file', activeFile?.id)) return;
    setSelectedStepFilter('all');
    setSelectedRowIndex(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFile?.id]);

  // Measure container viewport height
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      if (el.clientHeight > 0) {
        setViewportHeight(el.clientHeight);
      }
    };
    updateSize();
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  // 파일·검색어가 바뀌면 맨 위로 (Step 선택은 아래에서 해당 Step 첫 행으로 이동)
  useEffect(() => {
    if (!changedSince('raw:fileSearch', [activeFile?.id, searchTerm])) return;
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
      containerRef.current.scrollLeft = 0;
    }
    setScrollTop(0);
    putStored('raw:scrollLeft', 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFile?.id, searchTerm]);

  // Helper to test if a column is present in the uploaded file header
  const hasCol = (name: string): boolean => {
    if (!activeFile || !activeFile.headers) return false;
    const cleanTarget = name.toLowerCase().replace(/[\s._\-\/\(\)]/g, '');
    return activeFile.headers.some(h => {
      const cleanHeader = h.toLowerCase().replace(/[\s._\-\/\(\)]/g, '');
      return cleanHeader === cleanTarget;
    });
  };

  // Match both Velocity and typo Velcovity
  const hasLiftVel = useMemo(() =>
    hasCol('Lift Velocity') || hasCol('Lift Velcovity') || hasCol('Lift Vel') || hasCol('Lift Speed') || hasCol('LiftVelocity') || hasCol('LiftVelcovity'),
    [activeFile]
  );
  const hasLiftAcc = useMemo(() =>
    hasCol('Lift Acc/Dec') || hasCol('Lift ACC/DCC') || hasCol('Lift Acc') || hasCol('Lift Acceleration') || hasCol('Lift AccDec'),
    [activeFile]
  );
  // Dynamically resolve heater zones for the active file (matches IntegratedDashboard dynamic detection)
  const activeHeaterZones = useMemo<HeaterChannelDef[]>(() => {
    if (!activeFile) return [];

    const isExcluded = (name: string) => {
      const l = name.toLowerCase().trim();
      return /\b(tv\d*|t\/v\d*|throttle|rpsc)\b/i.test(l) || l.startsWith('tv') || l.includes('rpsc') || l.includes('throttle');
    };

    // 1. From activeFile's parsed heaterChannelDefs
    if (activeFile.heaterChannelDefs && activeFile.heaterChannelDefs.length > 0) {
      const valid = activeFile.heaterChannelDefs.filter(d => !isExcluded(d.name));
      if (valid.length > 0) return valid;
    }

    // 2. From matching result's dynamicHeaterDefs
    const matchedResult = results?.find(r => r.fileId === activeFile.id);
    if (matchedResult?.dynamicHeaterDefs && matchedResult.dynamicHeaterDefs.length > 0) {
      const valid = matchedResult.dynamicHeaterDefs.filter(d => !isExcluded(d.name));
      if (valid.length > 0) return valid;
    }

    // 3. Fallback: discover dynamically from activeFile.headers
    if (activeFile.headers && activeFile.headers.length > 0) {
      const res = resolveDynamicHeaterChannels(activeFile.headers);
      if (res.discoveredHeaters && res.discoveredHeaters.length > 0) {
        const valid = res.discoveredHeaters.filter(d => !isExcluded(d.name));
        if (valid.length > 0) return valid;
      }
    }

    // 4. Default 5 standard zones fallback
    return [
      { id: 'gate_in_1', name: 'GateIn1', rawSetName: 'Gate In 1 Set', rawActName: 'Gate In 1' },
      { id: 'gate_out_2', name: 'GateOut2', rawSetName: 'Gate Out 2 Set', rawActName: 'Gate Out 2' },
      { id: 'win_in_3', name: 'WinIn3', rawSetName: 'Window In 3 Set', rawActName: 'Window In 3' },
      { id: 'win_out_4', name: 'WinOut4', rawSetName: 'Window Out 4 Set', rawActName: 'Window Out 4' },
      { id: 'side_in_5', name: 'SideIn5', rawSetName: 'Side 1 In 5 Set', rawActName: 'Side 1 In 5' },
    ];
  }, [activeFile, results]);

  // NF3 Cleaning Log: CLN Step(★) · RPSC 열 묶음 (NF3 Gas를 쓰는 Log만)
  const clnSteps = useMemo(() => new Set(activeFile ? detectCleaningSteps(activeFile) : []), [activeFile]);
  const rpsc = useMemo(() => {
    if (!activeFile || !activeFile.rows.some(r => (r.oxyNF3Set ?? 0) > 0)) return null;
    return {
      kOn: rawKey(activeFile, 'RPSC On Set', 'RPSC On'),
      kPlasma: rawKey(activeFile, 'RPSC Plasma ON', 'RPSC Plasma'),
    };
  }, [activeFile]);
  const RPSC_N = rpsc ? 4 : 0;
  const onOff = (r: RawLogRow, k: string | null | undefined): string | null => (k ? (isOnText(r.allValues?.[k]) ? 'On' : 'Off') : null);

  const getZoneValues = (row: RawLogRow, zone: HeaterChannelDef) => {
    // 1. Try row.dynamicHeaters
    let setVal: number | null = row.dynamicHeaters?.[zone.name]?.set ?? null;
    let actVal: number | null = row.dynamicHeaters?.[zone.name]?.act ?? null;

    // If not found by exact name, try case-insensitive / normalized lookup in dynamicHeaters
    if ((setVal === null && actVal === null) && row.dynamicHeaters) {
      const targetKey = zone.name.toLowerCase().replace(/[\s._\-]/g, '');
      for (const [k, v] of Object.entries(row.dynamicHeaters)) {
        if (k.toLowerCase().replace(/[\s._\-]/g, '') === targetKey) {
          setVal = v.set;
          actVal = v.act;
          break;
        }
      }
    }

    // 2. Try rawSetName / rawActName from allValues
    if ((setVal === null || isNaN(setVal)) && zone.rawSetName && row.allValues) {
      const raw = row.allValues[zone.rawSetName];
      if (raw !== undefined && raw !== null && raw !== '') {
        const parsed = parseFloat(String(raw).replace(/,/g, ''));
        if (!isNaN(parsed)) setVal = parsed;
      }
    }
    if ((actVal === null || isNaN(actVal)) && zone.rawActName && row.allValues) {
      const raw = row.allValues[zone.rawActName];
      if (raw !== undefined && raw !== null && raw !== '') {
        const parsed = parseFloat(String(raw).replace(/,/g, ''));
        if (!isNaN(parsed)) actVal = parsed;
      }
    }

    // 3. Direct lookup in allValues using common patterns if rawSetName/rawActName weren't paired
    if ((setVal === null || isNaN(setVal)) && row.allValues) {
      const possibleSetKeys = [
        `${zone.name} Set`,
        `${zone.name}Set`,
        `${zone.name} (Set)`,
        `${zone.name} [Set]`,
        `${zone.name}_Set`,
        `${zone.name} SV`,
      ];
      for (const key of possibleSetKeys) {
        if (row.allValues[key] !== undefined && row.allValues[key] !== null && row.allValues[key] !== '') {
          const parsed = parseFloat(String(row.allValues[key]).replace(/,/g, ''));
          if (!isNaN(parsed)) {
            setVal = parsed;
            break;
          }
        }
      }
    }
    if ((actVal === null || isNaN(actVal)) && row.allValues) {
      const possibleActKeys = [
        zone.name,
        `${zone.name} Act`,
        `${zone.name}Act`,
        `${zone.name} (Act)`,
        `${zone.name}_Act`,
        `${zone.name} PV`,
        `${zone.name} Real`,
      ];
      for (const key of possibleActKeys) {
        if (row.allValues[key] !== undefined && row.allValues[key] !== null && row.allValues[key] !== '') {
          const parsed = parseFloat(String(row.allValues[key]).replace(/,/g, ''));
          if (!isNaN(parsed)) {
            actVal = parsed;
            break;
          }
        }
      }
    }

    // 4. Fallback for standard 5 zones by name matching
    const l = zone.name.toLowerCase().replace(/[\s._\-]/g, '');
    if (setVal === null || isNaN(setVal)) {
      if (l.includes('gate') && (l.includes('1') || l.includes('in'))) setVal = row.gateIn1Set || null;
      else if (l.includes('gate') && (l.includes('2') || l.includes('out'))) setVal = row.gateOut2Set || null;
      else if ((l.includes('win') || l.includes('window')) && (l.includes('3') || l.includes('in'))) setVal = row.windowIn3Set || null;
      else if ((l.includes('win') || l.includes('window')) && (l.includes('4') || l.includes('out'))) setVal = row.windowOut4Set || null;
      else if (l.includes('side') || l.includes('5')) setVal = row.side1In5Set || null;
    }
    if (actVal === null || isNaN(actVal)) {
      if (l.includes('gate') && (l.includes('1') || l.includes('in'))) actVal = row.gateIn1 || null;
      else if (l.includes('gate') && (l.includes('2') || l.includes('out'))) actVal = row.gateOut2 || null;
      else if ((l.includes('win') || l.includes('window')) && (l.includes('3') || l.includes('in'))) actVal = row.windowIn3 || null;
      else if ((l.includes('win') || l.includes('window')) && (l.includes('4') || l.includes('out'))) actVal = row.windowOut4 || null;
      else if (l.includes('side') || l.includes('5')) actVal = row.side1In5 || null;
    }

    // 5. In case Set is 0 / empty in PLC logs, Set point is nominal temperature (equals Act)
    if ((setVal === null || setVal === 0 || isNaN(setVal)) && actVal !== null && !isNaN(actVal) && actVal > 0) {
      setVal = actVal;
    }

    return { setVal, actVal };
  };

  // Dynamically filter ONLY gases that were actually used (Set > 0 or Act >= 1 in any row)
  const usedGases = useMemo(() => {
    if (!activeFile) return [];
    return CANDIDATE_GASES.filter(g => {
      return activeFile.rows.some(r => g.setGetter(r) > 0 || g.actGetter(r) >= 1);
    });
  }, [activeFile]);

  const filteredRows = useMemo(() => {
    if (!activeFile) return [];
    let rows = activeFile.rows;

    // Step 선택은 행을 걸러내지 않고 해당 Step 위치로 이동만 한다
    // → 마우스 휠로 직전·다음 Step 로그를 이어서 볼 수 있음

    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase();
      rows = rows.filter(r =>
        r.stepName.toLowerCase().includes(q) ||
        r.timeStr.toLowerCase().includes(q) ||
        r.step.toString().includes(q) ||
        r.rfOn.toLowerCase().includes(q) ||
        (r.tvCtrlModeSet || r.tvCtrlMode || '').toLowerCase().includes(q)
      );
    }

    return rows;
  }, [activeFile, searchTerm]);

  // 선택한 Step 번호와, 그 Step이 차지하는 행 수
  const selectedStepNum = selectedStepFilter === 'all' ? null : parseInt(selectedStepFilter, 10);
  const selectedStepRowCount = useMemo(
    () => (selectedStepNum === null ? 0 : filteredRows.reduce((n, r) => n + (r.step === selectedStepNum ? 1 : 0), 0)),
    [filteredRows, selectedStepNum]
  );

  // Step을 고르면 그 Step의 첫 행이 표 맨 위(머리글 바로 아래)에 오도록 이동
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    if (!changedSince('raw:stepScroll', [selectedStepFilter, activeFile?.id])) return;
    let top = 0;
    if (selectedStepNum !== null) {
      const first = filteredRows.findIndex(r => r.step === selectedStepNum);
      if (first >= 0) top = first * ROW_HEIGHT;
    }
    el.scrollTop = top;
    setScrollTop(top);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedStepFilter, activeFile?.id]);

  // ───────────────────────────────────────────────────────────
  // 조건 찾기: 항목 목록 (지금 파일에 있는 열만), 조건 평가, 구간 이동
  // ───────────────────────────────────────────────────────────
  const findFields = useMemo<FindField[]>(() => {
    if (!activeFile) return [];
    const f: FindField[] = [];
    const num = (key: string, label: string, group: string, unit: string, get: (r: RawLogRow) => number | null | undefined, hlKey = key) =>
      f.push({ key, label, group, unit, kind: 'num', hlKey, get: r => { const v = get(r); return v === null || v === undefined || !Number.isFinite(v) ? null : v; } });
    /** Set 대비 |편차|(%) — Set이 0보다 클 때만 */
    const devPct = (key: string, label: string, group: string, set: (r: RawLogRow) => number | null, act: (r: RawLogRow) => number | null, hlKey: string, guard?: (r: RawLogRow) => boolean) =>
      f.push({
        key, label, group, unit: '%', kind: 'num', hlKey,
        get: r => {
          if (guard && !guard(r)) return null;
          const sv = set(r);
          const av = act(r);
          if (sv === null || av === null || !(sv > 0) || !Number.isFinite(av)) return null;
          return (Math.abs(av - sv) / sv) * 100;
        },
      });
    // Step
    num('stepTime', 'Step Time', 'Step', 's', r => r.stepTime);
    num('allTime', 'All Time', 'Step', 's', r => r.stepAllTime);
    num('step', 'Step No.', 'Step', '', r => r.step);
    // Gas
    usedGases.forEach(g => {
      num(`gas:${g.key}:set`, `${g.name} Set`, 'Process Gas', 'sccm', g.setGetter);
      num(`gas:${g.key}:act`, `${g.name} Act`, 'Process Gas', 'sccm', g.actGetter);
      devPct(`gas:${g.key}:dev`, `${g.name} |편차|`, 'Process Gas', r => g.setGetter(r), r => g.actGetter(r), `gas:${g.key}:act`);
    });
    // RPSC (NF3 Cleaning Log)
    if (rpsc) {
      if (rpsc.kOn) f.push({ key: 'rpscOn', label: 'RPSC On Set', group: 'RPSC', kind: 'text', hlKey: 'rpscOn', options: ['On', 'Off'], get: r => onOff(r, rpsc.kOn) });
      if (rpsc.kPlasma) f.push({ key: 'rpscPlasma', label: 'RPSC Plasma ON', group: 'RPSC', kind: 'text', hlKey: 'rpscPlasma', options: ['On', 'Off'], get: r => onOff(r, rpsc.kPlasma) });
      num('rpscFwd', 'RPSC Forward', 'RPSC', 'W', r => r.rpscForward);
      num('rpscRef', 'RPSC Reflect', 'RPSC', 'W', r => r.rpscReflect);
    }
    // Lift
    num('spSet', 'Spacing Set', 'Lift Spacing', 'mils', r => r.liftSpacingSet);
    num('spAct', 'Spacing Act', 'Lift Spacing', 'mils', r => r.liftSpacing);
    devPct('spDev', 'Spacing |편차|', 'Lift Spacing', r => r.liftSpacingSet, r => r.liftSpacing, 'spAct');
    if (hasLiftVel) num('liftVel', 'Lift Velocity', 'Lift Spacing', 'mils/sec', r => r.liftVelocity);
    if (hasLiftAcc) num('liftAcc', 'Lift Acc/Dec', 'Lift Spacing', 'mils/sec²', r => r.liftAccDec);
    // T/V
    f.push({ key: 'tvMode', label: 'T/V Mode', group: 'T/V & Pressure', kind: 'text', hlKey: 'tvMode', options: ['PRESS', 'POS', 'OPEN'], get: r => shortTvMode(r.tvCtrlModeSet || r.tvCtrlMode || '') });
    num('pSet', 'Press Set', 'T/V & Pressure', 'mTorr', r => r.tvPressureSet);
    num('pAct', 'Press Act', 'T/V & Pressure', 'mTorr', r => r.tvPressure);
    devPct('pDev', 'Press |편차|', 'T/V & Pressure', r => r.tvPressureSet, r => r.tvPressure, 'pAct', r => {
      const m = shortTvMode(r.tvCtrlModeSet || r.tvCtrlMode || '');
      return m === 'PRESS' || m === '-';
    });
    num('posSet', 'Pos Set', 'T/V & Pressure', '%', r => r.tvPositionSet);
    num('posAct', 'Pos Act', 'T/V & Pressure', '%', r => r.tvPosition);
    // Matcher
    num('load', 'Load', 'Matcher', '%', r => r.matcherLoad);
    num('tune', 'Tune', 'Matcher', '%', r => r.matcherTune);
    num('vpp', 'Vpp', 'Matcher', 'V', r => r.matcherVpp);
    num('irms', 'Irms', 'Matcher', 'A', r => r.matcherIrms);
    num('vdc', 'Vdc', 'Matcher', 'V', r => r.matcherDCBias);
    // RF
    f.push({ key: 'rfOn', label: 'RF On', group: 'RF Power', kind: 'text', hlKey: 'rfOn', options: ['On', 'Off'], get: r => r.rfOn || null });
    num('fwdSet', 'Fwd Set', 'RF Power', 'W', r => r.rfForwardSetValue);
    num('fwdSetA', 'Fwd Set(A)', 'RF Power', 'W', r => r.rfForwardSetValueAct);
    num('fwdAct', 'Fwd Act', 'RF Power', 'W', r => r.rfForwardPowerAct);
    devPct('fwdDev', 'Fwd |편차|', 'RF Power', r => (r.rfForwardSetValue > 0 ? r.rfForwardSetValue : r.rfForwardSetValueAct), r => r.rfForwardPowerAct, 'fwdAct');
    num('refl', 'Reflect', 'RF Power', 'W', r => r.rfReflectPower);
    // Heater (|Act − Set| 온도차 ℃)
    activeHeaterZones.forEach(z => {
      const zk = z.id || z.name;
      num(`heat:${zk}:set`, `${z.name} Set`, 'Susceptor 온도', '℃', r => getZoneValues(r, z).setVal);
      num(`heat:${zk}:act`, `${z.name}`, 'Susceptor 온도', '℃', r => getZoneValues(r, z).actVal);
      f.push({
        key: `heat:${zk}:diff`, label: `${z.name} |온도차|`, group: 'Susceptor 온도', unit: '℃', kind: 'num', hlKey: `heat:${zk}:act`,
        get: r => {
          const { setVal, actVal } = getZoneValues(r, z);
          if (setVal === null || actVal === null || !(setVal > 0) || !Number.isFinite(actVal)) return null;
          return Math.abs(actVal - setVal);
        },
      });
    });
    return f;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFile, usedGases, activeHeaterZones, hasLiftVel, hasLiftAcc, rpsc]);

  const [findConds, setFindConds] = useStoredState<FindCond[]>('raw:findConds', () => [newCond('refl', '>=', '')]);
  const [findJoin, setFindJoin] = useStoredState<'and' | 'or'>('raw:findJoin', 'and');
  const [findStepOnly, setFindStepOnly] = useStoredState<boolean>('raw:findStepOnly', false);
  const [curSeg, setCurSeg] = useStoredState<number>('raw:curSeg', -1);

  // 선택 Step 안에서만 찾을 때의 위치 범위
  const findScope = useMemo<[number, number] | null>(() => {
    if (!findStepOnly || selectedStepNum === null) return null;
    const first = filteredRows.findIndex(r => r.step === selectedStepNum);
    if (first < 0) return [0, 0];
    let last = first;
    while (last + 1 < filteredRows.length && filteredRows[last + 1].step === selectedStepNum) last++;
    return [first, last + 1];
  }, [findStepOnly, selectedStepNum, filteredRows]);

  const findResult = useMemo(
    () => evaluateFind(filteredRows, findFields, findConds, findJoin, findScope),
    [filteredRows, findFields, findConds, findJoin, findScope]
  );
  // 조건·파일이 바뀌면 현재 구간 표시 초기화
  //  - 탭을 다녀왔을 때는 결과가 같으므로 현재 구간 유지
  useEffect(() => {
    if (!changedSince('raw:findKey', [activeFile?.id, searchTerm, selectedStepFilter, findConds, findJoin, findStepOnly])) return;
    setCurSeg(-1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [findResult]);

  // 탭에 다시 들어오면 떠나기 전 스크롤 위치(세로·가로) 복원
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const top = peekStored<number>('raw:scrollTop') ?? 0;
    const left = peekStored<number>('raw:scrollLeft') ?? 0;
    if (top > 0) el.scrollTop = top;
    if (left > 0) el.scrollLeft = left;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 강조할 칸 키 (조건에 쓰인 항목) */
  const hlKeys = useMemo(() => {
    const set = new Set<string>();
    if (findResult.hits) {
      findConds.forEach(c => {
        const fd = findFields.find(x => x.key === c.fieldKey);
        if (fd) set.add(fd.hlKey);
      });
    }
    return set;
  }, [findResult, findConds, findFields]);

  const stepBounds = useMemo(() => {
    const out: { pos: number; step: number; name: string }[] = [];
    for (let i = 1; i < filteredRows.length; i++) {
      if (filteredRows[i].step !== filteredRows[i - 1].step) out.push({ pos: i, step: filteredRows[i].step, name: filteredRows[i].stepName });
    }
    return out;
  }, [filteredRows]);


  /** 구간으로 이동: 시작 행이 표 위에서 3번째 줄쯤 오도록 + 첫 행 선택 + 강조 칸이 보이도록 가로 이동 */
  const goSeg = (i: number) => {
    const segs = findResult.segments;
    if (i < 0 || i >= segs.length) return;
    const pos = segs[i].startPos;
    const el = containerRef.current;
    const top = Math.max(0, pos - 3) * ROW_HEIGHT;
    if (el) el.scrollTop = top;
    setScrollTop(top);
    setCurSeg(i);
    const rowIdx = filteredRows[pos]?.rowIndex ?? null;
    setSelectedRowIndex(rowIdx);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const c = containerRef.current;
      if (!c || rowIdx === null) return;
      const cell = c.querySelector<HTMLElement>(`tr[data-row="${rowIdx}"] td.raw-hit-cell`);
      if (!cell) return;
      const stickyW = STEP_TIME_COL_WIDTHS.reduce((a, b) => a + b, 0);
      const left = cell.offsetLeft;
      const right = left + cell.offsetWidth;
      if (left < c.scrollLeft + stickyW || right > c.scrollLeft + c.clientWidth) {
        c.scrollLeft = Math.max(0, left - stickyW - 80);
      }
    }));
  };
  const goNext = () => {
    const segs = findResult.segments;
    if (segs.length === 0) return;
    if (curSeg < 0) {
      const topPos = Math.floor(scrollTop / ROW_HEIGHT);
      const idx = segs.findIndex(sg => sg.startPos >= topPos);
      goSeg(idx >= 0 ? idx : 0);
    } else goSeg((curSeg + 1) % segs.length);
  };
  const goPrev = () => {
    const segs = findResult.segments;
    if (segs.length === 0) return;
    if (curSeg < 0) {
      const topPos = Math.floor(scrollTop / ROW_HEIGHT);
      let idx = -1;
      segs.forEach((sg, k) => { if (sg.startPos < topPos) idx = k; });
      goSeg(idx >= 0 ? idx : segs.length - 1);
    } else goSeg((curSeg - 1 + segs.length) % segs.length);
  };

  // Virtual Window Calculation
  const totalCount = filteredRows.length;
  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endIndex = Math.min(totalCount, Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN);

  const visibleRows = useMemo(() => {
    return filteredRows.slice(startIndex, endIndex);
  }, [filteredRows, startIndex, endIndex]);

  const topSpacerHeight = startIndex * ROW_HEIGHT;
  const bottomSpacerHeight = Math.max(0, (totalCount - endIndex) * ROW_HEIGHT);

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    setScrollTop(e.currentTarget.scrollTop);
    putStored('raw:scrollLeft', e.currentTarget.scrollLeft);
  };

  if (!activeFile) {
    return (
      <div className="p-16 text-center text-[#64748B] bg-white border border-slate-400 rounded-2xl shadow-xs">
        공정 Run 데이터가 없습니다. 좌측 '공정 분석 매니저'에서 파일을 등록해주세요.
      </div>
    );
  }

  // T/V Active 제어: Pressure인 경우 소숫점 없이 천자리 콤마 표시
  const renderActiveTVControl = (r: RawLogRow) => {
    const mode = (r.tvCtrlModeSet || r.tvCtrlMode || '').toUpperCase();
    if (mode.includes('PRESS')) {
      const pressVal = Math.round(r.tvPressure).toLocaleString();
      return (
        <span className="text-[#115E59] font-bold" title="Pressure 제어 모드 (정수)">
          {pressVal}<span className="ml-px text-[9px] text-[#0F766E] font-sans font-semibold">(P)</span>
        </span>
      );
    }
    if (mode.includes('POS')) {
      const posVal = fmtNum(r.tvPosition, 1);
      return (
        <span className="text-[#115E59] font-bold" title="Position 제어 모드 (T/V 위치 %)">
          {posVal}%{/* '%'로 Position 값임을 구분 (Pressure는 '(P)'), 64px 칸에서 잘리지 않도록 '(Pos)' 생략 */}
        </span>
      );
    }
    if (mode.includes('OPEN')) {
      return (
        <span className="text-[#115E59] font-bold" title="Valve Open">
          OPEN
        </span>
      );
    }
    return (
      <span className="text-[#115E59] font-bold">
        {r.tvPressure > 0 ? `${Math.round(r.tvPressure).toLocaleString()} (P)` : `${fmtNum(r.tvPosition, 1)}%`}
      </span>
    );
  };

  return (
    <div className="flex flex-col lg:flex-row gap-2 items-start w-full">
      {/* 1. Log 분석 매니저: 화면 왼쪽 끝 전체 높이 패널 (공정 분석 매니저와 같은 틀) */}
      <ManagerPortal
        host={managerHost}
        collapsed={isSidebarCollapsed}
        dataAttr="data-log-manager"
        header={
          <ManagerHeader
            icon={<Layers className="w-3.5 h-3.5" />}
            title="Log 분석 매니저"
            collapsed={isSidebarCollapsed}
            onToggleCollapse={() => setIsSidebarCollapsed(v => !v)}
          />
        }
      >
            <div className="p-2.5 flex flex-col gap-3 overflow-y-auto overflow-x-hidden flex-1 min-h-0 text-xs scrollbar-thin [&>*]:shrink-0">
              {/* 1. 볼 Run 선택 (Recipe 이름 한 줄) */}
              <div className="space-y-1">
              <ManagerSectionTitle>1. Recipe 지정</ManagerSectionTitle>
              <select
                aria-label="볼 Run 선택"
                value={activeFile.id}
                onChange={e => {
                  const fid = e.target.value;
                  // 공정 종합 분석과 같은 선택 상태(selectedRunIdx)를 바꿈: 그 파일의 첫 분석 결과, 없으면 파일 순서
                  const ri = results.findIndex(r => r.fileId === fid);
                  onSelectRunIdx?.(ri >= 0 ? ri : files.findIndex(f => f.id === fid));
                }}
                className="w-full px-1 py-1 bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg shadow-2xs text-[11px] font-bold text-[#0F172A] truncate cursor-pointer focus:outline-none focus:border-[#2563EB]"
                title={`${activeFile.meta.recipeName || activeFile.fileName} (${activeFile.rows.length.toLocaleString()}행) · 눌러서 다른 Run 보기`}
              >
                {files.map((f, i) => (
                  <option key={f.id} value={f.id}>
                    #{i + 1} {f.meta.recipeName || f.fileName}
                  </option>
                ))}
              </select>
              </div>

              {/* 1-3. 조건 찾기 (값 조건으로 행 찾기 → 표에 강조·이동) */}
              <RawConditionFinder
                fields={findFields}
                conds={findConds}
                onChangeConds={setFindConds}
                join={findJoin}
                onChangeJoin={setFindJoin}
                segments={findResult.segments}
                hitRows={findResult.hitRows}
                totalRows={filteredRows.length}
                currentSeg={curSeg}
                onGo={goSeg}
                onNext={goNext}
                onPrev={goPrev}
                onClear={() => {
                  // 지우기: 조건 1개(값 비움)와 '그리고'로 처음 상태로
                  setFindConds([newCond(findConds[0]?.fieldKey ?? 'refl', findConds[0]?.op ?? '>=', '')]);
                  setFindJoin('and');
                  setCurSeg(-1);
                }}
                stepScope={selectedStepNum !== null ? { step: selectedStepNum, on: findStepOnly, onToggle: setFindStepOnly } : null}
              />

              {/* 1-4. Step 필터 & Step 별 요약: 남는 세로 공간을 모두 사용 */}
              <div className="!shrink flex-1 min-h-[120px] flex flex-col gap-1">
                <ManagerSectionTitle
                  right={selectedStepFilter !== 'all' ? (
                    <button
                      onClick={() => setSelectedStepFilter('all')}
                      className="text-[10px] font-semibold text-[#2563EB] hover:underline cursor-pointer whitespace-nowrap"
                    >
                      전체 보기
                    </button>
                  ) : undefined}
                >
                  3. Step 선택 ({activeFile.stepsSummary.length})
                </ManagerSectionTitle>

                {/* All Steps Row Button */}
                <button
                  type="button"
                  onClick={() => setSelectedStepFilter('all')}
                  className={`w-full px-1.5 py-1 rounded-lg border text-left transition-all flex items-center justify-between cursor-pointer text-[11px] ${
                    selectedStepFilter === 'all'
                      ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8] font-bold shadow-xs'
                      : 'bg-white border-slate-300 hover:bg-[#F1F5F9] text-[#334155]'
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`text-[9px] font-bold px-1 py-0.5 rounded ${
                        selectedStepFilter === 'all'
                          ? 'bg-[#2563EB] text-white'
                          : 'bg-slate-200 text-[#475569]'
                      }`}
                    >
                      ALL
                    </span>
                    <span>전체 Step</span>
                  </div>
                  <span className="font-mono text-[10px] text-[#64748B]">
                    {activeFile.rows.length.toLocaleString()}행
                  </span>
                </button>

                {/* Vertical Step Items: Ultra-dense single-line layout */}
                <div className="flex-1 min-h-0 space-y-1 overflow-y-auto pr-0.5 scrollbar-thin">
                  {activeFile.stepsSummary.map(s => {
                    const isSelected = selectedStepFilter === s.step.toString();
                    return (
                      <button
                        key={s.step}
                        type="button"
                        onClick={() => setSelectedStepFilter(s.step.toString())}
                        className={`w-full px-1.5 py-1 rounded-lg border text-left transition-all flex items-center justify-between cursor-pointer text-[11px] ${
                          isSelected
                            ? 'bg-[#EFF6FF] border-[#2563EB] ring-1 ring-[#2563EB] text-[#1D4ED8] font-bold shadow-xs'
                            : 'bg-white border-slate-300 hover:bg-[#F1F5F9] text-[#334155]'
                        }`}
                        title={`Step ${s.step}: ${s.stepName} (${s.rowCount.toLocaleString()}행, ${s.durationSec}s, ${s.startElapsedSec}s ~ ${s.endElapsedSec}s)`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`text-[9px] font-mono font-bold px-1 py-0.5 rounded shrink-0 ${
                              isSelected
                                ? 'bg-[#2563EB] text-white'
                                : 'bg-slate-200 text-[#2563EB]'
                            }`}
                          >
                            S{s.step}
                          </span>
                          <span className="truncate text-[11px] font-medium text-[#0F172A]">
                            {clnSteps.has(s.step) && <span className="text-[#0284C7] mr-0.5" title="CLN Main Step (NF3 Cleaning)">★</span>}
                            {s.stepName}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono text-[#64748B] shrink-0 ml-1">
                          {s.durationSec}s
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 1-5. Gas Auto-Filter Info (Compact single-line pill) */}
              {usedGases.length > 0 && (
                <div
                  className="px-2 py-1 bg-[#FBF2DE] border border-[#F3DFB4] rounded-lg text-[10px] text-[#78350F] flex items-center justify-between"
                  title={`사용 Gas: ${usedGases.map(g => g.name).join(', ')}`}
                >
                  <span className="font-bold flex items-center gap-1 text-[#78350F]">
                    <Filter className="w-2.5 h-2.5 text-[#EA580C]" />
                    Gas ({usedGases.length})
                  </span>
                  <span className="font-mono font-semibold truncate max-w-[80px]">
                    {usedGases.map(g => g.name).join(', ')}
                  </span>
                </div>
              )}
            </div>
      </ManagerPortal>

      {/* 2. Right Content: Raw Data Table (공정 종합 분석과 100% 동일한 고밀도 엑셀 그리드 스타일) */}
      <div className="flex-1 min-w-0 w-full space-y-2">
        {/* Missing Columns Notice if any */}
        {activeFile.missingColumns.length > 0 && (
          <div className="p-2.5 bg-[#FEF3C7] border border-[#FDE68A] rounded-xl flex items-start gap-2 text-xs text-[#92400E] shadow-xs">
            <AlertTriangle className="w-3.5 h-3.5 text-[#D97706] shrink-0 mt-0.5" />
            <div className="text-[11px]">
              <span className="font-bold">설비 미제공 컬럼 안내:</span> 일부 컬럼이 누락되어 있습니다:{' '}
              <span className="font-mono text-[#0F172A] font-semibold">
                {activeFile.missingColumns.join(', ')}
              </span>
            </div>
          </div>
        )}

        {/* Table Container - 공정 종합 분석과 동일한 cardBorder & rounded-2xl & cardShadow */}
        <div className="bg-[#F8FAFC] border border-slate-400 rounded-2xl overflow-hidden shadow-xs">
          {/* Table Top Toolbar - 공정 종합 분석과 동일한 타이틀 바 디자인 */}
          <div className="px-3 py-1.5 bg-[#E2E8F0] border-b border-slate-400 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[#3182F6] shadow-xs shrink-0" />
              <h3 className="text-[13px] font-bold tracking-tight text-[#0F172A] whitespace-nowrap">
                [Raw Data] 원본 공정 로그
              </h3>
              <span className="h-3.5 w-px bg-slate-300 mx-0.5 hidden sm:inline-block" />

              <span className="text-[#4E5968] text-[11px] flex items-center gap-1 font-medium">
                {selectedStepNum !== null ? (
                  <>
                    <span>Step {selectedStepNum}:</span>
                    <strong className="font-mono text-[#2563EB] text-xs font-bold">
                      {selectedStepRowCount.toLocaleString()}
                    </strong>
                    <span>행 / 전체 {totalCount.toLocaleString()}행 · 휠로 앞뒤 Step 이어 보기</span>
                  </>
                ) : (
                  <>
                    <span>표시 중:</span>
                    <strong className="font-mono text-[#2563EB] text-xs font-bold">
                      {totalCount.toLocaleString()}
                    </strong>
                    <span>행</span>
                  </>
                )}
              </span>

              {selectedStepFilter !== 'all' && (
                <span className="inline-flex items-center gap-1 bg-[#3182F6]/15 text-[#3182F6] border border-[#3182F6]/40 px-1.5 py-0.2 rounded text-[10px] font-bold">
                  Step {selectedStepFilter}
                  <button
                    onClick={() => setSelectedStepFilter('all')}
                    className="hover:text-[#DC2626] ml-0.5 cursor-pointer"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </span>
              )}

              {searchTerm && (
                <span className="inline-flex items-center gap-1 bg-white text-[#0F172A] border border-slate-400 px-1.5 py-0.2 rounded text-[10px]">
                  검색: "{searchTerm}"
                  <button
                    onClick={() => setSearchTerm('')}
                    className="hover:text-[#DC2626] ml-0.5 cursor-pointer"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </span>
              )}
            </div>
          </div>

          {/* 조건 찾기: 찾은 위치 막대 (조건 입력은 왼쪽 Log 분석 매니저) */}
          <FindPositionBar
            segments={findResult.segments}
            totalRows={filteredRows.length}
            currentSeg={curSeg}
            stepBounds={stepBounds}
            onGo={goSeg}
          />

          {/* 2-Tier High-Density Sticky Table with Virtual Scrolling Window */}
          {/* 공정 종합 분석과 동일한 border-slate-400 일관된 그리드 + 흰색/EDF2F7 지브라 패턴 */}
          <div
            ref={containerRef}
            onScroll={handleScroll}
            className="overflow-auto max-h-[calc(100vh-170px)] min-h-[500px] scrollbar-thin relative bg-white"
          >
            <table
              className="raw-grid table-fixed text-xs text-center border-collapse font-sans whitespace-nowrap border border-slate-400"
              style={{
                width:
                  STEP_TIME_COL_WIDTHS.reduce((a, b) => a + b, 0) +
                  (usedGases.length * 2 + RPSC_N + 4 + 6 + 5 + 5 + activeHeaterZones.length * 2) * UNIFORM_COL_WIDTH,
                minWidth: '100%',
              }}
            >
              <colgroup>
                {STEP_TIME_COL_WIDTHS.map((w, i) => (
                  <col key={`st${i}`} style={{ width: w }} />
                ))}
                {Array.from({ length: usedGases.length * 2 + RPSC_N + 4 + 6 + 5 + 5 + activeHeaterZones.length * 2 }, (_, i) => (
                  <col key={`u${i}`} style={{ width: UNIFORM_COL_WIDTH }} />
                ))}
              </colgroup>
              {/* Header Tier 1: Group Badges (공정 종합 분석과 동일한 카테고리 틴트 시스템) */}
              <thead className="sticky top-0 z-20 text-[11px] font-bold font-sans">
                <tr className="border-b border-slate-400">
                  <th colSpan={6} className={`${TINT_FIXED_TH1} z-30`} style={stickyStyle(0)}>
                    Step & Time
                  </th>
                  {usedGases.length > 0 && (
                    <th colSpan={usedGases.length * 2} className={TINT_GAS_TH1}>
                      Process Gas (sccm)
                    </th>
                  )}
                  {rpsc && (
                    <th colSpan={4} className={TINT_RPSC_TH1} title="RPSC (Remote Plasma Source) · NF3 Cleaning">
                      RPSC
                    </th>
                  )}
                  <th colSpan={4} className={TINT_LIFT_TH1}>
                    Lift Spacing
                  </th>
                  <th colSpan={6} className={TINT_PRES_TH1}>
                    T/V & Pressure
                  </th>
                  <th colSpan={5} className={TINT_MATCHER_TH1}>
                    Matcher Parameter
                  </th>
                  <th colSpan={5} className={TINT_RF_TH1}>
                    RF Power (W)
                  </th>
                  <th
                    colSpan={Math.max(2, activeHeaterZones.length * 2)}
                    className={`${TINT_HEAT_TH1} overflow-hidden`}
                    title="Susceptor Zone 온도 (℃)"
                  >
                    {/* Zone이 1개면 칸이 좁아 짧은 이름으로 (넘침 방지) */}
                    {activeHeaterZones.length >= 2 ? 'Susceptor Zone 온도 (℃)' : 'Susceptor (℃)'}
                  </th>
                </tr>

                {/* Header Tier 2: Individual Column Names */}
                <tr className="border-b border-slate-400 text-[11px] font-sans font-semibold text-[#1E293B]">
                  {/* 1. Sequence Info: Column 1 is Step Name (Sticky left-0) */}
                  {/* Step & Time 6열은 좌우 스크롤해도 보이도록 틀 고정 */}
                  <th className={`${TINT_FIXED_TH2} z-30`} style={stickyStyle(0)}>Time</th>
                  <th className={`${TINT_FIXED_TH2} z-30 text-[#1D4ED8]`} style={stickyStyle(1)}>Step Time</th>
                  <th className={`${TINT_FIXED_TH2} z-30`} style={stickyStyle(2)} title="Step All Time">All Time</th>
                  <th className={`${TINT_FIXED_TH2} z-30`} style={stickyStyle(3)} title="Step Time Set">Time Set</th>
                  <th className={`${TINT_FIXED_TH2} z-30`} style={stickyStyle(4)} title="Step Name">Name</th>
                  <th className={`${TINT_FIXED_TH2} z-30 raw-sticky-edge`} style={stickyStyle(5)} title="Step No.">No.</th>

                  {/* 6. Used Gases */}
                  {usedGases.map(g => (
                    <React.Fragment key={g.key}>
                      <th className={TINT_GAS_TH2}>
                        {g.name} Set
                      </th>
                      <th className={`${TINT_GAS_TH2} font-bold text-[#B45309]`}>
                        {g.name} Act
                      </th>
                    </React.Fragment>
                  ))}

                  {/* RPSC (NF3 Cleaning Log) */}
                  {rpsc && (
                    <>
                      <th className={TINT_RPSC_TH2} title={rpsc.kOn ?? 'Log에 열 없음'}>On Set</th>
                      <th className={TINT_RPSC_TH2} title={rpsc.kPlasma ?? 'Log에 열 없음'}>Plasma ON</th>
                      <th className={`${TINT_RPSC_TH2} text-[#0369A1] font-bold`} title="RPSC Forward (W)">Fwd (W)</th>
                      <th className={`${TINT_RPSC_TH2} text-[#0369A1] font-bold`} title="RPSC Reflect (W)">Reflect (W)</th>
                    </>
                  )}

                  {/* 5. Lift */}
                  <th className={TINT_LIFT_TH2}>Spacing Set</th>
                  <th className={`${TINT_LIFT_TH2} text-[#0F766E] font-bold`}>Spacing Act</th>
                  <th className={TINT_LIFT_TH2} title="Lift Velocity (또는 Velcovity)">Lift Velocity</th>
                  <th className={TINT_LIFT_TH2}>Lift Acc/Dec</th>

                  {/* 4. T/V & Pressure */}
                  <th className={TINT_PRES_TH2}>T/V Mode</th>
                  <th className={`${TINT_PRES_TH2} !text-[#115E59] font-bold`} title="Mode가 Pressure면 Pressure, Position이면 Position 표시">
                    T/V Active 제어
                  </th>
                  <th className={TINT_PRES_TH2}>Press Set</th>
                  <th className={`${TINT_PRES_TH2} text-[#0F766E] font-bold`}>Press Act</th>
                  <th className={TINT_PRES_TH2}>Pos Set</th>
                  <th className={`${TINT_PRES_TH2} text-[#0F766E]`}>Pos Act</th>

                  {/* 3. Matcher */}
                  <th className={TINT_MATCHER_TH2}>Load</th>
                  <th className={TINT_MATCHER_TH2}>Tune</th>
                  <th className={TINT_MATCHER_TH2}>Vpp</th>
                  <th className={TINT_MATCHER_TH2}>Irms</th>
                  <th className={`${TINT_MATCHER_TH2} text-[#4338CA] font-bold`}>Vdc</th>

                  {/* 2. RF */}
                  <th className={TINT_RF_TH2}>RF On</th>
                  <th className={TINT_RF_TH2}>Fwd Set</th>
                  <th className={TINT_RF_TH2}>Fwd Set(A)</th>
                  <th className={`${TINT_RF_TH2} text-[#1D4ED8] font-bold`}>Fwd Act</th>
                  <th className={`${TINT_RF_TH2} text-[#1E40AF] font-bold`}>Reflect</th>

                  {/* 7. Dynamic Heater Zones */}
                  {activeHeaterZones.map(zone => (
                    <React.Fragment key={zone.id || zone.name}>
                      <th className={TINT_HEAT_TH2} title={`${zone.name} Set Point`}>
                        {zone.name} Set
                      </th>
                      <th className={`${TINT_HEAT_TH2} text-[#7C5E45] font-bold`} title={`${zone.name} Real Value`}>
                        {zone.name}
                      </th>
                    </React.Fragment>
                  ))}
                </tr>
              </thead>

              {/* Table Body - 공정 종합 분석과 동일한 White / #EDF2F7 지브라 패턴 & border-slate-400 */}
              <tbody className="font-sans text-[11px] tabular-nums text-slate-900">
                {/* 1. Top Virtual Spacer */}
                {topSpacerHeight > 0 && (
                  <tr style={{ height: `${topSpacerHeight}px` }}>
                    <td colSpan={100} className="p-0 m-0 border-0 pointer-events-none" />
                  </tr>
                )}

                {/* 2. Visible Virtual Rows Window */}
                {visibleRows.length === 0 ? (
                  <tr>
                    <td colSpan={100} className="py-12 text-center text-[#64748B] font-sans">
                      조회된 데이터가 없습니다.
                    </td>
                  </tr>
                ) : (
                  visibleRows.map((r, vi) => {
                    const isEven = r.rowIndex % 2 === 0;
                    // 공정 종합 분석과 100% 동일한 zebra: 흰색(white)과 소프트 슬레이트(#EDF2F7)
                    const rowBgClass = isEven ? 'bg-white' : 'bg-[#EDF2F7]';
                    // Step이 바뀌는 첫 행 → 위쪽에 회색 점선 경계
                    const prev = filteredRows[startIndex + vi - 1];
                    const isStepStart = !!prev && prev.step !== r.step;
                    const inSelected = selectedStepNum !== null && r.step === selectedStepNum;
                    const nameCellBg = inSelected ? 'bg-[#DBEAFE] text-[#1E3A8A]' : rowBgClass;
                    // 조건 찾기: 맞는 행 / 조건 항목 칸 강조
                    const rowHit = !!findResult.hits && findResult.hits[startIndex + vi] === 1;
                    const hc = (k: string) => (rowHit && hlKeys.has(k) ? ' raw-hit-cell' : '');

                    return (
                      <tr
                        key={r.rowIndex}
                        data-row={r.rowIndex}
                        onClick={() => setSelectedRowIndex(prev => (prev === r.rowIndex ? null : r.rowIndex))}
                        className={`group transition-colors h-[30px] cursor-pointer ${rowBgClass} hover:bg-blue-50/80 ${
                          isStepStart ? 'raw-step-start' : ''
                        } ${selectedRowIndex === r.rowIndex ? 'raw-row-selected' : ''} ${rowHit ? 'raw-row-hit' : ''}`}
                        style={{ height: `${ROW_HEIGHT}px` }}
                      >
                        {/* 1. Sequence Info: Column 1 is Step Name (Sticky left-0, matching row background) */}
                        <td
                          className={`py-1 px-2 text-center text-slate-900 font-medium border border-slate-400 text-[11px] whitespace-nowrap z-10 ${rowBgClass} group-hover:bg-[#EFF6FF]`}
                          style={stickyStyle(0)}
                        >
                          {r.timeStr}
                        </td>
                        {/* Step Time: 0.1s 이상일 때만 파란 강조 */}
                        <td
                          className={`py-1 px-1 text-center font-bold border border-slate-400 z-10 ${
                            r.stepTime >= 0.05 ? 'text-[#2563EB]' : 'text-slate-700'
                          } ${rowBgClass} group-hover:bg-[#EFF6FF]${hc('stepTime')}`}
                          style={stickyStyle(1)}
                        >
                          {fmtNum(r.stepTime, 1)}s
                        </td>
                        <td
                          className={`py-1 px-1 text-center text-slate-700 font-bold border border-slate-400 z-10 ${rowBgClass} group-hover:bg-[#EFF6FF]${hc('allTime')}`}
                          style={stickyStyle(2)}
                        >
                          {fmtNum(r.stepAllTime, 1)}s
                        </td>
                        <td
                          className={`py-1 px-1 text-center text-slate-700 font-bold border border-slate-400 z-10 ${rowBgClass} group-hover:bg-[#EFF6FF]`}
                          style={stickyStyle(3)}
                        >
                          {r.stepTimeSet > 0 ? `${fmtNum(r.stepTimeSet, 1)}s` : '-'}
                        </td>
                        <td
                          className={`py-1 px-2 text-center font-bold text-slate-900 border border-slate-400 z-10 truncate ${nameCellBg} group-hover:bg-[#EFF6FF]`}
                          style={stickyStyle(4)}
                          title={`행 #${r.rowIndex.toLocaleString()} | ${r.stepName}${clnSteps.has(r.step) ? ' · CLN Main Step' : ''}`}
                        >
                          {clnSteps.has(r.step) && <span className="text-[#0284C7] mr-0.5">★</span>}
                          {r.stepName}
                        </td>
                        <td
                          className={`py-1 px-1 text-center text-[#2563EB] font-bold border border-slate-400 z-10 raw-sticky-edge ${rowBgClass} group-hover:bg-[#EFF6FF]${hc('step')}`}
                          style={stickyStyle(5)}
                        >
                          {r.step.toLocaleString()}
                        </td>

                        {/* 6. Used Gases - 천자리 단위 콤마 적용 */}
                        {usedGases.map(g => (
                          <React.Fragment key={g.key}>
                            <td className={`py-1 px-1 text-center text-slate-800 font-bold border border-slate-400${hc(`gas:${g.key}:set`)}`}>
                              {fmtNum(g.setGetter(r), 0)}
                            </td>
                            <td className={`py-1 px-1 text-center font-bold text-[#B45309] border border-slate-400${hc(`gas:${g.key}:act`)}`}>
                              {fmtNum(g.actGetter(r), 0)}
                            </td>
                          </React.Fragment>
                        ))}

                        {/* RPSC (NF3 Cleaning Log) */}
                        {rpsc && (
                          <>
                            {([['rpscOn', rpsc.kOn], ['rpscPlasma', rpsc.kPlasma]] as const).map(([hk, k]) => {
                              const v = onOff(r, k);
                              return (
                                <td key={hk} className={`py-1 px-1 text-center border border-slate-400${hc(hk)}`}>
                                  <span className={v === 'On' ? 'text-[#0284C7] font-bold' : 'text-[#94A3B8] font-medium'}>{v ?? '-'}</span>
                                </td>
                              );
                            })}
                            <td className={`py-1 px-1 text-center font-bold text-[#0369A1] border border-slate-400${hc('rpscFwd')}`}>{fmtNum(r.rpscForward, 0)}</td>
                            <td className={`py-1 px-1 text-center font-bold text-[#0369A1] border border-slate-400${hc('rpscRef')}`}>{fmtNum(r.rpscReflect, 1)}</td>
                          </>
                        )}

                        {/* 5. Lift */}
                        <td className={`py-1 px-1 text-center text-slate-800 font-bold border border-slate-400${hc('spSet')}`}>
                          {fmtNum(r.liftSpacingSet, 0)}
                        </td>
                        <td className={`py-1 px-1 text-center border border-slate-400 text-[#0F766E] font-bold${hc('spAct')}`}>
                          {fmtNum(r.liftSpacing, 0)}
                        </td>
                        <td className={`py-1 px-1 text-center border border-slate-400 text-slate-800 font-bold${hc('liftVel')}`}>
                          {hasLiftVel && r.liftVelocity !== null && r.liftVelocity !== undefined
                            ? fmtNum(r.liftVelocity, 0)
                            : <span className="text-slate-400 font-normal text-[10px]">-</span>}
                        </td>
                        <td className={`py-1 px-1 text-center border border-slate-400 text-slate-800 font-bold${hc('liftAcc')}`}>
                          {hasLiftAcc && r.liftAccDec !== null && r.liftAccDec !== undefined
                            ? fmtNum(r.liftAccDec, 0)
                            : <span className="text-slate-400 font-normal text-[10px]">-</span>}
                        </td>

                        {/* 4. T/V & Pressure */}
                        <td
                          className={`py-1 px-1 text-center text-slate-700 font-bold border border-slate-400 text-[11px]${hc('tvMode')}`}
                          title={r.tvCtrlModeSet || r.tvCtrlMode || ''}
                        >
                          {shortTvMode(r.tvCtrlModeSet || r.tvCtrlMode || '')}
                        </td>
                        {/* T/V Active 제어 (T/V & Pressure 묶음과 같은 올리브 계열 강조) */}
                        <td className="py-1 px-1.5 text-center font-bold tabular-nums bg-[#E3F3EF] group-hover:bg-[#D3ECE6] border border-slate-400">
                          {renderActiveTVControl(r)}
                        </td>
                        <td className={`py-1 px-1 text-center text-slate-800 font-bold border border-slate-400${hc('pSet')}`}>
                          {fmtNum(r.tvPressureSet, 0)}
                        </td>
                        {/* Press Act: 소숫점 없이 정수 콤마 표시 */}
                        <td className={`py-1 px-1 text-center text-[#0F766E] font-bold border border-slate-400${hc('pAct')}`}>
                          {fmtNum(r.tvPressure, 0)}
                        </td>
                        <td className={`py-1 px-1 text-center text-slate-800 font-bold border border-slate-400${hc('posSet')}`}>
                          {fmtNum(r.tvPositionSet, 0)}
                        </td>
                        <td className={`py-1 px-1 text-center text-[#0F766E] font-bold border border-slate-400${hc('posAct')}`}>
                          {fmtNum(r.tvPosition, 1)}%
                        </td>

                        {/* 3. Matcher */}
                        <td className={`py-1 px-1 text-center border border-slate-400 text-[#4338CA] font-bold${hc('load')}`}>
                          {fmtNum(r.matcherLoad, 1)}
                        </td>
                        <td className={`py-1 px-1 text-center border border-slate-400 text-[#4338CA] font-bold${hc('tune')}`}>
                          {fmtNum(r.matcherTune, 1)}
                        </td>
                        <td className={`py-1 px-1 text-center border border-slate-400 text-[#4338CA] font-bold${hc('vpp')}`}>
                          {fmtNum(r.matcherVpp, 0)}
                        </td>
                        <td className={`py-1 px-1 text-center border border-slate-400 text-[#4338CA] font-bold${hc('irms')}`}>
                          {fmtNum(r.matcherIrms, 1)}
                        </td>
                        <td className={`py-1 px-1 text-center font-bold text-[#4338CA] border border-slate-400${hc('vdc')}`}>
                          {fmtNum(r.matcherDCBias, 1)}
                        </td>

                        {/* 2. RF */}
                        <td className={`py-1 px-1 text-center border border-slate-400${hc('rfOn')}`}>
                          <span className={r.rfOn === 'On' ? 'text-[#2563EB] font-bold' : 'text-[#94A3B8] font-medium'}>
                            {r.rfOn}
                          </span>
                        </td>
                        <td className={`py-1 px-1 text-center text-slate-800 font-bold border border-slate-400${hc('fwdSet')}`}>
                          {fmtNum(r.rfForwardSetValue, 0)}
                        </td>
                        <td className={`py-1 px-1 text-center text-slate-700 font-bold border border-slate-400${hc('fwdSetA')}`}>
                          {fmtNum(r.rfForwardSetValueAct, 0)}
                        </td>
                        <td className={`py-1 px-1 text-center font-bold text-[#1D4ED8] border border-slate-400${hc('fwdAct')}`}>
                          {fmtNum(r.rfForwardPowerAct, 0)}
                        </td>
                        <td className={`py-1 px-1 text-center text-[#1E40AF] font-bold border border-slate-400${hc('refl')}`}>
                          {fmtNum(r.rfReflectPower, 0)}
                        </td>

                        {/* 7. Dynamic Heater Zones - 천자리 단위 콤마 적용 */}
                        {activeHeaterZones.map(zone => {
                          const { setVal, actVal } = getZoneValues(r, zone);
                          return (
                            <React.Fragment key={zone.id || zone.name}>
                              <td className={`py-1 px-1 text-center text-slate-800 font-bold border border-slate-400${hc(`heat:${zone.id || zone.name}:set`)}`}>
                                {setVal !== null && setVal !== undefined && !isNaN(setVal) && setVal > 0 ? (
                                  fmtNum(setVal, 0)
                                ) : (
                                  <span className="text-slate-400 font-normal text-[10px]">-</span>
                                )}
                              </td>
                              <td className={`py-1 px-1 text-center text-[#7C5E45] font-bold border border-slate-400${hc(`heat:${zone.id || zone.name}:act`)}`}>
                                {actVal !== null && actVal !== undefined && !isNaN(actVal) && actVal > 0 ? (
                                  fmtNum(actVal, 1)
                                ) : (
                                  <span className="text-slate-400 font-normal text-[10px]">-</span>
                                )}
                              </td>
                            </React.Fragment>
                          );
                        })}
                      </tr>
                    );
                  })
                )}

                {/* 3. Bottom Virtual Spacer */}
                {bottomSpacerHeight > 0 && (
                  <tr style={{ height: `${bottomSpacerHeight}px` }}>
                    <td colSpan={100} className="p-0 m-0 border-0 pointer-events-none" />
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
