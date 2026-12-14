/**
 * Q 드라이브(공용 문서함) Log 폴더에서 Log 파일을 한 번에 불러오기 — EXE 전용
 * - 저장한 폴더 안의 CSV·Excel Log를 모두 읽음 (하위 폴더 제외, ~$ 임시 파일 제외)
 * - 이미 등록된 파일 이름은 건너뜀 → 다시 누르면 새로 생긴 Log만 추가
 * - 원본은 읽기만 함 (수정·삭제 없음)
 * - 웹 대시보드에서는 폴더를 직접 읽을 수 없어 이 버튼이 보이지 않음
 */
import React, { useEffect, useRef, useState } from 'react';
import { FolderOpen, RefreshCw, Pencil } from 'lucide-react';
import { getDesktop, UploadReport } from '../utils/desktopBridge';

interface Props {
  /** 이미 등록된 Log 파일 이름 (시트 표시 '[Sheet]' 포함 가능) */
  loadedNames: string[];
  onUpload: (files: File[]) => Promise<UploadReport>;
  /** compact: 사이드바 · hero: 첫 화면 */
  variant?: 'compact' | 'hero';
}

const CHUNK = 20;
const baseName = (n: string) => n.replace(/\s\[[^\]]*\]$/, '');

export const LogFolderLoader: React.FC<Props> = ({ loadedNames, onUpload, variant = 'compact' }) => {
  const desktop = getDesktop();
  const [dir, setDir] = useState('');
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'warn' | 'err'; text: string; detail?: string } | null>(null);

  useEffect(() => {
    if (!desktop) return;
    desktop.getLogFolder().then(r => setDir(r.dir)).catch(() => undefined);
  }, [desktop]);

  if (!desktop) return <WebFolderPicker loadedNames={loadedNames} onUpload={onUpload} variant={variant} />;

  const saveDir = async () => {
    const r = await desktop.setLogFolder(input);
    if (!r.ok) {
      setMsg({ tone: 'err', text: r.error || '경로를 저장하지 못했습니다.' });
      return;
    }
    setDir(r.dir || input);
    setEditing(false);
    setMsg({ tone: 'ok', text: '폴더 경로를 저장했습니다.' });
  };

  const load = async () => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const list = await desktop.listLogFolder(dir);
      if (!list.ok || !list.files) {
        setMsg({ tone: 'err', text: list.error || '폴더를 읽지 못했습니다.' });
        return;
      }
      const have = new Set(loadedNames.map(baseName));
      const fresh = list.files.filter(f => !have.has(f.name));
      const skipped = list.files.length - fresh.length;
      if (list.files.length === 0) {
        setMsg({ tone: 'warn', text: '폴더에 CSV·Excel Log 파일이 없습니다.' });
        return;
      }
      if (fresh.length === 0) {
        setMsg({ tone: 'ok', text: `새 Log 없음 · 폴더의 ${list.files.length}개 모두 등록되어 있습니다.` });
        return;
      }
      let added = 0;
      const failed: UploadReport['failed'] = [];
      for (let i = 0; i < fresh.length; i += CHUNK) {
        setMsg({ tone: 'ok', text: `불러오는 중… ${Math.min(i + CHUNK, fresh.length)} / ${fresh.length}` });
        const items = await desktop.readLogFiles(dir, fresh.slice(i, i + CHUNK).map(f => f.name));
        const files: File[] = [];
        items.forEach(it => {
          if (it.data) files.push(new File([it.data as BlobPart], it.name, { lastModified: it.mtimeMs }));
          else failed.push({ name: it.name, error: it.error || '읽기 실패' });
        });
        if (files.length) {
          const rep = await onUpload(files);
          added += files.length - rep.failed.length;
          failed.push(...rep.failed);
        }
      }
      const parts = [`새 Log ${added}개 불러옴`];
      if (skipped) parts.push(`이미 등록 ${skipped}개 건너뜀`);
      if (failed.length) parts.push(`실패 ${failed.length}개`);
      setMsg({
        tone: failed.length ? 'warn' : 'ok',
        text: parts.join(' · '),
        detail: failed.length ? failed.map(f => `${f.name}: ${f.error}`).join('\n') : undefined,
      });
    } catch (err) {
      setMsg({ tone: 'err', text: '불러오기 실패: ' + String((err as Error)?.message || err) });
    } finally {
      setBusy(false);
    }
  };

  const hero = variant === 'hero';
  const toneCls =
    msg?.tone === 'err'
      ? 'bg-rose-50 border-rose-200 text-rose-700'
      : msg?.tone === 'warn'
        ? 'bg-amber-50 border-amber-200 text-amber-800'
        : 'bg-emerald-50 border-emerald-200 text-emerald-800';

  return (
    <div data-log-folder className={hero ? 'w-full max-w-2xl space-y-2' : 'mt-1.5 space-y-1'}>
      <button
        type="button"
        onClick={load}
        disabled={busy || !dir}
        title={`이 폴더의 CSV·Excel Log를 모두 불러옵니다 (이미 등록된 파일은 건너뜀)\n${dir}`}
        className={`w-full flex items-center justify-center gap-1.5 rounded-lg font-bold text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 transition-colors cursor-pointer ${
          hero ? 'py-3 text-[14px] rounded-xl' : 'py-1 text-[10.5px]'
        }`}
      >
        {busy ? <RefreshCw className={`${hero ? 'w-4 h-4' : 'w-3.5 h-3.5'} animate-spin`} /> : <FolderOpen className={hero ? 'w-4 h-4' : 'w-3.5 h-3.5'} />}
        Q 드라이브 Log 불러오기
      </button>

      {editing ? (
        <div className="flex items-center gap-1">
          <input
            autoFocus
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') saveDir();
              if (e.key === 'Escape') setEditing(false);
            }}
            placeholder="탐색기 주소창의 폴더 경로를 붙여넣으세요"
            className={`flex-1 min-w-0 px-1.5 py-0.5 border border-[#93C5FD] rounded-md bg-white text-[#0F172A] focus:outline-none focus:border-[#2563EB] ${hero ? 'text-[12px]' : 'text-[10px]'}`}
          />
          <button type="button" onClick={saveDir} className={`shrink-0 px-1.5 py-0.5 rounded-md bg-[#2563EB] text-white font-bold cursor-pointer ${hero ? 'text-[12px]' : 'text-[10px]'}`}>
            저장
          </button>
          <button type="button" onClick={() => setEditing(false)} className={`shrink-0 px-1 py-0.5 rounded-md text-[#64748B] hover:text-[#0F172A] cursor-pointer ${hero ? 'text-[12px]' : 'text-[10px]'}`}>
            취소
          </button>
        </div>
      ) : (
        <div className={`flex items-center gap-1 text-[#64748B] ${hero ? 'text-[12px]' : 'text-[9.5px]'}`}>
          <span className="flex-1 min-w-0 truncate" title={dir}>
            {dir}
          </span>
          <button
            type="button"
            onClick={() => {
              setInput(dir);
              setEditing(true);
            }}
            className="shrink-0 flex items-center gap-0.5 font-semibold text-[#2563EB] hover:underline cursor-pointer"
            title="Log 폴더 경로 바꾸기"
          >
            <Pencil className="w-3 h-3" />
            경로
          </button>
        </div>
      )}

      {msg && (
        <div
          data-log-folder-msg
          title={msg.detail}
          className={`px-1.5 py-0.5 rounded-md border leading-snug whitespace-pre-line ${toneCls} ${hero ? 'text-[12px]' : 'text-[10px]'}`}
        >
          {msg.text}
          {msg.detail && <span className="opacity-70"> (마우스를 올리면 목록)</span>}
        </div>
      )}
    </div>
  );
};

const LOG_EXT = /\.(csv|xlsx|xls|xlsm)$/i;
export const DEFAULT_LOG_DIR = 'Q:\\에이치앤이루자\\신기술개발팀\\공정\\AI_Tool_공정\\Log Data';

/**
 * 웹·HTML용: 브라우저는 Q 드라이브를 직접 읽을 수 없으므로
 * 폴더 선택 창에서 Log Data 폴더를 한 번 고르면 그 안의 Log를 모두 불러옴 (하위 폴더 제외)
 */
const WebFolderPicker: React.FC<Props> = ({ loadedNames, onUpload, variant = 'compact' }) => {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'warn' | 'err'; text: string; detail?: string } | null>(null);
  const [savedName, setSavedName] = useState<string | null>(null);
  const hero = variant === 'hero';
  const canHandle = fsAccessOk();

  useEffect(() => {
    if (!canHandle) return;
    idbGet().then(h => setSavedName(h?.name ?? null)).catch(() => undefined);
  }, [canHandle]);

  /** 폴더 안 Log 파일 (하위 폴더 제외) */
  const filesOf = async (dir: DirHandle): Promise<File[]> => {
    const out: File[] = [];
    for await (const h of dir.values()) {
      if (h.kind === 'file' && LOG_EXT.test(h.name)) out.push(await (h as FileHandle).getFile());
    }
    return out;
  };

  /** 한 번 고른 폴더를 기억 → 다음부터는 '허용'만 누르면 바로 불러옴 */
  const pickWithHandle = async (forceNew: boolean) => {
    let dir = forceNew ? null : await idbGet().catch(() => null);
    if (dir) {
      const ok = (await dir.queryPermission?.({ mode: 'read' })) === 'granted' || (await dir.requestPermission?.({ mode: 'read' })) === 'granted';
      if (!ok) dir = null;
    }
    if (!dir) {
      dir = await (window as unknown as { showDirectoryPicker: (o: object) => Promise<DirHandle> }).showDirectoryPicker({ id: 'pecvd-logdata', mode: 'read' });
      await idbSet(dir).catch(() => undefined);
      setSavedName(dir.name);
    }
    await onPick(await filesOf(dir));
  };

  const start = async (forceNew = false) => {
    if (!canHandle) {
      ref.current?.click();
      return;
    }
    try {
      await pickWithHandle(forceNew);
    } catch (err) {
      const name = (err as Error)?.name;
      if (name === 'AbortError') return; // 사용자가 취소
      // 이 화면에서 폴더 기억 기능을 쓸 수 없으면 기존 폴더 선택 창으로
      ref.current?.click();
    }
  };

  const onPick = async (list: FileList | File[] | null) => {
    if (!list || !list.length) return;
    setBusy(true);
    setMsg(null);
    try {
      const all = Array.from(list).filter(f => {
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
        return rel.split('/').length <= 2 && LOG_EXT.test(f.name) && !f.name.startsWith('~$') && !f.name.startsWith('.');
      });
      if (!all.length) {
        setMsg({ tone: 'warn', text: '고른 폴더에 CSV·Excel Log 파일이 없습니다.' });
        return;
      }
      const have = new Set(loadedNames.map(baseName));
      const fresh = all.filter(f => !have.has(f.name));
      const skipped = all.length - fresh.length;
      if (!fresh.length) {
        setMsg({ tone: 'ok', text: `새 Log 없음 · 폴더의 ${all.length}개 모두 등록되어 있습니다.` });
        return;
      }
      const empty = fresh.filter(f => f.size === 0);
      const rep = await onUpload(fresh.filter(f => f.size > 0));
      const failed = [...empty.map(f => ({ name: f.name, error: '빈 파일' })), ...rep.failed];
      const parts = [`새 Log ${fresh.length - failed.length}개 불러옴`];
      if (skipped) parts.push(`이미 등록 ${skipped}개 건너뜀`);
      if (failed.length) parts.push(`실패 ${failed.length}개`);
      setMsg({ tone: failed.length ? 'warn' : 'ok', text: parts.join(' · '), detail: failed.length ? failed.map(f => `${f.name}: ${f.error}`).join('\n') : undefined });
    } catch (err) {
      setMsg({ tone: 'err', text: '불러오기 실패: ' + String((err as Error)?.message || err) });
    } finally {
      setBusy(false);
    }
  };

  const toneCls =
    msg?.tone === 'err' ? 'bg-rose-50 border-rose-200 text-rose-700' : msg?.tone === 'warn' ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800';

  return (
    <div data-log-folder data-log-folder-web className={hero ? 'w-full max-w-2xl space-y-2' : 'mt-1.5 space-y-1'}>
      <input
        ref={el => {
          ref.current = el;
          if (el) {
            el.setAttribute('webkitdirectory', '');
            el.setAttribute('directory', '');
          }
        }}
        type="file"
        multiple
        className="hidden"
        onChange={e => {
          onPick(e.target.files);
          e.target.value = '';
        }}
      />
      <button
        type="button"
        onClick={() => start(false)}
        disabled={busy}
        title={`폴더 선택 창에서 아래 Log Data 폴더를 고르면 그 안의 CSV·Excel Log를 모두 불러옵니다 (이미 등록된 파일은 건너뜀)\n${DEFAULT_LOG_DIR}`}
        className={`w-full flex items-center justify-center gap-1.5 rounded-lg font-bold text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 transition-colors cursor-pointer ${
          hero ? 'py-3 text-[14px] rounded-xl' : 'py-1 text-[10.5px]'
        }`}
      >
        {busy ? <RefreshCw className={`${hero ? 'w-4 h-4' : 'w-3.5 h-3.5'} animate-spin`} /> : <FolderOpen className={hero ? 'w-4 h-4' : 'w-3.5 h-3.5'} />}
        Q 드라이브 Log 폴더 선택
      </button>
      <div className={`text-[#64748B] truncate ${hero ? 'text-[12px]' : 'text-[9.5px]'}`} title={DEFAULT_LOG_DIR}>
        {savedName ? (
          <>
            기억한 폴더: <b className="text-[#334155]">{savedName}</b>{' '}
            <button type="button" onClick={() => start(true)} className="font-semibold text-[#2563EB] hover:underline cursor-pointer">
              다른 폴더
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(DEFAULT_LOG_DIR).then(
                  () => setMsg({ tone: 'ok', text: '경로를 복사했습니다. 폴더 선택 창 위 주소창에 붙여넣고(Ctrl+V) Enter를 누르세요.' }),
                  () => undefined,
                );
              }}
              className="font-semibold text-[#2563EB] hover:underline cursor-pointer"
            >
              경로 복사
            </button>{' '}
            → 폴더 선택 창 위 주소창에 붙여넣고 Enter · {DEFAULT_LOG_DIR}
          </>
        )}
      </div>
      {msg && (
        <div data-log-folder-msg title={msg.detail} className={`px-1.5 py-0.5 rounded-md border leading-snug ${toneCls} ${hero ? 'text-[12px]' : 'text-[10px]'}`}>
          {msg.text}
          {msg.detail && <span className="opacity-70"> (마우스를 올리면 목록)</span>}
        </div>
      )}
    </div>
  );
};

/* ---- 폴더 기억 (브라우저 File System Access + IndexedDB) ---- */
type FileHandle = { kind: 'file'; name: string; getFile: () => Promise<File> };
type DirHandle = {
  kind: 'directory';
  name: string;
  values: () => AsyncIterable<FileHandle | { kind: 'directory'; name: string }>;
  queryPermission?: (o: { mode: 'read' }) => Promise<string>;
  requestPermission?: (o: { mode: 'read' }) => Promise<string>;
};
const fsAccessOk = () => {
  try {
    // 다른 사이트 안에 끼워진 화면(iframe)에서는 폴더 선택 API가 막힘
    return typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function' && window.self === window.top;
  } catch {
    return false;
  }
};
const IDB = 'pecvd-log-folder';
const idbOpen = () =>
  new Promise<IDBDatabase>((res, rej) => {
    const r = indexedDB.open(IDB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('h');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
const idbGet = async (): Promise<DirHandle | null> => {
  const db = await idbOpen();
  return new Promise(res => {
    const q = db.transaction('h').objectStore('h').get('logdir');
    q.onsuccess = () => res((q.result as DirHandle) ?? null);
    q.onerror = () => res(null);
  });
};
const idbSet = async (h: DirHandle) => {
  const db = await idbOpen();
  return new Promise<void>((res, rej) => {
    const t = db.transaction('h', 'readwrite');
    t.objectStore('h').put(h, 'logdir');
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
  });
};
