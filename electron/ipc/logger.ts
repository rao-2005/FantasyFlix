import log from 'electron-log';
import path from 'path';
import { app } from 'electron';

// Configure electron-log
log.transports.file.level = 'info';
log.transports.file.maxSize = 5 * 1024 * 1024; // 5 MB rotating
log.transports.file.format = '[{y}-{m}-{d} {h}:{i}:{s}.{ms}] [{level}] {text}';
// Installed builds log to the file only: a copy started from a terminal (Linux tar.gz) must not
// print developer output there.
log.transports.console.level = app.isPackaged ? false : 'debug';
log.transports.console.format = '[{h}:{i}:{s}] [{level}] {text}';

// electron-log keys its file on the app name, not on userData, so the dev
// redirect in devUserData.ts does not reach it. Left alone, `npm run dev` and the
// installed app share one main.log — they rotate each other's file and interleave
// their output. Give dev its own.
if (!app.isPackaged) {
  log.transports.file.resolvePathFn = () => path.join(app.getPath('logs'), 'dev-main.log');
}

// Log file location:
// macOS: ~/Library/Logs/flix-win/main.log   (dev: dev-main.log)
// Windows: %APPDATA%\flix-win\logs\main.log (dev: dev-main.log)
//
// Both key off package.json's `name`, not its productName.
const logPath = log.transports.file.getFile().path;

log.info('='.repeat(60));
log.info(`FantasyFlix Desktop v${app?.getVersion?.() ?? '1.0.0'} starting`);
log.info(`Log file: ${logPath}`);
log.info(`Platform: ${process.platform} (${process.arch})`);
log.info(`Node: ${process.version}`);
log.info('='.repeat(60));

export default log;
