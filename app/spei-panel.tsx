'use client';

import { useEffect, useState } from 'react';
import type { SpeiInstructions } from '@/lib/spei';

const pesos = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const dueDate = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Matamoros' });

export function SpeiPanel({ memberId, memberPortal = true, branchId }: {
  memberId: string;
  memberPortal?: boolean;
  branchId?: string;
}) {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ key: string; instruction?: SpeiInstructions; error?: string }>();
  const key = `${branchId ?? ''}:${memberId}:${memberPortal}`;
  const current = result?.key === key ? result : null;

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/spei/checkout', { signal: controller.signal, cache: 'no-store' })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => setEnabled(data?.enabled === true))
      .catch(() => {});
    return () => controller.abort();
  }, []);

  if (!enabled) return null;

  async function showInstructions() {
    setBusy(true);
    setResult(undefined);
    try {
      const response = await fetch('/api/spei/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(branchId ? { 'x-gym-branch': branchId } : {}) },
        body: JSON.stringify({ memberId, memberPortal }),
      });
      const data = await response.json();
      setResult(response.ok ? { key, instruction: data } : { key, error: data.error });
    } catch {
      setResult({ key, error: 'No pudimos cargar la referencia SPEI. Inténtalo de nuevo.' });
    } finally {
      setBusy(false);
    }
  }

  if (current?.instruction) {
    const { bank, clabe, reference, amount, dueAt } = current.instruction;
    return <div className="member-qr" aria-live="polite">
      <h3>Transferencia SPEI de prueba</h3>
      <p>No envíes dinero a esta cuenta. La vigencia se actualiza cuando Openpay confirma el pago de prueba.</p>
      <div><strong>Importe:</strong> {pesos.format(amount / 100)} MXN</div>
      <div><strong>Banco:</strong> {bank}</div>
      <div><strong>CLABE:</strong> <code>{clabe}</code></div>
      <div><strong>Referencia:</strong> <code>{reference}</code></div>
      <p>Vence el {dueDate.format(new Date(dueAt))}.</p>
    </div>;
  }

  return <div>
    <button type="button" className="button" disabled={busy} onClick={showInstructions}>
      {busy ? 'Preparando referencia…' : 'Ver datos SPEI'}
    </button>
    {current?.error && <p className="payment-note" role="status">{current.error}</p>}
  </div>;
}
