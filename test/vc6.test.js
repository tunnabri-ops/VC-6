'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const vc6 = require('../src/vc6');
const { createServer } = require('../src/server');
const mcp = require('../src/mcp');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'vc6-test-'));
}

test('search commands build engine URLs', () => {
  const yt = vc6.planCommand('search youtube for lofi beats');
  assert.equal(yt.steps[0].type, 'web_search');
  assert.equal(yt.steps[0].url,
    'https://www.youtube.com/results?search_query=lofi%20beats');
  const g = vc6.planCommand('google node test runner');
  assert.equal(g.steps[0].engine, 'google');
  assert.match(g.steps[0].url, /q=node%20test%20runner/);
});

test('open resolves sites, apps, paths and bare domains', () => {
  assert.equal(vc6.planCommand('open github').steps[0].url, 'https://github.com');
  assert.equal(vc6.planCommand('open calculator').steps[0].type, 'open_app');
  assert.equal(vc6.planCommand('open ~/Documents').steps[0].type, 'open_path');
  assert.equal(vc6.planCommand('open example.com/docs').steps[0].url,
    'https://example.com/docs');
});

test('multi-step commands split on then / semicolon / তারপর', () => {
  const plan = vc6.planCommand('open gmail then set a timer for 10 minutes; note: standup');
  assert.deepEqual(plan.steps.map((s) => s.type),
    ['open_url', 'timer', 'note_append']);
  assert.equal(plan.steps[1].seconds, 600);
  const bn = vc6.planCommand('গুগলে আবহাওয়া খুঁজো তারপর ইউটিউবে গান খুঁজো');
  assert.deepEqual(bn.steps.map((s) => s.engine), ['google', 'youtube']);
});

test('Bangla commands parse', () => {
  const search = vc6.planCommand('ইউটিউবে রবীন্দ্রসংগীত খুঁজো');
  assert.equal(search.steps[0].engine, 'youtube');
  assert.equal(search.steps[0].query, 'রবীন্দ্রসংগীত');
  assert.equal(vc6.planCommand('নোট করো বাজার করতে হবে').steps[0].type, 'note_append');
  assert.equal(vc6.planCommand('টাইমার ৫ মিনিট').steps[0].seconds, 300);
  assert.equal(vc6.planCommand('টাইমার 5 মিনিট').steps[0].seconds, 300);
});

test('timers, reminders, clipboard, speech, volume, media', () => {
  const remind = vc6.planCommand('remind me in 25 minutes to stretch');
  assert.deepEqual([remind.steps[0].type, remind.steps[0].seconds, remind.steps[0].label],
    ['timer', 1500, 'stretch']);
  assert.equal(vc6.planCommand('copy hello world to clipboard').steps[0].text, 'hello world');
  assert.equal(vc6.planCommand('say meeting at five').steps[0].type, 'speak');
  assert.equal(vc6.planCommand('set volume to 40').steps[0].level, 40);
  assert.equal(vc6.planCommand('volume up').steps[0].action, 'up');
  assert.equal(vc6.planCommand('pause music').steps[0].action, 'pause');
  assert.equal(vc6.planCommand('next track').steps[0].action, 'next');
  assert.equal(vc6.planCommand('take a screenshot').steps[0].type, 'screenshot');
  assert.equal(vc6.planCommand('lock my computer').steps[0].type, 'lock_screen');
});

test('shell-style commands are refused, never executed', async () => {
  for (const input of ['run command rm -rf /', 'open youtube && rm -rf ~',
    'sudo shutdown', 'execute the script']) {
    const plan = vc6.planCommand(input);
    assert.equal(plan.executable, false, input);
    const result = await vc6.executePlan(plan, {
      confirmed: true, allowPower: true,
      runner: async () => { throw new Error('runner must not be called'); },
    });
    assert.equal(result.ok, false, input);
  }
});

test('dangerous URLs are rejected', () => {
  assert.equal(vc6.normaliseUrl('javascript:alert(1)'), null);
  assert.equal(vc6.normaliseUrl('data:text/html;base64,SGVsbG8='), null);
  assert.equal(vc6.validateStep({ type: 'open_url', url: 'file:///etc/passwd' }).type,
    'blocked');
  assert.equal(vc6.planCommand('open javascript:alert(1)').executable, false);
});

test('unknown commands suggest close matches', () => {
  const plan = vc6.planCommand('open githb');
  assert.equal(plan.steps[0].type, 'unknown');
  assert.ok(plan.steps[0].suggestions.includes('open github'));
  assert.equal(plan.executable, false);
});

test('risk levels drive confirmation', () => {
  assert.equal(vc6.planCommand('open github').requiresConfirmation, false);
  assert.equal(vc6.planCommand('open calculator').risk, 'medium');
  assert.equal(vc6.planCommand('open calculator').requiresConfirmation, true);
  assert.equal(vc6.planCommand('close spotify').risk, 'high');
  assert.equal(vc6.planCommand('shutdown').steps[0].type, 'power');
});

test('closing an unknown app is refused', () => {
  const plan = vc6.planCommand('close some-random-process');
  assert.equal(plan.steps[0].type, 'blocked');
  assert.equal(plan.executable, false);
});

test('exec commands are argv arrays per platform, no shell', () => {
  const url = vc6.planCommand('open github').steps[0];
  assert.deepEqual(vc6.buildExecCommand(url, 'darwin'),
    { cmd: 'open', args: ['https://github.com'] });
  assert.deepEqual(vc6.buildExecCommand(url, 'linux'),
    { cmd: 'xdg-open', args: ['https://github.com'] });
  assert.deepEqual(vc6.buildExecCommand(url, 'win32'),
    { cmd: 'cmd.exe', args: ['/c', 'start', '', 'https://github.com'] });

  const clip = vc6.validateStep({ type: 'clipboard_write', text: 'a; rm -rf ~' });
  const mac = vc6.buildExecCommand(clip, 'darwin');
  assert.equal(mac.cmd, 'pbcopy');
  assert.equal(mac.stdin, 'a; rm -rf ~'); /* inert text on stdin, never a shell */

  const vol = vc6.planCommand('set volume to 40').steps[0];
  assert.match(vc6.buildExecCommand(vol, 'darwin').args[1], /output volume 40/);
  assert.deepEqual(vc6.buildExecCommand(vol, 'linux').args,
    ['set-sink-volume', '@DEFAULT_SINK@', '40%']);
  assert.ok(vc6.buildExecCommand(vol, 'win32').unsupported);

  const shot = vc6.planCommand('take a screenshot').steps[0];
  assert.equal(vc6.buildExecCommand(shot, 'darwin').cmd, 'screencapture');
  assert.ok(vc6.buildExecCommand(shot, 'win32').unsupported);
});

test('execute: dry run runs nothing', async () => {
  let calls = 0;
  const result = await vc6.executePlan(vc6.planCommand('open calculator'), {
    dryRun: true, runner: async () => { calls++; return { ok: true }; },
  });
  assert.equal(result.ok, true);
  assert.equal(calls, 0);
  assert.equal(result.results[0].status, 'dry-run');
});

test('execute: medium steps need confirmation', async () => {
  const result = await vc6.executePlan(vc6.planCommand('open calculator'), {
    runner: async () => ({ ok: true }),
  });
  assert.equal(result.ok, false);
  assert.equal(result.needsConfirmation, true);
});

test('execute: power needs the extra opt-in even when confirmed', async () => {
  const plan = vc6.planCommand('restart');
  const refused = await vc6.executePlan(plan, {
    confirmed: true, runner: async () => ({ ok: true }),
  });
  assert.equal(refused.needsPowerOptIn, true);
  let ran = null;
  const allowed = await vc6.executePlan(plan, {
    confirmed: true, allowPower: true, platform: 'linux',
    runner: async (command) => { ran = command; return { ok: true }; },
  });
  assert.equal(allowed.ok, true);
  assert.deepEqual(ran, { cmd: 'systemctl', args: ['reboot'] });
});

test('execute: stops at the first failure', async () => {
  const seen = [];
  const result = await vc6.executePlan(
    vc6.planCommand('open github then open youtube'), {
      runner: async (command) => {
        seen.push(command.args[command.args.length - 1]);
        return { ok: false, error: 'no browser' };
      },
    });
  assert.equal(result.ok, false);
  assert.equal(seen.length, 1);
  assert.match(result.error, /no browser/);
});

test('execute: missing helper falls back, then explains', async () => {
  const clip = vc6.planCommand('copy hello');
  const tried = [];
  const result = await vc6.executePlan(clip, {
    platform: 'linux',
    runner: async (command) => {
      tried.push(command.cmd);
      return command.cmd === 'wl-copy'
        ? { ok: true }
        : { ok: false, error: 'spawn xclip ENOENT', code: 'ENOENT' };
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(tried, ['xclip', 'wl-copy']);
});

test('execute: notes, timers and waits are internal', async () => {
  const dir = tmpDir();
  const noteFile = path.join(dir, 'notes.md');
  const scheduled = [];
  const result = await vc6.executePlan(
    vc6.planCommand('note: buy milk then remind me in 5 minutes to call home then wait 1 seconds'),
    { noteFile, scheduler: (s, label) => scheduled.push([s, label]),
      sleep: async () => {} });
  assert.equal(result.ok, true);
  assert.match(fs.readFileSync(noteFile, 'utf8'), /buy milk/);
  assert.deepEqual(scheduled, [[300, 'call home']]);
});

test('validateStep sanitises outside input', () => {
  assert.equal(vc6.validateStep({ type: 'shell', cmd: 'rm -rf /' }).type, 'blocked');
  assert.equal(vc6.validateStep({ type: 'open_app', app: 'calculator' }).type, 'open_app');
  assert.equal(vc6.validateStep({ type: 'open_app', app: 'evil' }).type, 'blocked');
  assert.equal(vc6.validateStep({ type: 'timer', seconds: 999999 }).type, 'blocked');
  assert.equal(vc6.validateStep({ type: 'volume', action: 'set', level: 250 }).level, 100);
  const plan = vc6.validatePlan({ input: 'x', steps: [
    { type: 'open_url', url: 'example.com' },
    { type: 'shell', cmd: 'id' },
  ] });
  assert.equal(plan.executable, false);
});

test('routines and history persist in the data dir', () => {
  const dir = tmpDir();
  const routine = vc6.saveRoutine('Morning', 'open gmail then open github',
    { dataDir: dir });
  assert.equal(routine.steps.length, 2);
  assert.equal(vc6.loadRoutines({ dataDir: dir }).morning.input,
    'open gmail then open github');
  assert.throws(() => vc6.saveRoutine('bad', 'run command rm -rf /', { dataDir: dir }));
  assert.equal(vc6.deleteRoutine('morning', { dataDir: dir }), true);
  assert.equal(vc6.deleteRoutine('morning', { dataDir: dir }), false);

  vc6.recordHistory({ input: 'open github', ok: true, steps: [] }, { dataDir: dir });
  assert.equal(vc6.listHistory({ dataDir: dir })[0].input, 'open github');
});

test('custom apps from config extend the allowlist', () => {
  const apps = { obsidian: { linux: ['obsidian'], darwin: ['open', '-a', 'Obsidian'] } };
  const plan = vc6.planCommand('open obsidian', { apps });
  assert.equal(plan.steps[0].type, 'open_app');
  assert.deepEqual(vc6.buildExecCommand(plan.steps[0], 'linux', { apps }),
    { cmd: 'obsidian', args: [] });
});

test('model planner output passes through the same validator', async () => {
  const fetchFn = async () => ({
    ok: true,
    json: async () => ({ choices: [{ message: { content: JSON.stringify({
      steps: [
        { type: 'web_search', engine: 'youtube', query: 'lofi' },
        { type: 'shell', cmd: 'rm -rf /' },
      ],
    }) } }] }),
  });
  const plan = await vc6.planWithModel('play lofi', {
    endpoint: 'http://localhost:11434/v1', fetchFn,
  });
  assert.equal(plan.steps[0].type, 'web_search');
  assert.equal(plan.steps[1].type, 'blocked');
  assert.equal(plan.executable, false);
});

test('capabilities state the honest limits', () => {
  const caps = vc6.capabilities('win32');
  assert.equal(caps.screen_vision, false);
  assert.equal(caps.mouse_keyboard_injection, false);
  assert.equal(caps.screenshot, false);
  assert.equal(vc6.capabilities('darwin').screenshot, true);
});

test('server: plan, execute gate, routines, history', async () => {
  const dir = tmpDir();
  const ran = [];
  const server = createServer({
    dataDir: dir,
    runner: async (command) => { ran.push(command); return { ok: true }; },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    const page = await fetch(base + '/');
    assert.match(await page.text(), /VC-6/);

    const planned = await (await fetch(base + '/api/plan', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ input: 'open calculator' }),
    })).json();
    assert.equal(planned.plan.risk, 'medium');

    const refused = await fetch(base + '/api/execute', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan: planned.plan, confirmed: false }),
    });
    assert.equal(refused.status, 400);
    assert.equal(ran.length, 0);

    const done = await fetch(base + '/api/execute', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan: planned.plan, confirmed: true }),
    });
    assert.equal(done.status, 200);
    assert.equal(ran.length, 1);

    const power = vc6.planCommand('shutdown');
    const powerRes = await fetch(base + '/api/execute', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan: power, confirmed: true }),
    });
    assert.equal(powerRes.status, 400); /* power is CLI-only */

    await fetch(base + '/api/routines', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'morning', input: 'open gmail' }),
    });
    const routines = await (await fetch(base + '/api/routines')).json();
    assert.equal(routines.routines[0].name, 'morning');

    const history = await (await fetch(base + '/api/history')).json();
    assert.ok(history.history.length >= 1);
  } finally {
    server.close();
  }
});

test('mcp: tools list, plan, dry-run execute by default', async () => {
  const dir = tmpDir();
  const list = await mcp.handleMessage(
    { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { dataDir: dir });
  assert.ok(list.result.tools.some((t) => t.name === 'plan_command'));

  const planned = await mcp.handleMessage({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'plan_command', arguments: { input: 'open github' } },
  }, { dataDir: dir });
  assert.match(planned.result.content[0].text, /open_url/);

  let calls = 0;
  const executed = await mcp.handleMessage({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'execute_command', arguments: { input: 'open calculator' } },
  }, { dataDir: dir, runner: async () => { calls++; return { ok: true }; } });
  assert.equal(calls, 0); /* dry-run unless explicitly disabled */
  assert.match(executed.result.content[0].text, /dry-run/);
});
