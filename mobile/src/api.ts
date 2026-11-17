export const apiBaseUrl = (process.env.EXPO_PUBLIC_API_URL ?? '').trim().replace(/\/$/, '');

export class ApiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

function configuredOrigin() {
  if (!apiBaseUrl) throw new ApiError('Falta configurar la dirección del gimnasio.', 0);
  const url = new URL(apiBaseUrl);
  const local = url.protocol === 'http:' && (__DEV__ || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  if ((url.protocol !== 'https:' && !local) || url.username || url.password || url.pathname !== '/') {
    throw new ApiError('La dirección del gimnasio no es válida.', 0);
  }
  return url.origin;
}

export async function api<T>(path: string, token: string | null, body?: object, method = body ? 'POST' : 'GET'): Promise<T> {
  if (!path.startsWith('/api/mobile/')) throw new ApiError('La solicitud no es válida.', 0);
  const headers = new Headers({ Accept: 'application/json' });
  if (token) headers.set('Authorization', 'Bearer ' + token);
  if (body) headers.set('Content-Type', 'application/json');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(configuredOrigin() + path, {
      method, headers, body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal, credentials: 'omit',
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new ApiError(result?.error ?? 'No se pudo completar la solicitud.', response.status);
    if (!result) throw new ApiError('No se recibió una respuesta del gimnasio.', 502);
    return result as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError('No pudimos conectar con el gimnasio. Revisa tu conexión e inténtalo de nuevo.', 0);
  } finally {
    clearTimeout(timer);
  }
}
