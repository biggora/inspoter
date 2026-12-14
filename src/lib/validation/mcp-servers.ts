import { z } from "zod";
import { AssistantAccess } from "@/generated/prisma/client";
import {
  ENABLED_TOOL_ACCESS,
  MCP_PREFIX_REGEX,
} from "@/lib/agents/integrations/mcp/naming";
import { VALIDATION_MESSAGES } from "@/lib/validation/error-map";

// Zod schemas for the MCP servers API (/api/mcp-servers/**).

const M = VALIDATION_MESSAGES.mcpServer;

const LABEL_MAX = 80;
const URL_MAX = 2048;
const TOKEN_MAX = 4096;
const TOOLS_MAX = 200;

// Visible ASCII only: the token travels in a header, and a space or a control
// character is invalid there (and would make a valid Bearer value ambiguous).
export const TOKEN_CHARACTERS = /^[\x21-\x7e]+$/;
// RFC 7230 token.
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,64}$/;
// Headers the transport owns; the token must not be able to overwrite them.
const RESERVED_HEADERS = new Set([
  "content-type",
  "content-length",
  "accept",
  "host",
  "connection",
  "transfer-encoding",
  "keep-alive",
  "upgrade",
  "expect",
  "te",
  "trailer",
  "proxy-connection",
  "cookie",
]);

/** Whether `raw` is an http(s) endpoint without userinfo or fragment. */
export function isValidMcpUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  return (
    (url.protocol === "http:" || url.protocol === "https:") &&
    !url.username &&
    !url.password &&
    !raw.includes("#")
  );
}

const labelField = z
  .string()
  .trim()
  .min(1, { error: () => M.labelRequired })
  .max(LABEL_MAX, { error: () => M.labelTooLong });

const prefixField = z.string().regex(MCP_PREFIX_REGEX, {
  error: () => M.prefixInvalid,
});

const urlField = z
  .string()
  .trim()
  .max(URL_MAX, { error: () => M.urlInvalid })
  .refine(isValidMcpUrl, { error: () => M.urlInvalid });

const tokenField = z
  .string()
  .min(1, { error: () => M.tokenRequired })
  .max(TOKEN_MAX, { error: () => M.tokenTooLong })
  .refine((value) => TOKEN_CHARACTERS.test(value), {
    error: () => M.tokenInvalid,
  });

/** Whether `value` is a header name the token may be sent under. */
export function isValidMcpHeaderName(value: string): boolean {
  const lower = value.toLowerCase();
  return (
    HEADER_NAME.test(value) &&
    !RESERVED_HEADERS.has(lower) &&
    !lower.startsWith("mcp-") &&
    // Ours: the loopback marker mcpFetch adds (see net/mcp-fetch.ts).
    !lower.startsWith("x-inspoter-")
  );
}

// "" clears the custom header (back to Authorization: Bearer).
const headerNameField = z
  .string()
  .trim()
  .refine((value) => value === "" || HEADER_NAME.test(value), {
    error: () => M.headerNameInvalid,
  })
  .refine(
    (value) =>
      value === "" || !HEADER_NAME.test(value) || isValidMcpHeaderName(value),
    {
      error: () => M.headerNameReserved,
    },
  );

const agentAccessField = z.enum(AssistantAccess, {
  error: () => M.agentAccessInvalid,
});

export const createMcpServerSchema = z.object({
  label: labelField,
  prefix: prefixField,
  url: urlField,
  token: tokenField,
  headerName: headerNameField.optional(),
  allowInsecureTls: z.boolean().default(false),
  agentAccess: agentAccessField.optional(),
});

// A field left out keeps its stored value. The token is required whenever it
// is sent (a server cannot run without one); a different origin needs a new
// one in the same request — the service enforces that.
export const updateMcpServerSchema = z.object({
  label: labelField.optional(),
  prefix: prefixField.optional(),
  url: urlField.optional(),
  token: tokenField.optional(),
  headerName: headerNameField.optional(),
  allowInsecureTls: z.boolean().optional(),
  agentAccess: agentAccessField.optional(),
});

export const setMcpToolsSchema = z.object({
  tools: z
    .array(
      z.object({
        name: z.string().min(1, { error: () => M.toolsInvalid }),
        access: z.enum(ENABLED_TOOL_ACCESS, { error: () => M.toolsInvalid }),
        schemaHash: z.string().min(1, { error: () => M.toolsInvalid }),
      }),
      { error: () => M.toolsInvalid },
    )
    .max(TOOLS_MAX, { error: () => M.toolsTooMany })
    .refine(
      (tools) => new Set(tools.map((tool) => tool.name)).size === tools.length,
      { error: () => M.toolDuplicated },
    ),
});

export type CreateMcpServerInput = z.infer<typeof createMcpServerSchema>;
export type UpdateMcpServerInput = z.infer<typeof updateMcpServerSchema>;
export type SetMcpToolsInput = z.infer<typeof setMcpToolsSchema>;
