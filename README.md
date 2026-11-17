# Fuerza Norte · Demo de gestión de gimnasios

Demo comercial en español para mostrar el ciclo de membresía en Matamoros. Incluye una sucursal de muestra y una puerta simulada. Usa datos ficticios y credenciales de prueba.

La app móvil de Expo está pausada desde el 17 de noviembre de 2026. El sistema activo es la web de recepción, administración y portal del socio. El código móvil, su configuración de Expo, las APIs nativas y sus pruebas se conservan en [`archive/expo-member-app/`](archive/expo-member-app/README.md), fuera de las rutas y compilaciones activas. QR, reservas y pagos del portal web siguen disponibles.

## Inicio local

Requiere Node.js 24 y npm. Copia `.env.example` a `.env.local` y completa `STAFF_ADMIN_EMAIL` y `STAFF_ADMIN_PASSWORD` con los datos de la primera cuenta. Usa una contraseña única de al menos 12 caracteres.

```sh
npm ci
npm run dev
```

Abre http://127.0.0.1:3000 e inicia sesión. El primer inicio de sesión válido crea la cuenta inicial. Por defecto, la aplicación guarda los datos en PostgreSQL embebido (PGlite). Editar las variables de arranque después de crear la cuenta no cambia su contraseña.

## Personal e importación de socios

- **Configuración → Sucursales y cuentas del personal.** Administración crea sucursales, cambia entre ellas desde el encabezado y asigna una sucursal a cada cuenta de recepción. Recepción solo puede consultar y operar su sucursal, incluso cuando importa socios, registra cobros o usa el simulador. Las cuentas anteriores de recepción conservan su acceso a la sucursal inicial. El reloj de la demo y las reglas de facturación se comparten entre sucursales y los controla administración.
- **Recepción → Socios → Importar CSV.** Descarga la plantilla con las columnas `nombre,correo,vigente_hasta`. Sube un CSV UTF-8 de hasta 1,000 socios y 256 KB. Se admiten separadores de coma o punto y coma. Usa `AAAA-MM-DD` o deja la fecha vacía cuando no haya periodo pagado. Los correos existentes se omiten y los errores bloquean la confirmación. La vigencia incluye todo el día indicado en Matamoros. La importación conserva la vigencia, sin contabilizar un cobro ni registrar la huella.
- **Portal del socio.** Recepción comparte un enlace individual con siete días de vigencia. El socio abre su propia ficha. Su sesión no autoriza las vistas ni las acciones de recepción.

## Recorrido de venta

1. En **Recepción**, agrega un socio y selecciona su ficha. Aprueba la solicitud y registra su huella simulada.
2. Registra la mensualidad en la ficha y prueba su entrada. Desde **Ver portal** puedes mostrar el pago en línea, el QR y las reservas del socio.
3. En **Configuración → Simulador de acceso**, avanza el reloj al vencimiento del socio seleccionado. Vuelve a Recepción, abre su ficha y valida la entrada. Tras el rechazo, registra la renovación en esa ficha. Cuando se confirme el pago, vuelve a validar la entrada.
4. En **Recepción → Pases de día**, cobra un pase y marca la entrada. El visitante usa el pase sin registrar una huella.
5. En **Caja**, revisa el turno, los pagos y las incidencias. Desde **Simulador de acceso** puedes restablecer la demo entre presentaciones.

## Operación en recepción

- **Clases.** Recepción programa una clase, fija su cupo y consulta las reservas. Un socio con membresía vigente al inicio de la clase reserva desde su portal. Si se llena, entra a la lista de espera. Una cancelación libera el lugar para el primer socio en espera que siga cumpliendo los requisitos.
- **Recepción → Renovaciones.** Consulta membresías vencidas y las que vencen en los próximos siete días. Selecciona al socio para abrir la misma ficha del directorio, registrar el pago o preparar un mensaje en WhatsApp. El número y el consentimiento se gestionan desde la ficha.
- **Confirmación de una renovación manual.** Si pierdes la respuesta al registrar efectivo, transferencia o terminal manual, vuelve a la ficha en la misma pestaña y pulsa **Consultar pago**. La app recupera la operación original sin volver a extender la vigencia ni sumar otro pago a Caja. `npm run test:pilot` verifica el reintento y el acceso después de la renovación.
- **Incidencias de pago.** Revisa cobros fallidos, disputas, reembolsos notificados y pagos que llegaron sin extender la vigencia. Un administrador puede marcar la incidencia como revisada. La revisión conserva el movimiento original.
- **Corte de caja.** Abre el turno con un fondo, registra los cobros y compara el efectivo esperado con el conteo. Transferencias, terminal y cobros en línea aparecen por separado. El cierre guarda los totales del turno.
- **Cobro de membresía en terminal.** En la ficha del socio, elige Clip o Mercado Pago Point y selecciona **Enviar a la terminal**. El monto se toma de la mensualidad. Completa el cobro en el lector y selecciona **Consultar pago** para ver el resultado. Si cierras la ficha, al volver puedes consultar el cobro pendiente. La confirmación del proveedor registra el pago y actualiza la vigencia, incluso si la ficha está cerrada. Para registrar un cobro que ya se hizo por separado, usa **Terminal manual**.
- **Entrada por QR.** Un socio aprobado, vigente y con huella simulada registrada puede generar un QR de un solo uso que dura 90 segundos. Recepción lo lee con un escáner que escribe como teclado o pega el código. Si el QR identifica al socio y su membresía venció después de generarlo, **Renovar** abre su ficha. Para volver a validar por QR, el socio genera un código nuevo. El acceso por huella permanece en el simulador.

## Hospedaje de la demo

El hospedaje de producción está en evaluación, con preferencia por AWS. La configuración anterior `render.yaml` se conserva como referencia. Para conservar datos entre despliegues, configura `DATABASE_URL` con PostgreSQL persistente. Configura `APP_BASE_URL` con el origen HTTPS del sistema y las credenciales iniciales `STAFF_ADMIN_EMAIL` y `STAFF_ADMIN_PASSWORD`. La app móvil y TestFlight quedan fuera del despliegue actual.

Esta instancia admite un gimnasio de demostración con varias sucursales. Antes de compartir una instancia entre negocios, implementa y verifica el aislamiento entre gimnasios. La API del simulador trabaja con identificadores y fechas de vigencia.

### Stripe Sandbox

Configura `STRIPE_SECRET_KEY` con una clave de prueba y `STRIPE_WEBHOOK_SECRET` con el secreto de firma de la cuenta de prueba. En Stripe, registra `/api/stripe/webhook` y suscribe `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `invoice.paid`, `invoice.payment_failed`, `charge.refunded` y `charge.dispute.created`. Selecciona eventos de tipo Snapshot. Para pruebas locales con Stripe, reenvía esos eventos con Stripe CLI. La prueba automatizada usa eventos sintéticos firmados. La domiciliación de prueba usa el ciclo móvil.

### Mercado Pago Checkout Pro de prueba

Configura una cuenta de vendedor de prueba de México con `MERCADOPAGO_TEST_ACCESS_TOKEN`, `MERCADOPAGO_TEST_SELLER_ID` y `MERCADOPAGO_WEBHOOK_SECRET`. Usa `APP_BASE_URL` con el origen HTTPS de la demo y configura las notificaciones de **Payments** en `/api/mercadopago/webhook`. El portal permite pagos únicos en MXN. La confirmación consulta el pago en Mercado Pago y valida que pertenezca a la cuenta de prueba y al intento correspondiente.

### Clip PinPad

Clip debe instalar y activar la app PinPad en una terminal compatible, como Total 3, Ultra, Clip PinPad o Clip Stand 2. Para habilitar cobros, configura `CLIP_PINPAD_LIVE_ENABLED=true`, `CLIP_PINPAD_BASIC_TOKEN` con el token Basic del comercio, `CLIP_PINPAD_TERMINALS` con un mapa JSON que asigne un número de serie distinto a cada sucursal, y `CLIP_PINPAD_WEBHOOK_SECRET` con un secreto propio. Puedes consultar el ID de la sucursal en `GET /api/staff/branches` con una sesión de administración.

Configura `APP_BASE_URL` con el origen HTTPS. Cada solicitud proporciona a Clip la URL de notificación para ese cobro. La aplicación verifica el resultado consultando el pago directamente en Clip. PinPad opera en producción, por lo que las pruebas automatizadas usan respuestas simuladas. Consulta la [guía de Clip PinPad](https://developer.clip.mx/reference/introducci%C3%B3n-a-la-api-de-pinpad).

### Mercado Pago Point

Para una prueba con Mercado Pago, configura `MERCADOPAGO_POINT_TEST_ACCESS_TOKEN` y `MERCADOPAGO_POINT_TEST_SELLER_ID` con el vendedor de prueba. Usa `MERCADOPAGO_POINT_TERMINAL_ID` con la terminal virtual de la cuenta, por ejemplo `NEWLAND_N950__SBX0000001`, y define `MERCADOPAGO_POINT_BRANCH_ID` si la terminal pertenece a otra sucursal. Para una terminal física, vincúlala a la caja del comercio mexicano, activa el modo PDV, confirma el ID y selecciona las variables de producción con `MERCADOPAGO_POINT_LIVE_ENABLED=true`.

En **Tus integraciones**, registra el evento **Order (Mercado Pago)** con la URL HTTPS `/api/point/webhook` y guarda su clave como `MERCADOPAGO_POINT_WEBHOOK_SECRET`. La aplicación verifica la firma y consulta la orden antes de renovar la membresía. Consulta la [prueba oficial de Point](https://www.mercadopago.com.mx/developers/es/docs/mp-point/integration-test) y la [configuración de la terminal](https://www.mercadopago.com.mx/developers/es/docs/mp-point/configure-terminal).

Un cobro con resultado pendiente se verifica antes de enviar otro al mismo socio o a la misma terminal. Si la terminal pierde conexión, reconéctala y consulta el resultado en la ficha del socio. Si el estado persiste, compara el comprobante con el panel del proveedor y consulta a su soporte. Confirma los cobros pendientes antes de cambiar las credenciales o el lector configurado. El corte suma el pago al turno abierto al momento de la confirmación. Si no hay turno abierto, queda en el historial de pagos.

### SPEI referenciado con Openpay de prueba

Configura `OPENPAY_SANDBOX_MERCHANT_ID` y `OPENPAY_SANDBOX_PRIVATE_KEY` de una cuenta mexicana de prueba. Registra `/api/spei/webhook` con el origen HTTPS del servicio y autenticación básica con `OPENPAY_WEBHOOK_USER` y `OPENPAY_WEBHOOK_PASSWORD`. Consulta la misma ruta por GET con esas credenciales para recuperar el código de verificación dentro de 15 minutos y complétala en Openpay. En el portal, el socio recibe la CLABE, referencia e importe en MXN. La vigencia se extiende al confirmar el pago en Openpay.

### Avisos automáticos por WhatsApp Business

Completa las variables `WHATSAPP_*` de `.env.example` y fija `APP_BASE_URL` al origen HTTPS. Usa una plantilla aprobada por Meta con dos campos de texto, nombre y fecha, y un botón que apunte a `APP_BASE_URL/?vista=socio&acceso={{1}}`, con el origen real en lugar de `APP_BASE_URL`. Programa una tarea cada 10 a 15 minutos que envíe POST a `/api/jobs/whatsapp` con `Authorization: Bearer <WHATSAPP_JOB_SECRET>` mediante un programador que guarde el secreto.

En **Configuración → Recordatorios por WhatsApp**, administración activa la función por sucursal. Recepción registra el consentimiento para el número desde la ficha del socio. El aviso se programa desde tres días antes del vencimiento, con un envío por socio y fecha de renovación. El estado «Aceptado por WhatsApp» indica que Meta aceptó la solicitud.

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
npm run test:clip
npm run test:point
```

Las pruebas HTTP requieren una instancia local en ejecución sobre una base desechable. Usa `DEMO_DATA_DIR` al iniciar la app para crear una base aislada. Indica `GYM_TEST_URL` con el origen local y `GYM_TEST_STAFF_EMAIL` y `GYM_TEST_STAFF_PASSWORD` con los datos del administrador de prueba.

Ejecuta `npm run test:stripe` contra una instancia de prueba iniciada con `STRIPE_SECRET_KEY=sk_test_local_integration_fixture` y `STRIPE_WEBHOOK_SECRET=whsec_local_integration_fixture`. Estos valores permiten verificar las firmas de eventos sintéticos. Para abrir el checkout de Stripe necesitas credenciales válidas de Sandbox.

Las pruebas de Mercado Pago, SPEI, WhatsApp, Clip y Point usan bases desechables y respuestas simuladas. Ejecuta las pruebas HTTP en secuencia sobre una base nueva. Deja las pruebas de clases y sucursales para el final porque crean sucursales adicionales.

### Prueba HTTP de terminales

Inicia otra instancia local sobre una base desechable. Configura `NODE_OPTIONS=--require=./tests/desk-terminal-provider-fixture.cjs` solo en el proceso del servidor y asigna `GYM_TEST_DESK_APPROVAL_FILE` a un archivo temporal que contenga `waiting`. Configura `APP_BASE_URL=https://gym-fixture.example` y `RENDER_EXTERNAL_URL` con el origen local del servidor para que la autenticación acepte ese origen.

Usa valores de prueba para ambos proveedores. Para Clip, activa `CLIP_PINPAD_LIVE_ENABLED=true`, codifica `fixture-clip-key:fixture-clip-secret` en Base64 como token, asigna `P8220724000042` a `matamoros-centro` en el mapa JSON y usa el secreto `desk-terminal-clip-fixture-secret-long`. Para Point usa `APP_USR-gym-local-fixture`, vendedor `631920042`, terminal `NEWLAND_N950__SBX0000001` y secreto `desk-terminal-point-fixture-secret`, con el modo de producción desactivado. El simulador intercepta las solicitudes a los dos proveedores.

En otra terminal, configura el mismo `GYM_TEST_DESK_APPROVAL_FILE`, el origen local en `GYM_TEST_URL` y las credenciales de prueba `GYM_TEST_STAFF_*`. Ejecuta `npm run test:desk-terminal`.

### Prueba de carga local

Sobre una base desechable con esas mismas claves de prueba, configura las variables `GYM_TEST_*` indicadas arriba y ejecuta `npm run test:stress`. Usa `GYM_STRESS_LEVELS=10,25,50,100` para repetir todos los niveles. El script deja los registros generados para inspección.

La prueba local con PostgreSQL 18 registró 571 solicitudes de API y webhook, con hasta 100 solicitudes en paralelo, una latencia p95 de 278 ms y cero respuestas inesperadas. Las 37 solicitudes con firma inválida recibieron el 400 esperado. Las pruebas verificaron que los reintentos no extienden una mensualidad dos veces y que una factura antigua no revierte una vigencia más reciente. Los eventos de Stripe fueron sintéticos.

La [revisión opcional de textos](tools/copy-qa/README.md) usa un modelo multilingüe de Hugging Face para marcar frases parecidas. El modelo se descarga en la herramienta de revisión y se ejecuta localmente. Lee el código y deja la decisión de edición al revisor.

## Seguimiento para el piloto

| Pendiente | Depende de | Prueba de cierre |
| --- | --- | --- |
| App móvil de socios: pausada | Decisión explícita de retomarla; código y configuración preservados en `archive/expo-member-app/` | Antes de reactivarla: backend HTTPS, cuentas de publicación y pruebas en dispositivos. La web debe compilar sin APIs ni dependencias nativas mientras esté pausada. |
| Web hospedada y pruebas de Stripe Sandbox | Decisión de arquitectura y costos de AWS, PostgreSQL persistente, HTTPS y credenciales de Stripe de prueba | Recorrer alta, cobro, confirmación y acceso desde dos dispositivos. |
| Gestión de cuentas para el piloto | Recuperación de contraseñas y aislamiento entre gimnasios | Recuperar una cuenta de prueba y verificar que cada negocio solo puede ver y modificar sus propios registros. |
| Cobros en producción y tarjetas de EE. UU. | Cuenta mexicana del gimnasio y autorización para pruebas reales | Confirmar un cobro inicial y una renovación automáticos en MXN con tarjetas emitidas en EE. UU. |
| Validación en terminal física | PinPad activado por Clip y Point vinculada en modo PDV, con credenciales y autorización para un cobro real | Confirmar un cobro por terminal en MXN y comprobar el asiento en caja y la vigencia del socio. |
| Verificación de SPEI y WhatsApp | Openpay de prueba, plantilla aprobada y tarea programada | Confirmar un pago SPEI de prueba y recibir un recordatorio en un número con consentimiento. |
| Domiciliación con día fijo | Política del primer cobro, prorrateo y reintentos | Cubrir fechas cortas, cambios de plan, pagos manuales y fallas de renovación. |
| Cambios de base de datos | Migraciones versionadas de PostgreSQL | Actualizar una base existente sin perder altas, pagos ni permisos. |
| Conciliación y pases en línea | Cuentas de prueba y reglas de cobro del gimnasio | Resolver pagos recibidos sin extender la vigencia, mostrar el estado persistido de la domiciliación y confirmar pases pagados en línea. |
| Volumen histórico | Paginación del historial y medición en la nube | Cargar historiales grandes sin devolver todo el historial por solicitud. |
| Cobros simultáneos y conciliación | Verificación de Stripe y Mercado Pago con cuentas de prueba reales | Coordinar intentos pendientes entre proveedores y revisar un segundo cobro recibido por el mismo periodo. |
| Acceso físico | Modelo, firmware, instalación y red de la primera sucursal | Verificar expiración sin internet y reactivación sin volver a registrar la huella. |
| Recibos y devoluciones | Política del gimnasio piloto | Confirmar las reglas de devolución y el comprobante que recibe el socio. |
