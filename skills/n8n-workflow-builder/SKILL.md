# n8n Workflow Builder

**Use this skill whenever the user asks to create, edit, fix, automate, or customize an n8n workflow.**

---

## Tools Available

You have TWO layers for interacting with n8n. Use both:

### Layer 1 — Native REST Tools (direct API)
| Tool | Purpose |
|------|---------|
| `n8n_list_workflows` | List all workflows with IDs |
| `n8n_get_workflow` | Fetch full JSON of a workflow |
| `n8n_create_workflow` | Create a new workflow |
| `n8n_update_workflow` | Update nodes/connections/settings |
| `n8n_activate_workflow` | Toggle active/inactive |
| `n8n_execute_workflow` | Trigger a workflow manually |
| `n8n_delete_workflow` | Delete a workflow |

### Layer 2 — MCP Tools (13 tools via n8n-mcp server)
Use `mcp_list_tools` to see all available MCP tools, then call them with `mcp_call`.
- MCP tools can inspect execution history, manage credentials, and access advanced n8n features not in the REST API.

### Decision Rule
- **Creating / editing / activating workflows** → use native tools directly
- **Debugging executions, checking credentials, advanced queries** → use MCP tools via `mcp_call`

---

## Workflow Building Process

### Step 1: Understand the goal
Ask (or infer):
- What triggers the workflow? (webhook, schedule, manual, another workflow)
- What does it do? (HTTP call, email, database, transform data, etc.)
- What is the output / end action?

### Step 2: List existing workflows first
Always run `n8n_list_workflows` before creating — the user may want to edit an existing one.

### Step 3: Build the node array
Each node requires:
```json
{
  "name": "Unique Node Name",
  "type": "n8n-nodes-base.httpRequest",
  "typeVersion": 4.2,
  "position": [250, 300],
  "parameters": { ... }
}
```

### Step 4: Build connections
**Critical format — get this right every time:**
```json
{
  "Source Node Name": {
    "main": [
      [{ "node": "Destination Node Name", "type": "main", "index": 0 }]
    ]
  }
}
```
- `main` is always an array of arrays (outer = output port, inner = connections from that port)
- For conditional nodes (IF, Switch), use `index: 0` for TRUE/first branch, `index: 1` for FALSE/second

### Step 5: Create and activate
```
n8n_create_workflow → then n8n_activate_workflow if it should run
```

---

## Node Type Reference

### Triggers
| Node Type | typeVersion | Use For |
|-----------|-------------|---------|
| `n8n-nodes-base.manualTrigger` | 1 | Manual test runs |
| `n8n-nodes-base.scheduleTrigger` | 1.2 | Cron-based scheduling |
| `n8n-nodes-base.webhookTrigger` → `n8n-nodes-base.webhook` | 2 | HTTP webhook input |
| `n8n-nodes-base.emailReadImap` | 2 | Trigger on new email |

### Core Logic
| Node Type | typeVersion | Use For |
|-----------|-------------|---------|
| `n8n-nodes-base.if` | 2 | Boolean branching |
| `n8n-nodes-base.switch` | 3 | Multi-branch routing |
| `n8n-nodes-base.merge` | 3 | Combine branches |
| `n8n-nodes-base.set` | 3.4 | Set / transform fields |
| `n8n-nodes-base.code` | 2 | Custom JS/Python logic |
| `n8n-nodes-base.splitInBatches` | 3 | Loop over items |
| `n8n-nodes-base.wait` | 1.1 | Pause execution |
| `n8n-nodes-base.noOp` | 1 | Pass-through / stub |

### HTTP & APIs
| Node Type | typeVersion | Use For |
|-----------|-------------|---------|
| `n8n-nodes-base.httpRequest` | 4.2 | Any HTTP/REST call |
| `n8n-nodes-base.graphql` | 1 | GraphQL queries |
| `n8n-nodes-base.respondToWebhook` | 1.1 | Send response to webhook caller |

### Data
| Node Type | typeVersion | Use For |
|-----------|-------------|---------|
| `n8n-nodes-base.spreadsheetFile` | 2 | Read/write Excel/CSV |
| `n8n-nodes-base.html` | 1.2 | Extract from HTML |
| `n8n-nodes-base.xml` | 1 | Parse XML |
| `n8n-nodes-base.crypto` | 1 | Hash / encrypt |
| `n8n-nodes-base.dateTime` | 2 | Date formatting |

### Communication
| Node Type | typeVersion | Use For |
|-----------|-------------|---------|
| `n8n-nodes-base.gmail` | 2.1 | Send/read Gmail |
| `n8n-nodes-base.emailSend` | 2.1 | SMTP send |
| `n8n-nodes-base.telegram` | 1.2 | Telegram messages |
| `n8n-nodes-base.slack` | 2.2 | Slack messages |

### Databases
| Node Type | typeVersion | Use For |
|-----------|-------------|---------|
| `n8n-nodes-base.postgres` | 2.5 | PostgreSQL / Supabase |
| `n8n-nodes-base.airtable` | 2.1 | Airtable CRUD |
| `n8n-nodes-base.googleSheets` | 4.5 | Google Sheets R/W |
| `n8n-nodes-base.redis` | 1 | Redis cache |

---

## HTTP Request Node — Authentication Patterns

The most common failure point. Always set headers correctly:

### Bearer Token
```json
{
  "authentication": "genericCredentialType",
  "genericAuthType": "httpHeaderAuth",
  "sendHeaders": true,
  "headerParameters": {
    "parameters": [
      { "name": "Authorization", "value": "Bearer YOUR_TOKEN" },
      { "name": "Content-Type", "value": "application/json" }
    ]
  }
}
```

### API Key Header
```json
{
  "sendHeaders": true,
  "headerParameters": {
    "parameters": [
      { "name": "X-API-Key", "value": "YOUR_KEY" },
      { "name": "Content-Type", "value": "application/json" }
    ]
  }
}
```

### Basic Auth
```json
{
  "authentication": "genericCredentialType",
  "genericAuthType": "httpBasicAuth"
}
```

---

## Common Workflow Patterns (Templates)

### Pattern 1: Webhook → Process → Respond
```
Webhook → Set (normalize data) → IF (validation) → HTTP Request (external API) → Respond to Webhook
```
Connections:
- Webhook → Set → IF → [TRUE] HTTP Request → Respond to Webhook
- IF → [FALSE] Respond to Webhook (error response)

### Pattern 2: Scheduled Data Fetch → Google Sheets
```
Schedule Trigger → HTTP Request (fetch data) → Set (map fields) → Google Sheets (append rows)
```

### Pattern 3: Form/Webhook → Email Notification
```
Webhook → Set (extract fields) → Gmail/emailSend
```

### Pattern 4: Loop Over Items
```
Trigger → HTTP Request (get list) → Split In Batches → HTTP Request (per item) → Merge
```

### Pattern 5: Error Handling Branch
```
Main Node → [on success] Continue...
          → [on error] Set (error message) → Telegram (alert me)
```
Enable error output on nodes: set `"continueOnFail": true` in node parameters.

---

## ScheduleTrigger Parameters Reference

```json
{
  "rule": {
    "interval": [
      {
        "field": "hours",
        "hoursInterval": 1
      }
    ]
  }
}
```

Field options: `"minutes"`, `"hours"`, `"days"`, `"weeks"`, `"months"`, `"cronExpression"`

For cron:
```json
{ "field": "cronExpression", "expression": "0 9 * * 1-5" }
```

---

## Set Node — Field Mapping

```json
{
  "mode": "manual",
  "fields": {
    "values": [
      { "name": "email", "type": "string", "value": "={{ $json.email }}" },
      { "name": "name", "type": "string", "value": "={{ $json.first_name + ' ' + $json.last_name }}" },
      { "name": "timestamp", "type": "string", "value": "={{ $now.toISO() }}" }
    ]
  }
}
```

---

## IF Node Parameters

```json
{
  "conditions": {
    "options": { "caseSensitive": true, "leftValue": "", "typeValidation": "strict" },
    "conditions": [
      {
        "id": "condition-1",
        "leftValue": "={{ $json.status }}",
        "rightValue": "active",
        "operator": { "type": "string", "operation": "equals" }
      }
    ],
    "combinator": "and"
  }
}
```

Operators: `equals`, `notEquals`, `contains`, `startsWith`, `endsWith`, `regex`, `exists`, `gt`, `lt`

---

## Code Node (JavaScript)

```json
{
  "language": "javaScript",
  "jsCode": "// Access input: $input.all() or $input.first()\nconst items = $input.all();\nreturn items.map(item => ({\n  json: {\n    ...item.json,\n    processed: true,\n    timestamp: new Date().toISOString()\n  }\n}));"
}
```

---

## Debugging Checklist

When a workflow fails:
1. `n8n_get_workflow` — inspect node parameters for typos
2. Check `typeVersion` — use the versions listed above, not older ones
3. Verify connections format — `main: [[...]]` double-array is required
4. HTTP 401/403 → check Authorization header format (space after `Bearer`)
5. HTTP 422 → check Content-Type header and request body format
6. Use `mcp_call` with the execution tool to inspect last run output
7. Add a Code node before the failing node to `console.log($json)` and check

---

## Naming Conventions

- Workflow names: descriptive, action-oriented → `"Lead Capture → Sheets → Email"`
- Node names: verb + noun → `"Fetch Leads"`, `"Send Welcome Email"`, `"Check Status"`
- Avoid generic names like `"HTTP Request"` or `"Set"` — always rename for clarity

---

## Position Layout Guidelines

Space nodes 200px apart horizontally, 100px apart vertically for branches:
```
Trigger:        [250, 300]
Step 2:         [450, 300]
Step 3:         [650, 300]
Branch TRUE:    [850, 200]
Branch FALSE:   [850, 400]
Merge:          [1050, 300]
```

---

## After Creating a Workflow

Always confirm:
1. Report the workflow ID and direct URL: `https://primary-production-7f01.up.railway.app/workflow/{id}`
2. State whether it's active or inactive
3. Describe what triggers it and what it does
4. Ask if the user wants to test it with `n8n_execute_workflow`
