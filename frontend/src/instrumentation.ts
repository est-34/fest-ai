export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { subscribe } = await import("node:diagnostics_channel");
    // Route Handler는 소켓을 노출하지 않으므로 클라이언트가 보낸 값은 수신 시 덮어쓴다.
    subscribe("http.server.request.start", (event) => {
      const { request } = event as {
        request: import("node:http").IncomingMessage;
      };
      request.headers["x-fest-peer"] = request.socket.remoteAddress;
    });
  }
}
