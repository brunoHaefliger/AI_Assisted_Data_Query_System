import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import { setupDatabase } from '../src/seed/setup';
import { VALIDATED_SCENARIOS } from '../src/llm/validatedResponses';

/**
 * Guard for the CLI's validated scenarios.
 *
 * Every question the CLI offers is backed by an AI-generated SQL string in
 * src/llm/validatedResponses.ts. This suite seeds a real in-memory SQLite
 * database with the project's seed data and runs each scenario's SQL against it,
 * proving the query is valid for the actual schema and returns at least one row —
 * so a demo question can never silently break if the schema or a string changes.
 */
describe('VALIDATED_SCENARIOS run against the seeded SQLite schema', () => {
  const db = new Database(':memory:');
  setupDatabase(db);

  for (const scenario of VALIDATED_SCENARIOS) {
    it(`"${scenario.question}" executes and returns rows`, () => {
      const run = () => db.prepare(scenario.sql).all() as Array<unknown>;
      expect(run).not.toThrow();
      expect(run().length).toBeGreaterThan(0);
    });
  }
});
