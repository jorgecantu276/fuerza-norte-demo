import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Volver a Fuerza Norte' };

export default function PaymentReturn() {
  return <main style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 24 }}>
    <section style={{ width: '100%', maxWidth: 440, display: 'grid', gap: 20 }}>
      <p style={{ fontWeight: 700, color: 'var(--ink)' }}>FUERZA NORTE</p>
      <h1 style={{ fontSize: 36 }}>Vuelve a tu membresía</h1>
      <p>Abre la app para consultar el resultado del pago y tu vigencia actualizada.</p>
      <a className="button button-primary" href="fuerza-norte://payment-return">Abrir Fuerza Norte</a>
      <p>Si la app ya está abierta, puedes cerrar esta ventana y regresar a ella.</p>
    </section>
  </main>;
}
