import { NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { recordProviderPayment } from '../../../../lib/domain';
import { findMemberForStripePayment, recordPaymentIssue } from '../../../../lib/pilot-payments';
import { getStripe, stripeIntegration, stripeObjectId } from '../../../../lib/stripe';

export const runtime = 'nodejs';

type ConfirmedPayment = {
  memberId: string;
  providerReference: string;
  amount: number;
  paidThrough?: string;
  expectedPaidThrough?: string | null;
};

function checkoutPayment(session: Stripe.Checkout.Session): ConfirmedPayment | null {
  const reference = stripeObjectId(session.payment_intent);
  if (session.mode !== 'payment' || session.payment_status !== 'paid' || session.currency !== 'mxn'
    || session.metadata?.integration !== stripeIntegration || !session.metadata.memberId || !reference
    || !session.amount_total || !('expectedPaidThrough' in session.metadata)) return null;

  return {
    memberId: session.metadata.memberId,
    providerReference: `stripe:payment_intent:${reference}`,
    amount: session.amount_total,
    expectedPaidThrough: session.metadata.expectedPaidThrough || null,
  };
}

async function invoiceMemberId(stripe: Stripe, invoice: Stripe.Invoice) {
  if (invoice.billing_reason !== 'subscription_create' && invoice.billing_reason !== 'subscription_cycle') return null;

  const subscriptionDetails = invoice.parent?.type === 'subscription_details' ? invoice.parent.subscription_details : null;
  if (!subscriptionDetails) return null;

  const subscriptionId = stripeObjectId(subscriptionDetails.subscription);
  if (!subscriptionId) return null;
  const metadata = subscriptionDetails.metadata ?? (await stripe.subscriptions.retrieve(subscriptionId)).metadata;
  return metadata.integration === stripeIntegration ? metadata.memberId || null : null;
}

async function invoicePayment(stripe: Stripe, invoice: Stripe.Invoice): Promise<ConfirmedPayment | null> {
  if (invoice.status !== 'paid' || invoice.currency !== 'mxn' || invoice.amount_paid <= 0) return null;
  const memberId = await invoiceMemberId(stripe, invoice);
  if (!memberId) return null;

  const lines = invoice.lines.has_more
    ? await stripe.invoices.listLineItems(invoice.id, { limit: 100 }).autoPagingToArray({ limit: 100 })
    : invoice.lines.data;
  const periods = lines.filter((line) => line.parent?.type === 'subscription_item_details'
    && !line.parent.subscription_item_details?.proration).map((line) => line.period.end);
  if (!periods.length) throw new Error('Missing subscription line period');

  return {
    memberId,
    providerReference: `stripe:invoice:${invoice.id}`,
    amount: invoice.amount_paid,
    paidThrough: new Date(Math.max(...periods) * 1000).toISOString(),
  };
}

async function chargeMemberId(stripe: Stripe, charge: Stripe.Charge) {
  if (charge.metadata?.integration === stripeIntegration) return charge.metadata.memberId;
  const customerId = stripeObjectId(charge.customer);
  if (!customerId) return undefined;
  const customer = typeof charge.customer === 'string' ? await stripe.customers.retrieve(customerId) : charge.customer;
  if (customer && !customer.deleted && customer.metadata?.integration === stripeIntegration) {
    return customer.metadata.memberId;
  }
  return undefined;
}

async function stripePaymentIssue(stripe: Stripe, event: Stripe.Event) {
  const createdAt = Number.isSafeInteger(event.created) ? new Date(event.created * 1000) : new Date();
  if (event.type === 'invoice.payment_failed') {
    const invoice = event.data.object;
    if (invoice.currency !== 'mxn' || !(invoice.amount_due > 0)) return;
    const memberId = await invoiceMemberId(stripe, invoice);
    if (memberId) await recordPaymentIssue({
      id: `stripe:failed:${invoice.id}`, skipIfPaymentReference: `stripe:invoice:${invoice.id}`, memberId,
      kind: 'failed', amount: invoice.amount_due, detail: 'Stripe rechazó el cargo de la mensualidad.', createdAt,
    });
  }
  if (event.type === 'charge.refunded') {
    const charge = event.data.object;
    if (charge.currency !== 'mxn' || !(charge.amount_refunded > 0)) return;
    const intentId = stripeObjectId(charge.payment_intent);
    const recorded = intentId ? await findMemberForStripePayment(intentId) : undefined;
    const memberId = recorded ?? await chargeMemberId(stripe, charge);
    if (memberId) await recordPaymentIssue({
      id: `stripe:refund:${charge.id}`, memberId, kind: 'refund', amount: charge.amount_refunded,
      detail: 'Stripe registró una devolución.', createdAt,
    });
  }
  if (event.type === 'charge.dispute.created') {
    const dispute = event.data.object;
    if (dispute.currency !== 'mxn' || !(dispute.amount > 0)) return;
    const intentId = stripeObjectId(dispute.payment_intent);
    const recorded = intentId ? await findMemberForStripePayment(intentId) : undefined;
    const charge = recorded ? undefined
      : typeof dispute.charge === 'string' ? await stripe.charges.retrieve(dispute.charge) : dispute.charge;
    const memberId = recorded ?? (charge ? await chargeMemberId(stripe, charge) : undefined);
    if (memberId) await recordPaymentIssue({
      id: `stripe:dispute:${dispute.id}`, memberId, kind: 'dispute', amount: dispute.amount,
      detail: 'Stripe registró un contracargo.', createdAt,
    });
  }
}

export async function POST(request: Request) {
  const stripe = getStripe();
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!stripe || !secret) return NextResponse.json({ error: 'Stripe Sandbox no está configurado.' }, { status: 503 });

  const signature = request.headers.get('stripe-signature');
  if (!signature) return NextResponse.json({ error: 'Falta la firma de Stripe.' }, { status: 400 });

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(await request.text(), signature, secret);
  } catch {
    return NextResponse.json({ error: 'La firma de Stripe no es válida.' }, { status: 400 });
  }
  if (event.livemode !== false) return NextResponse.json({ error: 'Solo se admiten eventos de Stripe Sandbox.' }, { status: 400 });

  try {
    let payment = null;
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
      payment = checkoutPayment(event.data.object);
    }
    if (event.type === 'invoice.paid') payment = await invoicePayment(stripe, event.data.object);

    if (payment) await recordProviderPayment(payment);
    else await stripePaymentIssue(stripe, event);
    return NextResponse.json({ received: true });
  } catch (cause) {
    console.error(`No se pudo aplicar el evento de Stripe ${event.id}.`, cause instanceof Error ? cause.name : 'Error');
    return NextResponse.json({ error: 'El pago aún no se pudo registrar.' }, { status: 500 });
  }
}
