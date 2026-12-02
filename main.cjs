// PECVD Process Log 분석 Tool — Windows 실행 파일(EXE)용 Electron 시작 파일
// - 인터넷 없이 동작: 화면(dist/)과 글꼴·라이브러리가 모두 EXE 안에 들어 있음
// - 파일은 file:// 로 열리므로 vite.config의 base는 './'
const { app, BrowserWindow, nativeTheme, shell } = require('electron');
const path = require('path');

app.whenReady().then(() => {
  // Windows가 어두운 모드여도 대시보드는 밝은 화면으로 (밝은 표 위 흰 글자 문제 방지)
  nativeTheme.themeSource = 'light';
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    title: 'PECVD Process Log 분석 Tool',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: { spellcheck: false },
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
