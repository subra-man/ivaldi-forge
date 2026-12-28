export type JsonPrimitive = string | number | boolean | null;

export interface FlatPropertySchema {
  type: 'string' | 'number' | 'integer' | 'boolean';
  description: string;
  enum?: readonly (string | number | boolean)[];
}

export interface McpToolInputSchema {
  type: 'object';
  properties: Record<string, FlatPropertySchema>;
  required?: readonly string[];
  additionalProperties: false;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  version: string;
  inputSchema: McpToolInputSchema;
  schema_sha256: string;
}

export interface McpToolRegistryPort {
  register(tool: Omit<McpToolDefinition, 'schema_sha256'> & { schema_sha256?: string }): McpToolDefinition;
  list(): readonly McpToolDefinition[];
  get(name: string): McpToolDefinition | undefined;
  verifySchemaHash(name: string, expectedSha256: string): boolean;
}

export interface AgentStreamRequest {
  prompt: string;
  sessionId?: string;
  tenantId?: string;
  traceparent: string;
}

export interface SseChunk {
  id: string;
  event: 'meta' | 'token' | 'tool_call' | 'done' | 'error';
  data: Record<string, JsonPrimitive | readonly string[]>;
}

export interface AgentUpstreamPort {
  stream(request: AgentStreamRequest, signal?: AbortSignal): AsyncIterable<SseChunk>;
}

export interface A2aAgentCard {
  name: string;
  description: string;
  version: string;
  url: string;
  capabilities: {
    streaming: boolean;
    pushNotifications: boolean;
    stateTransitionHistory: boolean;
  };
  skills: readonly {
    id: string;
    name: string;
    description: string;
    tags: readonly string[];
  }[];
  authentication: {
    schemes: readonly string[];
  };
}
