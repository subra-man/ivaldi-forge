#!/usr/bin/env node
/**
 * Zero-dependency Node 22 validator for Ivaldi Forge wire contracts.
 * Exports pure validation functions for unit tests and runs CLI checks when executed directly.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const REQUIRED_OPENAPI_PATHS = [
  "/health",
  "/ready",
  "/.well-known/agent.json",
  "/v1/agent/invoke",
  "/v1/agent/stream",
  "/v1/rag/ingest",
  "/v1/rag/query",
];

export const TRACEPARENT_RE = /^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/;
export const SEMVER_RE = /^\d+\.\d+\.\d+$/;
export const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
export const SNAKE_CASE_TOOL_RE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;
export const EVENT_TYPE_RE = /^[a-z][a-z0-9]*(?:\.[a-z0-9]+)+\.v[0-9]+$/;
export const RFC3339_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
export const ALLOWED_FLAT_TYPES = new Set(["string", "number", "integer", "boolean"]);
export const MAX_MCP_PARAMS = 7; // strictly < 8

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Deterministic canonical JSON serializer (sorted object keys, compact).
 * Matches Python json.dumps(obj, sort_keys=True, separators=(",", ":")).
 */
export function canonicalizeJson(value) {
  if (Array.isArray(value)) {
    return "[" + value.map(canonicalizeJson).join(",") + "]";
  }
  if (isPlainObject(value)) {
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalizeJson(value[key])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

export function computeSchemaSha256(inputSchema) {
  return crypto.createHash("sha256").update(canonicalizeJson(inputSchema)).digest("hex");
}

function resolveJsonPointer(doc, ref) {
  if (typeof ref !== "string" || !ref.startsWith("#/")) {
    return undefined;
  }
  const segments = ref.slice(2).split("/").map((seg) => seg.replaceAll("~1", "/").replaceAll("~0", "~"));
  let current = doc;
  for (const seg of segments) {
    if (!isPlainObject(current) && !Array.isArray(current)) {
      return undefined;
    }
    current = current[seg];
  }
  return current;
}

function collectRefs(node, refs = []) {
  if (Array.isArray(node)) {
    for (const item of node) collectRefs(item, refs);
  } else if (isPlainObject(node)) {
    if (typeof node.$ref === "string") refs.push(node.$ref);
    for (const value of Object.values(node)) collectRefs(value, refs);
  }
  return refs;
}

export function validateOpenApiSpec(spec) {
  const errors = [];
  if (!isPlainObject(spec)) {
    return ["OpenAPI spec must be a JSON object"];
  }
  if (spec.openapi !== "3.1.0") {
    errors.push(`OpenAPI version must be "3.1.0" (got ${JSON.stringify(spec.openapi)})`);
  }
  if (!isPlainObject(spec.info) || typeof spec.info.title !== "string" || typeof spec.info.version !== "string") {
    errors.push("OpenAPI info.title and info.version are required strings");
  }
  if (!isPlainObject(spec.paths)) {
    return [...errors, "OpenAPI paths must be an object"];
  }

  for (const requiredPath of REQUIRED_OPENAPI_PATHS) {
    if (!isPlainObject(spec.paths[requiredPath])) {
      errors.push(`OpenAPI missing required path: ${requiredPath}`);
    }
  }

  const healthOk = spec.paths["/health"]?.get?.responses?.["200"]?.content?.["application/json"];
  if (!healthOk) {
    errors.push("GET /health must declare 200 application/json response");
  }
  const readyOk = spec.paths["/ready"]?.get?.responses?.["200"]?.content?.["application/json"];
  if (!readyOk) {
    errors.push("GET /ready must declare 200 application/json response");
  }
  const streamSse = spec.paths["/v1/agent/stream"]?.post?.responses?.["200"]?.content?.["text/event-stream"];
  if (!streamSse) {
    errors.push("POST /v1/agent/stream must declare 200 text/event-stream response");
  }
  const ingest202 = spec.paths["/v1/rag/ingest"]?.post?.responses?.["202"];
  if (!ingest202) {
    errors.push("POST /v1/rag/ingest must declare 202 async receipt response");
  }
  const ingestProps = spec.components?.schemas?.RagIngestRequest?.properties;
  if (!ingestProps?.allowed_principals) {
    errors.push("RagIngestRequest schema must declare allowed_principals");
  }
  const queryProps = spec.components?.schemas?.RagQueryResponse?.properties;
  if (!queryProps?.citations || !queryProps?.acl_prefiltered) {
    errors.push("RagQueryResponse schema must declare citations and acl_prefiltered");
  }
  if (!spec.components?.parameters?.TraceparentHeader) {
    errors.push("OpenAPI components.parameters.TraceparentHeader is required");
  }
  if (!spec.components?.headers?.TraceparentResponseHeader) {
    errors.push("OpenAPI components.headers.TraceparentResponseHeader is required");
  }

  for (const ref of collectRefs(spec)) {
    if (resolveJsonPointer(spec, ref) === undefined) {
      errors.push(`Unresolved OpenAPI $ref: ${ref}`);
    }
  }

  return errors;
}

export function validateCloudEventSchema(schema) {
  const errors = [];
  if (!isPlainObject(schema)) return ["CloudEvent schema must be an object"];
  if (schema.$schema !== "https://json-schema.org/draft/2020-12/schema") {
    errors.push("CloudEvent schema must declare JSON Schema Draft 2020-12");
  }
  const required = ["specversion", "id", "source", "type", "time", "datacontenttype", "traceparent", "data"];
  const schemaReq = Array.isArray(schema.required) ? schema.required : [];
  for (const field of required) {
    if (!schemaReq.includes(field)) {
      errors.push(`CloudEvent schema missing required field: ${field}`);
    }
  }
  if (schema.properties?.specversion?.const !== "1.0") {
    errors.push('CloudEvent schema properties.specversion.const must be "1.0"');
  }
  if (!schema.properties?.traceparent?.pattern) {
    errors.push("CloudEvent schema properties.traceparent must declare a W3C pattern");
  }
  return errors;
}

export function validateCloudEventFixture(event) {
  const errors = [];
  if (!isPlainObject(event)) return ["CloudEvent fixture must be an object"];
  if (event.specversion !== "1.0") {
    errors.push(`CloudEvent specversion must be "1.0" (got ${JSON.stringify(event.specversion)})`);
  }
  for (const field of ["id", "source", "type", "time", "datacontenttype", "traceparent"]) {
    if (typeof event[field] !== "string" || event[field].length === 0) {
      errors.push(`CloudEvent missing or invalid string field: ${field}`);
    }
  }
  if (typeof event.type === "string" && !EVENT_TYPE_RE.test(event.type)) {
    errors.push(`CloudEvent type must match versioned dot-notation (*.vN): ${event.type}`);
  }
  if (typeof event.time === "string" && !RFC3339_RE.test(event.time)) {
    errors.push(`CloudEvent time must be RFC 3339 date-time: ${event.time}`);
  }
  if (event.datacontenttype !== "application/json") {
    errors.push('CloudEvent datacontenttype must be "application/json"');
  }
  if (typeof event.traceparent === "string" && !TRACEPARENT_RE.test(event.traceparent)) {
    errors.push(`CloudEvent traceparent is not valid W3C format: ${event.traceparent}`);
  }
  if (!isPlainObject(event.data)) {
    errors.push("CloudEvent data must be a JSON object");
  } else if (event.type === "rag.document.ingested.v1") {
    errors.push(...validateRagDocumentIngestedFixture(event.data));
  }
  return errors;
}

export function validateRagDocumentIngestedSchema(schema) {
  const errors = [];
  if (!isPlainObject(schema)) return ["rag-document-ingested schema must be an object"];
  if (schema.$schema !== "https://json-schema.org/draft/2020-12/schema") {
    errors.push("rag-document-ingested schema must declare JSON Schema Draft 2020-12");
  }
  const required = ["document_id", "tenant_id", "allowed_principals", "chunk_count", "embedding_model", "ingested_at"];
  const schemaReq = Array.isArray(schema.required) ? schema.required : [];
  for (const field of required) {
    if (!schemaReq.includes(field)) {
      errors.push(`rag-document-ingested schema missing required field: ${field}`);
    }
  }
  return errors;
}

export function validateRagDocumentIngestedFixture(payload) {
  const errors = [];
  if (!isPlainObject(payload)) return ["rag.document.ingested.v1 payload must be an object"];
  for (const field of ["document_id", "tenant_id", "embedding_model", "ingested_at"]) {
    if (typeof payload[field] !== "string" || payload[field].length === 0) {
      errors.push(`rag.document.ingested.v1 missing or invalid field: ${field}`);
    }
  }
  if (typeof payload.ingested_at === "string" && !RFC3339_RE.test(payload.ingested_at)) {
    errors.push(`rag.document.ingested.v1 ingested_at must be RFC 3339: ${payload.ingested_at}`);
  }
  if (
    !Array.isArray(payload.allowed_principals) ||
    payload.allowed_principals.length === 0 ||
    !payload.allowed_principals.every((p) => typeof p === "string" && p.length > 0)
  ) {
    errors.push("rag.document.ingested.v1 allowed_principals must be a non-empty array of strings");
  }
  if (!Number.isInteger(payload.chunk_count) || payload.chunk_count < 1) {
    errors.push("rag.document.ingested.v1 chunk_count must be an integer >= 1");
  }
  return errors;
}

export function validateMcpToolSchema(schema) {
  const errors = [];
  if (!isPlainObject(schema)) return ["MCP tool schema must be an object"];
  if (schema.$schema !== "https://json-schema.org/draft/2020-12/schema") {
    errors.push("MCP tool schema must declare JSON Schema Draft 2020-12");
  }
  const required = ["name", "description", "inputSchema", "version", "schema_sha256"];
  const schemaReq = Array.isArray(schema.required) ? schema.required : [];
  for (const field of required) {
    if (!schemaReq.includes(field)) {
      errors.push(`MCP tool schema missing required field: ${field}`);
    }
  }
  const maxProps = schema.properties?.inputSchema?.properties?.properties?.maxProperties;
  if (typeof maxProps !== "number" || maxProps > MAX_MCP_PARAMS) {
    errors.push(`MCP tool schema must set inputSchema.properties.maxProperties <= ${MAX_MCP_PARAMS}`);
  }
  return errors;
}

export function validateMcpToolDefinition(tool, { verifyHash = true } = {}) {
  const errors = [];
  if (!isPlainObject(tool)) return ["MCP tool definition must be an object"];

  if (typeof tool.name !== "string" || !SNAKE_CASE_TOOL_RE.test(tool.name)) {
    errors.push(`MCP tool name must be outcome-oriented snake_case: ${JSON.stringify(tool.name)}`);
  }
  if (typeof tool.description !== "string" || tool.description.trim().length < 10) {
    errors.push("MCP tool description must be at least 10 characters");
  }
  if (typeof tool.version !== "string" || !SEMVER_RE.test(tool.version)) {
    errors.push(`MCP tool version must be semver: ${JSON.stringify(tool.version)}`);
  }
  if (typeof tool.schema_sha256 !== "string" || !SHA256_HEX_RE.test(tool.schema_sha256)) {
    errors.push("MCP tool schema_sha256 must be a 64-character lowercase hex SHA-256 digest");
  }

  const inputSchema = tool.inputSchema;
  if (!isPlainObject(inputSchema)) {
    return [...errors, "MCP tool inputSchema must be an object"];
  }
  if (inputSchema.type !== "object") {
    errors.push('MCP tool inputSchema.type must be "object"');
  }
  if (inputSchema.additionalProperties !== false) {
    errors.push("MCP tool inputSchema.additionalProperties must be false");
  }
  if (!isPlainObject(inputSchema.properties)) {
    return [...errors, "MCP tool inputSchema.properties must be an object"];
  }

  const propEntries = Object.entries(inputSchema.properties);
  if (propEntries.length > MAX_MCP_PARAMS) {
    errors.push(`MCP tool has ${propEntries.length} parameters; ceiling is ${MAX_MCP_PARAMS} (< 8)`);
  }

  for (const [paramName, paramSchema] of propEntries) {
    if (!isPlainObject(paramSchema)) {
      errors.push(`MCP parameter "${paramName}" schema must be an object`);
      continue;
    }
    if (paramSchema.type === "object" || isPlainObject(paramSchema.properties)) {
      errors.push(`MCP parameter "${paramName}" must be flat (nested objects forbidden)`);
    } else if (paramSchema.type === "array") {
      if (!isPlainObject(paramSchema.items) || !ALLOWED_FLAT_TYPES.has(paramSchema.items.type)) {
        errors.push(`MCP array parameter "${paramName}" must contain only flat primitive items`);
      }
    } else if (!ALLOWED_FLAT_TYPES.has(paramSchema.type)) {
      errors.push(`MCP parameter "${paramName}" has unsupported type: ${JSON.stringify(paramSchema.type)}`);
    }
  }

  if (Array.isArray(inputSchema.required)) {
    for (const reqName of inputSchema.required) {
      if (!(reqName in inputSchema.properties)) {
        errors.push(`MCP required parameter "${reqName}" is missing from inputSchema.properties`);
      }
    }
  }

  if (verifyHash && typeof tool.schema_sha256 === "string" && SHA256_HEX_RE.test(tool.schema_sha256)) {
    const expected = computeSchemaSha256(inputSchema);
    if (tool.schema_sha256 !== expected) {
      errors.push(`MCP schema_sha256 mismatch: expected ${expected}, got ${tool.schema_sha256}`);
    }
  }

  return errors;
}

export function validateA2aAgentCardSchema(schema) {
  const errors = [];
  if (!isPlainObject(schema)) return ["A2A agent card schema must be an object"];
  if (schema.$schema !== "https://json-schema.org/draft/2020-12/schema") {
    errors.push("A2A agent card schema must declare JSON Schema Draft 2020-12");
  }
  const required = ["name", "description", "version", "url", "capabilities", "skills", "authentication"];
  const schemaReq = Array.isArray(schema.required) ? schema.required : [];
  for (const field of required) {
    if (!schemaReq.includes(field)) {
      errors.push(`A2A agent card schema missing required field: ${field}`);
    }
  }
  return errors;
}

export function validateA2aAgentCard(card) {
  const errors = [];
  if (!isPlainObject(card)) return ["A2A agent card must be an object"];
  for (const field of ["name", "description", "version", "url"]) {
    if (typeof card[field] !== "string" || card[field].trim().length === 0) {
      errors.push(`A2A agent card missing required string field: ${field}`);
    }
  }
  if (typeof card.version === "string" && !SEMVER_RE.test(card.version)) {
    errors.push(`A2A agent card version must be semver: ${card.version}`);
  }
  if (typeof card.url === "string") {
    try {
      new URL(card.url);
    } catch {
      errors.push(`A2A agent card url is not a valid URI: ${card.url}`);
    }
  }
  if (!isPlainObject(card.capabilities)) {
    errors.push("A2A agent card capabilities must be an object");
  } else {
    if (typeof card.capabilities.streaming !== "boolean") {
      errors.push("A2A agent card capabilities.streaming must be boolean");
    }
    if (typeof card.capabilities.pushNotifications !== "boolean") {
      errors.push("A2A agent card capabilities.pushNotifications must be boolean");
    }
  }
  if (!Array.isArray(card.skills) || card.skills.length === 0) {
    errors.push("A2A agent card skills must be a non-empty array");
  } else {
    for (const [idx, skill] of card.skills.entries()) {
      if (!isPlainObject(skill)) {
        errors.push(`A2A agent card skills[${idx}] must be an object`);
        continue;
      }
      for (const f of ["id", "name", "description"]) {
        if (typeof skill[f] !== "string" || skill[f].trim().length === 0) {
          errors.push(`A2A agent card skills[${idx}].${f} must be a non-empty string`);
        }
      }
      if (!Array.isArray(skill.tags)) {
        errors.push(`A2A agent card skills[${idx}].tags must be an array`);
      }
    }
  }
  if (
    !isPlainObject(card.authentication) ||
    !Array.isArray(card.authentication.schemes) ||
    card.authentication.schemes.length === 0
  ) {
    errors.push("A2A agent card authentication.schemes must be a non-empty array");
  }
  return errors;
}

function readJson(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  return JSON.parse(raw);
}

function listJsonFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listJsonFiles(full));
    } else if (entry.name.endsWith(".json")) {
      out.push(full);
    }
  }
  return out.sort();
}

export function validateAllContracts(contractsDir = __dirname) {
  const failures = [];
  const check = (label, errors) => {
    for (const err of errors) failures.push(`${label}: ${err}`);
  };

  // 1. Parse every JSON file under contracts/
  const jsonFiles = listJsonFiles(contractsDir);
  const parsed = new Map();
  for (const file of jsonFiles) {
    const rel = path.relative(contractsDir, file);
    try {
      parsed.set(rel, readJson(file));
    } catch (err) {
      failures.push(`${rel}: invalid JSON (${err.message})`);
    }
  }

  // 2. Semantic validation of specs, schemas, and fixtures
  const checks = [
    ["openapi/platform-v1.openapi.json", validateOpenApiSpec],
    ["events/cloudevent-envelope.schema.json", validateCloudEventSchema],
    ["events/rag-document-ingested.schema.json", validateRagDocumentIngestedSchema],
    ["agents/mcp-tool-definition.schema.json", validateMcpToolSchema],
    ["agents/a2a-agent-card.schema.json", validateA2aAgentCardSchema],
    ["fixtures/cloudevent-envelope.valid.json", validateCloudEventFixture],
    ["fixtures/rag-document-ingested.valid.json", validateRagDocumentIngestedFixture],
    ["fixtures/mcp-tool-definition.valid.json", validateMcpToolDefinition],
    ["fixtures/a2a-agent-card.valid.json", validateA2aAgentCard],
  ];

  for (const [rel, validator] of checks) {
    if (!parsed.has(rel)) {
      failures.push(`${rel}: required contract file missing`);
    } else {
      check(rel, validator(parsed.get(rel)));
    }
  }

  return { fileCount: jsonFiles.length, failures };
}

function main() {
  const { fileCount, failures } = validateAllContracts(__dirname);
  if (failures.length > 0) {
    console.error(`Contract validation FAILED (${failures.length} error(s) across ${fileCount} JSON files):`);
    for (const failure of failures) {
      console.error(`  - ${failure}`);
    }
    process.exit(1);
  }
  console.log(`Contract validation PASSED (${fileCount} JSON files verified: OpenAPI 3.1, CloudEvents 1.0, MCP <8 flat params + SHA-256 pin, A2A card).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
