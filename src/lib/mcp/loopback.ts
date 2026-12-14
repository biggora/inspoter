// Added by mcpFetch to every call an in-app agent makes to an external MCP
// server, and read by /api/mcp: a request carrying it came from an agent, so it
// is offered no token-only tool. Kept apart from net/mcp-fetch.ts so the route
// does not import the outbound HTTP stack for one string. The whole
// `x-inspoter-` prefix is reserved in validation/mcp-servers.ts.
export const MCP_CLIENT_MARKER_HEADER = "x-inspoter-mcp-client";
