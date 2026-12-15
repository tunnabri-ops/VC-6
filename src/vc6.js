'use strict';
/*
 * VC-6 core: turn a spoken or typed sentence into a small, inspectable
 * action plan, then execute only the steps a person approved.
 *
 * Design rules:
 *  - No shell strings anywhere. Execution is argv arrays via spawn, so a
 *    command like `open youtube; rm -rf ~` can never smuggle a second
 *    command into a shell.
 *  - Arbitrary shell commands are refused by design, not by blocklist.
 *  - Every step carries a risk level; medium and high steps need an
 *    explicit confirmation, power actions need a second opt-in.
 *  - The parser is deterministic and offline. An optional model planner
 *    can propose steps, but its output passes through the same validator.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const SITES = {
  youtube: 'https://www.youtube.com',
  github: 'https://github.com',
  gmail: 'https://mail.google.com',
  google: 'https://www.google.com',
  wikipedia: 'https://en.wikipedia.org',
  stackoverflow: 'https://stackoverflow.com',
  'stack overflow': 'https://stackoverflow.com',
  reddit: 'https://www.reddit.com',
  twitter: 'https://x.com',
  x: 'https://x.com',
  linkedin: 'https://www.linkedin.com',
  maps: 'https://maps.google.com',
  'google maps': 'https://maps.google.com',
  drive: 'https://drive.google.com',
  'google drive': 'https://drive.google.com',
  docs: 'https://docs.google.com',
  calendar: 'https://calendar.google.com',
  notion: 'https://www.notion.so',
  figma: 'https://www.figma.com',
  spotify: 'https://open.spotify.com',
  netflix: 'https://www.netflix.com',
  amazon: 'https://www.amazon.com',
  facebook: 'https://www.facebook.com',
  instagram: 'https://www.instagram.com',
  whatsapp: 'https://web.whatsapp.com',
  chatgpt: 'https://chatgpt.com',
  claude: 'https://claude.ai',
};

const SEARCH_ENGINES = {
  google: (q) => 'https://www.google.com/search?q=' + encodeURIComponent(q),
  youtube: (q) => 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q),
  github: (q) => 'https://github.com/search?q=' + encodeURIComponent(q),
  wikipedia: (q) => 'https://en.wikipedia.org/w/index.php?search=' + encodeURIComponent(q),
  stackoverflow: (q) => 'https://stackoverflow.com/search?q=' + encodeURIComponent(q),
  'stack overflow': (q) => SEARCH_ENGINES.stackoverflow(q),
  duckduckgo: (q) => 'https://duckduckgo.com/?q=' + encodeURIComponent(q),
  bing: (q) => 'https://www.bing.com/search?q=' + encodeURIComponent(q),
  maps: (q) => 'https://maps.google.com/?q=' + encodeURIComponent(q),
  amazon: (q) => 'https://www.amazon.com/s?k=' + encodeURIComponent(q),
  reddit: (q) => 'https://www.reddit.com/search/?q=' + encodeURIComponent(q),
};

/* Allowlisted applications, as argv per platform. Users can extend this
 * with a vc6.config.json file; unknown apps are never guessed. */
const DEFAULT_APPS = {
  calculator: { darwin: ['open', '-a', 'Calculator'], linux: ['gnome-calculator'], win32: ['calc.exe'] },
  terminal: { darwin: ['open', '-a', 'Terminal'], linux: ['x-terminal-emulator'], win32: ['cmd.exe', '/c', 'start', 'cmd.exe'] },
  files: { darwin: ['open', os.homedir()], linux: ['xdg-open', os.homedir()], win32: ['explorer.exe', os.homedir()] },
  finder: { darwin: ['open', os.homedir()], linux: ['xdg-open', os.homedir()], win32: ['explorer.exe', os.homedir()] },
  'file manager': { darwin: ['open', os.homedir()], linux: ['xdg-open', os.homedir()], win32: ['explorer.exe', os.homedir()] },
  browser: { darwin: ['open', 'https://example.com'], linux: ['xdg-open', 'https://example.com'], win32: ['cmd.exe', '/c', 'start', '', 'https://example.com'] },
  chrome: { darwin: ['open', '-a', 'Google Chrome'], linux: ['google-chrome'], win32: ['cmd.exe', '/c', 'start', 'chrome'] },
  firefox: { darwin: ['open', '-a', 'Firefox'], linux: ['firefox'], win32: ['cmd.exe', '/c', 'start', 'firefox'] },
  vscode: { darwin: ['open', '-a', 'Visual Studio Code'], linux: ['code'], win32: ['cmd.exe', '/c', 'start', 'code'] },
  'vs code': { darwin: ['open', '-a', 'Visual Studio Code'], linux: ['code'], win32: ['cmd.exe', '/c', 'start', 'code'] },
  code: { darwin: ['open', '-a', 'Visual Studio Code'], linux: ['code'], win32: ['cmd.exe', '/c', 'start', 'code'] },
  notes: { darwin: ['open', '-a', 'Notes'], linux: ['gedit'], win32: ['notepad.exe'] },
  notepad: { darwin: ['open', '-a', 'TextEdit'], linux: ['gedit'], win32: ['notepad.exe'] },
  spotify: { darwin: ['open', '-a', 'Spotify'], linux: ['spotify'], win32: ['cmd.exe', '/c', 'start', 'spotify:'] },
  slack: { darwin: ['open', '-a', 'Slack'], linux: ['slack'], win32: ['cmd.exe', '/c', 'start', 'slack:'] },
  discord: { darwin: ['open', '-a', 'Discord'], linux: ['discord'], win32: ['cmd.exe', '/c', 'start', 'discord:'] },
  settings: { darwin: ['open', '-a', 'System Settings'], linux: ['gnome-control-center'], win32: ['cmd.exe', '/c', 'start', 'ms-settings:'] },
  camera: { darwin: ['open', '-a', 'Photo Booth'], linux: ['cheese'], win32: ['cmd.exe', '/c', 'start', 'microsoft.windows.camera:'] },
  photos: { darwin: ['open', '-a', 'Photos'], linux: ['xdg-open', path.join(os.homedir(), 'Pictures')], win32: ['cmd.exe', '/c', 'start', 'ms-photos:'] },
  music: { darwin: ['open', '-a', 'Music'], linux: ['xdg-open', path.join(os.homedir(), 'Music')], win32: ['cmd.exe', '/c', 'start', 'mswindowsmusic:'] },
  mail: { darwin: ['open', '-a', 'Mail'], linux: ['xdg-open', 'mailto:'], win32: ['cmd.exe', '/c', 'start', 'mailto:'] },
  calendar: { darwin: ['open', '-a', 'Calendar'], linux: ['gnome-calendar'], win32: ['cmd.exe', '/c', 'start', 'outlookcal:'] },
};

const STEP_TYPES = {
  open_url: { risk: 'low', label: 'Open a web page' },
  web_search: { risk: 'low', label: 'Search the web' },
  clipboard_write: { risk: 'low', label: 'Copy text to the clipboard' },
  note_append: { risk: 'low', label: 'Append a note' },
  timer: { risk: 'low', label: 'Start a timer' },
  wait: { risk: 'low', label: 'Wait' },
  speak: { risk: 'low', label: 'Speak text aloud' },
  open_app: { risk: 'medium', label: 'Open an application' },
  open_path: { risk: 'medium', label: 'Open a file or folder' },
  screenshot: { risk: 'medium', label: 'Take a screenshot' },
  volume: { risk: 'medium', label: 'Change the volume' },
  media: { risk: 'medium', label: 'Control media playback' },
  lock_screen: { risk: 'medium', label: 'Lock the screen' },
  close_app: { risk: 'high', label: 'Close an application' },
  power: { risk: 'high', label: 'Power action' },
  blocked: { risk: 'blocked', label: 'Refused' },
  unknown: { risk: 'blocked', label: 'Not understood' },
};

const RISK_ORDER = { low: 0, medium: 1, high: 2, blocked: 3 };

function clean(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function stripWakeWord(text) {
  return text.replace(/^(hey|hi|ok|okay)\s+(vc-?6|computer|assistant)[,.\s]+/i, '').trim();
}

function normaliseUrl(raw) {
  let value = clean(raw).replace(/[.,!?]+$/, '');
  if (!value) return null;
  if (/^(javascript|data|file|vbscript):/i.test(value)) return null;
  if (!/^https?:\/\//i.test(value)) {
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(value)) return null;
    value = 'https://' + value;
  }
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

function parseDuration(text) {
  const latin = clean(text).replace(/[০-৯]/g,
    (digit) => '০১২৩৪৫৬৭৮৯'.indexOf(digit));
  const match = latin.toLowerCase().match(
    /(\d+(?:\.\d+)?)\s*(seconds?|secs?|minutes?|mins?|hours?|hrs?|সেকেন্ড|মিনিট|ঘণ্টা|ঘন্টা)/);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2];
  if (/hour|hr|ঘণ্টা|ঘন্টা/.test(unit)) return Math.round(amount * 3600);
  if (/min|মিনিট/.test(unit)) return Math.round(amount * 60);
  return Math.round(amount);
}

function step(type, fields, describe) {
  return Object.assign({ type, risk: STEP_TYPES[type].risk, describe }, fields || {});
}

function blocked(reason, describe) {
  return step('blocked', { reason }, describe || 'Refused: ' + reason);
}

const SHELL_HINT = /\b(rm|sudo|chmod|chown|curl|wget|bash|sh|powershell|cmd|eval|exec|killall|mkfs|dd)\b|&&|\|\||\$\(|`[^`]+`|\b(run|execute)\s+(the\s+)?(command|shell|script)\b/i;

function parseClause(clause, apps) {
  const original = clean(clause);
  const text = original.replace(/[.!?]+$/, '');
  const lower = text.toLowerCase();
  if (!text) return null;

  if (SHELL_HINT.test(text)) {
    return blocked('arbitrary shell commands are never run from voice or text input',
      'Refused a shell-style command');
  }

  let m;

  /* Power and closing apps first: they must never fall through to a
   * looser pattern. */
  if (/^(shut\s?down|power off|turn off (the )?(computer|pc|mac)|restart|reboot|sleep|hibernate)\b/i.test(lower)) {
    const action = /restart|reboot/.test(lower) ? 'restart'
      : /sleep|hibernate/.test(lower) ? 'sleep' : 'shutdown';
    return step('power', { action }, 'Power action: ' + action);
  }
  if ((m = lower.match(/^(close|quit|kill|stop)\s+(.+)$/))) {
    const app = clean(m[2]).replace(/\s+app$/, '');
    if (apps[app]) return step('close_app', { app }, 'Close ' + app);
    return blocked('"' + app + '" is not in the known-apps list, so it will not be closed',
      'Refused to close an unknown app');
  }
  if (/^lock(\s+(my|the))?\s*(computer|pc|mac|screen)?$/.test(lower)) {
    return step('lock_screen', {}, 'Lock the screen');
  }

  /* Timers and reminders. */
  if ((m = text.match(/^remind me in (.+?) to (.+)$/i))) {
    const seconds = parseDuration(m[1]);
    if (seconds) return step('timer', { seconds, label: clean(m[2]) },
      'Remind in ' + seconds + 's: ' + clean(m[2]));
  }
  if ((m = text.match(/^(set )?(a )?timer( for)? (.+)$/i)) ||
      (m = text.match(/^টাইমার (.+)$/))) {
    const seconds = parseDuration(m[m.length - 1]);
    if (seconds) return step('timer', { seconds, label: 'Timer' },
      'Timer for ' + seconds + ' seconds');
  }
  if ((m = text.match(/^wait (.+)$/i))) {
    const seconds = parseDuration(m[1]);
    if (seconds) return step('wait', { seconds }, 'Wait ' + seconds + ' seconds');
  }

  /* Notes, clipboard, speech. */
  if ((m = text.match(/^(note|write down|remember)[:\s]+(.+)$/i)) ||
      (m = text.match(/^নোট( করো)?[:\s]+(.+)$/))) {
    const note = clean(m[m.length - 1]);
    return step('note_append', { text: note }, 'Note: ' + note);
  }
  if ((m = text.match(/^copy (.+?)( to( the)? clipboard)?$/i))) {
    return step('clipboard_write', { text: clean(m[1]) },
      'Copy to clipboard: ' + clean(m[1]));
  }
  if ((m = text.match(/^(say|speak|read aloud)[:\s]+(.+)$/i))) {
    return step('speak', { text: clean(m[2]) }, 'Say: ' + clean(m[2]));
  }

  /* Screenshot, volume, media. */
  if (/^(take )?(a )?screenshot$/.test(lower)) {
    return step('screenshot', {}, 'Take a screenshot');
  }
  if ((m = lower.match(/^(set )?volume( to)? (\d{1,3})%?$/))) {
    const level = Math.min(100, Number(m[3]));
    return step('volume', { action: 'set', level }, 'Set volume to ' + level + '%');
  }
  if (/^(volume up|louder|turn (the )?volume up)$/.test(lower)) {
    return step('volume', { action: 'up' }, 'Volume up');
  }
  if (/^(volume down|quieter|turn (the )?volume down)$/.test(lower)) {
    return step('volume', { action: 'down' }, 'Volume down');
  }
  if (/^(mute|unmute)$/.test(lower)) {
    return step('volume', { action: lower }, lower === 'mute' ? 'Mute' : 'Unmute');
  }
  if (/^(play|pause|resume)(\s+(music|song|video|media))?$/.test(lower)) {
    const action = lower.startsWith('pause') ? 'pause' : 'play';
    return step('media', { action }, (action === 'play' ? 'Play' : 'Pause') + ' media');
  }
  if (/^(next|previous|prev)(\s+(track|song))?$/.test(lower)) {
    const action = lower.startsWith('next') ? 'next' : 'previous';
    return step('media', { action }, action === 'next' ? 'Next track' : 'Previous track');
  }

  /* Search: English and Bangla forms. */
  if ((m = text.match(/^search (.+?) (for|on) (.+)$/i))) {
    const engine = clean(m[1]).toLowerCase();
    const query = clean(m[3]);
    if (SEARCH_ENGINES[engine]) {
      return step('web_search', { engine, query, url: SEARCH_ENGINES[engine](query) },
        'Search ' + engine + ' for "' + query + '"');
    }
    return step('web_search', { engine: 'google', query: clean(m[1]) + ' ' + query,
      url: SEARCH_ENGINES.google(clean(m[1]) + ' ' + query) },
      'Search Google for "' + clean(m[1]) + ' ' + query + '"');
  }
  if ((m = text.match(/^(google|search for|search|look up|find)[:\s]+(.+)$/i))) {
    const query = clean(m[2]);
    return step('web_search', { engine: 'google', query, url: SEARCH_ENGINES.google(query) },
      'Search Google for "' + query + '"');
  }
  if ((m = text.match(/^(ইউটিউবে|গুগলে|গিটহাবে)\s+(.+?)\s*(খুঁজো|খোঁজো|সার্চ করো)?$/))) {
    const engine = m[1] === 'ইউটিউবে' ? 'youtube' : m[1] === 'গিটহাবে' ? 'github' : 'google';
    const query = clean(m[2]);
    return step('web_search', { engine, query, url: SEARCH_ENGINES[engine](query) },
      'Search ' + engine + ' for "' + query + '"');
  }

  /* Open: site name, URL, app, or path. */
  if ((m = text.match(/^(open|go to|visit|launch|start)\s+(.+)$/i)) ||
      (m = text.match(/^(.+?)\s+(খোলো|খুলো|ওপেন করো)$/))) {
    const target = clean(m[m.length - 1]).replace(/^the\s+/i, '');
    const key = target.toLowerCase().replace(/\s+(website|site|app)$/, '');
    if (SITES[key]) {
      return step('open_url', { url: SITES[key], name: key }, 'Open ' + key);
    }
    if (apps[key]) {
      return step('open_app', { app: key }, 'Open ' + key);
    }
    if (/^[~./]/.test(target) || /^[a-z]:\\/i.test(target)) {
      return step('open_path', { path: target }, 'Open ' + target);
    }
    const url = normaliseUrl(target);
    if (url) return step('open_url', { url }, 'Open ' + url);
    return step('unknown', { input: original, suggestions: suggest(target, apps) },
      'Not understood: "' + original + '"');
  }

  return step('unknown', { input: original, suggestions: suggest(text, apps) },
    'Not understood: "' + original + '"');
}

function editDistance(a, b) {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) rows[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      rows[i][j] = Math.min(
        rows[i - 1][j] + 1,
        rows[i][j - 1] + 1,
        rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return rows[a.length][b.length];
}

function suggest(target, apps) {
  const names = [...Object.keys(SITES), ...Object.keys(apps)];
  const probe = clean(target).toLowerCase();
  return names
    .map((name) => ({ name, distance: editDistance(probe, name) }))
    .filter((entry) => entry.distance <= 3 || entry.name.startsWith(probe.slice(0, 3)))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 3)
    .map((entry) => 'open ' + entry.name);
}

function splitClauses(text) {
  return stripWakeWord(clean(text))
    .split(/\s*(?:;|\bthen\b|\band then\b|তারপর)\s*/i)
    .map(clean)
    .filter(Boolean);
}

function planCommand(input, options) {
  const opts = options || {};
  const apps = Object.assign({}, DEFAULT_APPS, opts.apps || {});
  const clauses = splitClauses(input);
  const steps = clauses.map((clause) => parseClause(clause, apps)).filter(Boolean);
  if (!steps.length) steps.push(step('unknown', { input: clean(input), suggestions: [] },
    'Not understood: empty command'));
  return finishPlan(clean(input), steps, opts);
}

function finishPlan(input, steps, opts) {
  const risk = steps.reduce((worst, s) =>
    RISK_ORDER[s.risk] > RISK_ORDER[worst] ? s.risk : worst, 'low');
  return {
    id: crypto.randomBytes(6).toString('hex'),
    createdAt: new Date((opts && opts.now) || Date.now()).toISOString(),
    input,
    steps,
    risk,
    executable: risk !== 'blocked',
    requiresConfirmation: RISK_ORDER[risk] >= RISK_ORDER.medium && risk !== 'blocked',
  };
}

/* Validate a step that came from outside the parser (model planner, API
 * client, saved routine). Returns a clean step or a blocked step. */
function validateStep(raw, options) {
  const opts = options || {};
  const apps = Object.assign({}, DEFAULT_APPS, opts.apps || {});
  if (!raw || typeof raw !== 'object' || !STEP_TYPES[raw.type] ||
      raw.type === 'blocked' || raw.type === 'unknown') {
    return blocked('step type "' + (raw && raw.type) + '" is not allowed');
  }
  switch (raw.type) {
    case 'open_url': {
      const url = normaliseUrl(raw.url || '');
      if (!url) return blocked('only http/https URLs can be opened');
      return step('open_url', { url }, 'Open ' + url);
    }
    case 'web_search': {
      const engine = SEARCH_ENGINES[String(raw.engine || 'google').toLowerCase()]
        ? String(raw.engine).toLowerCase() : 'google';
      const query = clean(raw.query).slice(0, 300);
      if (!query) return blocked('search needs a query');
      return step('web_search', { engine, query, url: SEARCH_ENGINES[engine](query) },
        'Search ' + engine + ' for "' + query + '"');
    }
    case 'open_app':
    case 'close_app': {
      const app = clean(raw.app).toLowerCase();
      if (!apps[app]) return blocked('"' + app + '" is not a known app');
      return step(raw.type, { app }, (raw.type === 'open_app' ? 'Open ' : 'Close ') + app);
    }
    case 'open_path': {
      const target = clean(raw.path);
      if (!target || target.length > 500) return blocked('path is missing or too long');
      return step('open_path', { path: target }, 'Open ' + target);
    }
    case 'clipboard_write':
    case 'note_append':
    case 'speak': {
      const text = String(raw.text || '').slice(0, 2000);
      if (!clean(text)) return blocked(raw.type + ' needs text');
      return step(raw.type, { text }, STEP_TYPES[raw.type].label + ': ' + clean(text).slice(0, 80));
    }
    case 'timer':
    case 'wait': {
      const seconds = Math.round(Number(raw.seconds));
      if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 86400) {
        return blocked(raw.type + ' needs 1..86400 seconds');
      }
      const label = clean(raw.label || (raw.type === 'timer' ? 'Timer' : '')).slice(0, 120);
      return step(raw.type, { seconds, label },
        raw.type === 'timer' ? 'Timer ' + seconds + 's: ' + label : 'Wait ' + seconds + 's');
    }
    case 'volume': {
      if (!['up', 'down', 'mute', 'unmute', 'set'].includes(raw.action)) {
        return blocked('unknown volume action');
      }
      const fields = { action: raw.action };
      if (raw.action === 'set') fields.level = Math.max(0, Math.min(100, Number(raw.level) || 0));
      return step('volume', fields, 'Volume: ' + raw.action);
    }
    case 'media': {
      if (!['play', 'pause', 'next', 'previous'].includes(raw.action)) {
        return blocked('unknown media action');
      }
      return step('media', { action: raw.action }, 'Media: ' + raw.action);
    }
    case 'power': {
      if (!['shutdown', 'restart', 'sleep'].includes(raw.action)) {
        return blocked('unknown power action');
      }
      return step('power', { action: raw.action }, 'Power action: ' + raw.action);
    }
    case 'screenshot':
      return step('screenshot', {}, 'Take a screenshot');
    case 'lock_screen':
      return step('lock_screen', {}, 'Lock the screen');
    default:
      return blocked('step type "' + raw.type + '" is not allowed');
  }
}

function validatePlan(raw, options) {
  const opts = options || {};
  const rawSteps = raw && Array.isArray(raw.steps) ? raw.steps.slice(0, 20) : [];
  const steps = rawSteps.map((s) => validateStep(s, opts));
  if (!steps.length) steps.push(blocked('plan has no steps'));
  return finishPlan(clean(raw && raw.input), steps, opts);
}

/* Pure argv builder: what would run on each platform, without running it.
 * Returns { cmd, args } or { unsupported: reason } or { internal: name }
 * for steps VC-6 handles itself (note, timer, wait). */
function buildExecCommand(s, platform, options) {
  const opts = options || {};
  const apps = Object.assign({}, DEFAULT_APPS, opts.apps || {});
  const plat = platform || process.platform;
  const open = plat === 'darwin' ? ['open'] : plat === 'win32' ? ['cmd.exe', '/c', 'start', ''] : ['xdg-open'];

  switch (s.type) {
    case 'note_append':
    case 'timer':
    case 'wait':
      return { internal: s.type };
    case 'open_url':
    case 'web_search':
      return { cmd: open[0], args: [...open.slice(1), s.url] };
    case 'open_path': {
      const target = s.path.startsWith('~')
        ? path.join(os.homedir(), s.path.slice(1)) : s.path;
      return { cmd: open[0], args: [...open.slice(1), target] };
    }
    case 'open_app': {
      const argv = apps[s.app] && apps[s.app][plat];
      if (!argv) return { unsupported: s.app + ' has no ' + plat + ' launcher configured' };
      return { cmd: argv[0], args: argv.slice(1) };
    }
    case 'close_app': {
      if (plat === 'darwin') {
        const name = (apps[s.app].darwin.find((a, i) => apps[s.app].darwin[i - 1] === '-a')) || s.app;
        return { cmd: 'osascript', args: ['-e', 'tell application "' + name.replace(/"/g, '') + '" to quit'] };
      }
      if (plat === 'win32') return { cmd: 'taskkill', args: ['/IM', s.app + '.exe'] };
      return { cmd: 'pkill', args: ['-x', s.app] };
    }
    case 'clipboard_write':
      if (plat === 'darwin') return { cmd: 'pbcopy', args: [], stdin: s.text };
      if (plat === 'win32') {
        return { cmd: 'powershell.exe', args: ['-NoProfile', '-Command',
          'Set-Clipboard -Value $input'], stdin: s.text };
      }
      return { cmd: 'xclip', args: ['-selection', 'clipboard'], stdin: s.text,
        fallback: { cmd: 'wl-copy', args: [], stdin: s.text } };
    case 'speak':
      if (plat === 'darwin') return { cmd: 'say', args: [s.text] };
      if (plat === 'win32') {
        return { cmd: 'powershell.exe', args: ['-NoProfile', '-Command',
          'Add-Type -AssemblyName System.Speech; ' +
          '(New-Object System.Speech.Synthesis.SpeechSynthesizer).Speak($input)'],
          stdin: s.text };
      }
      return { cmd: 'spd-say', args: [s.text],
        fallback: { cmd: 'espeak', args: [s.text] } };
    case 'screenshot': {
      const file = path.join(opts.screenshotDir || os.homedir(),
        'vc6-screenshot-' + new Date().toISOString().replace(/[:.]/g, '-') + '.png');
      if (plat === 'darwin') return { cmd: 'screencapture', args: [file], file };
      if (plat === 'win32') return { unsupported: 'screenshots need a helper on Windows; use Win+Shift+S' };
      return { cmd: 'gnome-screenshot', args: ['-f', file], file,
        fallback: { cmd: 'scrot', args: [file], file } };
    }
    case 'volume': {
      if (plat === 'darwin') {
        const script = s.action === 'set' ? 'set volume output volume ' + s.level
          : s.action === 'mute' ? 'set volume with output muted'
          : s.action === 'unmute' ? 'set volume without output muted'
          : 'set volume output volume ((output volume of (get volume settings)) ' +
            (s.action === 'up' ? '+ 10' : '- 10') + ')';
        return { cmd: 'osascript', args: ['-e', script] };
      }
      if (plat === 'win32') return { unsupported: 'volume control needs a helper on Windows' };
      const arg = s.action === 'set' ? s.level + '%'
        : s.action === 'up' ? '10%+' : s.action === 'down' ? '10%-'
        : s.action === 'mute' ? 'mute' : 'unmute';
      return { cmd: 'pactl', args: ['set-sink-volume', '@DEFAULT_SINK@', arg] };
    }
    case 'media': {
      if (plat === 'linux') {
        const verb = { play: 'play', pause: 'pause', next: 'next', previous: 'previous' }[s.action];
        return { cmd: 'playerctl', args: [verb] };
      }
      if (plat === 'darwin') {
        const code = { play: 16, pause: 16, next: 17, previous: 18 }[s.action];
        return { cmd: 'osascript', args: ['-e',
          'tell application "System Events" to key code ' + code] };
      }
      return { unsupported: 'media keys need a helper on Windows' };
    }
    case 'lock_screen':
      if (plat === 'darwin') return { cmd: 'pmset', args: ['displaysleepnow'] };
      if (plat === 'win32') return { cmd: 'rundll32.exe', args: ['user32.dll,LockWorkStation'] };
      return { cmd: 'loginctl', args: ['lock-session'] };
    case 'power': {
      if (plat === 'darwin') {
        const verb = { shutdown: 'shut down', restart: 'restart', sleep: 'sleep' }[s.action];
        return { cmd: 'osascript', args: ['-e', 'tell application "Finder" to ' + verb] };
      }
      if (plat === 'win32') {
        const flag = { shutdown: '/s', restart: '/r', sleep: '/h' }[s.action];
        return { cmd: 'shutdown.exe', args: [flag, '/t', '5'] };
      }
      const verb = { shutdown: 'poweroff', restart: 'reboot', sleep: 'suspend' }[s.action];
      return { cmd: 'systemctl', args: [verb] };
    }
    default:
      return { unsupported: 'step type ' + s.type + ' cannot execute' };
  }
}

function defaultRunner(command) {
  return new Promise((resolve) => {
    const child = spawn(command.cmd, command.args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', (err) => resolve({ ok: false, error: err.message, code: err.code }));
    child.on('close', (code) => resolve(code === 0
      ? { ok: true }
      : { ok: false, error: clean(stderr) || 'exit code ' + code }));
    if (command.stdin != null) child.stdin.write(command.stdin);
    child.stdin.end();
  });
}

/*
 * Execute an approved plan. Options:
 *   dryRun        report what would run, run nothing
 *   confirmed     required for medium/high steps
 *   allowPower    second opt-in for power steps
 *   runner        injectable command runner (tests, embedding)
 *   scheduler     injectable (seconds, label) => void for timers
 *   sleep         injectable wait implementation
 *   noteFile      where note_append writes
 *   onTimer       called when a timer fires (default: bell + speak attempt)
 */
async function executePlan(rawPlan, options) {
  const opts = options || {};
  const plan = validatePlan(rawPlan, opts);
  const runner = opts.runner || defaultRunner;
  const results = [];

  if (!plan.executable) {
    return { ok: false, plan, results,
      error: 'plan contains a refused or unknown step and will not run' };
  }
  if (plan.requiresConfirmation && !opts.confirmed && !opts.dryRun) {
    return { ok: false, plan, results, needsConfirmation: true,
      error: 'this plan has ' + plan.risk + '-risk steps; confirmation required' };
  }
  if (plan.steps.some((s) => s.type === 'power') && !opts.allowPower && !opts.dryRun) {
    return { ok: false, plan, results, needsPowerOptIn: true,
      error: 'power actions need the explicit allowPower opt-in' };
  }

  for (const s of plan.steps) {
    const command = buildExecCommand(s, opts.platform, opts);
    if (opts.dryRun) {
      results.push({ step: s, status: 'dry-run', command });
      continue;
    }
    try {
      if (command.unsupported) {
        results.push({ step: s, status: 'unsupported', error: command.unsupported });
        continue;
      }
      if (command.internal === 'note_append') {
        const file = opts.noteFile || path.join(dataDir(opts), 'notes.md');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.appendFileSync(file, '- ' + new Date().toISOString() + ' ' + s.text + '\n');
        results.push({ step: s, status: 'done', file });
        continue;
      }
      if (command.internal === 'timer') {
        const schedule = opts.scheduler || ((seconds, label) => {
          setTimeout(() => {
            process.stdout.write('\x07');
            if (opts.onTimer) opts.onTimer(label);
          }, seconds * 1000).unref();
        });
        schedule(s.seconds, s.label);
        results.push({ step: s, status: 'scheduled', seconds: s.seconds });
        continue;
      }
      if (command.internal === 'wait') {
        await (opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms))))(s.seconds * 1000);
        results.push({ step: s, status: 'done' });
        continue;
      }
      let outcome = await runner(command);
      if (!outcome.ok && command.fallback && outcome.code === 'ENOENT') {
        outcome = await runner(command.fallback);
      }
      if (!outcome.ok) {
        const hint = outcome.code === 'ENOENT'
          ? ' (' + command.cmd + ' is not installed on this machine)' : '';
        results.push({ step: s, status: 'failed', error: outcome.error + hint });
        return { ok: false, plan, results,
          error: 'stopped at "' + s.describe + '": ' + outcome.error + hint };
      }
      results.push({ step: s, status: 'done', file: command.file });
    } catch (err) {
      results.push({ step: s, status: 'failed', error: err.message });
      return { ok: false, plan, results, error: 'stopped at "' + s.describe + '": ' + err.message };
    }
  }
  return { ok: true, plan, results };
}

/* ---------- local store: history + routines ---------- */

function dataDir(opts) {
  return (opts && opts.dataDir) || process.env.VC6_HOME ||
    path.join(os.homedir(), '.vc6');
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

function recordHistory(entry, opts) {
  const file = path.join(dataDir(opts), 'history.json');
  const history = readJson(file, []);
  history.unshift(Object.assign({ at: new Date().toISOString() }, entry));
  writeJsonAtomic(file, history.slice(0, 200));
  return history[0];
}

function listHistory(opts) {
  return readJson(path.join(dataDir(opts), 'history.json'), []);
}

function loadRoutines(opts) {
  return readJson(path.join(dataDir(opts), 'routines.json'), {});
}

function saveRoutine(name, input, opts) {
  const key = clean(name).toLowerCase();
  if (!key) throw new Error('routine needs a name');
  const plan = planCommand(input, opts);
  if (!plan.executable) throw new Error('routine contains a refused or unknown step');
  const routines = loadRoutines(opts);
  routines[key] = { name: key, input: clean(input), steps: plan.steps,
    updatedAt: new Date().toISOString() };
  writeJsonAtomic(path.join(dataDir(opts), 'routines.json'), routines);
  return routines[key];
}

function deleteRoutine(name, opts) {
  const routines = loadRoutines(opts);
  const key = clean(name).toLowerCase();
  if (!routines[key]) return false;
  delete routines[key];
  writeJsonAtomic(path.join(dataDir(opts), 'routines.json'), routines);
  return true;
}

function loadConfig(file) {
  const candidates = file ? [file]
    : [path.join(process.cwd(), 'vc6.config.json'),
       path.join(os.homedir(), '.vc6', 'config.json')];
  for (const candidate of candidates) {
    const config = readJson(candidate, null);
    if (config && typeof config === 'object') {
      return { apps: config.apps || {}, noteFile: config.noteFile,
        screenshotDir: config.screenshotDir };
    }
  }
  return { apps: {} };
}

/* ---------- optional model planner (OpenAI-compatible) ---------- */

const MODEL_PROMPT = [
  'You convert a spoken desktop command into JSON steps for VC-6.',
  'Reply with JSON only: {"steps":[...]}. Allowed step types:',
  'open_url {url}, web_search {engine,query}, open_app {app},',
  'open_path {path}, clipboard_write {text}, note_append {text},',
  'timer {seconds,label}, wait {seconds}, speak {text}, screenshot {},',
  'volume {action: up|down|mute|unmute|set, level},',
  'media {action: play|pause|next|previous}, lock_screen {},',
  'close_app {app}, power {action: shutdown|restart|sleep}.',
  'Never invent shell commands. If unsure, return {"steps":[]}.',
].join(' ');

async function planWithModel(input, options) {
  const opts = options || {};
  const endpoint = String(opts.endpoint || '').replace(/\/$/, '');
  if (!endpoint) throw new Error('model planner needs an endpoint');
  const fetchFn = opts.fetchFn || fetch;
  const response = await fetchFn(endpoint + '/chat/completions', {
    method: 'POST',
    headers: Object.assign({ 'content-type': 'application/json' },
      opts.apiKey ? { authorization: 'Bearer ' + opts.apiKey } : {}),
    body: JSON.stringify({
      model: opts.model || 'default',
      temperature: 0,
      messages: [
        { role: 'system', content: MODEL_PROMPT },
        { role: 'user', content: clean(input) },
      ],
    }),
  });
  if (!response.ok) throw new Error('model endpoint returned HTTP ' + response.status);
  const body = await response.json();
  const content = body.choices && body.choices[0] &&
    body.choices[0].message && body.choices[0].message.content;
  const jsonText = String(content || '').replace(/^```(?:json)?|```$/g, '').trim();
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('model did not return valid JSON');
  }
  /* Whatever the model proposed still goes through the same validator. */
  return validatePlan({ input: clean(input), steps: parsed.steps }, opts);
}

function capabilities(platform) {
  const plat = platform || process.platform;
  const probe = (type, fields) =>
    !buildExecCommand(step(type, fields), plat).unsupported;
  return {
    platform: plat,
    open_url: true,
    web_search: true,
    open_app: true,
    clipboard_write: probe('clipboard_write', { text: 'x' }),
    screenshot: probe('screenshot', {}),
    volume: probe('volume', { action: 'up' }),
    media: probe('media', { action: 'play' }),
    lock_screen: probe('lock_screen', {}),
    speak: probe('speak', { text: 'x' }),
    voice_input: 'browser Web Speech API (studio page), where supported',
    screen_vision: false,
    mouse_keyboard_injection: false,
  };
}

module.exports = {
  SITES,
  SEARCH_ENGINES,
  DEFAULT_APPS,
  STEP_TYPES,
  planCommand,
  validateStep,
  validatePlan,
  buildExecCommand,
  executePlan,
  normaliseUrl,
  parseDuration,
  recordHistory,
  listHistory,
  loadRoutines,
  saveRoutine,
  deleteRoutine,
  loadConfig,
  planWithModel,
  capabilities,
  dataDir,
};
