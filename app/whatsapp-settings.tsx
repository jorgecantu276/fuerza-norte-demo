'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { request } from './staff-panels';

type Contact = { phone: string | null; consented: boolean };
type Reminder = { id: string; memberName: string; state: string; detail: string | null };
type Settings = { enabled: boolean; configured: boolean; recent: Reminder[] };

const settingsPath = '/api/staff/whatsapp';
const statusLabels: Record<string, string> = {
  leased: 'Pendiente', sending: 'Enviando', accepted: 'Aceptado por WhatsApp', retry: 'Reintento programado',
  rejected: 'Rechazado', uncertain: 'Por verificar', cancelled: 'Cancelado',
};
const dateLabel = new Intl.DateTimeFormat('es-MX', { dateStyle: 'long', timeZone: 'America/Matamoros' });

export function MemberWhatsApp({ memberId, name, paidThroughDate }: {
  memberId: string;
  name: string;
  paidThroughDate?: string | null;
}) {
  const [contact, setContact] = useState<Contact>();
  const [phone, setPhone] = useState('');
  const [evidence, setEvidence] = useState('');
  const [prepared, setPrepared] = useState<{ date: string; href: string }>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const contactPath = settingsPath + '?memberId=' + encodeURIComponent(memberId);

  useEffect(() => {
    let active = true;
    void request<Contact>(contactPath).then((value) => {
      if (active) {
        setContact(value);
        setPhone(value.phone ?? '');
      }
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'No se pudo consultar el teléfono.');
    });
    return () => { active = false; };
  }, [contactPath]);

  async function submit(change: () => Promise<void>, success = '') {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await change();
      setNotice(success);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo completar la acción.');
    } finally {
      setBusy(false);
    }
  }

  function savePhone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!contact || phone === (contact.phone ?? '')) return;
    void submit(async () => {
      const next = await request<{ phone: string | null }>('/api/staff/renewals', { memberId, phone }, 'PATCH');
      setContact({ phone: next.phone, consented: next.phone === contact.phone && contact.consented });
      setPhone(next.phone ?? '');
      setEvidence('');
      setPrepared(undefined);
    }, phone.trim() ? 'Número guardado.' : 'Número eliminado.');
  }

  function saveConsent(consented: boolean) {
    if (!contact?.phone) return;
    void submit(async () => {
      const change = consented ? { memberId, consented, phone: contact.phone, evidence } : { memberId, consented };
      const saved = await request<{ consented: boolean }>(settingsPath, change, 'PATCH');
      setContact({ ...contact, consented: saved.consented });
      setEvidence('');
    }, consented ? 'Permiso registrado.' : 'Permiso retirado.');
  }

  function prepareReminder(number: string, due: string) {
    void submit(async () => {
      const { url } = await request<{ url: string }>('/api/member/link', { memberId });
      const link = new URL(url, window.location.origin);
      if (link.origin !== window.location.origin) throw new Error('El enlace de renovación no es válido.');
      const whatsapp = new URL('https://wa.me/' + number.slice(1));
      const date = dateLabel.format(new Date(due + 'T12:00:00Z'));
      whatsapp.searchParams.set('text', [
        'Hola, ' + name + '. Te escribimos de Fuerza Norte.',
        'Tu membresía está pagada hasta el ' + date + '.',
        'Consulta tu membresía y renueva en este enlace.\n' + link,
      ].join('\n\n'));
      setPrepared({ date: due, href: whatsapp.toString() });
    });
  }

  const savedPhone = contact?.phone;
  const dirty = phone !== (savedPhone ?? '');

  return <div className="member-whatsapp stack">
    {!contact && !error && <p role="status">Consultando el número…</p>}
    {contact && <>
      <form className="whatsapp-form stack" onSubmit={savePhone}>
        <label>Número de WhatsApp
          <input type="tel" autoComplete="off" maxLength={40} placeholder="+52 o +1 con lada"
            value={phone} onChange={(event) => { setPhone(event.target.value); setPrepared(undefined); }} disabled={busy} />
        </label>
        <button className="button button-secondary compact" disabled={busy || !dirty}>Guardar número</button>
      </form>
      {savedPhone && !dirty && <>
        {paidThroughDate && (prepared?.date === paidThroughDate
          ? <a className="text-button" href={prepared.href} target="_blank" rel="noopener noreferrer">Abrir WhatsApp</a>
          : <button className="text-button" type="button" disabled={busy}
            onClick={() => prepareReminder(savedPhone, paidThroughDate)}>Preparar recordatorio</button>)}
        <div className="whatsapp-consent stack">
          <p>{contact.consented ? 'Acepta recordatorios automáticos.' : 'Sin permiso para recordatorios automáticos.'}</p>
          {contact.consented
            ? <button className="text-button" type="button" disabled={busy} onClick={() => saveConsent(false)}>Retirar permiso</button>
            : <form className="stack" onSubmit={(event) => { event.preventDefault(); saveConsent(true); }}>
              <label>¿Dónde quedó registrado el permiso?
                <input value={evidence} onChange={(event) => setEvidence(event.target.value)} maxLength={250}
                  placeholder="Ej. Formulario de alta" disabled={busy} />
              </label>
              <button className="button button-secondary compact" disabled={busy || evidence.trim().length < 2}>Registrar permiso</button>
            </form>}
        </div>
      </>}
    </>}
    {error && <p role="alert" className="form-error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
  </div>;
}

export default function WhatsAppSettings({ admin }: { admin: boolean }) {
  const [data, setData] = useState<Settings>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void request<Settings>(settingsPath).then((value) => {
      if (active) setData(value);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'No se pudo cargar WhatsApp.');
    });
    return () => { active = false; };
  }, []);

  async function toggle(enabled: boolean) {
    setBusy(true);
    setError('');
    try {
      const saved = await request<{ enabled: boolean }>(settingsPath, { enabled }, 'PATCH');
      setData((current) => current ? { ...current, enabled: saved.enabled } : current);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudieron guardar los cambios.');
    } finally {
      setBusy(false);
    }
  }

  return <section className="card simple-card" aria-label="Recordatorios por WhatsApp">
    <h2>Recordatorios por WhatsApp</h2>
    {!data && !error && <p role="status">Cargando recordatorios…</p>}
    {data && <div className="stack">
      <p>{data.enabled && data.configured ? 'Activos para esta sucursal.' : 'Inactivos para esta sucursal.'} Se envían dentro de los tres días previos al vencimiento a los socios que dieron permiso.</p>
      {!data.configured && <p className="inline-note">Falta conectar la cuenta y la plantilla de WhatsApp.</p>}
      {admin && <button type="button" className="button button-secondary" disabled={busy || (!data.enabled && !data.configured)}
        onClick={() => void toggle(!data.enabled)}>
        {data.enabled ? 'Desactivar recordatorios' : 'Activar recordatorios'}
      </button>}
      <details>
        <summary>Últimos envíos</summary>
        {data.recent.length ? <ul>
          {data.recent.map(({ id, memberName, state, detail }) => <li key={id}>
            <strong>{memberName}</strong> · {statusLabels[state] ?? 'Por verificar'}{detail && <p>{detail}</p>}
          </li>)}
        </ul> : <p>Aún no hay envíos.</p>}
      </details>
    </div>}
    {error && <p role="alert" className="form-error">{error}</p>}
  </section>;
}
