/**
 * Single source of truth for the LLM outputs validated externally in Claude.ai
 * and recorded in [prompt_log.md](../../prompt_log.md).
 *
 * Developer: Both the CLI (which uses the {@link LlmTestDouble} as its runtime
 *   LLM layer) and the unit tests import these constants, so every SQL string and
 *   summary lives in exactly one place and cannot drift between the demo and the
 *   tests. Every `sql` value below appears **verbatim** in a prompt_log.md entry,
 *   satisfying the traceability requirement (assessment §07.1).
 * Business: The vetted question→answer pairs the demo can answer, each proven to
 *   be AI-designed rather than hand-written.
 */

/**
 * One validated natural-language question and the outputs the LLM produced for it.
 *
 * Developer: `sql` and `summary` are copied character-for-character from the
 *   model's replies in prompt_log.md; do not edit them here without updating the
 *   corresponding log entry, or traceability breaks.
 * Business: A question an analyst can ask, with the exact query and plain-English
 *   answer the AI produced for it.
 */
export interface ValidatedScenario {
  /** Stable identifier used by tests to reference a scenario without an index. */
  id: string;
  /** The natural-language question, as the analyst would type it. */
  question: string;
  /** The SQL the LLM returned for this question (verbatim from prompt_log.md). */
  sql: string;
  /** The 2-sentence plain-English summary the LLM returned (verbatim). */
  summary: string;
  /** The prompt_log.md entry number(s) this scenario traces to. */
  promptLogEntry: string;
}

/**
 * The questions the CLI can answer, in the order shown to the analyst.
 *
 * Developer: Drives both the CLI menu and its question→scenario lookup. Each SQL
 *   runs against the seeded schema in `src/seed/setup.ts` and returns a non-empty
 *   result (guarded by `tests/validatedScenarios.test.ts`).
 * Business: The catalogue of prepared questions the demo answers correctly.
 */
export const VALIDATED_SCENARIOS: ValidatedScenario[] = [
  {
    id: 'orders_gt2',
    question: 'Which customers placed more than 2 orders?',
    sql: 'SELECT c.id, c.name, COUNT(o.id) AS order_count FROM customers c JOIN orders o ON o.customer_id = c.id GROUP BY c.id, c.name HAVING COUNT(o.id) > 2 ORDER BY order_count DESC',
    summary:
      'Only one customer, Alice Müller, has placed more than two orders, with a total of three. This suggests she is currently the most repeat-engaged buyer among your customers.',
    promptLogEntry: '1 / 3 (SQL), 7 (summary)',
  },
  {
    id: 'orders_per_customer',
    question: 'How many orders has each customer placed?',
    sql: 'SELECT c.id, c.name, COUNT(o.id) AS order_count FROM customers c LEFT JOIN orders o ON o.customer_id = c.id GROUP BY c.id, c.name ORDER BY order_count DESC',
    summary:
      'Alice Müller is your most active customer with three orders, while Bob Silva, Carol Chen, Eva Rossi, and Frank Jones have each placed two. David Okafor has placed just one order.',
    promptLogEntry: '9',
  },
  {
    id: 'total_spent',
    question: 'What is the total amount each customer has spent?',
    sql: 'SELECT c.id, c.name, COALESCE(SUM(o.amount), 0) AS total_spent FROM customers c LEFT JOIN orders o ON o.customer_id = c.id GROUP BY c.id, c.name ORDER BY total_spent DESC',
    summary:
      'Alice Müller is by far your biggest spender at 1,305, well ahead of Frank Jones at 520 and Bob Silva at 410. Eva Rossi has spent the least, at only 23.',
    promptLogEntry: '10',
  },
  {
    id: 'shipped_orders',
    question: 'List all shipped orders with the customer name and order date',
    sql: "SELECT o.id AS order_id, c.name, o.order_date FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.status = 'shipped' ORDER BY o.order_date DESC",
    summary:
      'Eight orders have been shipped, all between early October and late November 2025, with the most recent going to Frank Jones on November 22. Alice Müller, Carol Chen, and Eva Rossi each account for multiple shipped orders.',
    promptLogEntry: '11',
  },
  {
    id: 'shipped_revenue',
    question: 'What is the total revenue from shipped orders?',
    sql: "SELECT COALESCE(SUM(amount), 0) AS total_revenue FROM orders WHERE status = 'shipped'",
    summary:
      'Shipped orders have brought in a total of 2,018 in revenue. This is the money from orders that have actually gone out to customers.',
    promptLogEntry: '12',
  },
  {
    id: 'cancelled_orders',
    question: 'Which orders were cancelled, and which customer placed them?',
    sql: "SELECT o.id AS order_id, c.name, o.product, o.amount, o.order_date FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.status = 'cancelled' ORDER BY o.order_date DESC",
    summary:
      'Two orders were cancelled: a phone case for 20 placed by Frank Jones and a webcam for 60 placed by Bob Silva. Together they represent a small amount of lost sales, at 80 in total.',
    promptLogEntry: '13',
  },
  {
    id: 'products_over_100',
    question: 'Which products cost more than 100?',
    sql: 'SELECT DISTINCT product, amount FROM orders WHERE amount > 100 ORDER BY amount DESC',
    summary:
      'Five products are priced above 100, led by the Laptop at 1,200 and the Tablet at 500. The Desk Chair, Monitor, and Headphones round out the list at 400, 350, and 150.',
    promptLogEntry: '14',
  },
  {
    id: 'avg_order',
    question: 'What is the average order amount across all orders?',
    sql: 'SELECT AVG(amount) AS average_order_amount FROM orders',
    summary:
      'The average order is worth about 237 across all orders. This figure is pulled upward by a few high-priced items like the Laptop.',
    promptLogEntry: '15',
  },
  {
    id: 'max_order',
    question: 'Who placed the single most expensive order?',
    sql: 'SELECT c.id, c.name, o.id AS order_id, o.product, o.amount FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.amount = (SELECT MAX(amount) FROM orders)',
    summary:
      'Alice Müller placed the most expensive order, a Laptop priced at 1,200. This single purchase makes up most of her total spending.',
    promptLogEntry: '16',
  },
  {
    id: 'orders_by_status',
    question: 'How many orders are there in each status?',
    sql: 'SELECT status, COUNT(*) AS order_count FROM orders GROUP BY status ORDER BY order_count DESC',
    summary:
      'Of the twelve orders, eight have shipped, two are still pending, and two were cancelled. That means about two-thirds of all orders have been successfully sent out on their way to customers.',
    promptLogEntry: '17',
  },
];

/**
 * Scenarios keyed by {@link ValidatedScenario.id}, for tests to reference one
 * without relying on array position.
 */
export const SCENARIO: Record<string, ValidatedScenario> = Object.fromEntries(
  VALIDATED_SCENARIOS.map((s) => [s.id, s]),
);

/**
 * Normalise a typed question for lookup: trim, lowercase, collapse internal
 * whitespace, and drop trailing punctuation. So "Which customers placed more
 * than 2 orders?" and "which customers placed more than 2 orders" both match.
 */
export function normalizeQuestion(question: string): string {
  return question
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[?.!]+$/, '');
}

/** Normalised-question → scenario map, for O(1) CLI lookup. */
export const SCENARIOS_BY_QUESTION: ReadonlyMap<string, ValidatedScenario> =
  new Map(VALIDATED_SCENARIOS.map((s) => [normalizeQuestion(s.question), s]));

// ── Repair-path fixtures (prompt_log.md Entries #4 → #5) ─────────────────────
// Used by the QueryOrchestrator retry test: a valid-PostgreSQL query that fails
// on SQLite, its SQLite correction, and the exact driver error SQLite raises for
// the PostgreSQL `::` cast token. Kept here so the test and the log share one copy.

/** Valid-PostgreSQL revenue query that fails on SQLite — prompt_log.md Entry #4. */
export const REVENUE_BROKEN_SQL = `SELECT c.country, SUM(o.amount) AS total_revenue
FROM customers c
JOIN orders o ON o.customer_id = c.id
WHERE o.status = 'shipped'
  AND o.order_date::date >= CURRENT_DATE - INTERVAL '30 days'
GROUP BY c.country
ORDER BY total_revenue DESC`;

/** SQLite correction of {@link REVENUE_BROKEN_SQL} — prompt_log.md Entry #5. */
export const REVENUE_REPAIRED_SQL =
  "SELECT c.country, SUM(o.amount) AS total_revenue FROM customers c JOIN orders o ON o.customer_id = c.id WHERE o.status = 'shipped' AND o.order_date >= date('now', '-30 days') GROUP BY c.country ORDER BY total_revenue DESC";

/** The exact SQLite driver error {@link REVENUE_BROKEN_SQL} raises (the `::` token). */
export const REVENUE_DIALECT_ERROR = 'unrecognized token: ":"';
