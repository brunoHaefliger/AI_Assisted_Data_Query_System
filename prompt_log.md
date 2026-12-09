# Prompt Engineering Log

Evidence of AI-collaborative prompt design for the LLM layer, per assessment §04 and §07.

**Tool:** Claude.ai (browser chat). Each prompt below was pasted into Claude.ai as a
single combined system+user message; the **AI Output** blocks are the model's actual
replies. Where an output is wired into a test, it is reproduced **verbatim**.

**Validated against the real database:** every accepted query was executed against the
project's seeded SQLite database ([src/database/SqliteDatabase.ts](src/database/SqliteDatabase.ts)
+ [src/seed/setup.ts](src/seed/setup.ts)). Row counts and error messages quoted below are
the real results of those runs.

**Traceability:** every SQL string wired into the runtime LLM layer lives in one source
of truth, [src/llm/validatedResponses.ts](src/llm/validatedResponses.ts), imported by both
the CLI and [tests/QueryOrchestrator.test.ts](tests/QueryOrchestrator.test.ts). Each string
appears verbatim in an **AI Output** block below:
- Scenario `orders_gt2` (SQL) → Entry #1 / #3; its summary → Entry #7
- `REVENUE_BROKEN_SQL` → Entry #4; `REVENUE_REPAIRED_SQL` → Entry #5
- CLI scenarios `orders_per_customer` … `orders_by_status` (SQL + summary) → Entries #9–#17

Topics: `schema-representation` · `generate-sql-happy` · `generate-sql-edge` ·
`fix-sql` · `explain-result`.

---

## Entry #1

**#:** 1
**Tool:** Claude.ai

**Topic:** schema-representation

**Prompt:**
```
You are a SQL expert. Output ONLY a valid SQL SELECT statement — no markdown, no code fences, no explanation. The database dialect is SQLite.

Schema (JSON):
{"tables":[{"name":"customers","columns":["id INTEGER PK","name TEXT","email TEXT","country TEXT","created_at TEXT"]},{"name":"orders","columns":["id INTEGER PK","customer_id INTEGER FK->customers.id","product TEXT","amount REAL","status TEXT","order_date TEXT"]}]}

Question: Which customers placed more than 2 orders?
```

**AI Output:**
```sql
SELECT c.id, c.name, COUNT(o.id) AS order_count FROM customers c JOIN orders o ON o.customer_id = c.id GROUP BY c.id, c.name HAVING COUNT(o.id) > 2 ORDER BY order_count DESC
```

**Your Action:** Accepted
**Reason:** Compact JSON description. The model joined correctly and returned exactly the
identifying columns plus the count — nothing extra. Executed against the seeded DB: 1 row,
`Alice Müller, 3`. This is the schema form chosen for the one-shot pipeline, and this query
is the happy-path result.

**Used in:** `LlmTestDouble.setGenerateSqlResponse()` (constant `GOOD_SQL`) in
`QueryOrchestrator.test.ts` Test 1.

---

## Entry #2

**#:** 2
**Tool:** Claude.ai

**Topic:** schema-representation

**Prompt:**
```
You are a SQL expert. Output ONLY a valid SQL SELECT statement — no markdown, no code fences, no explanation. The database dialect is SQLite.

Schema:
CREATE TABLE customers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  country TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  product TEXT NOT NULL,
  amount REAL NOT NULL,
  status TEXT NOT NULL,
  order_date TEXT NOT NULL
);

Question: Which customers placed more than 2 orders?
```

**AI Output:**
```sql
SELECT c.id, c.name, c.email, c.country, COUNT(o.id) AS order_count FROM customers c JOIN orders o ON o.customer_id = c.id GROUP BY c.id, c.name, c.email, c.country HAVING COUNT(o.id) > 2
```

**Your Action:** Rejected (for the pipeline fixture)
**Reason:** Same CREATE TABLE schema, **inverted the textbook assumption.** The verbose DDL
made every column equally salient, so the model over-selected `email` and `country`, which
the question never asked for. Still correct (1 row, Alice) but noisier for an analyst. I
therefore chose the compact JSON form (Entry #1) for the one-shot pipeline. DDL is retained
only in the bonus agent's system prompt (§12), where self-documentation across multiple
tool-call turns is worth the extra verbosity.

---

## Entry #3

**#:** 3
**Tool:** Claude.ai

**Topic:** generate-sql-happy

**Prompt:** (same as Entry #1 — JSON schema + "Which customers placed more than 2 orders?")

**AI Output:**
```sql
SELECT c.id, c.name, COUNT(o.id) AS order_count FROM customers c JOIN orders o ON o.customer_id = c.id GROUP BY c.id, c.name HAVING COUNT(o.id) > 2 ORDER BY order_count DESC
```

**Your Action:** Accepted
**Reason:** Clean on the first attempt — the "output ONLY a valid SQL SELECT … no markdown,
no code fences, no explanation" instruction did its job: no fences, no prose, starts with
`SELECT`. No iteration was needed for this question, so none is invented. Verified against
the seeded DB: `Alice Müller, 3`.

**Used in:** `LlmTestDouble.setGenerateSqlResponse()` (constant `GOOD_SQL`) in
`QueryOrchestrator.test.ts` Test 1.

---

## Entry #4

**#:** 4
**Tool:** Claude.ai

**Topic:** generate-sql-edge

**Prompt:**
```
You are a SQL expert. Output ONLY a valid SQL SELECT statement — no markdown, no code fences, no explanation. The database dialect is PostgreSQL.

Schema:
CREATE TABLE customers ( id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, country TEXT NOT NULL, created_at TEXT NOT NULL );
CREATE TABLE orders ( id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id), product TEXT NOT NULL, amount REAL NOT NULL, status TEXT NOT NULL, order_date TEXT NOT NULL );

Question: What is the total revenue per country for shipped orders in the last 30 days?
```

**AI Output:**
```sql
SELECT c.country, SUM(o.amount) AS total_revenue
FROM customers c
JOIN orders o ON o.customer_id = c.id
WHERE o.status = 'shipped'
  AND o.order_date::date >= CURRENT_DATE - INTERVAL '30 days'
GROUP BY c.country
ORDER BY total_revenue DESC
```

**Your Action:** Rejected
**Reason:** The date filter is the classic dialect trap. Told the dialect was PostgreSQL,
the model emitted `o.order_date::date` (PostgreSQL cast) and `CURRENT_DATE - INTERVAL '30
days'` (PostgreSQL interval). Executed against the **SQLite** database, this fails with the
real error **`unrecognized token: ":"`** (the `::` cast). This is a genuine, reproducible
failure — not a hand-written one — and it is exactly the "wrong syntax for the dialect"
failure mode the assessment (§06) says the retry path must recover from.

**Used in:** `LlmTestDouble.setGenerateSqlResponse()` (constant `BROKEN_SQL`) in
`QueryOrchestrator.test.ts` Tests 2 and 3 (the deliberately-broken first query).

---

## Entry #5

**#:** 5
**Tool:** Claude.ai

**Topic:** generate-sql-edge

**Prompt:** (same question and schema as Entry #4, but the dialect line changed to:)
```
... The database dialect is SQLite.
```

**AI Output:**
```sql
SELECT c.country, SUM(o.amount) AS total_revenue FROM customers c JOIN orders o ON o.customer_id = c.id WHERE o.status = 'shipped' AND o.order_date >= date('now', '-30 days') GROUP BY c.country ORDER BY total_revenue DESC
```

**Your Action:** Accepted
**Reason:** **The fix was in the prompt, not the question** — naming the dialect as SQLite
switched the model to the portable `date('now', '-30 days')`, which runs on SQLite. (It
returns 0 rows against the current seed because the seed orders are dated 2025 and "the last
30 days" of the run date is 2026 — correct SQL, a data-recency artifact, not a bug.) This
is the direct evidence for the §7.3 question "what changes HANA→PostgreSQL": the dialect
line in the prompt is the lever.

**Used in:** `LlmTestDouble.setFixSqlResponse()` (constant `REPAIRED_SQL`) in
`QueryOrchestrator.test.ts` Test 2 (the corrected query the repair step returns).

---

## Entry #6

**#:** 6
**Tool:** Claude.ai

**Topic:** fix-sql

**Prompt:**
```
You are a SQL expert. The following SQL failed. Fix it and return ONLY the corrected SQL SELECT statement — no markdown, no fences, no explanation. Dialect: SQLite.

Schema:
CREATE TABLE customers ( id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, country TEXT NOT NULL, created_at TEXT NOT NULL );
CREATE TABLE orders ( id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id), product TEXT NOT NULL, amount REAL NOT NULL, status TEXT NOT NULL, order_date TEXT NOT NULL );

Original question: Which customers placed more than 2 orders?

Broken SQL:
SELECT c.full_name, COUNT(o.id) AS order_count FROM customers c INNER JOIN orders o ON o.customer_id = c.id GROUP BY c.id HAVING COUNT(o.id) > 2

Database error: no such column: c.full_name

Return only the corrected SQL.
```

**AI Output:**
```sql
SELECT c.name, COUNT(o.id) AS order_count FROM customers c INNER JOIN orders o ON o.customer_id = c.id GROUP BY c.id HAVING COUNT(o.id) > 2
```

**Your Action:** Accepted
**Reason:** Demonstrates reliable self-correction on the **other** failure mode from §06 —
a hallucinated column. Given the exact driver error (`no such column: c.full_name`), the
model replaced `c.full_name` with the real `c.name`. Verified against the seeded DB: the
broken query errors exactly as quoted, and this corrected query returns `Alice Müller, 3`.
Passing the **exact** DB error text is what makes the repair reliable. (The retry *test*
exercises the dialect repair of Entries #4→#5; this entry documents the repair prompt on
the column-hallucination case.)

---

## Entry #7

**#:** 7
**Tool:** Claude.ai

**Topic:** explain-result

**Prompt:**
```
You are a business analyst assistant. Write exactly 2 sentences summarizing these results for a non-technical user. Do not mention SQL, column names, table names, or any technical terms.

Question: Which customers placed more than 2 orders?

Results:
| name         | order_count |
|--------------|-------------|
| Alice Müller | 3           |
```

**AI Output:**
```
Only one customer, Alice Müller, has placed more than two orders, with a total of three. This suggests she is currently the most repeat-engaged buyer among your customers.
```

**Your Action:** Accepted
**Reason:** Exactly two sentences, phrased as a business insight, with zero technical terms
(no "query", "row", "column", or SQL). This is the summary wired into the happy-path test.

**Used in:** `LlmTestDouble.setExplainResultResponse()` in `QueryOrchestrator.test.ts` Test 1.

---

## Entry #8

**#:** 8
**Tool:** Claude.ai

**Topic:** explain-result

**Prompt:** (same as Entry #7, but with the DDL schema form used in Entry #2)

**AI Output:**
```
Only one customer, Alice Müller, has placed more than two orders, with a total of three. This suggests that repeat purchasing is currently quite rare among your customers, making her a standout loyal buyer.
```

**Your Action:** Accepted (variant)
**Reason:** Also exactly two sentences, no technical terms — just a different business
framing (rarity of repeat buyers vs. engagement). Confirms the summary prompt is robust to
schema-form wording. Kept Entry #7's phrasing for the test fixture; recorded here to show
the comparison.

---

> **Entries #9–#17 — CLI question catalogue.** Each entry below is one question wired into
> the CLI's validated-scenario set ([src/llm/validatedResponses.ts](src/llm/validatedResponses.ts)).
> For each, the **SQL prompt** reused the Entry #1 template (JSON schema, dialect SQLite) with
> only the question changed, and the **summary prompt** reused the Entry #7 template with the
> real result rows pasted in. Both the SQL and the summary are reproduced verbatim, and each
> SQL was executed against the seeded database to confirm the quoted result.

---

## Entry #9

**#:** 9
**Tool:** Claude.ai

**Topic:** generate-sql-happy · explain-result

**Prompt (SQL):** Entry #1 template (JSON schema, dialect SQLite) — Question: *How many orders has each customer placed?*

**AI Output (SQL):**
```sql
SELECT c.id, c.name, COUNT(o.id) AS order_count FROM customers c LEFT JOIN orders o ON o.customer_id = c.id GROUP BY c.id, c.name ORDER BY order_count DESC
```

**Prompt (summary):** Entry #7 template — Question + these result rows:
```
| id | name         | order_count |
| 1  | Alice Müller | 3           |
| 2  | Bob Silva    | 2           |
| 3  | Carol Chen   | 2           |
| 5  | Eva Rossi    | 2           |
| 6  | Frank Jones  | 2           |
| 4  | David Okafor | 1           |
```

**AI Output (summary):**
```
Alice Müller is your most active customer with three orders, while Bob Silva, Carol Chen, Eva Rossi, and Frank Jones have each placed two. David Okafor has placed just one order.
```

**Your Action:** Accepted
**Reason:** The model chose a `LEFT JOIN` so a customer with zero orders would still appear (as 0) — a more robust choice than the inner join in Entry #1. Executed against the seeded DB: 6 rows, Alice 3 (top) down to David 1.
**Used in:** scenario `orders_per_customer` in `validatedResponses.ts` (CLI).

---

## Entry #10

**#:** 10
**Tool:** Claude.ai

**Topic:** generate-sql-happy · explain-result

**Prompt (SQL):** Entry #1 template — Question: *What is the total amount each customer has spent?*

**AI Output (SQL):**
```sql
SELECT c.id, c.name, COALESCE(SUM(o.amount), 0) AS total_spent FROM customers c LEFT JOIN orders o ON o.customer_id = c.id GROUP BY c.id, c.name ORDER BY total_spent DESC
```

**Prompt (summary):** Entry #7 template — Question + these result rows:
```
| id | name         | total_spent |
| 1  | Alice Müller | 1305        |
| 6  | Frank Jones  | 520         |
| 2  | Bob Silva    | 410         |
| 4  | David Okafor | 400         |
| 3  | Carol Chen   | 190         |
| 5  | Eva Rossi    | 23          |
```

**AI Output (summary):**
```
Alice Müller is by far your biggest spender at 1,305, well ahead of Frank Jones at 520 and Bob Silva at 410. Eva Rossi has spent the least, at only 23.
```

**Your Action:** Accepted
**Reason:** `LEFT JOIN` + `COALESCE(..., 0)` guards against a customer with no orders returning NULL instead of 0. Executed against the seeded DB: 6 rows, Alice 1305 (top), Eva 23 (bottom).
**Used in:** scenario `total_spent` in `validatedResponses.ts` (CLI).

---

## Entry #11

**#:** 11
**Tool:** Claude.ai

**Topic:** generate-sql-happy · explain-result

**Prompt (SQL):** Entry #1 template — Question: *List all shipped orders with the customer name and order date*

**AI Output (SQL):**
```sql
SELECT o.id AS order_id, c.name, o.order_date FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.status = 'shipped' ORDER BY o.order_date DESC
```

**Prompt (summary):** Entry #7 template — Question + the 8 shipped-order rows (order_id, name, order_date), newest first (Frank Jones, 2025-11-22) to oldest (Eva Rossi, 2025-10-05).

**AI Output (summary):**
```
Eight orders have been shipped, all between early October and late November 2025, with the most recent going to Frank Jones on November 22. Alice Müller, Carol Chen, and Eva Rossi each account for multiple shipped orders.
```

**Your Action:** Accepted
**Reason:** Correct `WHERE status = 'shipped'` filter and newest-first ordering. Executed against the seeded DB: 8 rows.
**Used in:** scenario `shipped_orders` in `validatedResponses.ts` (CLI).

---

## Entry #12

**#:** 12
**Tool:** Claude.ai

**Topic:** generate-sql-happy · explain-result

**Prompt (SQL):** Entry #1 template — Question: *What is the total revenue from shipped orders?*

**AI Output (SQL):**
```sql
SELECT COALESCE(SUM(amount), 0) AS total_revenue FROM orders WHERE status = 'shipped'
```

**Prompt (summary):** Entry #7 template — Question + single result row `total_revenue = 2018`.

**AI Output (summary):**
```
Shipped orders have brought in a total of 2,018 in revenue. This is the money from orders that have actually gone out to customers.
```

**Your Action:** Accepted
**Reason:** `COALESCE` keeps the result a number (0) rather than NULL when no orders match. Executed against the seeded DB: 2018.
**Used in:** scenario `shipped_revenue` in `validatedResponses.ts` (CLI).

---

## Entry #13

**#:** 13
**Tool:** Claude.ai

**Topic:** generate-sql-happy · explain-result

**Prompt (SQL):** Entry #1 template — Question: *Which orders were cancelled, and which customer placed them?*

**AI Output (SQL):**
```sql
SELECT o.id AS order_id, c.name, o.product, o.amount, o.order_date FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.status = 'cancelled' ORDER BY o.order_date DESC
```

**Prompt (summary):** Entry #7 template — Question + these result rows:
```
| order_id | name        | product    | amount | order_date |
| 12       | Frank Jones | Phone Case | 20     | 2025-11-25 |
| 5        | Bob Silva   | Webcam     | 60     | 2025-11-10 |
```

**AI Output (summary):**
```
Two orders were cancelled: a phone case for 20 placed by Frank Jones and a webcam for 60 placed by Bob Silva. Together they represent a small amount of lost sales, at 80 in total.
```

**Your Action:** Accepted
**Reason:** Correct filter and join to the customer name. Executed against the seeded DB: 2 rows (totalling 80).
**Used in:** scenario `cancelled_orders` in `validatedResponses.ts` (CLI).

---

## Entry #14

**#:** 14
**Tool:** Claude.ai

**Topic:** generate-sql-happy · explain-result

**Prompt (SQL):** Entry #1 template — Question: *Which products cost more than 100?*

**AI Output (SQL):**
```sql
SELECT DISTINCT product, amount FROM orders WHERE amount > 100 ORDER BY amount DESC
```

**Prompt (summary):** Entry #7 template — Question + these result rows:
```
| product    | amount |
| Laptop     | 1200   |
| Tablet     | 500    |
| Desk Chair | 400    |
| Monitor    | 350    |
| Headphones | 150    |
```

**AI Output (summary):**
```
Five products are priced above 100, led by the Laptop at 1,200 and the Tablet at 500. The Desk Chair, Monitor, and Headphones round out the list at 400, 350, and 150.
```

**Your Action:** Accepted
**Reason:** `DISTINCT` avoids listing the same product/price twice if it recurs. Executed against the seeded DB: 5 rows.
**Used in:** scenario `products_over_100` in `validatedResponses.ts` (CLI).

---

## Entry #15

**#:** 15
**Tool:** Claude.ai

**Topic:** generate-sql-happy · explain-result

**Prompt (SQL):** Entry #1 template — Question: *What is the average order amount across all orders?*

**AI Output (SQL):**
```sql
SELECT AVG(amount) AS average_order_amount FROM orders
```

**Prompt (summary):** Entry #7 template — Question + single result row `average_order_amount = 237.33333333333334`.

**AI Output (summary):**
```
The average order is worth about 237 across all orders. This figure is pulled upward by a few high-priced items like the Laptop.
```

**Your Action:** Accepted
**Reason:** The model returned the raw `AVG` (no `ROUND`), and the summary sensibly phrased it as "about 237". Executed against the seeded DB: 237.33333333333334 (displayed verbatim by the CLI).
**Used in:** scenario `avg_order` in `validatedResponses.ts` (CLI).

---

## Entry #16

**#:** 16
**Tool:** Claude.ai

**Topic:** generate-sql-happy · explain-result

**Prompt (SQL):** Entry #1 template — Question: *Who placed the single most expensive order?*

**AI Output (SQL):**
```sql
SELECT c.id, c.name, o.id AS order_id, o.product, o.amount FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.amount = (SELECT MAX(amount) FROM orders)
```

**Prompt (summary):** Entry #7 template — Question + single result row `Alice Müller, Laptop, 1200`.

**AI Output (summary):**
```
Alice Müller placed the most expensive order, a Laptop priced at 1,200. This single purchase makes up most of her total spending.
```

**Your Action:** Accepted
**Reason:** Used a `= (SELECT MAX(amount) …)` subquery instead of `ORDER BY … LIMIT 1`; this correctly returns every order tied for the max (here just one). Executed against the seeded DB: Alice Müller / Laptop / 1200.
**Used in:** scenario `max_order` in `validatedResponses.ts` (CLI).

---

## Entry #17

**#:** 17
**Tool:** Claude.ai

**Topic:** generate-sql-happy · explain-result

**Prompt (SQL):** Entry #1 template — Question: *How many orders are there in each status?*

**AI Output (SQL):**
```sql
SELECT status, COUNT(*) AS order_count FROM orders GROUP BY status ORDER BY order_count DESC
```

**Prompt (summary):** Entry #7 template — Question + these result rows:
```
| status    | order_count |
| shipped   | 8           |
| pending   | 2           |
| cancelled | 2           |
```

**AI Output (summary):**
```
Of the twelve orders, eight have shipped, two are still pending, and two were cancelled. That means about two-thirds of all orders have been successfully sent out on their way to customers.
```

**Your Action:** Accepted
**Reason:** Clean `GROUP BY status` with a count. Executed against the seeded DB: shipped 8, pending 2, cancelled 2 (12 total).
**Used in:** scenario `orders_by_status` in `validatedResponses.ts` (CLI).
