# App móvil de socios: pausada

Decisión del usuario del 17 de noviembre de 2026: retirar por ahora la app nativa de Expo del producto activo, sin borrar su trabajo. Recepción, administración y el portal web del socio continúan activos.

## Código conservado

- `mobile/`: proyecto Expo completo, con QR, reservas, configuración EAS y vínculo al proyecto de Servicios Digitales Frontera.
- `backend/`: APIs nativas, autenticación, esquema, página de regreso de pagos, helper de Stripe y pruebas que se incorporaron para la app. Los archivos de prueba tienen extensión `.archived` para impedir su ejecución automática.
- `integration-snapshot/`: versiones completas de los archivos compartidos antes de retirar la integración, con extensión `.snapshot`.
- `integration.patch`: diferencia completa y binaria entre la web anterior y los dos commits de la app.
- Rama `archive/expo-member-app-2026-11-17`, commit `57c996ec80e9143f5ea3bb023cb5c4d6fac3d394`: estado original completo antes de pausar la app.

La web activa vuelve al comportamiento de `7a254f1852802e2080ffb348e899e7af52369e8e`. Conserva las renovaciones idempotentes, el portal del socio, QR, clases y listas de espera. La compilación raíz excluye `archive/`; las APIs archivadas no se publican como rutas de Next.js. No se eliminan registros, tablas, columnas ni historiales de pago existentes.

## Verificación del retiro

Se verificó la conservación de los 41 archivos modificados o incorporados por la integración, comparados con el commit original (normalizando saltos de línea en texto). La compilación de producción y TypeScript pasan. Las rutas, el código compartido, las dependencias y las pruebas web activas coinciden con la versión anterior a Expo.

Pasan las pruebas de Mercado Pago, Stripe, operación de recepción, clases y permisos por sucursal. Las pruebas HTTP usan una base nueva y desechable; incluyen QR, vencimiento y reactivación, reintentos de renovación sin duplicados, cupos y promoción desde lista de espera. Los pagos de proveedor son simulados.

## Para retomarla

Primero aprobar su reactivación y revisar las diferencias entre la web vigente y la rama archivada. Recuperar desde esa rama o integrar `integration.patch` en una rama nueva; evitar aplicarlo directamente sobre una web que haya seguido cambiando. El archivo preserva los nombres originales de las rutas y los archivos.

Después, completar backend HTTPS, configuración de Expo, firma de iOS/Android, privacidad, soporte y operación de eliminación de cuentas. Ejecutar las pruebas nativas y web, verificar QR y reservas en dispositivos y revisar cualquier enlace de pago previo antes de distribuir una compilación.

La cuenta y el proyecto de Expo se conservan. Su integración de GitHub todavía puede apuntar a la antigua carpeta `mobile/`; no iniciar builds mientras la app esté pausada.
