export function frontendOrigin() {
  return process.env.APP_ORIGIN || "http://localhost:" + (process.env.FRONTEND_PORT || 3000);
}

export function socketOrigin() {
  return process.env.SOCKET_ORIGIN || "http://localhost:" + (process.env.BACKEND_PORT || 3001);
}
