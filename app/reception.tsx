'use client';

import { Search } from 'lucide-react';
import { useState, type ReactNode } from 'react';

type MemberStatus = 'pending' | 'approved' | 'active' | 'expired';

export type GymMember = {
  id: string;
  name: string;
  email: string;
  status: MemberStatus;
  enrolled: boolean;
  paidThrough: string | null;
  paidThroughDate?: string | null;
  accessUntil: string | null;
  autopay?: boolean;
};

const statusLabels: Record<MemberStatus, string> = {
  pending: 'Por aprobar',
  approved: 'Aprobada',
  active: 'Activa',
  expired: 'Vencida',
};

const dateFormat = new Intl.DateTimeFormat('es-MX', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'America/Matamoros',
});

export function dateText(value: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : dateFormat.format(date);
}

export function paidDateText(member: GymMember) {
  return dateText(member.paidThroughDate ? member.paidThroughDate + 'T12:00:00Z' : member.paidThrough);
}

export function StatusPill({ status }: { status: MemberStatus }) {
  return <span className={'status status-' + status}><i />{statusLabels[status]}</span>;
}

const initials = (name: string) => name.split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase();
const searchable = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('es-MX');

export function MemberDirectory({ members, selectedId, onSelect }: {
  members: GymMember[];
  selectedId?: string;
  onSelect: (id: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<MemberStatus | 'all'>('all');
  const query = searchable(search.trim());
  const visible = members.filter((member) =>
    (status === 'all' || member.status === status) && searchable(member.name + ' ' + member.email).includes(query));

  return <section className="card table-card" aria-label="Directorio de socios">
    <div className="member-filters">
      <label className="search-field">
        <Search size={17} aria-hidden />
        <input value={search} onChange={(event) => {
          setSearch(event.target.value);
          if (selectedId) onSelect('');
        }}
          placeholder="Nombre o correo electrónico" aria-label="Buscar socio" />
      </label>
      <select aria-label="Estado de membresía" value={status}
        onChange={(event) => {
          setStatus(event.target.value as MemberStatus | 'all');
          if (selectedId) onSelect('');
        }}>
        <option value="all">Todas las membresías</option>
        <option value="pending">Por aprobar</option>
        <option value="approved">Aprobadas</option>
        <option value="active">Activas</option>
        <option value="expired">Vencidas</option>
      </select>
    </div>
    <div className="table-scroll"><table>
      <thead><tr><th scope="col">Socio</th><th scope="col">Membresía</th><th scope="col">Vigente hasta</th></tr></thead>
      <tbody>
        {visible.map((member) => <tr key={member.id} className={member.id === selectedId ? 'is-selected' : undefined}>
          <td><button type="button" className="person-button" aria-pressed={member.id === selectedId} onClick={() => onSelect(member.id)}>
            <span className="avatar" aria-hidden>{initials(member.name)}</span>
            <span><strong>{member.name}</strong><small>{member.email}</small></span>
          </button></td>
          <td><StatusPill status={member.status} /></td>
          <td className="table-date">{paidDateText(member)}</td>
        </tr>)}
        {!visible.length && <tr><td colSpan={3} className="empty-state">
          {members.length ? 'No hay socios que coincidan con la búsqueda.' : 'Todavía no hay socios en esta sucursal.'}
        </td></tr>}
      </tbody>
    </table></div>
  </section>;
}

export function MemberInspector({ member, children }: { member?: GymMember; children: ReactNode }) {
  return <aside className="card member-inspector" id="member-inspector"
    aria-label={member ? 'Ficha de ' + member.name : 'Ficha del socio'} tabIndex={-1}>
    {member ? <>
      <div className="member-identity">
        <span className="avatar avatar-large" aria-hidden>{initials(member.name)}</span>
        <div><h2>{member.name}</h2><p>{member.email}</p></div>
      </div>
      <dl className="detail-list">
        <div><dt>Membresía</dt><dd><StatusPill status={member.status} /></dd></div>
        {member.paidThrough && <div><dt>Vigente hasta</dt><dd>{paidDateText(member)}</dd></div>}
        {member.status !== 'pending' && <div><dt>Huella simulada</dt><dd>{member.enrolled ? 'Registrada' : 'Sin registrar'}</dd></div>}
      </dl>
      {children}
    </> : <p className="member-empty">Selecciona un socio para abrir su ficha.</p>}
  </aside>;
}
