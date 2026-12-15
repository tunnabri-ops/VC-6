#!/usr/bin/env node
'use strict';

const readline = require('node:readline');
const vc6 = require('./vc6');
const { serve } = require('./server');
const mcp = require('./mcp');

const HELP = `VC-6 — talk, it plans; you approve, it acts.

Usage:
  vc6 plan "<command>"            Show the action plan, run nothing
  vc6 run "<command>" [--yes] [--dry-run] [--allow-power]
  vc6 serve [--port 4766]         Local studio with voice input (127.0.0.1)
  vc6 routine save <name> "<command>"
  vc6 routine list
  vc6 routine run <name> [--yes] [--dry-run]
  vc6 routine delete <name>
  vc6 history                     Recent executed commands
  vc6 capabilities                What this machine can actually do
  vc6 model-plan "<command>" --endpoint <url> [--model <name>]
                                  Plan with an OpenAI-compatible endpoint
                                  (key from VC6_API_KEY; output is validated)
  vc6 mcp                         MCP stdio server for AI agents
  vc6 demo                        Plan a few example commands

Examples:
  vc6 run "search youtube for lofi beats"
  vc6 run "open gmail then set a timer for 10 minutes"
  vc6 run "remind me in 25 minutes to stretch"
  vc6 run "ইউটিউবে রবীন্দ্রসংগীত খুঁজো"
`;

function parseFlags(args) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--yes') flags.yes = true;
    else if (arg === '--dry-run') flags.dryRun = true;
    else if (arg === '--allow-power') flags.allowPower = true;
    else if (arg === '--port') flags.port = Number(args[++i]);
    else if (arg === '--endpoint') flags.endpoint = args[++i];
    else if (arg === '--model') flags.model = args[++i];
    else rest.push(arg);
  }
  return { flags, rest };
}

function printPlan(plan) {
  console.log('Command: ' + plan.input);
  console.log('Risk: ' + plan.risk +
    (plan.requiresConfirmation ? ' (confirmation required)' : ''));
  plan.steps.forEach((s, i) => {
    const command = vc6.buildExecCommand(s);
    const detail = command.unsupported ? 'unsupported here: ' + command.unsupported
      : command.internal ? 'handled by VC-6'
      : command.cmd + ' ' + command.args.join(' ');
    console.log('  ' + (i + 1) + '. [' + s.risk + '] ' + s.describe);
    console.log('       ' + detail);
    if (s.suggestions && s.suggestions.length) {
      console.log('       did you mean: ' + s.suggestions.join(', ') + '?');
    }
    if (s.reason) console.log('       ' + s.reason);
  });
}

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (answer) => {
    rl.close();
    resolve(/^y(es)?$/i.test(answer.trim()));
  }));
}

async function runPlan(plan, flags, opts) {
  printPlan(plan);
  if (!plan.executable) {
    console.error('This plan will not run: it contains a refused or unknown step.');
    process.exitCode = 1;
    return;
  }
  let confirmed = flags.yes === true;
  if (plan.requiresConfirmation && !confirmed && !flags.dryRun) {
    if (!process.stdin.isTTY) {
      console.error('Confirmation required: re-run with --yes.');
      process.exitCode = 1;
      return;
    }
    confirmed = await ask('Run these ' + plan.steps.length + ' step(s)? [y/N] ');
    if (!confirmed) {
      console.log('Cancelled. Nothing ran.');
      return;
    }
  }
  const result = await vc6.executePlan(plan, Object.assign({}, opts, {
    confirmed,
    dryRun: flags.dryRun === true,
    allowPower: flags.allowPower === true,
    onTimer: (label) => console.log('Timer: ' + label),
  }));
  for (const entry of result.results) {
    console.log('  ' + entry.status + ': ' + entry.step.describe +
      (entry.error ? ' — ' + entry.error : '') +
      (entry.file ? ' (' + entry.file + ')' : ''));
  }
  if (!flags.dryRun) {
    vc6.recordHistory({ input: plan.input, ok: result.ok,
      steps: plan.steps.map((s) => s.describe), error: result.error || null }, opts);
  }
  if (!result.ok) {
    console.error(result.error);
    process.exitCode = 1;
  }
}

async function main(argv) {
  const [command, ...rest] = argv;
  const { flags, rest: positional } = parseFlags(rest);
  const config = vc6.loadConfig();
  const opts = { apps: config.apps, noteFile: config.noteFile,
    screenshotDir: config.screenshotDir };

  switch (command) {
    case 'plan':
      printPlan(vc6.planCommand(positional.join(' '), opts));
      return;
    case 'run':
      await runPlan(vc6.planCommand(positional.join(' '), opts), flags, opts);
      return;
    case 'serve': {
      const server = await serve(Object.assign({}, opts, { port: flags.port }));
      const address = server.address();
      console.log('VC-6 studio: http://127.0.0.1:' + address.port +
        '  (voice input needs a Chromium-based browser)');
      return;
    }
    case 'routine': {
      const [sub, name, ...tail] = positional;
      if (sub === 'save') {
        const routine = vc6.saveRoutine(name, tail.join(' '), opts);
        console.log('Saved routine "' + routine.name + '" (' +
          routine.steps.length + ' steps).');
      } else if (sub === 'list') {
        const routines = Object.values(vc6.loadRoutines(opts));
        if (!routines.length) console.log('No routines saved yet.');
        for (const r of routines) console.log(r.name + ': ' + r.input);
      } else if (sub === 'run') {
        const routine = vc6.loadRoutines(opts)[String(name || '').toLowerCase()];
        if (!routine) throw new Error('no routine named "' + name + '"');
        await runPlan(vc6.validatePlan(
          { input: routine.input, steps: routine.steps }, opts), flags, opts);
      } else if (sub === 'delete') {
        console.log(vc6.deleteRoutine(name, opts)
          ? 'Deleted "' + name + '".' : 'No routine named "' + name + '".');
      } else {
        console.log('Usage: vc6 routine save|list|run|delete ...');
        process.exitCode = 1;
      }
      return;
    }
    case 'history': {
      const history = vc6.listHistory(opts);
      if (!history.length) console.log('Nothing executed yet.');
      for (const entry of history.slice(0, 20)) {
        console.log(entry.at + '  ' + (entry.ok ? 'ok  ' : 'fail') + '  ' + entry.input);
      }
      return;
    }
    case 'capabilities':
      console.log(JSON.stringify(vc6.capabilities(), null, 2));
      return;
    case 'model-plan': {
      const plan = await vc6.planWithModel(positional.join(' '), Object.assign({}, opts, {
        endpoint: flags.endpoint || process.env.VC6_ENDPOINT,
        model: flags.model || process.env.VC6_MODEL,
        apiKey: process.env.VC6_API_KEY,
      }));
      printPlan(plan);
      return;
    }
    case 'mcp':
      mcp.runStdio(opts);
      return;
    case 'demo': {
      const examples = [
        'search youtube for lofi beats',
        'open gmail then remind me in 25 minutes to stretch',
        'copy standup moved to 10am to clipboard',
        'set volume to 40 then pause music',
        'run command rm -rf /',
      ];
      for (const example of examples) {
        printPlan(vc6.planCommand(example, opts));
        console.log('');
      }
      return;
    }
    default:
      console.log(HELP);
      if (command && command !== 'help' && command !== '--help') process.exitCode = 1;
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}

module.exports = { main, printPlan, HELP };
