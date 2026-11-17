# Fuerza Norte · Demo de gestión de gimnasios

Demo comercial en español para mostrar el ciclo de membresía en Matamoros. Incluye una sucursal de muestra y una puerta simulada. Usa datos ficticios y credenciales de prueba.

## Inicio local

Requiere Node.js 24 y npm. Copia `.env.example` a `.env.local` y completa `STAFF_ADMIN_EMAIL` y `STAFF_ADMIN_PASSWORD` con los datos de la primera cuenta. Usa una contraseña única de al menos 12 caracteres.

```sh
npm ci
npm run dev
```

Abre http://127.0.0.1:3000 e inicia sesión. El primer inicio de sesión válido crea la cuenta inicial. Por defecto, la aplicación guarda los datos en PostgreSQL embebido (PGlite). Editar las variables de arranque después de crear la cuenta no cambia su contraseña.

## Personal e importación de socios

- **Configuración → Cuentas del personal.** Un administrador puede crear cuentas de administración y recepción. Puede deshabilitar una cuenta de recepción y revocar sus sesiones. Recepción puede importar socios y operar el simulador. Los cambios de facturación y el reinicio de la demo requieren administración.
- **Socios → Importar CSV.** Descarga la plantilla con las columnas `nombre,correo,vigente_hasta`. Sube un CSV UTF-8 de hasta 1,000 socios y 256 KB. Se admiten separadores de coma o punto y coma. Usa `AAAA-MM-DD` o deja la fecha vacía cuando no haya periodo pagado. Los correos existentes se omiten y los errores bloquean la confirmación. La vigencia incluye todo el día indicado en Matamoros. La importación conserva la vigencia, sin contabilizar un cobro ni registrar la huella.
- **Portal del socio.** Recepción comparte un enlace individual con siete días de vigencia. El socio abre su propia ficha. Su sesión no autoriza las vistas ni las acciones de recepción.

## Recorrido de venta

1. En **Portal de socios**, registra un socio. En **Recepción**, aprueba la solicitud y simula el registro de huella.
2. Registra un pago en recepción. También puedes mostrar un pago en línea simulado o abrir Stripe Sandbox si está configurado.
3. En **Simulador**, selecciona el socio y simula el acceso. Avanza el reloj hasta el vencimiento y vuelve a probar. Registra una renovación y prueba de nuevo con el mismo socio.
4. Registra un pase y marca la entrada desde recepción. El visitante usa el pase sin registrar una huella.
5. Restablece los datos de demostración entre presentaciones.

## Operación en recepción

- **Cobranza.** Consulta membresías vencidas y las que vencen en los próximos siete días. Guarda un número con prefijo `+52` o `+1` y abre WhatsApp con un recordatorio y el enlace del socio. El mensaje lo envía recepción desde WhatsApp.
- **Incidencias de pago.** Revisa cobros fallidos, disputas, reembolsos notificados y pagos que llegaron sin extender la vigencia. Un administrador puede marcar la incidencia como revisada. La revisión conserva el movimiento original.
- **Corte de caja.** Abre el turno con un fondo, registra los cobros y compara el efectivo esperado con el conteo. Transferencias, terminal y cobros en línea aparecen por separado. El cierre guarda los totales del turno.
- **Entrada por QR.** Un socio aprobado, vigente y con huella simulada registrada puede generar un QR de un solo uso que dura 90 segundos. Recepción lo lee con un escáner que escribe como teclado o pega el código. El acceso por huella permanece en el simulador.

## Hospedaje de la demo

El archivo `render.yaml` configura un servicio Next.js en Render. Para conservar datos entre despliegues, configura `DATABASE_URL` con un proyecto dedicado de PostgreSQL en Supabase. Usa el pool de sesiones de Supabase si el servicio solo tiene acceso IPv4. Configura `APP_BASE_URL` con el origen HTTPS que usarás en la demo. Indica `STAFF_ADMIN_EMAIL` y utiliza la contraseña inicial generada en `STAFF_ADMIN_PASSWORD` para crear la primera cuenta.

Esta instancia admite un gimnasio de demostración. Antes de compartir una instancia entre gimnasios, implementa y verifica el aislamiento entre negocios y sucursales. La API del simulador trabaja con identificadores y fechas de vigencia.

### Stripe Sandbox

Configura `STRIPE_SECRET_KEY` con una clave de prueba y `STRIPE_WEBHOOK_SECRET` con el secreto de firma de la cuenta de prueba. En Stripe, registra `/api/stripe/webhook` y suscribe `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `invoice.paid`, `invoice.payment_failed`, `charge.refunded` y `charge.dispute.created`. Selecciona eventos de tipo Snapshot. Para pruebas locales con Stripe, reenvía esos eventos con Stripe CLI. La prueba automatizada usa eventos sintéticos firmados. La domiciliación de prueba usa el ciclo móvil.

### Mercado Pago Checkout Pro de prueba

Configura una cuenta de vendedor de prueba de México con `MERCADOPAGO_TEST_ACCESS_TOKEN`, `MERCADOPAGO_TEST_SELLER_ID` y `MERCADOPAGO_WEBHOOK_SECRET`. Usa `APP_BASE_URL` con el origen HTTPS de la demo y configura las notificaciones de **Payments** en `/api/mercadopago/webhook`. El portal permite pagos únicos en MXN. La confirmación consulta el pago en Mercado Pago y valida que pertenezca a la cuenta de prueba y al intento correspondiente.

## Verificación

```sh
npm run build
npm run typecheck
npm run test:staff
npm run test:demo
npm run test:pilot
npm run test:mercadopago
```

Las pruebas HTTP requieren una instancia local en ejecución sobre una base desechable. Usa `DEMO_DATA_DIR` al iniciar la app para crear una base aislada. Indica `GYM_TEST_URL` con el origen local y `GYM_TEST_STAFF_EMAIL` y `GYM_TEST_STAFF_PASSWORD` con los datos del administrador de prueba.

Ejecuta `npm run test:stripe` contra una instancia de prueba iniciada con `STRIPE_SECRET_KEY=sk_test_local_integration_fixture` y `STRIPE_WEBHOOK_SECRET=whsec_local_integration_fixture`. Estos valores permiten verificar las firmas de eventos sintéticos. Para abrir el checkout de Stripe necesitas credenciales válidas de Sandbox.

`npm run test:mercadopago` usa una base local desechable y respuestas simuladas del proveedor. No requiere la instancia HTTP ni credenciales de Mercado Pago.

### Prueba de carga local

Sobre una base desechable con esas mismas claves de prueba, configura las variables `GYM_TEST_*` indicadas arriba y ejecuta `npm run test:stress`. Usa `GYM_STRESS_LEVELS=10,25,50,100` para repetir todos los niveles. El script deja los registros generados para inspección.

La prueba local con PostgreSQL 18 registró 571 solicitudes de API y webhook, con hasta 100 solicitudes en paralelo. Las 37 solicitudes con firma inválida recibieron el 400 esperado. Hubo cero respuestas inesperadas. La latencia p95 pasó de 370 ms a 190 ms después de quitar una lectura de toda la demo por webhook y permitir lecturas concurrentes del panel. Las pruebas verificaron que los reintentos no extienden una mensualidad dos veces y que una factura antigua no revierte una vigencia más reciente. Los eventos fueron sintéticos y no hubo tráfico hacia Stripe.

La [revisión opcional de textos](tools/copy-qa/README.md) usa un modelo multilingüe de Hugging Face para marcar frases parecidas. El modelo se descarga en la herramienta de revisión y se ejecuta localmente. Lee el código y deja la decisión de edición al revisor.

## Seguimiento para el piloto

| Pendiente | Depende de | Prueba de cierre |
| --- | --- | --- |
| Demo hospedada y pruebas de Stripe Sandbox | Proyecto Supabase, cuenta Render y credenciales de Stripe de prueba | Recorrer alta, cobro, confirmación y acceso desde dos dispositivos. |
| Gestión de cuentas para el piloto | Recuperación de contraseñas y aislamiento entre gimnasios y sucursales | Recuperar una cuenta de prueba y verificar que cada gimnasio solo puede ver y modificar sus propios registros. |
| Cobros en producción y tarjetas de EE. UU. | Cuenta mexicana del gimnasio y autorización para pruebas reales | Confirmar un cobro inicial y una renovación automáticos en MXN con tarjetas emitidas en EE. UU. |
| Clip, Mercado Pago Point y SPEI referenciado | Cuentas y terminales del gimnasio | Verificar cobros y conciliación para cada cuenta. Checkout Pro ya tiene un flujo de prueba independiente. |
| Domiciliación con día fijo | Política del primer cobro, prorrateo y reintentos | Cubrir fechas cortas, cambios de plan, pagos manuales y fallas de renovación. |
| Cambios de base de datos | Migraciones versionadas de PostgreSQL | Actualizar una base existente sin perder altas, pagos ni permisos. |
| Conciliación y pases en línea | Cuentas de prueba y reglas de cobro del gimnasio | Resolver pagos recibidos sin extender la vigencia, mostrar el estado persistido de la domiciliación y confirmar pases pagados en línea. |
| Reintentos manuales y volumen histórico | Identificador por pago en recepción, paginación del historial y medición en la nube | Repetir un registro con confirmación perdida y cargar historiales grandes sin extender dos veces ni devolver todo el historial por solicitud. |
| Cobros simultáneos y conciliación | Verificación de Stripe y Mercado Pago con cuentas de prueba reales | Coordinar intentos pendientes entre proveedores y revisar un segundo cobro recibido por el mismo periodo. |
| Acceso físico | Modelo, firmware, instalación y red de la primera sucursal | Verificar expiración sin internet y reactivación sin volver a registrar la huella. |
| Operaciones adicionales | Prioridad del gimnasio piloto | Validar si requiere reservas y lista de espera, permisos por sucursal, recibos y devoluciones, o avisos automáticos de WhatsApp. |
