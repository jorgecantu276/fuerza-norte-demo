import assert from "node:assert/strict";
import test from "node:test";

import { fixtureOrigin, staffLogin } from "./fixtures.mjs";

const base = fixtureOrigin();
let cookie;
const endpoint = new URL("/api/demo", base);

async function action(action, fields = {}) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ action, ...fields }),
  });
  const data = await response.json();
  assert.ok(response.ok, JSON.stringify(data));
  return data;
}

async function state() {
  const response = await fetch(endpoint, { cache: "no-store", headers: { cookie } });
  assert.ok(response.ok);
  return response.json();
}

function findMember(state, memberId) {
  const member = state.members.find(({ id }) => id === memberId);
  assert.ok(member, "test member is present");
  return member;
}

test("demo membership lifecycle and reception check-in", async () => {
  ({ cookie } = await staffLogin(base));
  const health = await fetch(new URL("/api/health", base));
  assert.deepEqual(await health.json(), { ok: true });

  const email = `qa-${crypto.randomUUID()}@example.test`;
  const signup = await action("signup", { name: "Socia de prueba", email });
  const member = signup.state.members.find((entry) => entry.email === email);
  assert.equal(member?.status, "pending");
  const memberId = member.id;
  assert.equal((await action("scan", { memberId })).result.allowed, false);

  assert.equal(findMember((await action("approve", { memberId })).state, memberId).status, "approved");
  await action("enroll", { memberId });
  assert.equal((await action("scan", { memberId })).result.allowed, false, "enrollment alone does not unlock");
  const firstPayment = await action("pay", { memberId, method: "cash" });
  const firstPeriod = findMember(firstPayment.state, memberId);
  assert.equal(firstPeriod.status, "active");
  assert.equal(firstPeriod.enrolled, true);
  assert.equal((await action("scan", { memberId })).result.allowed, true);

  for (let day = 0; day < 2; day++) await action("advance", { days: 21 });
  const expired = await action("scan", { memberId });
  assert.equal(expired.result.allowed, false);
  assert.equal(findMember(expired.state, memberId).status, "expired");

  await action("connection", { online: false });
  const renewal = await action("pay", { memberId, method: "transfer" });
  const renewed = findMember(renewal.state, memberId);
  assert.ok(renewed.paidThrough > firstPeriod.paidThrough);
  assert.equal(renewed.enrolled, true);
  assert.equal(renewed.accessUntil, firstPeriod.accessUntil);
  assert.equal((await action("scan", { memberId })).result.allowed, false, "offline door uses its last synced deadline");
  await action("connection", { online: true });
  assert.equal((await action("scan", { memberId })).result.allowed, true);

  const visitorName = `Visita de prueba ${Date.now()}`;
  const pass = (await action("pass", { name: visitorName, method: "terminal" })).state.passes
    .find((entry) => entry.name === visitorName);
  assert.equal(pass?.checkedIn, false);
  const checkIn = await action("checkIn", { passId: pass.id });
  assert.equal(checkIn.state.passes.find(({ id }) => id === pass.id)?.checkedIn, true);
  const repeatCheckIn = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ action: "checkIn", passId: pass.id }),
  });
  assert.equal(repeatCheckIn.status, 409);

  await action("settings", { billing: "fixed", fixedDay: 15 });
  const fixed = await state();
  assert.equal(fixed.settings.fixedDay, 15);
  assert.equal(fixed.settings.billing, "fixed");
  const fixedPayment = await action("pay", { memberId, method: "terminal" });
  const fixedExpiry = findMember(fixedPayment.state, memberId).paidThrough;
  const localDay = new Intl.DateTimeFormat("en", { day: "numeric", timeZone: "America/Matamoros" });
  assert.equal(localDay.format(new Date(fixedExpiry)), "15");

  const reset = await action("reset");
  assert.ok(!reset.state.members.some(({ id }) => id === memberId));
  assert.ok(!reset.state.passes.some(({ id }) => id === pass.id));
});
