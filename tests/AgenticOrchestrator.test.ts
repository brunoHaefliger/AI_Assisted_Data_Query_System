import { describe, it, expect } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import {
  AgenticOrchestrator,
  type ToolCallingClient,
  type ToolName,
} from '../src/agent/AgenticOrchestrator';
import type { IDatabase } from '../src/interfaces/IDatabase';
import { DatabaseTestDouble } from './helpers/DatabaseTestDouble';
import { PostgresDatabase } from '../src/database/PostgresDatabase';
import { SnowflakeDatabase } from '../src/database/SnowflakeDatabase';
import { HanaDatabase } from '../src/database/HanaDatabase';

/**
 * A deterministic, network-free stand-in for the Anthropic tool-calling client.
 *
 * Developer: Implements {@link ToolCallingClient} by replaying a pre-scripted
 *   queue of `Message` replies, one per `create()` call, so a full multi-turn
 *   tool-calling conversation can be driven offline. `createCallCount` lets tests
 *   assert how many turns the agent took.
 * Business: Lets us prove the autonomous agent's loop and guardrail behave
 *   correctly without spending money or depending on a live model.
 */
class AgentLlmDouble implements ToolCallingClient {
  createCallCount = 0;
  private queue: Anthropic.Message[] = [];

  setResponses(responses: Anthropic.Message[]): void {
    this.queue = [...responses];
  }

  messages = {
    create: async (
      _params: Anthropic.MessageCreateParamsNonStreaming,
    ): Promise<Anthropic.Message> => {
      this.createCallCount++;
      const next = this.queue.shift();
      if (!next) {
        throw new Error('AgentLlmDouble: no scripted response remaining');
      }
      return next;
    },
  };
}

/** Build a reply that asks to call one tool with a given SQL string. */
function toolUseReply(name: ToolName, sql: string, id = 'tool_1'): Anthropic.Message {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-haiku-4-5',
    stop_reason: 'tool_use',
    stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: 0 },
    content: [{ type: 'tool_use', id, name, input: { sql } }],
  } as unknown as Anthropic.Message;
}

/** Build a final-answer reply (plain text, no tool calls). */
function finalReply(text: string): Anthropic.Message {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-haiku-4-5',
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: 0 },
    content: [{ type: 'text', text }],
  } as unknown as Anthropic.Message;
}

/** Assemble the four-backend dispatch map the agent requires. */
function makeBackends(sqlite: IDatabase): Record<ToolName, IDatabase> {
  return {
    sqlite_query: sqlite,
    postgres_query: new PostgresDatabase(),
    snowflake_query: new SnowflakeDatabase(),
    hana_query: new HanaDatabase(),
  };
}

const ALICE_ROWS = {
  columns: ['name', 'order_count'],
  rows: [{ name: 'Alice Müller', order_count: '3' }],
};

const GOOD_SQL =
  'SELECT c.name, COUNT(o.id) AS order_count FROM customers c INNER JOIN orders o ON o.customer_id = c.id GROUP BY c.id, c.name HAVING COUNT(o.id) > 2';

/**
 * Behavioural specification for the bonus {@link AgenticOrchestrator}.
 *
 * Drives the agent through a scripted LLM double so the tool-calling loop, the
 * audit trail, the max-turn guardrail, and the "tool error is recoverable"
 * property are all verified deterministically with no network.
 */
describe('AgenticOrchestrator', () => {
  /** Test 1 — one tool call, then a final answer. */
  it('executes a single tool call and returns the final answer', async () => {
    const sqlite = new DatabaseTestDouble();
    sqlite.setExecuteResponse(ALICE_ROWS);

    const llm = new AgentLlmDouble();
    llm.setResponses([
      toolUseReply('sqlite_query', GOOD_SQL),
      finalReply('Alice Müller is the only customer with more than two orders.'),
    ]);

    const agent = new AgenticOrchestrator(llm, makeBackends(sqlite));
    const result = await agent.run('Which customers placed more than 2 orders?');

    expect(result.error).toBeNull();
    expect(result.answer).toContain('Alice');
    expect(result.toolCallCount).toBe(1);
    expect(result.sqlsExecuted).toEqual([GOOD_SQL]);
    expect(sqlite.executeCallCount).toBe(1);
    expect(llm.createCallCount).toBe(2);
  });

  /** Test 2 — guardrail fires when the model never stops calling tools. */
  it('stops with an error after reaching the max-turn guardrail', async () => {
    const sqlite = new DatabaseTestDouble();
    sqlite.setExecuteResponses([ALICE_ROWS, ALICE_ROWS]);

    const llm = new AgentLlmDouble();
    // Model keeps requesting tools and never returns a final answer.
    llm.setResponses([
      toolUseReply('sqlite_query', GOOD_SQL),
      toolUseReply('sqlite_query', GOOD_SQL),
    ]);

    const agent = new AgenticOrchestrator(llm, makeBackends(sqlite), 2);
    const result = await agent.run('Loop forever, please.');

    expect(result.error).not.toBeNull();
    expect(result.error).toMatch(/limit|turn/i);
    expect(result.answer).toBe('');
    expect(result.toolCallCount).toBe(2);
    expect(llm.createCallCount).toBe(2);
  });

  /** Test 3 — a tool error is fed back; the model still reaches a final answer. */
  it('recovers when a tool returns an error and still answers', async () => {
    const sqlite = new DatabaseTestDouble();
    sqlite.setExecuteResponse(ALICE_ROWS);

    const llm = new AgentLlmDouble();
    llm.setResponses([
      // First the model tries an unimplemented backend (stub → error result)...
      toolUseReply('hana_query', GOOD_SQL),
      // ...then it falls back to SQLite...
      toolUseReply('sqlite_query', GOOD_SQL, 'tool_2'),
      // ...and finally answers.
      finalReply('Using the available data, Alice Müller placed the most orders.'),
    ]);

    const agent = new AgenticOrchestrator(llm, makeBackends(sqlite));
    const result = await agent.run('Which customers placed more than 2 orders?');

    expect(result.error).toBeNull();
    expect(result.answer).toContain('Alice');
    expect(result.toolCallCount).toBe(2);
    expect(result.sqlsExecuted).toHaveLength(2);
    // The SQLite backend ran exactly once (the HANA stub never reaches execute).
    expect(sqlite.executeCallCount).toBe(1);
  });
});
