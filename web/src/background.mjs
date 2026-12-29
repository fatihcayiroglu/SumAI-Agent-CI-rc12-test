// @ts-check
// SumAI Agent without a window (RC113): the system starts the same server for this user, optionally
// at every sign-in. Linux: a systemd user unit. macOS: a LaunchAgent. Windows: a task of the Task
// Scheduler. No administrator rights, no download, no other program. The names carry the folder of
// this copy, so two copies never touch each other's service.
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {homedir, tmpdir, userInfo} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {AppError} from './errors.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), LOG_BYTES = 1_000_000;
/** @typedef {{node: string, args: string[], autostart: boolean, label: string}} Spec */
const xml = (/** @type {string} */ s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
/** One word of an ExecStart line. @param {string} s */
const word = s => '"' + s.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('%', '%%').replaceAll('$', '$$$$') + '"';
/** One argument of a Windows command line. @param {string} s */
const quoted = s => '"' + s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"';

/** @param {Spec} s */
export const systemdUnit = s => `[Unit]
Description=SumAI Agent background service
StartLimitIntervalSec=300
StartLimitBurst=5

[Service]
ExecStart=${[s.node, ...s.args].map(word).join(' ')}
Restart=on-failure
RestartSec=10
Nice=10
NoNewPrivileges=yes
UMask=0077
StandardOutput=null
StandardError=null

[Install]
WantedBy=default.target
`;
/** KeepAlive would start it at every sign-in, so it is only written when that is wanted. @param {Spec} s */
export const launchAgent = s => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${xml(s.label)}</string>
  <key>ProgramArguments</key><array>${[s.node, ...s.args].map(a => `<string>${xml(a)}</string>`).join('')}</array>
  <key>RunAtLoad</key><${s.autostart}/>
${s.autostart ? '  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>\n' : ''}  <key>ThrottleInterval</key><integer>30</integer>
  <key>ProcessType</key><string>Background</string>
  <key>LowPriorityIO</key><true/>
  <key>Umask</key><integer>63</integer>
  <key>StandardOutPath</key><string>/dev/null</string>
  <key>StandardErrorPath</key><string>/dev/null</string>
</dict></plist>
`;
/** conhost --headless keeps a console window from opening. @param {Spec & {user: string}} s */
export const windowsTask = s => `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.3" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>SumAI Agent background service</Description></RegistrationInfo>
  <Triggers><LogonTrigger><Enabled>${s.autostart}</Enabled><UserId>${xml(s.user)}</UserId></LogonTrigger></Triggers>
  <Principals><Principal id="Author"><UserId>${xml(s.user)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><AllowHardTerminate>true</AllowHardTerminate><Hidden>true</Hidden><ExecutionTimeLimit>PT0S</ExecutionTimeLimit><Priority>7</Priority><RestartOnFailure><Interval>PT1M</Interval><Count>3</Count></RestartOnFailure></Settings>
  <Actions Context="Author"><Exec><Command>%SystemRoot%\\System32\\conhost.exe</Command><Arguments>${xml(['--headless', ...[s.node, ...s.args].map(quoted)].join(' '))}</Arguments></Exec></Actions>
</Task>
`;
/** @typedef {(command: string, args: string[]) => Promise<{ok: boolean, out: string}>} Runner */
/** @type {Runner} */
const systemRun = (command, args) => new Promise(ok => { execFile(command, args, {timeout: 20_000, windowsHide: true, maxBuffer: 1 << 20}, (error, out) => ok({ok: !error, out: String(out)})); });

/** @param {{config: import('./config.mjs').Config, self?: boolean, startedAt?: string, platform?: string, home?: string, run?: Runner}} options `self`: this very process is the service */
export function backgroundService({config, self = false, startedAt, platform = process.platform, home = homedir(), run = systemRun}) {
  const tag = createHash('sha256').update(root).digest('hex').slice(0, 8), label = platform === 'darwin' ? 'com.sumai.agent.' + tag : platform === 'win32' ? 'SumAI Agent ' + tag : `sumai-agent-${tag}.service`;
  const kind = {linux: 'systemd', darwin: 'launchd', win32: 'task'}[platform] ?? null, file = platform === 'linux' ? join(home, '.config', 'systemd', 'user', label) : join(home, 'Library', 'LaunchAgents', label + '.plist');
  const system = (/** @type {string[]} */ ...args) => run('systemctl', ['--user', ...args]), domain = `gui/${process.getuid?.() ?? 0}`;
  const must = async (/** @type {Promise<{ok: boolean, out: string}>} */ p) => { if (!(await p).ok) throw new AppError('service_failed', 500); };
  async function supported() {
    if (config.users) return 'service_single_user';
    if (!kind) return 'service_unsupported';
    if (kind === 'systemd' && !(await system('show-environment')).ok) return 'service_no_systemd';
    return null;
  }
  async function state() {
    if (kind === 'task') { const q = await run('schtasks', ['/query', '/tn', label, '/xml']); return {installed: q.ok, autostart: q.ok && /<LogonTrigger>[\s\S]*<\/LogonTrigger>/.test(q.out) && !/<LogonTrigger>(?:(?!<\/LogonTrigger>)[\s\S])*<Enabled>false/.test(q.out)}; }
    const installed = kind !== null && existsSync(file);
    return {installed, autostart: installed && (kind === 'launchd' ? readFileSync(file, 'utf8').includes('<key>RunAtLoad</key><true/>') : existsSync(join(dirname(file), 'default.target.wants', label)))};
  }
  const loaded = async () => kind === 'launchd' && (await run('launchctl', ['print', `${domain}/${label}`])).ok;
  const pause = () => new Promise(ok => { setTimeout(ok, 250); });
  /** launchd answers before the old process is gone, and takes nothing of the same name until then. */
  async function bootout() { await run('launchctl', ['bootout', `${domain}/${label}`]); for (let i = 0; i < 80 && await loaded(); i++) await pause(); }
  async function bootstrap() { for (let i = 0; ; i++) { if ((await run('launchctl', ['bootstrap', domain, file])).ok) return; if (i === 8) throw new AppError('service_failed', 500); await pause(); } }
  /** Always as a new entry: launchd holds back one that ran less than ThrottleInterval ago, so a start soon after a stop would wait. @param {boolean} autostart */
  async function launch(autostart) { if (await loaded()) await bootout(); await bootstrap(); if (!autostart) await must(run('launchctl', ['kickstart', `${domain}/${label}`])); }
  /** Puts it down without ending this process when this process is the service. */
  async function unregister() {
    if (kind === 'task') { if ((await state()).installed) { if (!self) await run('schtasks', ['/end', '/tn', label]); await must(run('schtasks', ['/delete', '/tn', label, '/f'])); } return; }
    if (kind === 'systemd') { await system('disable', label); if (!self) await system('stop', label); } else if (!self && await loaded()) await bootout();
    rmSync(file, {force: true});
    if (kind === 'systemd') { await system('daemon-reload'); await system('reset-failed', label); }
  }
  return {
    label, file,
    async status() {
      const reason = await supported();
      return {supported: reason === null, reason, kind, self, startedAt: self ? startedAt : null, ...(reason && !existsSync(file) ? {installed: false, autostart: false} : await state()), persistentKeys: Boolean(config.vaultKey), log: problems(config.dataDir)};
    },
    /** Safe to repeat: the same name is written again with the current settings. @param {{autostart: boolean}} options */
    async install({autostart}) {
      const reason = await supported();
      if (reason) throw new AppError(reason, 400);
      const spec = {node: process.execPath, args: [join(root, 'server.mjs'), '--service', '--data', config.dataDir, '--port', String(config.port)], autostart, label};
      if (/[\0\r\n]/.test(spec.node + spec.args.join(''))) throw new AppError('service_failed', 500);
      if (kind === 'task') {
        if (!self && (await state()).installed) await run('schtasks', ['/end', '/tn', label]);
        const dir = mkdtempSync(join(tmpdir(), 'sumai-task-')), {username} = userInfo();
        try {
          writeFileSync(join(dir, 'task.xml'), '\ufeff' + windowsTask({...spec, user: process.env.USERDOMAIN ? process.env.USERDOMAIN + '\\' + username : username}), 'utf16le');
          await must(run('schtasks', ['/create', '/tn', label, '/xml', join(dir, 'task.xml'), '/f']));
        } finally { rmSync(dir, {recursive: true, force: true}); }
        if (!self) await must(run('schtasks', ['/run', '/tn', label]));
        return;
      }
      mkdirSync(dirname(file), {recursive: true});
      writeFileSync(file, kind === 'systemd' ? systemdUnit(spec) : launchAgent(spec), {mode: 0o600});
      try {
        if (kind === 'systemd') { await must(system('daemon-reload')); await must(system(autostart ? 'enable' : 'disable', label)); if (!self) await must(system('restart', label)); }
        // A change made by the service itself counts from the next sign-in; ending itself here would cut the answer off.
        else if (!self) await launch(autostart);
      } catch (e) { if (!self) await unregister(); throw e; }
    },
    unregister,
    /** For a service that is not at work. */
    async start() {
      const {installed, autostart} = await state();
      if (!installed) throw new AppError('service_not_installed', 409);
      if (kind === 'launchd') return launch(autostart);
      // "start" and "/run" do nothing while the last moments of the old process are not over.
      if (kind === 'systemd') return must(system('restart', label));
      await run('schtasks', ['/end', '/tn', label]);
      await must(run('schtasks', ['/run', '/tn', label]));
    },
  };
}
/** What the service writes instead of a window: codes and times, never texts, names or keys. @param {string} dir */
export function serviceLog(dir) {
  const path = join(dir, 'service.log');
  return (/** @type {Record<string, unknown>} */ entry) => {
    try {
      if (existsSync(path) && statSync(path).size > LOG_BYTES) renameSync(path, path + '.1');
      appendFileSync(path, JSON.stringify({at: new Date().toISOString(), ...entry}) + '\n', {mode: 0o600});
    } catch { /* a full disk must not stop the service */ }
  };
}
/** The latest entries that need a look. @param {string} dir */
function problems(dir) {
  const path = join(dir, 'service.log');
  return (existsSync(path) ? readFileSync(path, 'utf8').slice(-60_000) : '').split('\n').flatMap(l => { try { const e = JSON.parse(l); return e && (/fail|warning/.test(e.event) || e.status === 'failed') ? [{at: String(e.at), event: String(e.event).slice(0, 40), code: typeof (e.code ?? e.reason) === 'string' ? (e.code ?? e.reason).slice(0, 100) : null}] : []; } catch { return []; } }).slice(-20).reverse();
}
