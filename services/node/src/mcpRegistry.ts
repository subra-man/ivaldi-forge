import { createHash } from 'node:crypto';
import type {
  FlatPropertySchema,
  McpToolDefinition,
  McpToolInputSchema,
  McpToolRegistryPort,
} from './ports.ts';

export const MAX_MCP_TOOL_PARAMS = 7;

const ALLOWED_FLAT_TYPES = new Set(['string', 'number', 'integer', 'boolean']);
const TOOL_NAME_PATTERN = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;
const SEMVER_PATTERN = /^\d+\.\d+\.\d+$/;

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      sorted[key] = canonicalize(record[key]);
    }
    return sorted;
  }
  return value;
}

export function computeSchemaSha256(inputSchema: McpToolInputSchema): string {
  const canonicalJson = JSON.stringify(canonicalize(inputSchema));
  return createHash('sha256').update(canonicalJson, 'utf8').digest('hex');
}

function assertFlatProperty(toolName: string, propName: string, schema: unknown): asserts schema is FlatPropertySchema {
  if (schema === null || typeof schema !== 'object' || Array.isArray(schema)) {
    throw new Error(`MCP tool "${toolName}" property "${propName}" must be a schema object`);
  }
  const candidate = schema as Record<string, unknown>;
  if (typeof candidate.type !== 'string' || !ALLOWED_FLAT_TYPES.has(candidate.type)) {
    throw new Error(
      `MCP tool "${toolName}" property "${propName}" must be a flat primitive type (got "${String(candidate.type)}")`,
    );
  }
  if (typeof candidate.description !== 'string' || candidate.description.trim().length === 0) {
    throw new Error(`MCP tool "${toolName}" property "${propName}" must include a non-empty description`);
  }
  if ('properties' in candidate || 'items' in candidate) {
    throw new Error(`MCP tool "${toolName}" property "${propName}" cannot contain nested object or array schemas`);
  }
}

export function validateToolDefinition(
  tool: Omit<McpToolDefinition, 'schema_sha256'> & { schema_sha256?: string },
): McpToolDefinition {
  if (!TOOL_NAME_PATTERN.test(tool.name)) {
    throw new Error(`MCP tool name "${tool.name}" must be lowercase snake_case outcome-oriented identifier`);
  }
  if (tool.description.trim().length < 10) {
    throw new Error(`MCP tool "${tool.name}" description must be at least 10 characters`);
  }
  if (!SEMVER_PATTERN.test(tool.version)) {
    throw new Error(`MCP tool "${tool.name}" version must match semver X.Y.Z`);
  }
  if (tool.inputSchema.type !== 'object' || tool.inputSchema.additionalProperties !== false) {
    throw new Error(`MCP tool "${tool.name}" inputSchema must be an object with additionalProperties=false`);
  }

  const entries = Object.entries(tool.inputSchema.properties);
  if (entries.length > MAX_MCP_TOOL_PARAMS) {
    throw new Error(
      `MCP tool "${tool.name}" defines ${entries.length} parameters, exceeding the ceiling of ${MAX_MCP_TOOL_PARAMS} (< 8)`,
    );
  }
  for (const [propName, propSchema] of entries) {
    assertFlatProperty(tool.name, propName, propSchema);
  }

  if (tool.inputSchema.required) {
    for (const req of tool.inputSchema.required) {
      if (!(req in tool.inputSchema.properties)) {
        throw new Error(`MCP tool "${tool.name}" required parameter "${req}" is missing from properties`);
      }
    }
  }

  const computedHash = computeSchemaSha256(tool.inputSchema);
  if (tool.schema_sha256 !== undefined && tool.schema_sha256 !== computedHash) {
    throw new Error(
      `MCP tool "${tool.name}" schema_sha256 mismatch (expected ${computedHash}, got ${tool.schema_sha256})`,
    );
  }

  return {
    name: tool.name,
    description: tool.description,
    version: tool.version,
    inputSchema: tool.inputSchema,
    schema_sha256: computedHash,
  };
}

export class InMemoryMcpToolRegistry implements McpToolRegistryPort {
  readonly #tools = new Map<string, McpToolDefinition>();

  register(tool: Omit<McpToolDefinition, 'schema_sha256'> & { schema_sha256?: string }): McpToolDefinition {
    const validated = validateToolDefinition(tool);
    this.#tools.set(validated.name, validated);
    return validated;
  }

  list(): readonly McpToolDefinition[] {
    return Array.from(this.#tools.values());
  }

  get(name: string): McpToolDefinition | undefined {
    return this.#tools.get(name);
  }

  verifySchemaHash(name: string, expectedSha256: string): boolean {
    const found = this.#tools.get(name);
    if (!found) {
      return false;
    }
    return found.schema_sha256 === expectedSha256;
  }
}

export function createDefaultMcpToolRegistry(): InMemoryMcpToolRegistry {
  const registry = new InMemoryMcpToolRegistry();

  registry.register({
    name: 'query_hybrid_knowledge',
    description: 'Search ACL-filtered documents using hybrid dense and sparse reciprocal rank fusion.',
    version: '1.0.0',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Natural language or exact technical identifier query.' },
        tenant_id: { type: 'string', description: 'Tenant boundary for ACL pre-filtering.' },
        principal_id: { type: 'string', description: 'Caller identity checked against allowed_principals.' },
        top_k: { type: 'integer', description: 'Maximum number of ranked citations to return (1-20).' },
      },
      required: ['query', 'tenant_id', 'principal_id'],
      additionalProperties: false,
    },
  });

  registry.register({
    name: 'dispatch_domain_workflow',
    description: 'Publish a CloudEvents 1.0 workflow command to the enterprise domain service.',
    version: '1.0.0',
    inputSchema: {
      type: 'object',
      properties: {
        workflow_id: { type: 'string', description: 'Target workflow template identifier.' },
        tenant_id: { type: 'string', description: 'Tenant execution scope.' },
        correlation_id: { type: 'string', description: 'Caller-supplied idempotency key.' },
        dry_run: { type: 'boolean', description: 'When true, validates preconditions without mutating state.' },
      },
      required: ['workflow_id', 'tenant_id'],
      additionalProperties: false,
    },
  });

  return registry;
}
