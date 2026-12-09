import { describe, it, expect } from 'vitest';
import { QueryOrchestrator } from '../src/facade/QueryOrchestrator';
import { LlmTestDouble } from '../src/llm/LlmTestDouble';
import { DatabaseTestDouble } from './helpers/DatabaseTestDouble';
import { DatabaseError } from '../src/errors/DatabaseError';
import { LlmError } from '../src/errors/LlmError';

/**
 * Behavioural specification for the {@link QueryOrchestrator} Facade.
 *
 * These tests drive the Facade through its two injected strategies using the
 * {@link DatabaseTestDouble} and {@link LlmTestDouble}, with no network or real
 * database. They prove the properties the assessment cares about: the happy
 * path, the one-shot SQL repair path, that the orchestrator never throws, and
 * that a failed summary step is non-fatal.
 *
 * Every SQL string below is copy-pasted verbatim from an AI Output block in
 * prompt_log.md (traceability requirement, §07.1):
 *   GOOD_SQL     → Entry #1 / #3   (happy path)
 *   BROKEN_SQL   → Entry #4         (PostgreSQL query that fails on SQLite)
 *   REPAIRED_SQL → Entry #5         (SQLite correction of BROKEN_SQL)
 *   SUMMARY      → Entry #7
 */
describe('QueryOrchestrator', () => {
  const Q_COUNT = 'Which customers placed more than 2 orders?';
  const Q_REVENUE =
    'What is the total revenue per country for shipped orders in the last 30 days?';

  // Happy-path SQL — prompt_log.md Entry #1 (JSON schema form), verbatim.
  const GOOD_SQL =
    'SELECT c.id, c.name, COUNT(o.id) AS order_count FROM customers c JOIN orders o ON o.customer_id = c.id GROUP BY c.id, c.name HAVING COUNT(o.id) > 2 ORDER BY order_count DESC';

  // Deliberately-broken first query — prompt_log.md Entry #4 (PostgreSQL dialect),
  // verbatim including line breaks. Valid PostgreSQL, fails on SQLite.
  const BROKEN_SQL = `SELECT c.country, SUM(o.amount) AS total_revenue
FROM customers c
JOIN orders o ON o.customer_id = c.id
WHERE o.status = 'shipped'
  AND o.order_date::date >= CURRENT_DATE - INTERVAL '30 days'
GROUP BY c.country
ORDER BY total_revenue DESC`;

  // Repaired query the fix step returns — prompt_log.md Entry #5 (SQLite dialect), verbatim.
  const REPAIRED_SQL =
    "SELECT c.country, SUM(o.amount) AS total_revenue FROM customers c JOIN orders o ON o.customer_id = c.id WHERE o.status = 'shipped' AND o.order_date >= date('now', '-30 days') GROUP BY c.country ORDER BY total_revenue DESC";

  // The real SQLite error produced by BROKEN_SQL (the `::` cast token), per prompt_log Entry #4.
  const DIALECT_ERROR = 'unrecognized token: ":"';

  // Happy-path result: columns match GOOD_SQL's SELECT list; row is the real seeded answer.
  const COUNT_ROWS = {
    columns: ['id', 'name', 'order_count'],
    rows: [{ id: '1', name: 'Alice Müller', order_count: '3' }],
  };

  // Repaired-query result fixture (revenue by country). Representative row — Germany's
  // shipped orders total 1200+25+80 = 1305 in the seed data.
  const REVENUE_ROWS = {
    columns: ['country', 'total_revenue'],
    rows: [{ country: 'Germany', total_revenue: '1305' }],
  };

  // Business summary — prompt_log.md Entry #7, verbatim.
  const SUMMARY =
    'Only one customer, Alice Müller, has placed more than two orders, with a total of three. This suggests she is currently the most repeat-engaged buyer among your customers.';

  const SUMMARY_UNAVAILABLE =
    'Summary unavailable — an error occurred while generating the AI summary. ' +
    'This may be a temporary issue with the LLM provider.';

  /** Test 1 — Happy path: generate SQL once, execute once, summarise. */
  it('returns rows, SQL and summary on the happy path without a repair', async () => {
    const db = new DatabaseTestDouble();
    db.setExecuteResponse(COUNT_ROWS);

    const llm = new LlmTestDouble();
    llm.setGenerateSqlResponse(GOOD_SQL);
    llm.setExplainResultResponse(SUMMARY);

    const orchestrator = new QueryOrchestrator(db, llm);
    const result = await orchestrator.query(Q_COUNT);

    expect(result.error).toBeNull();
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].name).toBe('Alice Müller');
    expect(result.sqlExecuted).toBe(GOOD_SQL);
    expect(result.summary).not.toBe('');
    expect(llm.generateSqlCallCount).toBe(1);
    expect(llm.fixSqlCallCount).toBe(0);
  });

  /** Test 2 — Retry path: first execute fails (dialect error), repair succeeds. */
  it('repairs broken SQL once and executes the repaired query', async () => {
    const db = new DatabaseTestDouble();
    db.setExecuteResponses([
      new DatabaseError('Query failed', DIALECT_ERROR, BROKEN_SQL),
      REVENUE_ROWS,
    ]);

    const llm = new LlmTestDouble();
    llm.setGenerateSqlResponse(BROKEN_SQL);
    llm.setFixSqlResponse(REPAIRED_SQL);
    llm.setExplainResultResponse(
      'Germany generated the highest shipped-order revenue of the countries shown. The other countries each contributed smaller totals.',
    );

    const orchestrator = new QueryOrchestrator(db, llm);
    const result = await orchestrator.query(Q_REVENUE);

    expect(result.error).toBeNull();
    expect(result.rows).toHaveLength(1);
    expect(result.sqlExecuted).toBe(REPAIRED_SQL);
    expect(llm.generateSqlCallCount).toBe(1);
    expect(llm.fixSqlCallCount).toBe(1);
    expect(db.executeCallCount).toBe(2);
  });

  /** Test 3 — Double failure: both execute attempts fail, no third try. */
  it('gives up after exactly one repair when both executes fail', async () => {
    const db = new DatabaseTestDouble();
    db.setExecuteResponses([
      new DatabaseError('Query failed', DIALECT_ERROR, BROKEN_SQL),
      new DatabaseError('Query failed again', 'syntax error', REPAIRED_SQL),
    ]);

    const llm = new LlmTestDouble();
    llm.setGenerateSqlResponse(BROKEN_SQL);
    llm.setFixSqlResponse(REPAIRED_SQL);

    const orchestrator = new QueryOrchestrator(db, llm);
    const result = await orchestrator.query(Q_REVENUE);

    expect(result.error).not.toBeNull();
    expect(result.error).not.toBe('');
    expect(result.rows).toHaveLength(0);
    expect(db.executeCallCount).toBe(2);
  });

  /** Test 4 — LLM failure on generateSql: DB never touched. */
  it('reports an LLM error from generateSql and never queries the database', async () => {
    const db = new DatabaseTestDouble();
    db.setExecuteResponse(COUNT_ROWS);

    const llm = new LlmTestDouble();
    llm.setGenerateSqlResponse(new LlmError('API timeout'));

    const orchestrator = new QueryOrchestrator(db, llm);
    const result = await orchestrator.query('Any question');

    expect(result.error).not.toBeNull();
    expect(result.error).toMatch(/LLM|timeout/i);
    expect(db.executeCallCount).toBe(0);
  });

  /** Test 5 — Explain step failure is non-fatal: query still succeeds. */
  it('treats a failed summary step as non-fatal and returns the fallback summary', async () => {
    const db = new DatabaseTestDouble();
    db.setExecuteResponse(COUNT_ROWS);

    const llm = new LlmTestDouble();
    llm.setGenerateSqlResponse(GOOD_SQL);
    llm.setExplainResultResponse(new LlmError('API error'));

    const orchestrator = new QueryOrchestrator(db, llm);
    const result = await orchestrator.query(Q_COUNT);

    expect(result.error).toBeNull();
    expect(result.rows).toHaveLength(1);
    expect(result.summary).toBe(SUMMARY_UNAVAILABLE);
  });

  /** Test 6 — connect() failure returns an error and never throws. */
  it('returns an error (never throws) when the database cannot connect', async () => {
    const db = new DatabaseTestDouble();
    db.setConnectResponse(new DatabaseError('Connection refused', 'ECONNREFUSED'));

    const llm = new LlmTestDouble();

    const orchestrator = new QueryOrchestrator(db, llm);
    const result = await orchestrator.query('Any question');

    expect(result.error).not.toBeNull();
    expect(result.rows).toHaveLength(0);
    expect(llm.generateSqlCallCount).toBe(0);
  });
});
