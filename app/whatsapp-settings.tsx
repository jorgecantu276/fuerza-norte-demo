'use client';

import { MessageCircle } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { request } from './staff-panels';

type Contact = { id: string; name: string; phone: string; consented: boolean };
type Reminder = { id: string; memberName: string; state: string; detail: string | null };
type Settings = { enabled: boolean; configured: boolean; contacts: Contact[]; recent: Reminder[] };

const statusLabels: Record<string, string> = {
  leased: 'Pendiente', sending: 'Enviando', accepted: 'Aceptado por WhatsApp', retry: 'Reintento programado',
  rejected: 'Rechazado', uncertain: 'Por verificar', cancelled: 'Cancelado',
};

export default function WhatsAppSettings({ admin }: { admin: boolean }) {
  const [data, setData] = useState<Settings>();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState('');
  const [evidence, setEvidence] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const contact = data?.contacts.find(({ id }) => id === selected);

  useEffect(() => {
    let active = true;
    void request<Settings>('/api/staff/whatsapp?q=' + encodeURIComponent(query)).then((value) => {
      if (active) setData(value);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'No se pudo cargar WhatsApp.');
    });
    return () => { active = false; };
  }, [query, refresh]);

  async function save(input: Record<string, unknown>, message: string) {
    setPending(true);
    setError('');
    setNotice('');
    try {
      await request('/api/staff/whatsapp', input, 'PATCH');
      setNotice(message);
      setEvidence('');
      setRefresh((current) => current + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudieron guardar los cambios.');
    } finally {
      setPending(false);
    }
  }

  function findMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setQuery(search.trim());
    setSelected('');
  }

  return (
    <section className="card simple-card" aria-label="Avisos por WhatsApp">
      <div className="card-heading">
        <h2><MessageCircle size={17} aria-hidden /> Avisos por WhatsApp</h2>
      </div>
      {data && <>
        <p>Envía un recordatorio cuando queden hasta tres días para renovar. Cada socio debe dar su permiso.</p>
        <p>{data.enabled && data.configured ? 'Activo para esta sucursal.' : 'Desactivado para esta sucursal.'}</p>
        {!data.configured && <p className="inline-note">Falta configurar la cuenta y la plantilla de WhatsApp.</p>}
        {admin && <button type="button" className="button button-secondary" disabled={pending || (!data.enabled && !data.configured)}
          onClick={() => void save({ enabled: !data.enabled }, data.enabled ? 'Recordatorios desactivados.' : 'Recordatorios activados.')}>
          {data.enabled ? 'Desactivar recordatorios' : 'Activar recordatorios'}
        </button>}

        <details>
          <summary>Permisos de socios</summary>
          <form className="stack" onSubmit={findMember}>
            <label>Buscar socio con teléfono
              <input value={search} onChange={(event) => setSearch(event.target.value)} maxLength={100} />
            </label>
            <button className="button button-secondary" disabled={pending}>Buscar</button>
          </form>
          {data.contacts.length ? <div className="stack">
            <label>Socio
              <select value={selected} onChange={(event) => { setSelected(event.target.value); setEvidence(''); setNotice(''); }}>
                <option value="">Elige un socio</option>
                {data.contacts.map((item) => <option value={item.id} key={item.id}>{item.name} · {item.phone}</option>)}
              </select>
            </label>
            {contact && (contact.consented
              ? <button type="button" className="button button-secondary" disabled={pending}
                onClick={() => void save({ memberId: contact.id, consented: false }, 'Permiso retirado.')}>Retirar permiso</button>
              : <>
                <label>Registro del permiso
                  <input value={evidence} onChange={(event) => setEvidence(event.target.value)} maxLength={250}
                    placeholder="Ej. Formulario de alta del 16 de noviembre" />
                </label>
                <button type="button" className="button button-secondary" disabled={pending || evidence.trim().length < 2}
                  onClick={() => void save({ memberId: contact.id, consented: true, phone: contact.phone, evidence }, 'Permiso registrado.')}>Registrar permiso</button>
              </>)}
          </div> : <p>Guarda un teléfono en Cobranza para registrar el permiso.</p>}
        </details>
        <details>
          <summary>Últimos envíos</summary>
          {data.recent.length ? <ul>
            {data.recent.map(({ id, memberName, state, detail }) => <li key={id}>
              <strong>{memberName}</strong> · {statusLabels[state] ?? 'Por verificar'}{detail && <p>{detail}</p>}
            </li>)}
          </ul> : <p>Aún no hay envíos.</p>}
        </details>
      </>}
      {error && <p role="alert" className="form-error">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
