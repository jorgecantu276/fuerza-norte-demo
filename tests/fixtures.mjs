import assert from 'node:assert/strict';

export function fixtureOrigin() {
  const value = process.env.GYM_TEST_URL;
  assert.ok(value, 'Set GYM_TEST_URL to an isolated local instance. Tests modify sample data.');
  const url = new URL(value);
  assert.ok(['http:', 'https:'].includes(url.protocol)
    && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    && !url.username && !url.password, 'GYM_TEST_URL must be a loopback HTTP(S) origin.');
  return url.origin;
}

export function fixtureAdmin() {
  const email = process.env.GYM_TEST_STAFF_EMAIL;
  const password = process.env.GYM_TEST_STAFF_PASSWORD;
  assert.ok(email && password, 'Set GYM_TEST_STAFF_EMAIL and GYM_TEST_STAFF_PASSWORD to the test administrator.');
  return { email, password };
}

export function request(base, path, { body, cookie, method, headers } = {}) {
  const fields = new Headers(headers);
  if (cookie) fields.set('cookie', cookie);
  if (body !== undefined) fields.set('content-type', 'application/json');
  return fetch(new URL(path, base), {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: fields,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
}

export async function staffLogin(base, credentials = fixtureAdmin()) {
  const response = await request(base, '/api/staff/session', {
    body: credentials,
    headers: { origin: new URL(base).origin, 'sec-fetch-site': 'same-origin' },
  });
  assert.equal(response.status, 200, 'test staff login should succeed');
  const setCookie = response.headers.get('set-cookie');
  assert.ok(setCookie, 'server sets a staff cookie');
  const { staff } = await response.json();
  return { staff, cookie: setCookie.split(';')[0], setCookie };
}
