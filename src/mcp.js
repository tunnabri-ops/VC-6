'use strict';
/* MCP stdio server: newline-delimited JSON-RPC, no dependencies.
 * Execution tools default to dry-run; a real run of medium/high steps
 * needs confirmed:true, and power actions are refused over MCP. */

const vc6 = require('./vc6');

const TOOLS = [
  {
    name: 'plan_command',
    description: 'Turn a spoken/typed desktop command into an inspectable action plan with per-step risk. Runs nothing.',
    inputSchema: {
      type: 'object',
      properties: { input: { type: 'string' } },
      required: ['input'],
    },
  },
  {
    name: 'execute_command',
    description: 'Plan and execute a desktop command. Defaults to dry_run. Medium/high-risk steps need confirmed:true. Power actions are refused.',
    inputSchema: {
      type: 'object',
      properties: {
        input: { type: 'string' },
        dry_run: { type: 'boolean' },
        confirmed: { type: 'boolean' },
      },
      required: ['input'],
    },
  },
  {
    name: 'list_routines',
    description: 'List saved routines (named multi-step commands).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'run_routine',
    description: 'Run a saved routine by name. Defaults to dry_run; medium/high steps need confirmed:true.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        dry_run: { type: 'boolean' },
        confirmed: { type: 'boolean' },
      },
      required: ['name'],
    },
  },
  {
    name: 'history',
    description: 'Recent executed commands and their outcomes.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'capabilities',
    description: 'What this machine can actually do (platform, screenshot, volume, media, and honest limits).',
    inputSchema: { type: 'object', properties: {} },
  },
];

async function callTool(name, args, opts) {
  const options = opts || {};
  switch (name) {
    case 'plan_command':
      return vc6.planCommand(args.input || '', options);
    case 'execute_command': {
      const plan = vc6.planCommand(args.input || '', options);
      const result = await vc6.executePlan(plan, Object.assign({}, options, {
        dryRun: args.dry_run !== false,
        confirmed: args.confirmed === true,
        allowPower: false,
      }));
      if (args.dry_run === false) {
        vc6.recordHistory({ input: plan.input, ok: result.ok,
          steps: plan.steps.map((s) => s.describe), error: result.error || null }, options);
      }
      return result;
    }
    case 'list_routines':
      return { routines: Object.values(vc6.loadRoutines(options)) };
    case 'run_routine': {
      const routine = vc6.loadRoutines(options)[String(args.name || '').toLowerCase()];
      if (!routine) throw new Error('no routine named "' + args.name + '"');
      return vc6.executePlan({ input: routine.input, steps: routine.steps },
        Object.assign({}, options, {
          dryRun: args.dry_run !== false,
          confirmed: args.confirmed === true,
          allowPower: false,
        }));
    }
    case 'history':
      return { history: vc6.listHistory(options).slice(0, 20) };
    case 'capabilities':
      return vc6.capabilities(options.platform);
    default:
      throw new Error('unknown tool: ' + name);
  }
}

async function handleMessage(message, opts) {
  if (!message || message.jsonrpc !== '2.0') return null;
  const { id, method, params } = message;
  const reply = (result) => ({ jsonrpc: '2.0', id, result });
  const fail = (code, text) => ({ jsonrpc: '2.0', id, error: { code, message: text } });
  try {
    if (method === 'initialize') {
      return reply({
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'vc6', version: '1.0.0' },
      });
    }
    if (method === 'notifications/initialized') return null;
    if (method === 'tools/list') return reply({ tools: TOOLS });
    if (method === 'tools/call') {
      const value = await callTool(params.name, params.arguments || {}, opts);
      return reply({
        content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
        isError: value && value.ok === false,
      });
    }
    if (method === 'ping') return reply({});
    return fail(-32601, 'method not found: ' + method);
  } catch (err) {
    return fail(-32000, err.message);
  }
}

function runStdio(opts) {
  let buffer = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', async (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      const response = await handleMessage(message, opts);
      if (response) process.stdout.write(JSON.stringify(response) + '\n');
    }
  });
}

module.exports = { TOOLS, callTool, handleMessage, runStdio };
