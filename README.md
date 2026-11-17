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

- **Configuración → Sucursales y cuentas del personal.** Administración crea sucursales, cambia entre ellas desde el encabezado y asigna una sucursal a cada cuenta de recepción. Recepción solo puede consultar y operar su sucursal, incluso cuando importa socios, registra cobros o usa el simulador. Las cuentas anteriores de recepción conservan su acceso a la sucursal inicial. El reloj de la demo y las reglas de facturación se comparten entre sucursales y los controla administración.
- **Socios → Importar CSV.** Descarga la plantilla con las columnas `nombre,correo,vigente_hasta`. Sube un CSV UTF-8 de hasta 1,000 socios y 256 KB. Se admiten separadores de coma o punto y coma. Usa `AAAA-MM-DD` o deja la fecha vacía cuando no haya periodo pagado. Los correos existentes se omiten y los errores bloquean la confirmación. La vigencia incluye todo el día indicado en Matamoros. La importación conserva la vigencia, sin contabilizar un cobro ni registrar la huella.
- **Portal del socio.** Recepción comparte un enlace individual con siete días de vigencia. El socio abre su propia ficha. Su sesión no autoriza las vistas ni las acciones de recepción.

## Recorrido de venta

1. En **Portal de socios**, registra un socio. En **Recepción**, aprueba la solicitud y simula el registro de huella.
2. Registra un pago en recepción. También puedes mostrar un pago en línea simulado o abrir Stripe Sandbox si está configurado.
3. En **Simulador**, selecciona el socio y simula el acceso. Avanza el reloj hasta el vencimiento y vuelve a probar. Registra una renovación y prueba de nuevo con el mismo socio.
4. Registra un pase y marca la entrada desde recepción. El visitante usa el pase sin registrar una huella.
5. Restablece los datos de demostración entre presentaciones.

## Operación en recepción

- **Socios → Clases.** Recepción programa una clase, fija su cupo y consulta las reservas. Un socio con membresía vigente al inicio de la clase reserva desde su portal. Si se llena, entra a la lista de espera. Una cancelación libera el lugar para el primer socio en espera que siga cumpliendo los requisitos.
- **Cobros → Renovaciones.** Consulta membresías vencidas y las que vencen en los próximos siete días. Recepción puede abrir WhatsApp con un borrador y el enlace del socio. Con WhatsApp Business configurado, puede registrar el consentimiento para enviar avisos automáticos.
- **Incidencias de pago.** Revisa cobros fallidos, disputas, reembolsos notificados y pagos que llegaron sin extender la vigencia. Un administrador puede marcar la incidencia como revisada. La revisión conserva el movimiento original.
- **Corte de caja.** Abre el turno con un fondo, registra los cobros y compara el efectivo esperado con el conteo. Transferencias, terminal y cobros en línea aparecen por separado. El cierre guarda los totales del turno.
- **Entrada por QR.** Un socio aprobado, vigente y con huella simulada registrada puede generar un QR de un solo uso que dura 90 segundos. Recepción lo lee con un escáner que escribe como teclado o pega el código. El acceso por huella permanece en el simulador.

## Hospedaje de la demo

El archivo `render.yaml` configura un servicio Next.js en Render. Para conservar datos entre despliegues, configura `DATABASE_URL` con un proyecto dedicado de PostgreSQL en Supabase. Usa el pool de sesiones de Supabase si el servicio solo tiene acceso IPv4. Configura `APP_BASE_URL` con el origen HTTPS que usarás en la demo. Indica `STAFF_ADMIN_EMAIL` y utiliza la contraseña inicial generada en `STAFF_ADMIN_PASSWORD` para crear la primera cuenta.

Esta instancia admite un gimnasio de demostración con varias sucursales. Antes de compartir una instancia entre negocios, implementa y verifica el aislamiento entre gimnasios. La API del simulador trabaja con identificadores y fechas de vigencia.

### Stripe Sandbox

Configura `STRIPE_SECRET_KEY` con una clave de prueba y `STRIPE_WEBHOOK_SECRET` con el secreto de firma de la cuenta de prueba. En Stripe, registra `/api/stripe/webhook` y suscribe `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `invoice.paid`, `invoice.payment_failed`, `charge.refunded` y `charge.dispute.created`. Selecciona eventos de tipo Snapshot. Para pruebas locales con Stripe, reenvía esos eventos con Stripe CLI. La prueba automatizada usa eventos sintéticos firmados. La domiciliación de prueba usa el ciclo móvil.

### Mercado Pago Checkout Pro de prueba

Configura una cuenta de vendedor de prueba de México con `MERCADOPAGO_TEST_ACCESS_TOKEN`, `MERCADOPAGO_TEST_SELLER_ID` y `MERCADOPAGO_WEBHOOK_SECRET`. Usa `APP_BASE_URL` con el origen HTTPS de la demo y configura las notificaciones de **Payments** en `/api/mercadopago/webhook`. El portal permite pagos únicos en MXN. La confirmación consulta el pago en Mercado Pago y valida que pertenezca a la cuenta de prueba y al intento correspondiente.

### SPEI referenciado con Openpay de prueba

Configura `OPENPAY_SANDBOX_MERCHANT_ID` y `OPENPAY_SANDBOX_PRIVATE_KEY` de una cuenta mexicana de prueba. Registra `/api/spei/webhook` con el origen HTTPS del servicio y autenticación básica con `OPENPAY_WEBHOOK_USER` y `OPENPAY_WEBHOOK_PASSWORD`. Consulta la misma ruta por GET con esas credenciales para recuperar el código de verificación dentro de 15 minutos y complétala en Openpay. En el portal, el socio recibe la CLABE, referencia e importe en MXN. La vigencia se extiende al confirmar el pago en Openpay.

### Avisos automáticos por WhatsApp Business

Completa las variables `WHATSAPP_*` de `.env.example` y fija `APP_BASE_URL` al origen HTTPS. Usa una plantilla aprobada por Meta con dos campos de texto, nombre y fecha, y un botón que apunte a `APP_BASE_URL/?vista=socio&acceso={{1}}`, con el origen real en lugar de `APP_BASE_URL`. Programa una tarea cada 10 a 15 minutos que envíe POST a `/api/jobs/whatsapp` con `Authorization: Bearer <WHATSAPP_JOB_SECRET>` mediante un programador que guarde el secreto.

En **Cobros → Renovaciones**, administración activa la función por sucursal y recepción registra el consentimiento del socio para el número guardado. El aviso se programa desde tres días antes del vencimiento, con un envío por socio y fecha de renovación. El estado «Aceptado por WhatsApp» indica que Meta aceptó la solicitud.

## Verificación

```sh
npm run build
npm run typecheck
npm run test:staff
npm run test:demo
npm run test:pilot
npm run test:classes
npm run test:branches
npm run test:mercadopago
npm run test:spei
npm run test:whatsapp
```

Las pruebas HTTP requieren una instancia local en ejecución sobre una base desechable. Usa `DEMO_DATA_DIR` al iniciar la app para crear una base aislada. Indica `GYM_TEST_URL` con el origen local y `GYM_TEST_STAFF_EMAIL` y `GYM_TEST_STAFF_PASSWORD` con los datos del administrador de prueba.

Ejecuta `npm run test:stripe` contra una instancia de prueba iniciada con `STRIPE_SECRET_KEY=sk_test_local_integration_fixture` y `STRIPE_WEBHOOK_SECRET=whsec_local_integration_fixture`. Estos valores permiten verificar las firmas de eventos sintéticos. Para abrir el checkout de Stripe necesitas credenciales válidas de Sandbox.

Las pruebas de Mercado Pago, SPEI y WhatsApp usan bases desechables y respuestas simuladas. Ejecuta las pruebas HTTP en secuencia sobre una base nueva. Deja las pruebas de clases y sucursales para el final porque crean sucursales adicionales.

### Prueba de carga local

Sobre una base desechable con esas mismas claves de prueba, configura las variables `GYM_TEST_*` indicadas arriba y ejecuta `npm run test:stress`. Usa `GYM_STRESS_LEVELS=10,25,50,100` para repetir todos los niveles. El script deja los registros generados para inspección.

La prueba local con PostgreSQL 18 registró 571 solicitudes de API y webhook, con hasta 100 solicitudes en paralelo, una latencia p95 de 278 ms y cero respuestas inesperadas. Las 37 solicitudes con firma inválida recibieron el 400 esperado. Las pruebas verificaron que los reintentos no extienden una mensualidad dos veces y que una factura antigua no revierte una vigencia más reciente. Los eventos de Stripe fueron sintéticos.

La [revisión opcional de textos](tools/copy-qa/README.md) usa un modelo multilingüe de Hugging Face para marcar frases parecidas. El modelo se descarga en la herramienta de revisión y se ejecuta localmente. Lee el código y deja la decisión de edición al revisor.

## Seguimiento para el piloto

| Pendiente | Depende de | Prueba de cierre |
| --- | --- | --- |
| Demo hospedada y pruebas de Stripe Sandbox | Proyecto Supabase, cuenta Render y credenciales de Stripe de prueba | Recorrer alta, cobro, confirmación y acceso desde dos dispositivos. |
| Gestión de cuentas para el piloto | Recuperación de contraseñas y aislamiento entre gimnasios | Recuperar una cuenta de prueba y verificar que cada negocio solo puede ver y modificar sus propios registros. |
| Cobros en producción y tarjetas de EE. UU. | Cuenta mexicana del gimnasio y autorización para pruebas reales | Confirmar un cobro inicial y una renovación automáticos en MXN con tarjetas emitidas en EE. UU. |
| Clip y Mercado Pago Point | Cuentas y terminales del gimnasio | Verificar cobros y conciliación para cada cuenta. |
| Verificación de SPEI y WhatsApp | Openpay de prueba, plantilla aprobada y tarea programada | Confirmar un pago SPEI de prueba y recibir un recordatorio en un número con consentimiento. |
| Domiciliación con día fijo | Política del primer cobro, prorrateo y reintentos | Cubrir fechas cortas, cambios de plan, pagos manuales y fallas de renovación. |
| Cambios de base de datos | Migraciones versionadas de PostgreSQL | Actualizar una base existente sin perder altas, pagos ni permisos. |
| Conciliación y pases en línea | Cuentas de prueba y reglas de cobro del gimnasio | Resolver pagos recibidos sin extender la vigencia, mostrar el estado persistido de la domiciliación y confirmar pases pagados en línea. |
| Reintentos manuales y volumen histórico | Identificador por pago en recepción, paginación del historial y medición en la nube | Repetir un registro con confirmación perdida y cargar historiales grandes sin extender dos veces ni devolver todo el historial por solicitud. |
| Cobros simultáneos y conciliación | Verificación de Stripe y Mercado Pago con cuentas de prueba reales | Coordinar intentos pendientes entre proveedores y revisar un segundo cobro recibido por el mismo periodo. |
| Acceso físico | Modelo, firmware, instalación y red de la primera sucursal | Verificar expiración sin internet y reactivación sin volver a registrar la huella. |
| Recibos y devoluciones | Política del gimnasio piloto | Confirmar las reglas de devolución y el comprobante que recibe el socio. |
