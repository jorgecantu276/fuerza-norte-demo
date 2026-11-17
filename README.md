# Fuerza Norte · Demo de gestión de gimnasios

Demo comercial en español para mostrar el ciclo de membresía en Matamoros. Incluye una sucursal de muestra y una puerta simulada. Usa datos ficticios y credenciales de prueba.

## Inicio local

Requiere Node.js 24 y npm.

```sh
npm ci
npm run dev
```

Abre http://127.0.0.1:3000. Por defecto, la aplicación guarda los datos en una instancia local y persistente de PostgreSQL embebido (PGlite). Para configurar servicios externos, copia `.env.example` a `.env.local` y completa las variables que necesites.

## Recorrido de venta

1. En **Portal de socios**, registra un socio. En **Recepción**, aprueba la solicitud y simula el registro de huella.
2. Registra un pago en recepción. También puedes mostrar un pago en línea simulado o abrir Stripe Sandbox si está configurado.
3. En **Simulador**, selecciona el socio y simula el acceso. Avanza el reloj hasta el vencimiento y vuelve a probar. Registra una renovación y prueba de nuevo con el mismo socio.
4. Registra un pase y marca la entrada desde recepción. El visitante usa el pase sin registrar una huella.
5. Restablece los datos de demostración entre presentaciones.

## Hospedaje de la demo

El archivo `render.yaml` configura un servicio Next.js en Render. Para conservar datos entre despliegues, configura `DATABASE_URL` con un proyecto dedicado de PostgreSQL en Supabase. Usa el pool de sesiones de Supabase si el servicio solo tiene acceso IPv4. Configura `APP_BASE_URL` con el origen HTTPS que usarás en la demo. Render genera `DEMO_ACCESS_TOKEN`; entra con el usuario `demo` y ese valor como contraseña. Comparte las credenciales de acceso fuera de los enlaces.

El acceso compartido se diseñó para un espacio de muestra. Antes de guardar datos de gimnasios, reemplázalo con sesiones individuales, roles y aislamiento verificado por gimnasio. La API del simulador trabaja con identificadores ficticios y fechas de vigencia.

### Stripe Sandbox

Configura `STRIPE_SECRET_KEY` con una clave de prueba y `STRIPE_WEBHOOK_SECRET` con el secreto de firma de la cuenta de prueba. En Stripe, registra `/api/stripe/webhook` en el origen de la demo y suscribe `checkout.session.completed`, `checkout.session.async_payment_succeeded` e `invoice.paid`. Selecciona eventos de tipo Snapshot. Para pruebas locales con Stripe, reenvía esos eventos con Stripe CLI. La prueba automatizada de webhooks usa eventos sintéticos firmados y no se conecta con Stripe. La demo limita la domiciliación automática a los planes con fecha de renovación móvil.

## Verificación

```sh
npm run build
npm run typecheck
npm run test:demo
```

La última orden requiere una instancia local de prueba en ejecución. La prueba cambia y restablece los datos de la instancia, así que ejecuta el recorrido únicamente sobre una base desechable. Usa `DEMO_DATA_DIR` al iniciar la app para crear una base aislada y `GYM_TEST_URL` al ejecutar la prueba para elegir otro puerto.

Ejecuta `npm run test:stripe` contra una instancia de prueba iniciada con `STRIPE_SECRET_KEY=sk_test_local_integration_fixture` y `STRIPE_WEBHOOK_SECRET=whsec_local_integration_fixture`. Estos valores permiten verificar las firmas de eventos sintéticos. Para abrir el checkout de Stripe necesitas credenciales válidas de Sandbox.

### Prueba de carga local

Sobre una base desechable con esas mismas claves de prueba, define `GYM_TEST_URL` con el origen local y ejecuta `npm run test:stress`. Usa `GYM_STRESS_LEVELS=10,25,50,100` para repetir todos los niveles. Si la instancia pide contraseña, usa `GYM_TEST_ACCESS_TOKEN`. El script deja los registros generados para inspección.

La prueba local con PostgreSQL 18 registró 571 solicitudes de API y webhook, con hasta 100 solicitudes en paralelo. Las 37 solicitudes con firma inválida recibieron el 400 esperado. Hubo cero respuestas inesperadas. La latencia p95 pasó de 370 ms a 190 ms después de quitar una lectura de toda la demo por webhook y permitir lecturas concurrentes del panel. Las pruebas verificaron que los reintentos no extienden una mensualidad dos veces y que una factura antigua no revierte una vigencia más reciente. Los eventos fueron sintéticos y no hubo tráfico hacia Stripe.

La [revisión opcional de textos](tools/copy-qa/README.md) usa un modelo multilingüe de Hugging Face para marcar frases parecidas. El modelo se descarga en la herramienta de revisión y se ejecuta localmente. Lee el código y deja la decisión de edición al revisor.

## Seguimiento para el piloto

| Pendiente | Depende de | Prueba de cierre |
| --- | --- | --- |
| Demo hospedada y pruebas de Stripe Sandbox | Proyecto Supabase, cuenta Render y credenciales de Stripe de prueba | Recorrer alta, cobro, confirmación y acceso desde dos dispositivos. |
| Sesiones y roles por gimnasio | Configuración de Supabase Auth y acuerdos sobre roles | Verificar que recepción, socios y dueños acceden solo a sus propios registros y acciones. |
| Cobros en producción y tarjetas de EE. UU. | Cuenta mexicana del gimnasio y autorización para pruebas reales | Confirmar un cobro inicial y una renovación automáticos en MXN con tarjetas emitidas en EE. UU. |
| Clip y Mercado Pago | Confirmar las cuentas y flujos del primer gimnasio | Repetir las pruebas de cobro e idempotencia para cada integración. |
| Domiciliación con día fijo | Política del primer cobro, prorrateo y reintentos | Cubrir fechas cortas, cambios de plan, pagos manuales y fallas de renovación. |
| Cambios de base de datos | Migraciones versionadas de PostgreSQL | Actualizar una base existente sin perder altas, pagos ni permisos. |
| Conciliación y pases en línea | Cuentas de prueba y reglas de cobro del gimnasio | Resolver pagos recibidos sin extender la vigencia, mostrar el estado persistido de la domiciliación y confirmar pases pagados en línea. |
| Reintentos manuales y volumen histórico | Identificador por pago en recepción, paginación del historial y medición en la nube | Repetir un registro con confirmación perdida y cargar historiales grandes sin extender dos veces ni devolver todo el historial por solicitud. |
| Acceso físico | Modelo, firmware, instalación y red de la primera sucursal | Verificar expiración sin internet y reactivación sin volver a registrar la huella. |
