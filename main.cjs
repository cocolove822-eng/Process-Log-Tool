// PECVD Process Log 분석 Tool — Windows 실행 파일(EXE)용 Electron 시작 파일
// - 인터넷 없이 동작: 화면(dist/)과 글꼴·라이브러리가 모두 EXE 안에 들어 있음
// - 파일은 file:// 로 열리므로 vite.config의 base는 './'
const { app, BrowserWindow, nativeTheme, shell, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

/* ------------------------------------------------------------------ */
/* Log 폴더 불러오기 (공용 문서함 Q 드라이브 등) — 읽기 전용            */
/* ------------------------------------------------------------------ */
const DEFAULT_LOG_DIR = 'Q:\\에이치앤이루자\\신기술개발팀\\공정\\AI_Tool_공정\\Log Data';
const LOG_EXT = /\.(csv|xlsx|xls|xlsm)$/i;
const MAX_FILE = 200 * 1024 * 1024; // 파일 1개 최대 200MB
const cfgPath = () => path.join(app.getPath('userData'), 'log-source.json');

const readCfg = () => {
  try {
    return JSON.parse(fs.readFileSync(cfgPath(), 'utf8'));
  } catch {
    return {};
  }
};
const cleanDir = d => String(d || '').trim().replace(/^"+|"+$/g, '').trim();
const isDir = d => {
  try {
    return fs.statSync(d).isDirectory();
  } catch {
    return false;
  }
};

ipcMain.handle('logdir:get', () => {
  const saved = readCfg().logDir;
  return { dir: saved || DEFAULT_LOG_DIR, saved: !!saved, isDefault: !saved };
});

ipcMain.handle('logdir:set', (_e, dir) => {
  const d = cleanDir(dir);
  if (!d) return { ok: false, error: '폴더 경로를 입력하세요.' };
  if (!isDir(d)) return { ok: false, error: '폴더를 찾을 수 없습니다. 경로와 접근 권한을 확인하세요.' };
  // 임시 파일에 쓰고 바꿔치기 (저장 도중 꺼져도 설정 파일이 깨지지 않게)
  fs.mkdirSync(path.dirname(cfgPath()), { recursive: true });
  const tmp = cfgPath() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ ...readCfg(), logDir: d }), 'utf8');
  fs.renameSync(tmp, cfgPath());
  return { ok: true, dir: d };
});

ipcMain.handle('logdir:list', (_e, dir) => {
  const d = cleanDir(dir);
  if (!isDir(d)) return { ok: false, error: '폴더를 찾을 수 없습니다. 경로와 접근 권한(Q 드라이브 연결)을 확인하세요.' };
  try {
    const files = fs
      .readdirSync(d, { withFileTypes: true })
      .filter(x => x.isFile() && LOG_EXT.test(x.name) && !x.name.startsWith('~$') && !x.name.startsWith('.'))
      .map(x => {
        const st = fs.statSync(path.join(d, x.name));
        return { name: x.name, size: st.size, mtimeMs: st.mtimeMs };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    return { ok: true, dir: d, files };
  } catch (err) {
    return { ok: false, error: '폴더를 읽을 수 없습니다: ' + (err && err.message ? err.message : err) };
  }
});

const stampOf = f => {
  const st = fs.statSync(f);
  return st.size + ':' + st.mtimeMs;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

ipcMain.handle('logdir:read', async (_e, dir, names) => {
  const d = cleanDir(dir);
  const out = [];
  const list = Array.isArray(names) ? names : [];
  const before = new Map();
  for (const name of list) {
    // 폴더 밖 파일은 읽지 않음
    if (path.basename(name) !== name || !LOG_EXT.test(name)) {
      out.push({ name, error: '읽을 수 없는 파일 이름' });
      continue;
    }
    const f = path.join(d, name);
    try {
      const st = fs.statSync(f);
      if (!(st.size > 0 && st.size <= MAX_FILE)) {
        out.push({ name, error: st.size === 0 ? '빈 파일' : '파일이 너무 큼 (200MB 초과)' });
        continue;
      }
      const data = fs.readFileSync(f);
      before.set(name, { stamp: st.size + ':' + st.mtimeMs, len: data.length });
      out.push({ name, data, mtimeMs: st.mtimeMs });
    } catch (err) {
      out.push({ name, error: '읽기 실패: ' + (err && err.code ? err.code : err) });
    }
  }
  // 저장 도중인 파일 거르기: 잠깐 뒤 크기·수정 시각이 그대로인지 다시 확인
  if (before.size) await sleep(500);
  for (const item of out) {
    const b = before.get(item.name);
    if (!b) continue;
    try {
      if (stampOf(path.join(d, item.name)) !== b.stamp || b.len !== Number(b.stamp.split(':')[0])) {
        delete item.data;
        item.error = '저장 중인 파일 (잠시 후 다시 불러오세요)';
      }
    } catch {
      delete item.data;
      item.error = '파일이 사라짐';
    }
  }
  return out;
});


app.whenReady().then(() => {
  // Windows가 어두운 모드여도 대시보드는 밝은 화면으로 (밝은 표 위 흰 글자 문제 방지)
  nativeTheme.themeSource = 'light';
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    title: 'PECVD Process Log 분석 Tool',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: { spellcheck: false, preload: path.join(__dirname, 'preload.cjs') },
  });
  // 바깥 링크는 앱 안에서 새 창으로 열지 않고 기본 브라우저로 (인터넷이 없으면 아무 일 없음)
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.loadFile(path.join(__dirname, 'dist', 'index.html'));
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
