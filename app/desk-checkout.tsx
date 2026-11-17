'use client';

import { CreditCard, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { request, RequestError } from './staff-panels';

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
  return request<{ enabled: boolean; attempt: Attempt | null }>(terminal.path + query, undefined, 'GET', AbortSignal.timeout(5000));
}

async function terminalOptions(memberId: string) {
  const responses = await Promise.allSettled(terminalMethods.map(async (candidate) => ({
    candidate, ...await terminalState(candidate, memberId),
  })));
  return responses.flatMap((response) =>
    response.status === 'fulfilled' && response.value.enabled ? [response.value] : []);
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
  paid: 'Pago confirmado. Ya puedes validar la entrada.',
  review: 'Revisa el cobro antes de cobrar de nuevo.',
  failed: 'La terminal rechazó el pago.',
  cancelled: 'Se canceló o venció el cobro.',
};

type ManualMethod = 'cash' | 'transfer' | 'terminal';
type ManualOperation = { operationId: string; method: ManualMethod };

function isManualMethod(method: unknown): method is ManualMethod {
  return method === 'cash' || method === 'transfer' || method === 'terminal';
}

function restoreManualOperation(key: string): ManualOperation | null {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(key) ?? 'null');
    return value && typeof value.operationId === 'string' && isManualMethod(value.method) ? value : null;
  } catch {
    return null;
  }
}

function clearManualOperation(key: string, operationId: string) {
  if (restoreManualOperation(key)?.operationId === operationId) window.sessionStorage.removeItem(key);
}

export function DeskCheckout({ branchId, memberId, amount, busy, onPaymentResult, onSessionExpired }: {
  branchId: string;
  memberId: string;
  amount: number;
  busy: boolean;
  onPaymentResult: (status: 'paid' | 'review') => void;
  onSessionExpired: () => void;
}) {
  const [method, setMethod] = useState('cash');
  const [enabled, setEnabled] = useState<TerminalMethod[]>([]);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [manualOperation, setManualOperation] = useState<ManualOperation | null>(null);
  const [manualPaid, setManualPaid] = useState(false);
  const [restoring, setRestoring] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const mounted = useRef(false);
  const terminal = enabled.find(({ value }) => value === method);
  const pending = !manualOperation && attempt?.status === 'pending';
  const paid = manualPaid || attempt?.status === 'paid';
  const review = attempt?.status === 'review';
  const storageKey = `fuerza-norte:renewal:${branchId}:${memberId}`;

  useEffect(() => {
    mounted.current = true;
    let active = true;
    const manual = restoreManualOperation(storageKey);
    if (manual) {
      setManualOperation(manual);
      setMethod(manual.method);
    }
    async function restore() {
      const available = await terminalOptions(memberId);
      if (!active) return;
      setEnabled(available.map(({ candidate }) => candidate));
      const existing = available.find(({ attempt }) => attempt?.status === 'pending');
      if (existing && !manual) {
        setMethod(existing.candidate.value);
        setAttempt(existing.attempt);
      }
      setRestoring(false);
    }
    void restore();
    return () => { active = false; mounted.current = false; };
  }, [memberId, storageKey]);

  async function submitManual(operation: ManualOperation) {
    window.sessionStorage.setItem(storageKey, JSON.stringify(operation));
    setManualOperation(operation);
    setMethod(operation.method);
    setAttempt(null);
    try {
      const receipt = await request<{ paymentId: string }>('/api/staff/renewals', { memberId, ...operation }, 'POST', AbortSignal.timeout(12_000));
      if (!receipt?.paymentId) throw new Error('Falta la confirmación del pago.');
    } catch (error) {
      if (error instanceof RequestError && error.status === 401) onSessionExpired();
      const rejected = error instanceof RequestError && [400, 404, 409].includes(error.status);
      if (rejected) clearManualOperation(storageKey, operation.operationId);
      if (!mounted.current) return;
      if (rejected) {
        setManualOperation(null);
        setError(error.message);
        if (error.status === 409) {
          const available = await terminalOptions(memberId);
          if (!mounted.current) return;
          setEnabled(available.map(({ candidate }) => candidate));
          const existing = available.find(({ attempt }) => attempt?.status === 'pending');
          if (existing) {
            setMethod(existing.candidate.value);
            setAttempt(existing.attempt);
            setError('');
          }
        }
      } else {
        setError('No se pudo confirmar el pago. Usa «Consultar pago» antes de volver a cobrar.');
      }
      return;
    }
    clearManualOperation(storageKey, operation.operationId);
    if (mounted.current) {
      setManualOperation(null);
      setManualPaid(true);
    }
    onPaymentResult('paid');
  }

  function showAttempt(result: Attempt) {
    if (mounted.current) setAttempt(result);
    if (result.status === 'paid' || result.status === 'review') onPaymentResult(result.status);
  }

  async function submit() {
    if (inFlight.current || restoring || busy || paid || review) return;
    inFlight.current = true;
    setWorking(true);
    setError('');
    try {
      const saved = manualOperation ?? restoreManualOperation(storageKey);
      const operation = saved ?? (isManualMethod(method) ? { operationId: crypto.randomUUID(), method } : null);
      if (operation) {
        await submitManual(operation);
        return;
      }
      if (!terminal) return;
      const result = await request<Attempt>(
        terminal.path, pending ? { memberId, id: attempt.id } : { memberId },
      );
      showAttempt(result);
    } catch (cause) {
      if (!mounted.current) return;
      if (terminal && !pending) {
        const restored = await terminalState(terminal, memberId).catch(() => null);
        if (!mounted.current) return;
        if (restored?.attempt?.status === 'pending') {
          showAttempt(restored.attempt);
          return;
        }
      }
      setError(cause instanceof Error ? cause.message : 'No se pudo consultar el cobro.');
    } finally {
      inFlight.current = false;
      if (mounted.current) setWorking(false);
    }
  }

  function changeMethod(value: string) {
    setMethod(value);
    setAttempt(null);
    setManualPaid(false);
    setError('');
  }

  return <div className="desk-checkout">
    <div className="settings-price"><span>Mensualidad</span><strong>{formatAmount.format((pending ? attempt.amount : amount) / 100)} MXN</strong></div>
    {!paid && !review && <div className="payment-fields">
      <PaymentMethod value={method} onChange={changeMethod} methods={enabled} disabled={restoring || working || busy || pending || Boolean(manualOperation)} />
      <button className="button button-primary" type="button" disabled={restoring || busy || working} onClick={() => void submit()}>
        {terminal ? <CreditCard size={15} /> : <Plus size={15} />}
        {working ? 'Procesando…' : pending || manualOperation ? 'Consultar pago' : terminal ? 'Enviar a la terminal' : 'Registrar pago'}
      </button>
    </div>}
    {paid ? <>
      <p className="desk-payment-status" role="status">{statusText.paid}</p>
      <button className="text-button" type="button" disabled={busy} onClick={() => changeMethod('cash')}>Cobrar otra mensualidad</button>
    </> : attempt && <p className="desk-payment-status" role="status">
      {attempt.requiresTerminal && pending ? 'Confirma el resultado en la terminal y consulta el pago.' : statusText[attempt.status]}
    </p>}
    {manualOperation && !working && !error && <p className="desk-payment-status">Consulta el cobro anterior antes de registrar otro.</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </div>;
}
