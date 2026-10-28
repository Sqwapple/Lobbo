// Live updates over Server-Sent Events: one long-lived response per open tab.
export function createHub() {
  const clients = new Set();
  let onPresenceChange = () => {};

  const frame = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

  function write(client, chunk) {
    try {
      client.res.write(chunk);
    } catch {
      clients.delete(client);
    }
  }

  // Comment lines keep proxies from closing idle connections.
  const heartbeat = setInterval(() => {
    for (const client of clients) write(client, ': ping\n\n');
  }, 25_000);
  heartbeat.unref();

  return {
    connect(req, res, userId, address) {
      req.socket.setNoDelay(true);
      req.socket.setKeepAlive(true);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write('retry: 3000\n\n');
      const client = { res, userId, address };
      clients.add(client);
      req.on('close', () => {
        clients.delete(client);
        onPresenceChange();
      });
      onPresenceChange();
      return client;
    },
    send(client, event, data) {
      write(client, frame(event, data));
    },
    broadcast(event, data) {
      const chunk = frame(event, data);
      for (const client of clients) write(client, chunk);
    },
    toUser(userId, event, data) {
      if (!userId) return;
      let chunk = null;
      for (const client of clients) {
        if (client.userId !== userId) continue;
        chunk ??= frame(event, data);
        write(client, chunk);
      }
    },
    isOnline(userId) {
      for (const client of clients) if (client.userId === userId) return true;
      return false;
    },
    connectionsFrom(address) {
      let count = 0;
      for (const client of clients) if (client.address === address) count += 1;
      return count;
    },
    // Cuts off a player's open tabs, e.g. when they're banned. Their tabs reconnect signed out.
    closeUser(userId) {
      for (const client of clients) {
        if (client.userId !== userId) continue;
        clients.delete(client); // right away, so nothing writes to the ended response
        client.res.end();
      }
      onPresenceChange();
    },
    // Signed-in players count once however many tabs they have open.
    onlineCount() {
      const users = new Set();
      let anonymous = 0;
      for (const client of clients) {
        if (client.userId) users.add(client.userId);
        else anonymous += 1;
      }
      return users.size + anonymous;
    },
    onPresenceChange(fn) {
      onPresenceChange = fn;
    },
    closeAll() {
      clearInterval(heartbeat);
      for (const client of clients) client.res.end();
      clients.clear();
    },
  };
}
