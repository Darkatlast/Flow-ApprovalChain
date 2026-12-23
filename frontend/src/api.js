export class ApiError extends Error {
  constructor(status, { code, message }) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const OFFLINE = { code: 'offline', message: 'The server did not answer. Check your connection and try again.' };
let onSignedOut = () => {};
export const whenSignedOut = (handler) => { onSignedOut = handler; };

async function send(method, path, body) {
  const isForm = body instanceof FormData;
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: { 'x-approvalchain': '1', ...(body && !isForm && { 'content-type': 'application/json' }) },
      body: isForm ? body : body && JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, OFFLINE);
  }
  if (response.ok) return response;
  const data = await response.json().catch(() => null);
  const error = new ApiError(response.status, data?.error ?? OFFLINE);
  if (error.code === 'signed_out') onSignedOut();
  throw error;
}

const json = async (...args) => (await send(...args)).json();

export const api = {
  get: (path) => json('GET', path),
  post: (path, body = {}) => json('POST', path, body),
  put: (path, body) => json('PUT', path, body),
  patch: (path, body) => json('PATCH', path, body),
  delete: (path) => json('DELETE', path),
  blob: async (path) => (await send('GET', path)).blob(),
};
