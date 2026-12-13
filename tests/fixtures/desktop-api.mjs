let handler;
export function respondWith(next) { handler = next; }
export function requestUrl(options) { return handler(options); }
