// Task T14's ports (47100 + 10 * 14). The daemon runs on the first, Vite on the second.
export const DAEMON_PORT = 47240;
export const VITE_PORT = 47241;
export const DAEMON_ORIGIN = `http://127.0.0.1:${DAEMON_PORT}`;
export const VITE_ORIGIN = `http://127.0.0.1:${VITE_PORT}`;
