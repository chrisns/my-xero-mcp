// Generates the two n8n workflows into dist/ from src/ and config.json.
// Usage: node build.cjs [config file]
const fs = require('fs'), path = require('path');
const routes = JSON.stringify(JSON.parse(fs.readFileSync(path.join(__dirname, 'src', 'routes.json'), 'utf8')));
const src = n => fs.readFileSync(path.join(__dirname, 'src', n), 'utf8').replace('/*ROUTES*/{}', () => routes);
const API = 'https://api.xero.com/api.xro/2.0/';
const cfg = JSON.parse(fs.readFileSync(path.resolve(process.argv[2] || path.join(__dirname, 'config.json')), 'utf8'));
const creds = cfg.credentials || {};
if (!cfg.xeroTenantId || !(creds.xero || {}).id) throw new Error('config.json needs xeroTenantId and credentials.xero');
const TENANT = { name: 'xero-tenant-id', value: cfg.xeroTenantId };
const MAIN = { xeroOAuth2Api: creds.xero };
// Optional second Xero login, tried when the first one is refused.
const EXTRA = creds.xeroExtra ? { ...MAIN, oAuth2Api: creds.xeroExtra } : null;
const P = "$('Prepare').first().json";
const nodes = [], connections = {};
const add = (name, type, typeVersion, position, parameters, more = {}) =>
  nodes.push({ id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name, type: 'n8n-nodes-base.' + type, typeVersion, position, parameters, ...more });
const wire = (from, ...outs) => { connections[from] = { main: outs.map(o => [].concat(o).map(node => ({ node, type: 'main', index: 0 }))) }; };
const code = (name, file, pos) => add(name, 'code', 2, pos, { jsCode: src(file) });
const iff = (name, expr, pos) => add(name, 'if', 2, pos, { conditions: { options: { caseSensitive: true, typeValidation: 'strict', version: 2 }, combinator: 'and',
  conditions: [{ id: name, operator: { type: 'boolean', operation: 'true', singleValue: true }, leftValue: '={{ ' + expr + ' }}', rightValue: '' }] }, options: {} });
const call = (name, wantsExtra, pos, params, more = {}) => { const extra = wantsExtra && EXTRA; return add(name, 'httpRequest', 4.2, pos, {
  ...(extra ? { authentication: 'genericCredentialType', genericAuthType: 'oAuth2Api' } : { authentication: 'predefinedCredentialType', nodeCredentialType: 'xeroOAuth2Api' }),
  sendHeaders: true, headerParameters: { parameters: [TENANT, { name: 'accept', value: 'application/json' }] },
  options: { response: { response: { fullResponse: true, neverError: true } }, timeout: 60000 }, ...params },
  { credentials: extra ? EXTRA : MAIN, onError: 'continueRegularOutput', ...more }); };
// Gmail and Drive are optional. Without a login, the step just says so.
const google = (name, type, version, pos, params, key, cred, more = {}) => cred
  ? add(name, type, version, pos, params, { credentials: { [key]: cred }, onError: 'continueRegularOutput', ...more })
  : add(name, 'code', 2, pos, { jsCode: "return [{ json: { error: 'not set up' } }];" });
const retry = { retryOnFail: true, maxTries: 3, waitBetweenTries: 3000 };
const url = '={{ ' + P + '.url }}';
const q = { sendQuery: true, specifyQuery: 'json', jsonQuery: '={{ ' + P + '.query }}' };
const write = { method: '={{ ' + P + '.method }}', url, ...q, sendBody: true, contentType: 'json', specifyBody: 'json', jsonBody: '={{ ' + P + '.body }}' };

add('Start', 'executeWorkflowTrigger', 1.1, [0, 0], { workflowInputs: { values: ['op', 'path', 'file', 'file_name', 'save_to_drive'].map(name => ({ name })).concat(['query', 'body'].map(name => ({ name, type: 'any' }))) } });
code('Prepare', 'prepare.js', [200, 0]);
iff('Valid?', "$json.op !== 'fail'", [400, 0]);
iff('Attach?', "$json.op === 'attach'", [600, 0]);
iff('Write?', "$json.op === 'write'", [800, 200]);
iff('Delete?', "$json.op === 'delete'", [800, 600]);
call('Delete', false, [1000, 700], { method: 'DELETE', url });
iff('Delete refused?', '[401, 403].includes($json.statusCode)', [1200, 700]);
call('Delete with extra login', true, [1400, 700], { method: 'DELETE', url });
iff('Open?', "$json.op === 'open'", [800, 900]);
const asFile = { url, headerParameters: { parameters: [TENANT, { name: 'accept', value: '={{ ' + P + '.accept }}' }] }, options: { response: { response: { fullResponse: true, neverError: true, responseFormat: 'file', outputPropertyName: 'data' } }, timeout: 60000 } };
call('Get the file', false, [1000, 1000], asFile, retry);
iff('File refused?', '!!$json.error || [401, 403].includes($json.statusCode)', [1200, 1000]);
call('Get the file with extra login', true, [1400, 1000], asFile, retry);
code('Check the file', 'checkfile.js', [1600, 1000]);
iff('Save it?', '$json.save === true', [1800, 1000]);
google('Save to Drive', 'googleDrive', 3, [2000, 1100], { name: '={{ $json.fileName }}', driveId: { __rl: true, mode: 'list', value: 'My Drive' }, folderId: { __rl: true, mode: 'list', value: 'root' }, options: {} }, 'googleDriveOAuth2Api', creds.googleDrive);
iff('Is it a PDF?', "$json.kind === 'pdf'", [2000, 900]);
add('Read the PDF', 'extractFromFile', 1, [2200, 900], { operation: 'pdf', options: {} }, { onError: 'continueRegularOutput' });
iff('Unreconciled?', "$json.op === 'unreconciled'", [800, 1300]);
const open_ = (name, pos, resource, where) => call(name, false, pos, { url: API + resource, ...(where ? { sendQuery: true, queryParameters: { parameters: [{ name: 'where', value: 'IsReconciled==false AND Status=="AUTHORISED"' }, { name: 'order', value: 'Date ASC' }, { name: 'page', value: '1' }, { name: 'pageSize', value: '500' }] } } : {}) }, retry);
open_('Unmatched entries', [1000, 1400], 'BankTransactions', true);
open_('Unmatched payments', [1200, 1400], 'Payments', true);
open_('All transfers', [1400, 1400], 'BankTransfers', false);
call('Read', false, [1000, 400], { url, ...q }, retry);
iff('Read refused?', '!!$json.error || [401, 403].includes($json.statusCode)', [1200, 400]);
call('Read with extra login', true, [1400, 400], { url, ...q }, retry);
iff('New bill?', '$json.guard === true', [1000, 100]);
call('Find same number', false, [1200, 0], { url: API + 'Invoices', sendQuery: true, queryParameters: { parameters: [{ name: 'where', value: '={{ ' + P + '.where }}' }, { name: 'pageSize', value: '100' }, { name: 'page', value: '1' }] } }, retry);
code('Already there?', 'verdict.js', [1400, 0]);
iff('Clear to write?', '$json.clear === true', [1600, 0]);
call('Write', false, [1800, 100], write);
// Only a refusal is retried on the other login, because then nothing was saved.
iff('Write refused?', '[401, 403].includes($json.statusCode)', [2000, 100]);
call('Write with extra login', true, [2200, 100], write);
iff('From Gmail?', "$json.source === 'gmail'", [800, -300]);
iff('From Drive?', "$json.source === 'drive'", [1000, -200]);
google('Get the email', 'gmail', 2.1, [1200, -400], { operation: 'get', messageId: '={{ $json.ref }}', simple: false, options: { downloadAttachments: true } },
  'gmailOAuth2', creds.gmail, { webhookId: '0d6c5a0e-1f63-4c8b-9a7f-7f0b2d1c4e55' });
google('Get the Drive file', 'googleDrive', 3, [1200, -250], { operation: 'download', fileId: { __rl: true, value: '={{ $json.ref }}', mode: 'id' }, options: {} }, 'googleDriveOAuth2Api', creds.googleDrive);
code('Pick the file', 'pick.js', [1400, -300]);
iff('Got a file?', '$json.got === true', [1600, -300]);
iff('To the library?', P + '.library === true', [1800, -400]);
call('Upload to library', true, [2000, -500], { method: 'POST', url, sendBody: true, contentType: 'multipart-form-data', bodyParameters: { parameters: [{ parameterType: 'formBinaryData', name: '={{ $json.fileName }}', inputDataFieldName: 'data' }] } });
call('Upload to Xero', true, [2000, -300], { method: 'POST', url: '={{ ' + P + '.url }}/Attachments/{{ encodeURIComponent($json.fileName) }}', sendBody: true, contentType: 'binaryData', inputDataFieldName: 'data' });
code('Answer', 'answer.js', [2500, 0]);
wire('Start', 'Prepare'); wire('Prepare', 'Valid?'); wire('Valid?', 'Attach?', 'Answer'); wire('Attach?', 'From Gmail?', 'Write?');
wire('Write?', 'New bill?', 'Delete?'); wire('Delete?', 'Delete', 'Open?'); wire('Delete', 'Delete refused?'); wire('Delete refused?', 'Delete with extra login', 'Answer'); wire('Delete with extra login', 'Answer');
wire('Open?', 'Get the file', 'Unreconciled?'); wire('Get the file', 'File refused?'); wire('File refused?', 'Get the file with extra login', 'Check the file'); wire('Get the file with extra login', 'Check the file'); wire('Check the file', 'Save it?');
wire('Save it?', 'Save to Drive', 'Is it a PDF?'); wire('Save to Drive', 'Answer'); wire('Is it a PDF?', 'Read the PDF', 'Answer'); wire('Read the PDF', 'Answer');
wire('Unreconciled?', 'Unmatched entries', 'Read'); wire('Unmatched entries', 'Unmatched payments'); wire('Unmatched payments', 'All transfers'); wire('All transfers', 'Answer'); wire('Read', 'Read refused?'); wire('Read refused?', 'Read with extra login', 'Answer'); wire('Read with extra login', 'Answer');
wire('New bill?', 'Find same number', 'Write'); wire('Find same number', 'Already there?'); wire('Already there?', 'Clear to write?'); wire('Clear to write?', 'Write', 'Answer');
wire('Write', 'Write refused?'); wire('Write refused?', 'Write with extra login', 'Answer'); wire('Write with extra login', 'Answer');
wire('From Gmail?', 'Get the email', 'From Drive?'); wire('From Drive?', 'Get the Drive file', 'Pick the file'); wire('Get the email', 'Pick the file'); wire('Get the Drive file', 'Pick the file');
wire('Pick the file', 'Got a file?'); wire('Got a file?', 'To the library?', 'Answer'); wire('To the library?', 'Upload to library', 'Upload to Xero'); wire('Upload to library', 'Answer'); wire('Upload to Xero', 'Answer');
const dist = path.join(__dirname, 'dist');
fs.mkdirSync(dist, { recursive: true });
const out = (f, o) => fs.writeFileSync(path.join(dist, f), JSON.stringify(o, null, 2) + '\n');
out('xero-backend.workflow.json', { name: 'Xero MCP backend', nodes, connections, settings: { executionOrder: 'v1' } });

// The server needs the backend's ID, which n8n gives out on the first deploy.
const id = cfg.backendWorkflowId;
if (!id) { console.log('Built the backend only: config.json has no backendWorkflowId yet.'); process.exit(0); }
const ai = (k, d, t = 'string', def) => "={{ $fromAI('" + k + "', '" + d + "', '" + t + "'" + (def ? ", '" + def + "'" : '') + ') }}';
const tool = (name, x, description, value) => ({ id: name, name, type: '@n8n/n8n-nodes-langchain.toolWorkflow', typeVersion: 2.2, position: [x, 300], parameters: {
  description, workflowId: { __rl: true, mode: 'id', value: id },
  workflowInputs: { mappingMode: 'defineBelow', value, matchingColumns: [], attemptToConvertTypes: false, convertFieldsToString: false,
    schema: Object.keys(value).map(k => ({ id: k, displayName: k, required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, removed: false, ...(/^(query|body)$/.test(k) ? {} : { type: 'string' }) })) } } });
const tools = [
  tool('xero_read', -650, 'Look anything up in Xero. Changes nothing. Accounting: Organisation, Invoices (bills are Type=="ACCPAY", sales are Type=="ACCREC"), Contacts, ContactGroups, Accounts, BankTransactions, BankTransfers, Payments, BatchPayments, CreditNotes, Prepayments, Overpayments, PurchaseOrders, Quotes, RepeatingInvoices, Items, ManualJournals, LinkedTransactions, TaxRates, TrackingCategories, Currencies, BrandingThemes, Users. Add /{ID} for one record, then /History for its audit trail or /Attachments for its files. Invoices/{ID}/OnlineInvoice gives the customer link. Long lists come back 20 at a time.', {
    op: 'read', path: ai('path', 'What to read, such as Invoices or Invoices/{InvoiceID}'),
    query: ai('query', 'Optional filters, such as where, order, page, pageSize (up to 1000), searchTerm or summaryOnly. Dates inside where are written DateTime(2026,12,1). Send it as JSON text.', 'string', '{}') }),
  tool('xero_unreconciled', -390, 'List everything recorded in Xero that is not yet matched to the bank: money in and out, payments and transfers, oldest first. Changes nothing. It cannot show bank lines waiting on the Reconcile screen, because Xero does not share those.', { op: 'unreconciled' }),
  tool('xero_open_file', -130, 'Read a document held in Xero: the PDF of an invoice, credit note, quote or purchase order, or an attachment. Gives its text, or saves a copy to Google Drive and gives the link.', {
    op: 'open', path: ai('path', 'Invoices/{ID} for its own PDF, or Invoices/{ID}/Attachments/{AttachmentID} for an attachment (any record type)'),
    save_to_drive: ai('save_to_drive', 'yes to save a copy to Google Drive instead of reading it. Only when the user wants a copy.', 'string', 'no') }),
  tool('xero_write', 130, 'Create, change or act on something in live Xero. Get the user to agree to the specific change first. Works on everything xero_read lists that Xero lets people change. Useful actions: approve by setting Status to AUTHORISED; cancel by setting Status to VOIDED (if approved) or DELETED (if draft, or a payment or bank transaction); archive a contact with ContactStatus ARCHIVED; record a payment with Payments; add a note with {record}/{ID}/History; apply credit with CreditNotes/{ID}/Allocations. Invoices/{ID}/Email sends the invoice to the customer straight away. A bill that is already in Xero is refused, not duplicated.', {
    op: 'write', path: ai('path', 'What to write to, such as Invoices for a new one or Invoices/{InvoiceID} to change one'),
    body: ai('body', 'The record in the shape the Xero API documents, as JSON text. Leave out for Email.', 'string', '{}') }),
  tool('xero_attach', 390, 'Attach a file to a record in Xero. The file can come from an email, Google Drive or its contents. Get the user to agree first. A file with the same name on that record is replaced.', {
    op: 'attach', path: ai('attach_to', 'Record and ID, such as Invoices/{InvoiceID} or BankTransactions/{BankTransactionID}'),
    file: ai('file', 'One of gmail:{message ID}, drive:{file ID}, or data:{base64 contents} for a local file. Only use data: when a script can read the file and pass it, never by typing it out.'),
    file_name: ai('file_name', 'For an email, which attachment. For data, the name to give it. Leave out otherwise.', 'string', 'auto') }),
  tool('xero_delete', 650, 'Permanently delete something from Xero. It cannot be undone. Get the user to agree to the exact item first. Works for Items, unused Accounts, TrackingCategories and their Options, LinkedTransactions, contacts in a ContactGroup and credit Allocations. Invoices, bills, payments and bank transactions are cancelled with xero_write instead.', {
    op: 'delete', path: ai('path', 'The exact item, such as Items/{ItemID}') }),
];
out('xero-mcp.workflow.json', { name: 'Xero MCP server', nodes: [{ id: 'xero-mcp-trigger', name: 'Xero MCP', type: '@n8n/n8n-nodes-langchain.mcpTrigger', typeVersion: 2.1, position: [0, 0], webhookId: '5b0c1c52-6a0e-4c55-9d0e-3f6b7f0e8a21',
  parameters: { authentication: 'n8nOAuth2', requireExecuteAccess: true, includeUserInOutput: false, path: cfg.mcpPath || 'xero',
    instructions: 'The live Xero ledger' + (cfg.organisation ? ' for ' + cfg.organisation : '') + '. Every answer has ok, then data or a message saying what to do next. Bank account and National Insurance numbers show only their last four digits. Read before writing, and get the user to agree to each change. Ask before touching a VAT period that has been filed.' } }, ...tools],
  connections: Object.fromEntries(tools.map(t => [t.name, { ai_tool: [[{ node: 'Xero MCP', type: 'ai_tool', index: 0 }]] }])), settings: { executionOrder: 'v1' } });
