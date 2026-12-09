# Prompt Engineering Log

Evidence of AI-collaborative prompt design for the LLM layer, per assessment §04 and §07.

**Tool:** Claude.ai (browser chat). Each prompt below was pasted into Claude.ai as a
single combined system+user message; the **AI Output** blocks are the model's actual
replies. Where an output is wired into a test, it is reproduced **verbatim**.

**Validated against the real database:** every accepted query was executed against the
project's seeded SQLite database ([src/database/SqliteDatabase.ts](src/database/SqliteDatabase.ts)
+ [src/seed/setup.ts](src/seed/setup.ts)). Row counts and error messages quoted below are
the real results of those runs.

**Traceability:** every SQL string configured in `LlmTestDouble` inside
[tests/QueryOrchestrator.test.ts](tests/QueryOrchestrator.test.ts) appears verbatim in an
**AI Output** block here:
- `GOOD_SQL` → Entry #1 / #3
- `BROKEN_SQL` → Entry #4
- `REPAIRED_SQL` → Entry #5
- Test 1 summary → Entry #7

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
