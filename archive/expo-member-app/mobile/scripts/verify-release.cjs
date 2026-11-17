const { strict: assert } = require('node:assert');
const iosOnly = process.argv.includes('--ios');

function publicHttps(name) {
  const value = process.env[name];
  assert.ok(value, `Configure ${name} before publishing.`);
  const url = new URL(value);
  assert.equal(url.protocol, 'https:', `${name} must use HTTPS.`);
  assert.ok(!['localhost', '127.0.0.1', '::1'].includes(url.hostname), `${name} must be publicly reachable.`);
  assert.ok(!url.hostname.endsWith('.example'), `${name} still uses an example domain.`);
  assert.ok(!url.username && !url.password, `${name} must not contain credentials.`);
}

for (const name of ['EXPO_PUBLIC_API_URL', 'EXPO_PUBLIC_PRIVACY_URL', 'EXPO_PUBLIC_SUPPORT_URL']) publicHttps(name);
if (process.env.EXPO_PUBLIC_EAS_PROJECT_ID) {
  assert.match(process.env.EXPO_PUBLIC_EAS_PROJECT_ID, /^[0-9a-f-]{36}$/i, 'The Expo project override must be a valid project ID.');
}
for (const name of iosOnly ? ['APP_IOS_BUNDLE_ID'] : ['APP_IOS_BUNDLE_ID', 'APP_ANDROID_PACKAGE']) {
  assert.match(process.env[name] ?? '', /^[a-zA-Z][a-zA-Z0-9]*(\.[a-zA-Z][a-zA-Z0-9]*){2,}$/, `Confirm ${name} before registering the app.`);
}
console.log('Release addresses and identifiers are configured. Complete store review and real-device validation before submission.');
