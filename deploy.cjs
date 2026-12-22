// Builds, then creates or updates both workflows in n8n and publishes them.
// Usage: N8N_API_KEY=... node deploy.cjs [config file]
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const file = path.resolve(process.argv[2] || path.join(__dirname, 'config.json'));
const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
const key = process.env.N8N_API_KEY;
if (!key || !cfg.n8nUrl) { console.error('Set N8N_API_KEY, and n8nUrl in config.json.'); process.exit(1); }
const build = () => execFileSync(process.execPath, [path.join(__dirname, 'build.cjs'), file], { stdio: 'inherit' });
async function api(method, url, body) {
  const r = await fetch(cfg.n8nUrl.replace(/\/+$/, '') + '/api/v1' + url, { method, headers: { 'X-N8N-API-KEY': key, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(method + ' ' + url + ' gave ' + r.status + ': ' + text.slice(0, 500));
  return JSON.parse(text);
}
async function push(name, idKey) {
  const wf = JSON.parse(fs.readFileSync(path.join(__dirname, 'dist', name), 'utf8'));
  const saved = cfg[idKey] ? await api('PUT', '/workflows/' + cfg[idKey] + '?publishIfActive=false', wf) : await api('POST', '/workflows', wf);
  if (!cfg[idKey]) { cfg[idKey] = saved.id; fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n'); }
  await api('POST', '/workflows/' + saved.id + '/activate', { versionId: saved.versionId });
  console.log('Published ' + wf.name + ' (' + saved.id + ')');
}
(async () => {
  build();
  await push('xero-backend.workflow.json', 'backendWorkflowId');
  build();
  await push('xero-mcp.workflow.json', 'serverWorkflowId');
  console.log('MCP address: ' + cfg.n8nUrl.replace(/\/+$/, '') + '/mcp/' + (cfg.mcpPath || 'xero'));
})().catch(e => { console.error(e.message); process.exit(1); });
