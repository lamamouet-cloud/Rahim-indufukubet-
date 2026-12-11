import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { getUserByToken } from './security.ts';

interface ConnectedSocketMeta {
  userId: string;
  username: string;
  role: string;
  avatarUrl: string | null;
  connectedAt: string;
}

const userSockets = new Map<string, Set<WebSocket>>();
const userMetaMap = new Map<string, ConnectedSocketMeta>();

export function getOnlineUsersSummary(): {
  count: number;
  users: Array<{ userId: string; username: string; role: string; avatarUrl: string | null }>;
} {
  const list = Array.from(userMetaMap.values()).map((u) => ({
    userId: u.userId,
    username: u.username,
    role: u.role,
    avatarUrl: u.avatarUrl,
  }));
  return { count: list.length, users: list };
}

export function initWebSocketServer(server: HttpServer): void {
  const wss = new WebSocketServer({ server, path: '/ws' });
  const aliveSockets = new WeakSet<WebSocket>();

  const heartbeatInterval = setInterval(() => {
    for (const client of wss.clients) {
      if (!aliveSockets.has(client)) {
        client.terminate();
        continue;
      }
      aliveSockets.delete(client);
      if (client.readyState === WebSocket.OPEN) {
        client.ping();
      }
    }
  }, 25000);

  wss.on('close', () => {
    clearInterval(heartbeatInterval);
  });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/ws', 'http://localhost');
    const token = url.searchParams.get('token') || '';
    const user = getUserByToken(token);

    if (!user || Boolean(user.suspended)) {
      ws.close(4001, 'Unauthorized');
      return;
    }

    aliveSockets.add(ws);
    ws.on('pong', () => {
      aliveSockets.add(ws);
    });

    const userId = String(user.id);
    if (!userSockets.has(userId)) {
      userSockets.set(userId, new Set());
    }
    userSockets.get(userId)!.add(ws);
    userMetaMap.set(userId, {
      userId,
      username: String(user.username),
      role: String(user.role || 'player'),
      avatarUrl: user.avatar_url ? String(user.avatar_url) : null,
      connectedAt: new Date().toISOString(),
    });

    ws.send(
      JSON.stringify({
        event: 'ws:connected',
        payload: {
          userId,
          username: String(user.username),
          online: getOnlineUsersSummary(),
        },
      })
    );

    pushRealtimeEvent('ALL', 'chat:presence', getOnlineUsersSummary());

    ws.on('close', () => {
      const set = userSockets.get(userId);
      if (set) {
        set.delete(ws);
        if (set.size === 0) {
          userSockets.delete(userId);
          userMetaMap.delete(userId);
          pushRealtimeEvent('ALL', 'chat:presence', getOnlineUsersSummary());
        }
      }
    });
  });
}

export function pushRealtimeEvent(
  userId: string,
  event: string,
  payload: unknown
): void {
  const serialized = JSON.stringify({ event, payload });
  if (userId === 'ALL') {
    for (const set of userSockets.values()) {
      for (const ws of set) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(serialized);
        }
      }
    }
    return;
  }
  const set = userSockets.get(userId);
  if (!set) return;
  for (const ws of set) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(serialized);
    }
  }
}
