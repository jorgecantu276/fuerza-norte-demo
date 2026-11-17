import { NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { recordProviderPayment } from '../../../../lib/domain';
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

async function invoicePayment(stripe: Stripe, invoice: Stripe.Invoice): Promise<ConfirmedPayment | null> {
  if (invoice.status !== 'paid' || invoice.currency !== 'mxn' || invoice.amount_paid <= 0) return null;
  if (invoice.billing_reason !== 'subscription_create' && invoice.billing_reason !== 'subscription_cycle') return null;

  const subscriptionDetails = invoice.parent?.type === 'subscription_details' ? invoice.parent.subscription_details : null;
  if (!subscriptionDetails) return null;

  const subscriptionId = stripeObjectId(subscriptionDetails.subscription);
  if (!subscriptionId) return null;
  const metadata = subscriptionDetails.metadata ?? (await stripe.subscriptions.retrieve(subscriptionId)).metadata;
  if (metadata.integration !== stripeIntegration || !metadata.memberId) return null;

  const lines = invoice.lines.has_more
    ? await stripe.invoices.listLineItems(invoice.id, { limit: 100 }).autoPagingToArray({ limit: 100 })
    : invoice.lines.data;
  const periods = lines.filter((line) => line.parent?.type === 'subscription_item_details'
    && !line.parent.subscription_item_details?.proration).map((line) => line.period.end);
  if (!periods.length) throw new Error('Missing subscription line period');

  return {
    memberId: metadata.memberId,
    providerReference: `stripe:invoice:${invoice.id}`,
    amount: invoice.amount_paid,
    paidThrough: new Date(Math.max(...periods) * 1000).toISOString(),
  };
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
    return NextResponse.json({ received: true });
  } catch (cause) {
    console.error(`No se pudo aplicar el evento de Stripe ${event.id}.`, cause instanceof Error ? cause.name : 'Error');
    return NextResponse.json({ error: 'El pago aún no se pudo registrar.' }, { status: 500 });
  }
}
