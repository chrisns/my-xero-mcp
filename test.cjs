const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const AF = Object.getPrototypeOf(async function () {}).constructor;
const run = async (f, item, prep) => (await new AF('$input', '$', fs.readFileSync(path.join(__dirname, 'src', f), 'utf8').replace('/*ROUTES*/{}', () => fs.readFileSync(path.join(__dirname, 'src', 'routes.json'), 'utf8')))
  .call({ helpers: { prepareBinaryData: async (b, fileName, mimeType) => ({ data: b.toString('base64'), fileName, mimeType }) } },
    { first: () => item }, n => ({ first: () => ({ json: (prep || {})['@' + n] || prep }) })))[0];
const prep = async j => (await run('prepare.js', { json: j })).json;
const ID = '11111111-2222-3333-4444-555555555555';
test('read: defaults, query in path, full URL', async () => {
  const r = await prep({ op: 'read', path: 'https://api.xero.com/api.xro/2.0/Invoices?where=Type%3D%3D%22ACCPAY%22' });
  assert.equal(r.path, 'Invoices'); assert.deepEqual(JSON.parse(r.query), { where: 'Type=="ACCPAY"', page: 1, pageSize: 20 });
  assert.deepEqual(JSON.parse((await prep({ op: 'read', path: 'Invoices/' + ID })).query), {});
});
test('paths cannot leave the accounting API', async () => {
  for (const p of ['../../connections', '%2e%2e/x', 'https://evil.example/x', '//evil.example', '']) assert.equal((await prep({ op: 'read', path: p })).op, 'fail', p);
});
test('write: verb and duplicate guard', async () => {
  assert.equal((await prep({ op: 'write', path: 'Invoices/' + ID + '/History', body: { a: 1 } })).method, 'PUT');
  assert.equal((await prep({ op: 'write', path: 'Payments', body: { Payments: [{}] } })).method, 'PUT');
  assert.equal((await prep({ op: 'write', path: 'Payments/' + ID, body: { a: 1 } })).method, 'POST');
  const b = { Type: 'ACCPAY', InvoiceNumber: 'A1', Contact: { Name: 'X' } };
  const w = await prep({ op: 'write', path: 'Invoices', body: { Invoices: [b] } });
  assert.equal(w.method, 'POST'); assert.equal(w.guard, true); assert.match(w.where, /InvoiceNumber=="A1"/);
  assert.equal((await prep({ op: 'write', path: 'Invoices', body: { Invoices: [b, b] } })).op, 'fail');
  assert.equal((await prep({ op: 'write', path: 'Invoices/' + ID, body: b })).guard, false);
  assert.equal((await prep({ op: 'write', path: 'Invoices', body: {} })).op, 'fail');
  const v = async (Contact, Status = 'AUTHORISED', statusCode = 200) => (await run('verdict.js', { json: { statusCode, body: { Invoices: [{ InvoiceNumber: 'a1', Status, Contact }] } } }, w)).json.clear;
  assert.equal(await v({ Name: 'x' }), false); assert.equal(await v({ Name: 'Other' }), true); assert.equal(await v({ Name: 'X' }, 'VOIDED'), true); assert.equal(await v({ Name: 'Other' }, 'PAID', 500), false);
});
test('attach: sources and picking', async () => {
  assert.equal((await prep({ op: 'attach', path: 'Invoices/INV-1', file: 'drive:abc' })).op, 'fail');
  assert.equal((await prep({ op: 'attach', path: 'Invoices/' + ID, file: '/tmp/x.pdf' })).op, 'fail');
  const p = await prep({ op: 'attach', path: 'Invoices/' + ID, file: 'gmail:abc', file_name: '' }); assert.equal(p.source, 'gmail');
  const mail = names => ({ json: {}, binary: Object.fromEntries(names.map((fileName, i) => ['attachment_' + i, { fileName }])) });
  assert.equal((await run('pick.js', mail(['logo.png', 'inv.pdf']), p)).json.fileName, 'inv.pdf');
  assert.match((await run('pick.js', mail(['a.pdf', 'b.pdf']), p)).json.message, /a\.pdf, b\.pdf/);
  assert.equal((await run('pick.js', mail(['a.pdf', 'b.pdf']), { ...p, fileName: 'B' })).json.fileName, 'b.pdf');
  assert.equal((await run('pick.js', { json: {} }, { source: 'data', ref: 'aGk=', fileName: 'x.pdf' })).binary.data.mimeType, 'application/pdf');
});
test('answers', async () => {
  const a = async (json, p = { op: 'read' }) => (await run('answer.js', { json }, p)).json;
  const r = await a({ statusCode: 200, body: { Id: 1, Status: 'OK', pagination: { page: 1, pageCount: 2 }, Invoices: [{ Date: '/Date(1764547200000+0000)/', DateString: 'x' }] } }, { op: 'read', page: 1, pageSize: 20 });
  assert.deepEqual(r.data.Invoices, [{ Date: '2025-12-01' }]); assert.match(r.more, /page=2/);
  assert.equal((await a({ statusCode: 400, body: { Message: 'gen', Elements: [{ ValidationErrors: [{ Message: 'Bad account.' }] }] } }, { op: 'write' })).message, 'Bad account.');
  assert.match((await a({ statusCode: 400, body: { Message: "A document with id '1' could not be found" } }, { op: 'attach', path: 'Invoices/x' })).message, /^Xero has no record at Invoices\/x\. The file was fine but was not attached\.$/);
  assert.match((await a({ error: 'timeout' }, { op: 'write' })).message, /may or may not/);
  assert.match((await a({ error: { message: 'needs to be reconnected' } })).message, /needs reconnecting/);
  assert.deepEqual((await a({ statusCode: 200, body: { Reports: [{ ReportName: 'P', Rows: [{ Title: 'Income', Rows: [{ Cells: [{ Value: 'Sales' }, { Value: '1' }] }] }] }] } })).data[0].rows, [{ section: 'Income', cells: ['Sales', '1'] }]);
});

test('every API is reachable with the right verb', async () => {
  const w = async (p, body = { a: 1 }) => { const r = await prep({ op: 'write', path: p, body }); return r.op === 'fail' ? r.message : r.method + ' ' + r.url.replace('https://api.xero.com/', ''); };
  assert.equal(await w('payments'), 'POST api.xro/2.0/Payments');
  assert.equal(await w('Accounts'), 'PUT api.xro/2.0/Accounts');
  assert.equal(await w('TrackingCategories/x/options'), 'PUT api.xro/2.0/TrackingCategories/x/Options');
  assert.equal(await w('Projects/x', { status: 'CLOSED' }), 'PATCH projects.xro/2.0/Projects/x');
  assert.equal(await w('Projects/x', { name: 'n' }), 'PUT projects.xro/2.0/Projects/x');
  assert.equal(await w('Files/x', { Name: 'n' }), 'PUT files.xro/1.0/Files/x');
  assert.equal(await w('Timesheets/x/Approve', {}), 'POST payroll.xro/2.0/Timesheets/x/Approve');
  assert.equal(await w('Invoices/x/Email', ''), 'POST api.xro/2.0/Invoices/x/Email');
  assert.match(await w('Users'), /only allows reading/); assert.match(await w('Setup'), /no endpoint/); assert.match(await w('Contacts/x', { BankAccountDetails: '••••1234' }), /hidden number/);
  assert.match((await prep({ op: 'read', path: 'payroll/Settings' })).url, /payroll\.xro/); assert.match((await prep({ op: 'read', path: 'Invoicez' })).message, /no endpoint/);
  assert.equal((await prep({ op: 'delete', path: 'Invoices/x' })).op, 'fail'); assert.equal((await prep({ op: 'delete', path: 'Items/x' })).op, 'delete');
});
test('files, blanks, masking, unreconciled', async () => {
  assert.match((await prep({ op: 'open', path: 'Invoices/' + ID })).url, /Invoices\/[0-9a-f-]{36}$/); assert.match((await prep({ op: 'open', path: 'Files/' + ID })).url, /\/Content$/);
  assert.equal((await prep({ op: 'open', path: 'Contacts' })).op, 'fail'); assert.equal((await prep({ op: 'attach', path: 'Files', file: 'drive:a' })).library, true);
  const f = await run('checkfile.js', { json: { statusCode: 200, headers: { 'content-type': 'text/csv' } }, binary: { data: { fileName: 'a.csv' } } }, { fileName: '' }).catch(e => e.message);
  assert.match(String(f), /getBinaryDataBuffer/);
  const a = async (json, p) => (await run('answer.js', { json }, p)).json;
  assert.deepEqual((await a({ statusCode: 200, body: { BankTransactions: [] } }, { op: 'read', list: 'BankTransactions' })).data, { BankTransactions: [] });
  assert.equal((await a({ statusCode: 200, body: { Accounts: [{ BankAccountNumber: '12345612345678' }] } }, { op: 'read' })).data.Accounts[0].BankAccountNumber, '••••5678');
  assert.equal((await a({ statusCode: 204, body: '' }, { op: 'delete' })).data, 'Done.');
  assert.equal((await a({ text: 'hello' }, { op: 'open', '@Check the file': { statusCode: 200, kind: 'pdf', fileName: 'x.pdf' } })).data.text, 'hello');
  assert.equal((await a({}, { op: 'open', '@Check the file': { statusCode: 404, kind: 'none' }, })).ok, false);
  const ok = b => ({ statusCode: 200, body: b });
  const u = { op: 'unreconciled', '@Unmatched entries': ok({}), '@Unmatched payments': ok({ Payments: [{ PaymentID: 'p', Date: '/Date(1764547200000+0000)/', Amount: 5 }] }), '@All transfers': ok({ BankTransfers: [{ FromIsReconciled: true, ToIsReconciled: true }] }) };
  assert.equal((await a({}, u)).data.count, 1); assert.equal((await a({}, { ...u, '@All transfers': { statusCode: 500 } })).ok, false);
});

test('builds from the example config with no optional logins', () => {
  const os = require('os'), { execFileSync } = require('child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xero-mcp-'));
  for (const f of ['build.cjs', 'src']) fs.cpSync(path.join(__dirname, f), path.join(dir, f), { recursive: true });
  const cfg = { ...JSON.parse(fs.readFileSync(path.join(__dirname, 'config.example.json'), 'utf8')), backendWorkflowId: 'abc' };
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(cfg));
  execFileSync(process.execPath, [path.join(dir, 'build.cjs')]);
  const wf = JSON.parse(fs.readFileSync(path.join(dir, 'dist', 'xero-backend.workflow.json'), 'utf8'));
  const names = new Set(wf.nodes.map(n => n.name));
  assert.equal(names.size, wf.nodes.length);
  for (const [from, c] of Object.entries(wf.connections)) { assert.ok(names.has(from)); c.main.flat().forEach(t => assert.ok(names.has(t.node), t.node)); }
  assert.ok(!wf.nodes.some(n => n.parameters.genericAuthType || /gmail|googleDrive/.test(n.type)));
  fs.rmSync(dir, { recursive: true });
});
