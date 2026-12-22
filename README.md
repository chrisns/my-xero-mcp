# my-xero-mcp

Lets Claude, or any MCP client, read and change Xero through n8n.

n8n already handles the Xero login and keeps it fresh. This adds an MCP server on top, as two n8n workflows. The client signs in to n8n and never sees a Xero token, so there is only one place to reconnect.

## Tools

| Tool | Does |
|---|---|
| `xero_read` | Looks up anything in accounting |
| `xero_unreconciled` | Lists records in Xero not yet matched to the bank |
| `xero_open_file` | Reads a PDF or attachment, or saves a copy to Google Drive |
| `xero_write` | Creates, changes, approves, voids or emails, in live Xero |
| `xero_attach` | Attaches a file from Gmail, Google Drive or your computer |
| `xero_delete` | Permanently deletes the few things Xero lets you delete |

Each answers `{ ok: true, data }` or `{ ok: false, message }`.

## Before you use it

**This works on your real accounts.** Set your MCP client to ask before `xero_write`, `xero_attach` and `xero_delete`. The tools tell the client to get your agreement first, but nothing in n8n enforces that.

Reading has been tested against a live Xero organisation. So have the refusals: duplicate bills, and attaching to a record that does not exist. A successful write, upload, delete and save to Drive have not been.

n8n keeps execution data, which will include what was read from your accounts. Check how long yours is kept.

## Set up

You need Node 20 or later, and n8n with the MCP Server Trigger node at version 2.1. n8n must be served over HTTPS at an address your MCP client can reach.

1. In n8n, make a **Xero OAuth2 API** credential and connect it.
2. Copy `config.example.json` to `config.json` and fill it in:
   - `xeroTenantId`: the ID of your Xero organisation, from https://api.xero.com/connections. You can call that from an n8n HTTP Request node using the Xero credential.
   - `credentials`: the ID and name of each n8n credential. The ID is in the address bar when the credential is open. Gmail and Google Drive can stay `null`.
   - Leave the two workflow IDs empty. The first deploy fills them in.
3. Make an n8n API key, then:

       N8N_API_KEY=... node deploy.cjs

4. Add it to Claude Code, then run `/mcp` to sign in:

       claude mcp add --transport http --scope user xero https://n8n.example.com/mcp/xero

After changing a tool's name or description, reconnect the client.

### If Xero refuses attachments

The permissions in n8n's own Xero credential are fixed, and older connections may lack attachments. Try reconnecting it first. If that does not help, make a generic **OAuth2 API** credential for Xero with the scopes you need and set it as `xeroExtra`. It is used for uploads, and whenever the first login is refused.

### Reports, files, assets, projects and payroll

These are built, but not mentioned in the tool descriptions, and I have not tested them. n8n's own Xero credential does not ask for them, so they need `xeroExtra` with scopes such as:

    accounting.reports.profitandloss.read accounting.reports.balancesheet.read accounting.reports.trialbalance.read
    files assets projects payroll.employees payroll.payruns payroll.payslip payroll.settings payroll.timesheets

Then describe them in `build.cjs` so the client knows they are there.

## What it hides from the client

- Which login to use, and whether Xero wants POST, PUT or PATCH.
- Paging, Xero's date format, and errors buried in nested responses.
- Duplicate bills. A new bill is refused if that supplier's bill number is already in Xero. If the check fails, nothing is written.
- Bank account and National Insurance numbers, cut to the last four digits. Text inside PDFs is not masked.

## What Xero does not offer

Bank lines waiting on the Reconcile screen, and VAT returns. I left out the Journals, Finance and Bank Feeds APIs, which need Xero's approval.

## Working on it

    node build.cjs         # writes dist/ from src/ and config.json
    node --test test.cjs   # no config or network needed

`src/routes.json` lists every endpoint and its methods, taken from [Xero's OpenAPI specs](https://github.com/XeroAPI/Xero-OpenAPI). Edit `src/` and `build.cjs`, not the workflows in n8n: the next deploy overwrites them.

## Licence

MIT. Not affiliated with Xero or n8n.
