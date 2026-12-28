import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  computeSchemaSha256,
  validateA2aAgentCard,
  validateAllContracts,
  validateCloudEventFixture,
  validateMcpToolDefinition,
  validateOpenApiSpec,
} from "./validate-contracts.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(__dirname, rel), "utf8"));

test("validateAllContracts passes across all repository contracts and fixtures", () => {
  const { fileCount, failures } = validateAllContracts(__dirname);
  assert.ok(fileCount >= 9, `Expected >= 9 JSON contract files, got ${fileCount}`);
  assert.deepEqual(failures, []);
});

test("OpenAPI validator rejects spec missing /health", () => {
  const spec = readJson("openapi/platform-v1.openapi.json");
  delete spec.paths["/health"];
  const errors = validateOpenApiSpec(spec);
  assert.ok(errors.some((e) => e.includes("/health")), `Expected /health error, got: ${errors.join("; ")}`);
});

test("OpenAPI validator rejects non-3.1.0 version and missing traceparent header", () => {
  const spec = readJson("openapi/platform-v1.openapi.json");
  spec.openapi = "3.0.3";
  delete spec.components.parameters.TraceparentHeader;
  const errors = validateOpenApiSpec(spec);
  assert.ok(errors.some((e) => e.includes("3.1.0")));
  assert.ok(errors.some((e) => e.includes("TraceparentHeader")));
});

test("CloudEvent validator rejects missing traceparent", () => {
  const evt = readJson("fixtures/cloudevent-envelope.valid.json");
  delete evt.traceparent;
  const errors = validateCloudEventFixture(evt);
  assert.ok(errors.some((e) => e.includes("traceparent")), `Expected traceparent error, got: ${errors.join("; ")}`);
});

test("CloudEvent validator rejects malformed traceparent and wrong specversion", () => {
  const evt = readJson("fixtures/cloudevent-envelope.valid.json");
  evt.specversion = "0.3";
  evt.traceparent = "not-a-traceparent";
  const errors = validateCloudEventFixture(evt);
  assert.ok(errors.some((e) => e.includes("specversion")));
  assert.ok(errors.some((e) => e.includes("traceparent")));
});

test("MCP tool validator rejects nested object parameter", () => {
  const tool = readJson("fixtures/mcp-tool-definition.valid.json");
  tool.inputSchema.properties.filters = {
    type: "object",
    properties: { region: { type: "string" } },
  };
  tool.schema_sha256 = computeSchemaSha256(tool.inputSchema);
  const errors = validateMcpToolDefinition(tool);
  assert.ok(errors.some((e) => e.includes("nested objects forbidden")), `Got: ${errors.join("; ")}`);
});

test("MCP tool validator rejects >= 8 parameters", () => {
  const tool = readJson("fixtures/mcp-tool-definition.valid.json");
  tool.inputSchema = {
    type: "object",
    additionalProperties: false,
    properties: {
      p1: { type: "string" },
      p2: { type: "string" },
      p3: { type: "string" },
      p4: { type: "string" },
      p5: { type: "string" },
      p6: { type: "string" },
      p7: { type: "string" },
      p8: { type: "string" },
    },
    required: ["p1"],
  };
  tool.schema_sha256 = computeSchemaSha256(tool.inputSchema);
  const errors = validateMcpToolDefinition(tool);
  assert.ok(errors.some((e) => e.includes("ceiling is 7")), `Got: ${errors.join("; ")}`);
});

test("MCP tool validator rejects tampered schema_sha256 pin", () => {
  const tool = readJson("fixtures/mcp-tool-definition.valid.json");
  tool.inputSchema.properties.top_k.maximum = 99;
  const errors = validateMcpToolDefinition(tool);
  assert.ok(errors.some((e) => e.includes("schema_sha256 mismatch")), `Got: ${errors.join("; ")}`);
});

test("A2A agent card validator rejects missing authentication and skills", () => {
  const card = readJson("fixtures/a2a-agent-card.valid.json");
  delete card.authentication;
  card.skills = [];
  const errors = validateA2aAgentCard(card);
  assert.ok(errors.some((e) => e.includes("authentication")));
  assert.ok(errors.some((e) => e.includes("skills")));
});
