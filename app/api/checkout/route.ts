import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { requireBranchStaff } from '../../../lib/branch-access';
import { DemoError, getMemberPortalState } from '../../../lib/domain';
import { getMemberAccess } from '../../../lib/member-access';
import { memberRequestBody } from '../../../lib/member-api';
import { getStaff, StaffAuthError } from '../../../lib/staff-auth';
import { getStripe, stripeIntegration, stripeMetadata } from '../../../lib/stripe';

export const runtime = 'nodejs';

const billableSubscriptions = new Set<string>(['active', 'trialing', 'past_due', 'unpaid', 'incomplete', 'paused']);

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

async function findCustomer(stripe: Stripe, memberId: string, email: string) {
  for await (const customer of stripe.customers.list({ email, limit: 100 })) {
    if (customer.metadata.integration === stripeIntegration && customer.metadata.memberId === memberId) {
      return customer;
    }
  }
  return null;
}

export async function POST(request: Request) {
  try {
    const { memberId, mode, memberPortal } = await memberRequestBody(request);
    if (typeof memberId !== 'string' || !memberId || (mode !== 'once' && mode !== 'subscription' && mode !== 'cancel')) {
      return error('Selecciona el socio y el tipo de pago.', 400);
    }
    const staff = memberPortal === true ? null : await getStaff(request);
    if (!staff) {
      const allowedMember = await getMemberAccess(request);
      if (!allowedMember) return error('Abre el enlace que te envió recepción.', 401);
      if (allowedMember !== memberId) return error('El enlace corresponde a otro socio.', 403);
    }

    const stripe = getStripe();
    if (!stripe) return error('Configura Stripe Sandbox para usar el pago en línea.', 503);
    const branchId = staff ? (await requireBranchStaff(request, staff)).branchId : undefined;
    const state = await getMemberPortalState(memberId, branchId);
    const member = state.members.find((candidate) => candidate.id === memberId);
    if (!member) return error('No encontramos al socio. Vuelve a abrir su ficha.', 404);
    if (mode !== 'cancel' && (member.status === 'pending' || !member.enrolled)) {
      return error('Pide a recepción que apruebe tu registro y registre tu huella antes de pagar.', 409);
    }
    if (mode === 'subscription' && state.settings.billing === 'fixed') {
      return error('En esta demo, las membresías con un día fijo de cobro se pagan mes a mes.', 409);
    }

    if (mode === 'subscription' && member.paidThrough && Date.parse(member.paidThrough) > Date.parse(state.now)) {
      return error('Activa el cobro automático cuando termine tu mensualidad pagada.', 409);
    }
    if (mode === 'subscription' && Date.parse(state.now) - Date.now() > 86_400_000) {
      return error('Restablece la fecha de la demo para iniciar una suscripción de Stripe Sandbox.', 409);
    }

    let customer = await findCustomer(stripe, member.id, member.email);
    if (!customer) {
      if (mode === 'cancel') return NextResponse.json({ ok: true });
      customer = await stripe.customers.create({
        name: member.name,
        email: member.email,
        preferred_locales: ['es-MX'],
        metadata: stripeMetadata(member.id),
      }, { idempotencyKey: `gym-demo-customer:${member.id}` });
    }

    const subscriptions = await stripe.subscriptions.list({ customer: customer.id, status: 'all', limit: 20 });
    const currentSubscription = subscriptions.data.find((subscription) =>
      subscription.metadata.integration === stripeIntegration && billableSubscriptions.has(subscription.status));
    const previous = await stripe.checkout.sessions.list({ customer: customer.id, limit: 1 });
    const latest = previous.data[0];

    if (mode === 'cancel') {
      if (latest?.mode === 'subscription' && latest.status === 'open') {
        await stripe.checkout.sessions.expire(latest.id);
      }
      if (currentSubscription && !currentSubscription.cancel_at_period_end) {
        if (currentSubscription.status === 'incomplete') {
          await stripe.subscriptions.cancel(currentSubscription.id);
        } else {
          await stripe.subscriptions.update(currentSubscription.id, { cancel_at_period_end: true });
        }
      }
      return NextResponse.json({ ok: true });
    }
    if (currentSubscription) {
      return error('Ya tienes el cobro automático programado. Revisa tu suscripción antes de pagar otra mensualidad.', 409);
    }

    const expectedPaidThrough = member.paidThrough ?? '';
    const sessionMode = mode === 'once' ? 'payment' : 'subscription';
    const metadata = stripeMetadata(member.id, { expectedPaidThrough });
    if (latest?.status === 'open') {
      if (latest.metadata?.expectedPaidThrough !== expectedPaidThrough || latest.amount_total !== state.settings.price) {
        await stripe.checkout.sessions.expire(latest.id);
      } else if (latest.mode === sessionMode && latest.url) {
        return NextResponse.json({ url: latest.url });
      } else {
        return error('Hay un enlace de pago pendiente. Úsalo o espera a que venza para elegir otro tipo de pago.', 409);
      }
    }
    if (latest?.status === 'complete' && latest.payment_status === 'paid' && latest.mode === 'payment'
      && latest.metadata?.expectedPaidThrough === expectedPaidThrough) {
      return error('Stripe confirmó el pago. La vigencia se actualizará en unos momentos.', 409);
    }

    const origin = new URL(process.env.APP_BASE_URL || process.env.RENDER_EXTERNAL_URL || request.url).origin;
    const returnQuery = staff ? 'vista=socio&miembro=' + encodeURIComponent(member.id) : 'vista=socio&modo=publico';
    const key = createHash('sha256').update(`${customer.id}:${latest?.id ?? 'first'}:${expectedPaidThrough}`).digest('hex');
    const session = await stripe.checkout.sessions.create({
      customer: customer.id,
      client_reference_id: member.id,
      mode: sessionMode,
      locale: 'es',
      allowed_payment_method_types: ['card'],
      adaptive_pricing: { enabled: false },
      success_url: `${origin}/?${returnQuery}&pago=confirmando`,
      cancel_url: `${origin}/?${returnQuery}&pago=cancelado`,
      metadata,
      line_items: [{
        quantity: 1,
        price_data: {
          currency: 'mxn',
          unit_amount: state.settings.price,
          product_data: { name: 'Membresía mensual' },
          ...(sessionMode === 'subscription' ? { recurring: { interval: 'month' as const } } : {}),
        },
      }],
      ...(sessionMode === 'subscription' ? { subscription_data: { metadata: stripeMetadata(member.id) } } : {}),
    }, { idempotencyKey: `gym-demo-checkout:${key}` });

    return session.url
      ? NextResponse.json({ url: session.url })
      : error('Stripe no devolvió un enlace de pago. Inténtalo nuevamente.', 502);
  } catch (cause) {
    if (cause instanceof DemoError || cause instanceof StaffAuthError) return error(cause.message, cause.status);
    if (cause instanceof Error && ('type' in cause) && cause.type === 'StripeIdempotencyError') {
      return error('Hay otro pago en proceso para esta membresía. Actualiza la página y vuelve a intentarlo.', 409);
    }
    console.error('No se pudo iniciar la acción de Stripe Sandbox.', cause instanceof Error ? cause.name : 'Error');
    return error('Stripe Sandbox no pudo completar la solicitud. Inténtalo nuevamente.', 502);
  }
}
