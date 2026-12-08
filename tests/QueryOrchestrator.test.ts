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
 * database. They prove the four properties the assessment cares about: the
 * happy path, the one-shot SQL repair path, that the orchestrator never throws,
 * and that a failed summary step is non-fatal.
 */
describe('QueryOrchestrator', () => {
  // SQL strings below are the placeholders from SPEC §11; Step 8 replaces them
  // verbatim with the accepted SQL from prompt_log.md.
  const GOOD_SQL =
    'SELECT c.name, COUNT(o.id) AS order_count FROM customers c INNER JOIN orders o ON o.customer_id = c.id GROUP BY c.id, c.name HAVING COUNT(o.id) > 2';
  const BROKEN_SQL =
    'SELECT c.full_name, COUNT(o.id) AS order_count FROM customers c INNER JOIN orders o ON o.customer_id = c.id GROUP BY c.id HAVING COUNT(o.id) > 2';
  const REPAIRED_SQL =
    'SELECT c.name, COUNT(o.id) AS order_count FROM customers c INNER JOIN orders o ON o.customer_id = c.id GROUP BY c.id, c.name HAVING COUNT(o.id) > 2';

  const ALICE_ROWS = {
    columns: ['name', 'order_count'],
    rows: [{ name: 'Alice Müller', order_count: '3' }],
  };

  const SUMMARY_UNAVAILABLE =
    'Summary unavailable — an error occurred while generating the AI summary. ' +
    'This may be a temporary issue with the LLM provider.';

  /** Test 1 — Happy path: generate SQL once, execute once, summarise. */
  it('returns rows, SQL and summary on the happy path without a repair', async () => {
    const db = new DatabaseTestDouble();
    db.setExecuteResponse(ALICE_ROWS);

    const llm = new LlmTestDouble();
    llm.setGenerateSqlResponse(GOOD_SQL);
    llm.setExplainResultResponse(
      'Alice Müller is the only customer who placed more than 2 orders, with a total of 3 orders placed. This suggests strong engagement from this individual customer.',
    );

    const orchestrator = new QueryOrchestrator(db, llm);
    const result = await orchestrator.query('Which customers placed more than 2 orders?');

    expect(result.error).toBeNull();
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].name).toBe('Alice Müller');
    expect(result.sqlExecuted).toBe(GOOD_SQL);
    expect(result.summary).not.toBe('');
    expect(llm.generateSqlCallCount).toBe(1);
    expect(llm.fixSqlCallCount).toBe(0);
  });

  /** Test 2 — Retry path: first execute fails, repair succeeds. */
  it('repairs broken SQL once and executes the repaired query', async () => {
    const db = new DatabaseTestDouble();
    db.setExecuteResponses([
      new DatabaseError('Query failed', 'no such column: c.full_name', BROKEN_SQL),
      ALICE_ROWS,
    ]);

    const llm = new LlmTestDouble();
    llm.setGenerateSqlResponse(BROKEN_SQL);
    llm.setFixSqlResponse(REPAIRED_SQL);
    llm.setExplainResultResponse(
      'Alice Müller is the only customer who placed more than 2 orders.',
    );

    const orchestrator = new QueryOrchestrator(db, llm);
    const result = await orchestrator.query('Which customers placed more than 2 orders?');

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
      new DatabaseError('Query failed', 'no such column: c.full_name', BROKEN_SQL),
      new DatabaseError('Query failed again', 'syntax error', REPAIRED_SQL),
    ]);

    const llm = new LlmTestDouble();
    llm.setGenerateSqlResponse(BROKEN_SQL);
    llm.setFixSqlResponse(REPAIRED_SQL);

    const orchestrator = new QueryOrchestrator(db, llm);
    const result = await orchestrator.query('Which customers placed more than 2 orders?');

    expect(result.error).not.toBeNull();
    expect(result.error).not.toBe('');
    expect(result.rows).toHaveLength(0);
    expect(db.executeCallCount).toBe(2);
  });

  /** Test 4 — LLM failure on generateSql: DB never touched. */
  it('reports an LLM error from generateSql and never queries the database', async () => {
    const db = new DatabaseTestDouble();
    db.setExecuteResponse(ALICE_ROWS);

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
    db.setExecuteResponse(ALICE_ROWS);

    const llm = new LlmTestDouble();
    llm.setGenerateSqlResponse(GOOD_SQL);
    llm.setExplainResultResponse(new LlmError('API error'));

    const orchestrator = new QueryOrchestrator(db, llm);
    const result = await orchestrator.query('Which customers placed more than 2 orders?');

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
