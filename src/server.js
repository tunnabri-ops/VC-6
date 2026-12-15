'use strict';
/* Local studio server. Binds to 127.0.0.1 only: this process can open
 * apps and change volume, so it must never listen on the network. */

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const vc6 = require('./vc6');

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1024 * 1024) reject(new Error('body too large'));
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        reject(new Error('invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function createServer(options) {
  const opts = options || {};
  const indexHtml = path.join(__dirname, '..', 'public', 'index.html');

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    try {
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(fs.readFileSync(indexHtml, 'utf8'));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/capabilities') {
        sendJson(res, 200, vc6.capabilities(opts.platform));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/history') {
        sendJson(res, 200, { history: vc6.listHistory(opts).slice(0, 50) });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/routines') {
        sendJson(res, 200, { routines: Object.values(vc6.loadRoutines(opts)) });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/plan') {
        const body = await readBody(req);
        sendJson(res, 200, { plan: vc6.planCommand(body.input || '', opts) });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/execute') {
        const body = await readBody(req);
        const result = await vc6.executePlan(body.plan, Object.assign({}, opts, {
          confirmed: body.confirmed === true,
          dryRun: body.dryRun === true,
          allowPower: false, /* power actions are CLI-only, never from the page */
        }));
        if (!body.dryRun) {
          vc6.recordHistory({
            input: result.plan.input,
            ok: result.ok,
            steps: result.plan.steps.map((s) => s.describe),
            error: result.error || null,
          }, opts);
        }
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/routines') {
        const body = await readBody(req);
        const routine = vc6.saveRoutine(body.name, body.input, opts);
        sendJson(res, 201, { routine });
        return;
      }
      if (req.method === 'DELETE' && url.pathname.startsWith('/api/routines/')) {
        const name = decodeURIComponent(url.pathname.slice('/api/routines/'.length));
        sendJson(res, 200, { deleted: vc6.deleteRoutine(name, opts) });
        return;
      }
      sendJson(res, 404, { error: 'not found' });
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
  });
}

function serve(options) {
  const opts = options || {};
  const port = opts.port || 4766;
  const server = createServer(opts);
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

module.exports = { createServer, serve };
