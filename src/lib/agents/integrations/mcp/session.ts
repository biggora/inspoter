import { openMcpClient, type McpClient } from "@/lib/net/mcp-client";
import {
  getResolved,
  type ResolvedMcpServer,
} from "@/lib/services/mcp-servers";

// The connections one agent run holds to its external MCP servers (slice B2,
// plan section 4.c). Nothing outlives the run: `dispose` closes them all.
//
// One lazily opened client per server. The B0 client handles one operation at
// a time; the runtime calls tools sequentially (runtime.ts runToolCall, awaited
// in a loop), so no two calls of one run ever overlap.

/** Why a client could not be had; the call was never sent. */
export class McpConnectError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = "McpConnectError";
    this.code = code;
  }
}

export interface McpSession {
  /**
   * The open client of a server, connecting on first use. Throws
   * McpConnectError (credentials, a vanished server) or McpError (the
   * connection failed): either way nothing was sent to a tool.
   */
  client(serverId: string, resolved?: ResolvedMcpServer): Promise<McpClient>;
  /** Closes and forgets a server's client; the next call reconnects. */
  discard(serverId: string): Promise<void>;
  /** Closes every client. Never throws. */
  dispose(): Promise<void>;
}

export function createMcpSession(
  workspaceId: string,
  options: { timeoutMs?: number } = {},
): McpSession {
  const clients = new Map<string, Promise<McpClient>>();

  async function open(
    serverId: string,
    resolved: ResolvedMcpServer | undefined,
  ): Promise<McpClient> {
    let server = resolved ?? null;
    if (!server) {
      try {
        server = await getResolved(workspaceId, serverId);
      } catch {
        throw new McpConnectError("CREDENTIALS_UNAVAILABLE");
      }
    }
    if (!server) throw new McpConnectError("SERVER_NOT_FOUND");
    return openMcpClient({
      url: server.url,
      token: server.token,
      ...(server.headerName ? { headerName: server.headerName } : {}),
      allowInsecureTls: server.allowInsecureTls,
      ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
    });
  }

  async function discard(serverId: string): Promise<void> {
    const pending = clients.get(serverId);
    clients.delete(serverId);
    if (!pending) return;
    try {
      await (await pending).close();
    } catch {
      // The open itself failed: there is nothing to close.
    }
  }

  return {
    client(serverId, resolved) {
      let pending = clients.get(serverId);
      if (!pending) {
        pending = open(serverId, resolved);
        clients.set(serverId, pending);
        // A failed open must not be cached: the next call tries again.
        pending.catch(() => {
          if (clients.get(serverId) === pending) clients.delete(serverId);
        });
      }
      return pending;
    },
    discard,
    async dispose() {
      await Promise.all([...clients.keys()].map((id) => discard(id)));
    },
  };
}
