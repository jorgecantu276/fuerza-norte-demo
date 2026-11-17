import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '@fontsource-variable/geist';
import './globals.css';

export const metadata: Metadata = {
  title: 'Fuerza Norte | Gestión de gimnasio',
  description: 'Gestiona socios, pagos y acceso al gimnasio.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es-MX">
      <body>{children}</body>
    </html>
  );
}
