import type Anthropic from '@anthropic-ai/sdk';
import type { IDatabase, SchemaDescription } from '../interfaces/IDatabase';
import { DatabaseError } from '../errors/DatabaseError';

/** Default maximum assistant turns before the loop gives up (guardrail). */
const MAX_TURNS = 5;

/** Model id for the agentic loop; kept here so it can be swapped independently. */
const MODEL = 'claude-haiku-4-5';

/** Output-token ceiling per turn. */
const MAX_TOKENS = 1024;

/**
 * The four tool names the agent can call — one per database backend. The LLM
 * chooses which to invoke; the dispatch map in {@link AgenticOrchestrator} maps
 * each name to its {@link IDatabase} instance.
 */
export type ToolName =
  | 'sqlite_query'
  | 'postgres_query'
  | 'snowflake_query'
  | 'hana_query';

/**
 * The slice of the Anthropic SDK the agent actually uses — just
 * `messages.create`.
 *
 * Developer: Defined as the minimal `messages.create` surface, typed against the
 *   SDK's own param/return types. This class is exercised by a deterministic
 *   double that scripts the tool-calling turn sequence with no network; the SDK
 *   dependency is used only for these types.
 * Business: The seam that lets the agent be proven correct offline, cheaply.
 */
export interface ToolCallingClient {
  messages: {
    create(
      params: Anthropic.MessageCreateParamsNonStreaming,
    ): Promise<Anthropic.Message>;
  };
}

/**
 * The structured outcome of an {@link AgenticOrchestrator.run} call.
 *
 * Developer: Mirrors {@link QueryResponse}'s "never throw" contract — `error` is
 *   the only failure channel. `sqlsExecuted` is the full audit trail of every
 *   SQL the agent ran, in order.
 * Business: A self-contained answer plus an audit trail of what the agent did to
 *   reach it — important for trust in an autonomous component.
 */
export interface AgentResponse {
  /** Final plain-English answer from the LLM; empty on failure. */
  answer: string;
  /** How many database tool calls the agent made. */
  toolCallCount: number;
  /** Every SQL the agent executed, in order (audit trail). */
  sqlsExecuted: string[];
  /** `null` on success; a human-readable message on failure. */
  error: string | null;
}

/**
 * BONUS extension — an autonomous, tool-calling agent over the same backends.
 *
 * Developer: Where {@link QueryOrchestrator} runs a fixed pipeline, this class
 *   runs a reasoning loop. It registers **four tools** (one per {@link IDatabase}
 *   backend) and lets the model decide which to call. A call to a stub backend
 *   returns its "not implemented" error as a `tool_result`, so the model learns
 *   at runtime to fall back to `sqlite_query` on the next turn — the routing
 *   decision lives in the LLM, not in the code. A {@link MAX_TURNS} guardrail
 *   prevents infinite loops. It is built against the Anthropic SDK's tool-calling
 *   message shape (via {@link ToolCallingClient}) because multi-turn tool-calling
 *   {@link ILlmProvider} contract exposes — a deliberate demonstration that new
 *   capabilities extend the architecture without breaking existing contracts.
 * Business: Mirrors how SAP Joule and Copilot-style agents work — the system
 *   reasons about which data source to use and self-corrects, instead of
 *   following a hardcoded script.
 */
export class AgenticOrchestrator {
  /** Tool registry advertised to the model — one entry per backend. */
  private readonly tools: Anthropic.Tool[] = [
    {
      name: 'sqlite_query',
      description:
        'Execute a SQL SELECT query against the SQLite database ' +
        '(this backend is fully implemented and working).',
      input_schema: {
        type: 'object',
        properties: { sql: { type: 'string', description: 'A SQL SELECT statement.' } },
        required: ['sql'],
      },
    },
    {
      name: 'postgres_query',
      description: 'Execute a SQL SELECT query against PostgreSQL (not yet implemented).',
      input_schema: {
        type: 'object',
        properties: { sql: { type: 'string' } },
        required: ['sql'],
      },
    },
    {
      name: 'snowflake_query',
      description: 'Execute a SQL SELECT query against Snowflake (not yet implemented).',
      input_schema: {
        type: 'object',
        properties: { sql: { type: 'string' } },
        required: ['sql'],
      },
    },
    {
      name: 'hana_query',
      description: 'Execute a SQL SELECT query against SAP HANA (not yet implemented).',
      input_schema: {
        type: 'object',
        properties: { sql: { type: 'string' } },
        required: ['sql'],
      },
    },
  ];

  /**
   * @param client The tool-calling LLM client — the scripted double the tests
   *   inject to drive the loop deterministically.
   * @param backends Map of tool name to its {@link IDatabase} instance. The
   *   implemented SQLite backend and the three stubs all appear here.
   * @param maxTurns Guardrail on assistant turns; defaults to {@link MAX_TURNS}.
   */
  constructor(
    private readonly client: ToolCallingClient,
    private readonly backends: Record<ToolName, IDatabase>,
    private readonly maxTurns: number = MAX_TURNS,
  ) {}

  /**
   * Answer a question by letting the model call database tools until it is done.
   *
   * Developer: **Never throws.** Runs up to {@link AgenticOrchestrator.maxTurns}
   *   turns. Each turn: send the conversation + tool registry; if the reply
   *   contains `tool_use` blocks, dispatch each to its backend and feed the
   *   results back as `tool_result` blocks; otherwise treat the reply as the
   *   final answer. Exhausting the turn budget without a final answer is a
   *   failure surfaced via {@link AgentResponse.error}.
   * Business: Produces a trustworthy answer with a full audit trail, and fails
   *   cleanly rather than looping forever on an unanswerable question.
   *
   * @param question The analyst's natural-language question.
   * @returns An {@link AgentResponse}; `error` is `null` only on success.
   */
  async run(question: string): Promise<AgentResponse> {
    const sqlsExecuted: string[] = [];
    let toolCallCount = 0;

    const messages: Anthropic.MessageParam[] = [
      { role: 'user', content: question },
    ];

    try {
      for (let turn = 0; turn < this.maxTurns; turn++) {
        const reply = await this.client.messages.create({
          model: MODEL,
          max_tokens: MAX_TOKENS,
          system: this.systemPrompt(),
          tools: this.tools,
          messages,
        });

        const toolUses = reply.content.filter(
          (block): block is Anthropic.ToolUseBlock => block.type === 'tool_use',
        );

        // No tool calls → the model has produced its final answer.
        if (toolUses.length === 0) {
          return {
            answer: this.extractText(reply.content),
            toolCallCount,
            sqlsExecuted,
            error: null,
          };
        }

        // Record the assistant turn (including its tool_use blocks) verbatim.
        messages.push({ role: 'assistant', content: reply.content });

        // Dispatch every requested tool and collect the results.
        const toolResults: Anthropic.ToolResultBlockParam[] = [];
        for (const toolUse of toolUses) {
          toolCallCount++;
          const sql = this.extractSql(toolUse.input);
          sqlsExecuted.push(sql);
          const outcome = await this.dispatch(toolUse.name, sql);
          toolResults.push({
            type: 'tool_result',
            tool_use_id: toolUse.id,
            content: outcome.content,
            is_error: outcome.isError,
          });
        }

        messages.push({ role: 'user', content: toolResults });
      }

      // Turn budget exhausted without a final answer.
      return {
        answer: '',
        toolCallCount,
        sqlsExecuted,
        error: `Agent stopped after reaching the ${this.maxTurns}-turn limit without a final answer.`,
      };
    } catch (err) {
      return {
        answer: '',
        toolCallCount,
        sqlsExecuted,
        error: this.describeError(err),
      };
    }
  }

  /**
   * Run one tool call against its backend and shape the `tool_result` payload.
   *
   * Developer: Looks up the backend by tool name; an unknown name is a usage
   *   error. Connects then executes. A stub backend throws
   *   {@link NotImplementedError} from `connect()`; a bad query throws
   *   {@link DatabaseError} from `execute()`. Both are returned as an error
   *   `tool_result` (not thrown) so the model can read the message and adapt —
   *   e.g. pick `sqlite_query` after a stub reports "not implemented".
   * Business: Turns the model's chosen action into real data, or an explanation
   *   of why it could not, without ever crashing the loop.
   */
  private async dispatch(
    name: string,
    sql: string,
  ): Promise<{ content: string; isError: boolean }> {
    const backend = this.backends[name as ToolName];
    if (!backend) {
      return { content: `Unknown tool: ${name}`, isError: true };
    }
    try {
      await backend.connect();
      const result = await backend.execute(sql);
      return {
        content: JSON.stringify({ columns: result.columns, rows: result.rows }),
        isError: false,
      };
    } catch (err) {
      if (err instanceof DatabaseError) {
        return { content: err.dbMessage, isError: true };
      }
      return {
        content: err instanceof Error ? err.message : String(err),
        isError: true,
      };
    }
  }

  /**
   * Build the system prompt: role, dialect, available schema, and loop rules.
   *
   * Developer: Embeds the implemented SQLite backend's schema as DDL so the
   *   model can write valid SQL. Instructs the model to prefer `sqlite_query`
   *   and to return a plain-English answer when done.
   */
  private systemPrompt(): string {
    const schema = this.backends.sqlite_query.getSchema();
    return (
      'You are a data analyst agent. Answer the user\'s question by calling the ' +
      'available database tools with SQL SELECT statements, then giving a short, ' +
      'plain-English answer. Only the sqlite_query tool is implemented; the ' +
      'others return a "not implemented" error, so prefer sqlite_query. ' +
      `The SQLite schema is:\n${this.renderSchema(schema)}`
    );
  }

  /**
   * Render a {@link SchemaDescription} as compact CREATE TABLE DDL.
   *
   * Developer: Self-contained copy of the DDL rendering used by the provider,
   *   so the agent module has no dependency on the LLM provider.
   */
  private renderSchema(schema: SchemaDescription): string {
    return schema.tables
      .map((table) => {
        const cols = table.columns
          .map((c) => {
            const fk = table.foreignKeys.find((k) => k.column === c.name);
            const ref = fk ? ` REFERENCES ${fk.referencedTable}(${fk.referencedColumn})` : '';
            const pk = c.primaryKey ? ' PRIMARY KEY' : '';
            const nn = !c.nullable && !c.primaryKey ? ' NOT NULL' : '';
            return `  ${c.name} ${c.type}${pk}${nn}${ref}`;
          })
          .join(',\n');
        return `CREATE TABLE ${table.name} (\n${cols}\n);`;
      })
      .join('\n\n');
  }

  /**
   * Safely read the `sql` string from a tool_use `input` of unknown shape.
   *
   * Developer: `tool_use.input` is typed `unknown` by the SDK; this narrows it
   *   defensively and returns `''` if the model omitted `sql` (that empty query
   *   then fails at the backend and is reported back to the model).
   */
  private extractSql(input: unknown): string {
    if (input && typeof input === 'object' && 'sql' in input) {
      const value = (input as Record<string, unknown>).sql;
      return typeof value === 'string' ? value : String(value ?? '');
    }
    return '';
  }

  /** Concatenate the text blocks of a reply into the final answer string. */
  private extractText(content: Anthropic.ContentBlock[]): string {
    return content
      .filter((block): block is Anthropic.TextBlock => block.type === 'text')
      .map((block) => block.text)
      .join('')
      .trim();
  }

  /** Derive a human-readable error string from an unknown thrown value. */
  private describeError(err: unknown): string {
    if (err instanceof Error) {
      return `Agent run failed: ${err.message}`;
    }
    return `Agent run failed: ${String(err)}`;
  }
}
