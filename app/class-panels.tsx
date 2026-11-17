'use client';

import { useEffect, useState, type FormEvent } from 'react';
import type { ClassRoster, ClassSummary } from '@/lib/classes';
import { request } from './staff-panels';

const displayTime = new Intl.DateTimeFormat('es-MX', {
  timeZone: 'America/Matamoros', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
});

type Schedule = { classes: ClassSummary[]; now: string };
const staffEndpoint = '/api/staff/classes';
const memberEndpoint = '/api/member/classes';

function classTime(value: string) {
  return <time dateTime={value}>{displayTime.format(new Date(value))}</time>;
}

function message(error: unknown) {
  return error instanceof Error ? error.message : 'No se pudieron cargar las clases.';
}

export function StaffClasses({ branchId }: { branchId: string }) {
  const [data, setData] = useState<Schedule | null>(null);
  const [selected, setSelected] = useState('');
  const [roster, setRoster] = useState<ClassRoster | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    request<Schedule>(staffEndpoint).then((value) => { if (active) setData(value); })
      .catch((cause) => { if (active) setError(message(cause)); });
    return () => { active = false; };
  }, [branchId]);

  async function schedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    setError('');
    setBusy(true);
    try {
      await request(staffEndpoint, {
        action: 'schedule', name: fields.get('name'), startsAt: fields.get('startsAt'), capacity: Number(fields.get('capacity')),
      });
      setData(await request<Schedule>(staffEndpoint));
      form.reset();
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  async function select(classId: string) {
    if (selected === classId) {
      setSelected('');
      setRoster(null);
      return;
    }
    setError('');
    setSelected(classId);
    setRoster(null);
    setBusy(true);
    try {
      setRoster((await request<{ roster: ClassRoster }>(`${staffEndpoint}?classId=${encodeURIComponent(classId)}`)).roster);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  async function cancel(classId: string) {
    if (!window.confirm('¿Cancelar esta clase y sus reservas?')) return;
    setError('');
    setBusy(true);
    try {
      await request(staffEndpoint, { action: 'cancel', classId });
      setData(await request<Schedule>(staffEndpoint));
      setSelected('');
      setRoster(null);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  return <div className="content-column">
    <details className="card simple-card">
      <summary>Programar clase</summary>
      <form className="stack" onSubmit={(event) => void schedule(event)}>
        <label>Nombre de la clase<input name="name" maxLength={80} required /></label>
        <label>Fecha y hora en Matamoros<input type="datetime-local" name="startsAt" required /></label>
        <label>Cupo<input type="number" name="capacity" min={1} max={100} required /></label>
        <button className="button button-primary" type="submit" disabled={busy}>Guardar clase</button>
      </form>
    </details>
    {error && <p className="form-error" role="alert">{error}</p>}
    <section className="card table-card" aria-labelledby="staff-classes-title">
      <div className="table-heading"><h2 id="staff-classes-title">Próximas clases</h2></div>
      <div className="table-scroll"><table>
        <thead><tr><th scope="col">Clase</th><th scope="col">Horario</th><th scope="col">Reservas</th><th scope="col">En espera</th><th scope="col"><span className="sr-only">Acciones</span></th></tr></thead>
        <tbody>
          {data?.classes.map((row) => <tr key={row.id}>
            <th scope="row">{row.name}</th><td>{classTime(row.startsAt)}</td>
            <td>{row.capacity - row.remaining} / {row.capacity}</td><td>{row.waiting}</td>
            <td><button className="text-button" type="button" disabled={busy} aria-pressed={selected === row.id}
              onClick={() => void select(row.id)}>{selected === row.id ? 'Ocultar lista' : 'Ver lista'}</button></td>
          </tr>)}
          {!data?.classes.length && !error && <tr><td colSpan={5} className="empty-state">{data ? 'Aún no hay clases.' : 'Cargando clases…'}</td></tr>}
        </tbody>
      </table></div>
    </section>
    {selected && roster && <section className="card simple-card" aria-labelledby="class-roster-title">
      <div className="card-heading"><h2 id="class-roster-title">{data?.classes.find((item) => item.id === selected)?.name}</h2>
        <button className="text-button" type="button" disabled={busy} onClick={() => void cancel(selected)}>Cancelar clase</button>
      </div>
      {roster.length ? <ul>{roster.map((member) => <li key={member.id}>{member.name} · {member.status === 'reserved' ? 'Con lugar' : 'En espera'}</li>)}</ul>
        : <p>No hay reservas para esta clase.</p>}
    </section>}
  </div>;
}

export function MemberClasses({ memberId, memberPortal }: { memberId: string; memberPortal: boolean }) {
  const [data, setData] = useState<Schedule | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const url = `${memberEndpoint}?memberId=${encodeURIComponent(memberId)}&memberPortal=${memberPortal}`;

  useEffect(() => {
    let active = true;
    request<Schedule>(url).then((value) => { if (active) setData(value); })
      .catch((cause) => { if (active) setError(message(cause)); });
    return () => { active = false; };
  }, [url]);

  async function update(row: ClassSummary) {
    setError('');
    setBusy(true);
    try {
      await request(memberEndpoint, { memberId, memberPortal, classId: row.id, action: row.booking ? 'cancel' : 'book' });
      setData(await request<Schedule>(url));
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  function availability(row: ClassSummary) {
    if (row.booking === 'reserved') return 'Tienes un lugar';
    if (row.booking === 'waitlisted') return `Lugar ${row.position} en la lista de espera`;
    if (!row.canBook) return 'Necesitas una membresía vigente el día de la clase.';
    if (row.remaining === 0) return 'Cupo lleno';
    return row.remaining === 1 ? '1 lugar disponible' : `${row.remaining} lugares disponibles`;
  }

  return <section className="card table-card" aria-labelledby="member-classes-title">
    <div className="table-heading"><h2 id="member-classes-title">Clases</h2></div>
    {error && <p className="form-error simple-card" role="alert">{error}</p>}
    {data?.classes.length ? <div className="table-scroll"><table>
      <thead><tr><th scope="col">Clase</th><th scope="col">Horario</th><th scope="col">Reserva</th></tr></thead>
      <tbody>{data.classes.map((row) => <tr key={row.id}>
        <th scope="row">{row.name}</th><td>{classTime(row.startsAt)}</td>
        <td><p>{availability(row)}</p>{(row.canBook || row.booking) && <button className="text-button" type="button"
          disabled={busy} onClick={() => void update(row)}>
          {row.booking === 'waitlisted' ? 'Salir de la lista' : row.booking ? 'Cancelar reserva' : row.remaining ? 'Reservar' : 'Unirme a la lista'}
        </button>}</td>
      </tr>)}</tbody>
    </table></div> : !error && <p className="simple-card">{data ? 'Aún no hay clases programadas.' : 'Cargando clases…'}</p>}
  </section>;
}
