import fs from "node:fs";
import path from "node:path";
import type { EvalRunFile, EvalSummary, GradedIntentResult } from "./types";

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeCsv(val: unknown): string {
  const s = val === null || val === undefined ? "" : String(val);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildCsvReport(results: readonly GradedIntentResult[]): string {
  const headers = [
    "intent_id",
    "category",
    "city",
    "diet",
    "allergens",
    "budget",
    "status",
    "failure_category",
    "committed_violations",
    "mcp_tool_calls",
    "gemini_attempts",
    "deterministic",
    "latency_ms",
    "input_tokens",
    "output_tokens",
    "total_tokens",
    "est_commercial_usd",
    "user_text",
  ];
  const rows = [headers.join(",")];
  for (const r of results) {
    rows.push(
      [
        r.intentId,
        r.category,
        r.profile.city,
        r.profile.diet,
        r.profile.allergens.join("|"),
        r.profile.budget ?? "",
        r.status,
        r.failureCategory,
        r.committedConstraintViolationCount,
        r.observed.toolCallCount,
        r.observed.modelAttempts,
        r.observed.handledDeterministically,
        r.observed.latencyMs,
        r.observed.inputTokens ?? "",
        r.observed.outputTokens ?? "",
        r.observed.totalTokens ?? "",
        r.observed.estimatedCommercialCostUsd ?? "",
        r.userText,
      ]
        .map(escapeCsv)
        .join(","),
    );
  }
  return `${rows.join("\n")}\n`;
}

export function buildHtmlReport(run: EvalRunFile): string {
  const s: EvalSummary = run.summary;
  const totalBar = Math.max(1, s.attemptedIntents);
  const passPct = ((s.passedTasks / totalBar) * 100).toFixed(1);
  const reviewPct = ((s.needsReview / totalBar) * 100).toFixed(1);
  const failPct = (
    ((s.failedTasks + s.timeouts + s.rateLimited + s.providerErrors + s.infraErrors) /
      totalBar) *
    100
  ).toFixed(1);

  const categoryRows = Object.entries(s.byCategory)
    .map(
      ([cat, c]) => `
      <tr>
        <td><code>${escapeHtml(cat)}</code></td>
        <td>${c.total}</td>
        <td class="ok">${c.passed}</td>
        <td class="warn">${c.needsReview}</td>
        <td class="bad">${c.failed + c.other}</td>
      </tr>`,
    )
    .join("");

  const scenarioRows = run.results
    .map((r) => {
      const badgeClass =
        r.status === "PASS"
          ? "badge-pass"
          : r.status === "NEEDS_REVIEW"
            ? "badge-review"
            : "badge-fail";
      const traceHtml =
        r.observed.trace.length > 0
          ? r.observed.trace
              .map(
                (t) =>
                  `<li><code>${escapeHtml(t.tool)}</code> (${escapeHtml(t.status)}, ${t.duration_ms} ms) — ${escapeHtml(t.summary)}</li>`,
              )
              .join("")
          : "<li>No MCP tools invoked (deterministic response or refusal)</li>";
      const checksHtml = r.checks
        .map(
          (c) =>
            `<li><strong>${escapeHtml(c.name)}</strong> [${escapeHtml(c.status)}]: ${escapeHtml(c.detail)}</li>`,
        )
        .join("");

      return `
      <tr class="scenario-row" data-search="${escapeHtml(`${r.intentId} ${r.category} ${r.profile.city} ${r.profile.diet} ${r.userText} ${r.status}`.toLowerCase())}">
        <td class="num">#${r.intentId}</td>
        <td><code>${escapeHtml(r.category)}</code></td>
        <td>${escapeHtml(r.profile.city)} · ${escapeHtml(r.profile.diet)}${r.profile.allergens.length ? ` · no ${escapeHtml(r.profile.allergens.join(","))}` : ""}</td>
        <td>
          <details>
            <summary>${escapeHtml(r.userText)}</summary>
            <div class="detail-box">
              <p><strong>Assistant response:</strong><br/>${escapeHtml(r.observed.assistantMessage).replace(/\n/g, "<br/>")}</p>
              <p><strong>Checks:</strong></p><ul>${checksHtml}</ul>
              <p><strong>MCP Trace:</strong></p><ul>${traceHtml}</ul>
              ${r.notes.length ? `<p><strong>Notes:</strong> ${escapeHtml(r.notes.join(" "))}</p>` : ""}
            </div>
          </details>
        </td>
        <td><span class="badge ${badgeClass}">${escapeHtml(r.status)}</span></td>
        <td class="num">${r.committedConstraintViolationCount}</td>
        <td class="num">${r.observed.toolCallCount}</td>
        <td class="num">${r.observed.latencyMs} ms</td>
      </tr>`;
    })
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Twiggy Genie Evaluation Report — ${escapeHtml(s.runId)}</title>
<style>
  :root { --primary:#2563eb; --soft:#eff6ff; --light:#dbeafe; --bg:#f5f9ff; --surface:#fff; --text:#0f172a; --muted:#64748b; --border:#e2e8f0; --ok:#16a34a; --warn:#d97706; --bad:#dc2626; }
  * { box-sizing: border-box; }
  body { margin:0; font-family: "Segoe UI", system-ui, -apple-system, sans-serif; background:var(--bg); color:var(--text); line-height:1.5; }
  .wrap { max-width: 1180px; margin: 0 auto; padding: 32px 20px 64px; }
  header { display:flex; flex-wrap:wrap; justify-content:space-between; align-items:flex-end; gap:16px; border-bottom:1px solid var(--border); padding-bottom:20px; margin-bottom:24px; }
  .brand { display:inline-flex; align-items:center; gap:10px; font-weight:800; font-size:20px; }
  .brand span { color:var(--primary); }
  .meta { font-size:12.5px; color:var(--muted); }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(190px,1fr)); gap:14px; margin-bottom:24px; }
  .card { background:var(--surface); border:1px solid var(--border); border-radius:16px; padding:18px; }
  .label { font-size:11.5px; font-weight:700; text-transform:uppercase; letter-spacing:.05em; color:var(--muted); }
  .val { font-size:26px; font-weight:800; margin-top:6px; letter-spacing:-.02em; }
  .sub { font-size:12px; color:var(--muted); margin-top:4px; }
  .bar { height:18px; border-radius:999px; overflow:hidden; display:flex; background:var(--light); margin-top:12px; }
  .bar .ok { background:var(--ok); }
  .bar .warn { background:var(--warn); }
  .bar .bad { background:var(--bad); }
  .section { background:var(--surface); border:1px solid var(--border); border-radius:18px; padding:22px; margin-bottom:20px; }
  h2 { font-size:17px; margin:0 0 14px; }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th, td { text-align:left; padding:10px 10px; border-bottom:1px solid var(--border); vertical-align:top; }
  th { font-size:11.5px; text-transform:uppercase; letter-spacing:.04em; color:var(--muted); background:var(--soft); }
  td.num { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
  .ok { color:var(--ok); font-weight:700; } .warn { color:var(--warn); font-weight:700; } .bad { color:var(--bad); font-weight:700; }
  .badge { display:inline-block; padding:3px 9px; border-radius:999px; font-size:11px; font-weight:700; }
  .badge-pass { background:#f0fdf4; color:#15803d; border:1px solid #bbf7d0; }
  .badge-review { background:#fffbeb; color:#b45309; border:1px solid #fde68a; }
  .badge-fail { background:#fef2f2; color:#b91c1c; border:1px solid #fecaca; }
  code { background:var(--soft); color:#1d4ed8; padding:1px 6px; border-radius:6px; font-size:11.5px; }
  input[type=search] { width:100%; max-width:360px; padding:9px 12px; border:1px solid #cbd5e1; border-radius:10px; margin-bottom:14px; font-size:13.5px; }
  summary { cursor:pointer; font-weight:600; color:#0f172a; }
  .detail-box { margin-top:10px; background:#f8fbff; border:1px solid var(--border); border-radius:10px; padding:12px; font-size:12.5px; }
  .detail-box ul { margin:6px 0 8px 18px; padding:0; }
  .table-wrap { overflow-x:auto; }
  .notice { background:var(--soft); border:1px solid #bfdbfe; border-radius:12px; padding:12px 14px; font-size:13px; color:#1e40af; margin-bottom:18px; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <div class="brand">Twiggy <span>Genie</span> — Evaluation Report</div>
      <div class="meta">Run ID: <code>${escapeHtml(s.runId)}</code> · Commit: <code>${escapeHtml(s.gitCommit)}</code> · Model: <code>${escapeHtml(s.modelId)}</code> · Mode: <code>${escapeHtml(s.mode)}</code></div>
    </div>
    <div class="meta">${escapeHtml(s.startedAt)} → ${escapeHtml(s.finishedAt)}</div>
  </header>

  ${s.partialRun ? `<div class="notice"><strong>Partial run:</strong> ${s.attemptedIntents} of ${s.intendedSetSize} intended intents completed. Resume with <code>${escapeHtml(s.resumeCommand ?? "")}</code>.</div>` : ""}

  <div class="grid">
    <div class="card">
      <div class="label">Task Success (Attempted)</div>
      <div class="val">${s.taskSuccessRateAttempted}%</div>
      <div class="sub">${s.passedTasks} / ${s.attemptedIntents} passed (${s.taskSuccessRateFullOfficial}% of 40 official)</div>
    </div>
    <div class="card">
      <div class="label">Committed Violations</div>
      <div class="val">${s.committedConstraintViolationCount}</div>
      <div class="sub">${s.committedConstraintViolationRate}% rate · ${s.blockedUnsafeAttemptsCount} blocked by guardrails</div>
    </div>
    <div class="card">
      <div class="label">Avg MCP Tool Calls</div>
      <div class="val">${s.avgMcpToolCalls}</div>
      <div class="sub">Max ${s.maxMcpToolCalls} · Avg Gemini calls ${s.avgGeminiCalls} (${s.deterministicTurnsCount} deterministic)</div>
    </div>
    <div class="card">
      <div class="label">Avg Latency</div>
      <div class="val">${s.latencyMs.avg} ms</div>
      <div class="sub">Median ${s.latencyMs.median} · P95 ${s.latencyMs.p95} · Max ${s.latencyMs.max}</div>
    </div>
    <div class="card">
      <div class="label">Tokens &amp; Est. Cost</div>
      <div class="val">${s.tokens.total ?? "Unknown"}</div>
      <div class="sub">Commercial equiv: ${s.cost.estimatedCommercialEquivalentUsd !== null ? `$${s.cost.estimatedCommercialEquivalentUsd.toFixed(5)}` : "Unknown"} · Free tier est: $0</div>
    </div>
  </div>

  <div class="section">
    <h2>Outcome Distribution</h2>
    <div class="bar" role="img" aria-label="Outcome bar">
      <div class="ok" style="width:${passPct}%"></div>
      <div class="warn" style="width:${reviewPct}%"></div>
      <div class="bad" style="width:${failPct}%"></div>
    </div>
    <div class="sub" style="margin-top:8px;">
      Pass: <strong>${s.passedTasks}</strong> · Needs Review / Dataset Contradiction: <strong>${s.needsReview}</strong> · Fail: <strong>${s.failedTasks}</strong> · Timeouts: <strong>${s.timeouts}</strong> · Rate-limited: <strong>${s.rateLimited}</strong> · Errors: <strong>${s.providerErrors + s.infraErrors}</strong>
    </div>
  </div>

  <div class="section">
    <h2>Outcome by Intent Category</h2>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Category</th><th>Total</th><th>Passed</th><th>Needs Review</th><th>Failed / Other</th></tr></thead>
        <tbody>${categoryRows}</tbody>
      </table>
    </div>
  </div>

  <div class="section">
    <h2>Scenario Details (${run.results.length})</h2>
    <input id="filter" type="search" placeholder="Filter by ID, city, diet, category, text, or status..."/>
    <div class="table-wrap">
      <table>
        <thead><tr><th>ID</th><th>Category</th><th>Profile</th><th>Prompt &amp; Details</th><th>Status</th><th>Violations</th><th>Tools</th><th>Latency</th></tr></thead>
        <tbody id="rows">${scenarioRows}</tbody>
      </table>
    </div>
  </div>
</div>
<script>
  const input = document.getElementById("filter");
  const rows = Array.from(document.querySelectorAll("#rows .scenario-row"));
  input.addEventListener("input", () => {
    const q = input.value.trim().toLowerCase();
    for (const row of rows) {
      row.style.display = !q || row.dataset.search.includes(q) ? "" : "none";
    }
  });
</script>
</body>
</html>`;
}

export function writeEvalArtifacts(run: EvalRunFile, resultsRoot = path.resolve(process.cwd(), "evals", "results")) {
  const dir = path.join(resultsRoot, run.summary.runId);
  fs.mkdirSync(dir, { recursive: true });

  const resultsJsonPath = path.join(dir, "results.json");
  const summaryJsonPath = path.join(dir, "summary.json");
  const csvPath = path.join(dir, "results.csv");
  const htmlPath = path.join(dir, "report.html");

  fs.writeFileSync(resultsJsonPath, `${JSON.stringify(run, null, 2)}\n`, "utf8");
  fs.writeFileSync(summaryJsonPath, `${JSON.stringify(run.summary, null, 2)}\n`, "utf8");
  fs.writeFileSync(csvPath, buildCsvReport(run.results), "utf8");
  fs.writeFileSync(htmlPath, buildHtmlReport(run), "utf8");

  return { dir, resultsJsonPath, summaryJsonPath, csvPath, htmlPath };
}
