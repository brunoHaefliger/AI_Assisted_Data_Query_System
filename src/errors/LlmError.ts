/**
 * Error raised by any LLM provider when a call fails.
 *
 * Developer: The alt-language equivalent of ABAP's `CX_STATIC_CHECK` for the
 *   LLM layer. Carries an optional HTTP `statusCode` when the failure comes from
 *   an API call, so callers can distinguish transport errors from malformed
 *   responses. The orchestrator catches this type separately from
 *   {@link DatabaseError} because the two have different recovery semantics.
 * Business: Represents an AI-service failure (timeout, outage, bad response) in
 *   a way the system can report cleanly instead of crashing on the analyst.
 */
export class LlmError extends Error {
  /** HTTP status code, when the error originated from an API call. */
  readonly statusCode?: number;

  /**
   * @param message A human-readable description of the AI failure.
   * @param statusCode The HTTP status code, if the error came from the API.
   */
  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = 'LlmError';
    this.statusCode = statusCode;
  }
}
