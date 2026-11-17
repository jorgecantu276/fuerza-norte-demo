'use client';

import { CreditCard, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { request } from './staff-panels';

const terminalMethods = [
  { value: 'clip', label: 'Clip', path: '/api/clip/terminal' },
  { value: 'mercadopago_point', label: 'Mercado Pago Point', path: '/api/point/terminal' },
] as const;

type TerminalMethod = typeof terminalMethods[number];
type Attempt = {
  id: string;
  status: 'pending' | 'paid' | 'review' | 'failed' | 'cancelled';
  amount: number;
  requiresTerminal?: boolean;
};

function terminalState(terminal: TerminalMethod, memberId: string) {
  const query = '?memberId=' + encodeURIComponent(memberId);
  return request<{ enabled: boolean; attempt: Attempt | null }>(terminal.path + query);
}

export function PaymentMethod({ value, onChange, methods = [], disabled }: {
  value: string;
  onChange: (value: string) => void;
  methods?: readonly TerminalMethod[];
  disabled?: boolean;
}) {
  return (
    <select value={value} onChange={(event) => onChange(event.target.value)} aria-label="Método de pago" disabled={disabled}>
      <option value="cash">Efectivo</option>
      <option value="transfer">Transferencia</option>
      <option value="terminal">Terminal manual</option>
      {methods.map((method) => <option key={method.value} value={method.value}>{method.label}</option>)}
    </select>
  );
}

const formatAmount = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const statusText = {
  pending: 'Esperando el pago en la terminal.',
  paid: 'Pago confirmado. Membresía renovada.',
  review: 'Revisa el cobro antes de cobrar de nuevo.',
  failed: 'La terminal rechazó el pago.',
  cancelled: 'Se canceló o venció el cobro.',
};

export function DeskCheckout({ memberId, amount, busy, onManualPayment, onTerminalPayment }: {
  memberId: string;
  amount: number;
  busy: boolean;
  onManualPayment: (method: string) => void;
  onTerminalPayment: () => void;
}) {
  const [method, setMethod] = useState('cash');
  const [enabled, setEnabled] = useState<TerminalMethod[]>([]);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const mounted = useRef(false);
  const terminal = enabled.find(({ value }) => value === method);
  const pending = attempt?.status === 'pending';
  const completed = attempt?.status === 'paid' || attempt?.status === 'review';

  useEffect(() => {
    mounted.current = true;
    let active = true;
    async function restore() {
      const responses = await Promise.allSettled(terminalMethods.map(async (candidate) => ({
        candidate, ...await terminalState(candidate, memberId),
      })));
      if (!active) return;
      const available = responses.flatMap((response) =>
        response.status === 'fulfilled' && response.value.enabled ? [response.value] : []);
      setEnabled(available.map(({ candidate }) => candidate));
      const existing = available.find(({ attempt }) => attempt?.status === 'pending');
      if (existing) {
        setMethod(existing.candidate.value);
        setAttempt(existing.attempt);
      }
    }
    void restore();
    return () => { active = false; mounted.current = false; };
  }, [memberId]);

  async function submit() {
    if (inFlight.current) return;
    if (!terminal) {
      onManualPayment(method);
      return;
    }
    inFlight.current = true;
    setWorking(true);
    setError('');
    try {
      const result = await request<Attempt>(
        terminal.path, pending ? { memberId, id: attempt.id } : { memberId },
      );
      if (!mounted.current) return;
      setAttempt(result);
      if (result.status === 'paid' || result.status === 'review') onTerminalPayment();
    } catch (error) {
      if (!mounted.current) return;
      if (!pending) {
        const restored = await terminalState(terminal, memberId).catch(() => null);
        if (!mounted.current) return;
        if (restored?.attempt?.status === 'pending') {
          setAttempt(restored.attempt);
          return;
        }
      }
      setError(error instanceof Error ? error.message : 'No se pudo consultar el cobro.');
    } finally {
      inFlight.current = false;
      if (mounted.current) setWorking(false);
    }
  }

  function changeMethod(value: string) {
    setMethod(value);
    setAttempt(null);
    setError('');
  }

  return <div className="desk-checkout">
    <div className="settings-price"><span>Mensualidad</span><strong>{formatAmount.format((pending ? attempt.amount : amount) / 100)} MXN</strong></div>
    <div className="payment-fields">
      <PaymentMethod value={method} onChange={changeMethod} methods={enabled} disabled={working || busy || pending} />
      <button className="button button-primary" disabled={busy || working || completed} onClick={() => void submit()}>
        {terminal ? <CreditCard size={15} /> : <Plus size={15} />}
        {pending ? 'Consultar pago' : terminal ? 'Enviar a la terminal' : 'Registrar pago'}
      </button>
    </div>
    {attempt && <p className="desk-payment-status" role="status">
      {attempt.requiresTerminal && pending ? 'Confirma el resultado en la terminal y consulta el pago.' : statusText[attempt.status]}
    </p>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </div>;
}
