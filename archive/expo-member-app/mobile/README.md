# Fuerza Norte para socios

Aplicación Expo y React Native para iPhone, iPad, teléfonos y tablets Android. El proyecto usa el backend Next.js del directorio superior. La sesión móvil se inicia con la invitación que Recepción comparte desde la ficha del socio.

## Desarrollo

Desde este directorio, ejecuta `npm ci`. Copia `.env.example` a `.env.local` y configura `EXPO_PUBLIC_API_URL` con el origen del servidor. En un teléfono físico, usa la dirección LAN del equipo que ejecuta el backend y conecta ambos a la misma red. La dirección `127.0.0.1` corresponde al propio teléfono.

Ejecuta el backend desde el directorio superior con `npx next dev --hostname 0.0.0.0 --port 3000`. Configura, por ejemplo, `EXPO_PUBLIC_API_URL=http://192.168.1.20:3000` para desarrollo. Usa los datos desechables de la demo durante las pruebas. Ejecuta `npm start` aquí y abre el proyecto desde Expo Go, o usa una compilación de desarrollo compatible con SDK 58. iOS y Android pueden requerir una compilación de desarrollo cuando su Expo Go todavía no incluya esa versión de SDK.

Desde Recepción, abre la ficha del socio, pulsa **Copiar enlace** y pega esa invitación en **Acceso de socios**. Cada enlace se canjea una vez para la app. La sesión dura 30 días y el cierre de sesión la revoca en el servidor. Una invitación nueva permite conectar otro dispositivo. El enlace web conserva su comportamiento existente. Un enlace `fuerza-norte://invite?token=...` también abre el acceso en una compilación instalada. Los Universal Links requieren configurar el dominio público y sus archivos de asociación antes de su activación.

Las secciones son **Mi acceso**, **Clases**, **Membresía** y **Cuenta**. El QR es de un uso y dura 90 segundos. Se retira al salir de la app o vencer. Los cobros usan checkout alojado del proveedor, conservan el enlace pendiente al reiniciar y actualizan la membresía consultando el servidor. El botón de regreso usa `fuerza-norte://payment-return` en una compilación instalada. Expo Go permite revisar los componentes, mientras los enlaces del esquema propio deben probarse en una compilación de la app.

## Verificación

Ejecuta `npm run typecheck`, `npx expo install --check` y `npx expo-doctor`. `npx expo export --platform all` genera los paquetes JavaScript de iOS, Android y la vista web. La exportación verifica los módulos y assets, y debe acompañarse de pruebas con dispositivos físicos y una compilación firmada.

El archivo de dependencias fija `minimatch` 11.0.1 para `@expo/fingerprint`, que llega mediante Expo. La versión inicial tenía un aviso de denegación de servicio en glob patterns. Se verificaron la generación de la huella del proyecto y la auditoría de dependencias con esta actualización.

Desde el directorio superior, `npm run test:mobile` usa una instancia local y una base desechable, con las variables `GYM_TEST_*` descritas en el README principal. Comprueba sesión, separación entre socios y sucursales, reservas, lista de espera, QR, vencimiento, cierre de sesión y revocación al solicitar la eliminación de cuenta. Las pruebas de proveedores usan respuestas simuladas.

## TestFlight y tiendas

1. Crea tu cuenta de Expo y registra Apple Developer. Para Android, registra Google Play Console. La cuenta y los certificados deben pertenecer al titular que publicará la aplicación.
2. Publica el backend con PostgreSQL y un origen HTTPS. Define las direcciones públicas de privacidad y soporte en `EXPO_PUBLIC_PRIVACY_URL` y `EXPO_PUBLIC_SUPPORT_URL`.
3. El proyecto está vinculado a `@servicios-digitales-frontera/fuerza-norte-socios`, con ID `7257ce90-1e28-4ea3-bd77-498aa9acd117`. Ejecuta `npx eas-cli login` en la computadora de compilación. Confirma `APP_IOS_BUNDLE_ID` antes de registrar la app en Apple. El valor inicial `com.fuerzanorte.socios` es provisional. Define la dirección del servidor y el identificador en el entorno `production` de Expo. `EXPO_PUBLIC_EAS_PROJECT_ID` permite apuntar explícitamente a otro proyecto. Android requiere además confirmar `APP_ANDROID_PACKAGE` cuando se prepare esa plataforma.
4. Ejecuta `npm run verify:release -- --ios` con las variables exportadas para verificar la configuración de publicación iOS. Ejecuta `npm run build:ios` para TestFlight. El perfil `preview` genera una compilación iOS interna que requiere firma y registro de dispositivos. Para Android, usa `npm run verify:release` y `npm run build:android`.
5. Prueba inicio de sesión, QR, reserva/cancelación, retorno del checkout y cierre de sesión en un iPhone, un Android, un iPad y una tablet Android. Incluye orientación horizontal, texto ampliado, pérdida de red y confirmaciones de pago demoradas.
6. Sube la compilación con `npx eas-cli submit --platform ios` o `--platform android`. Prepara capturas, clasificación, privacidad declarada y una cuenta de revisión con un QR operativo. TestFlight y la revisión pública son etapas distintas.

## Pendientes para la publicación pública

Las integraciones de Stripe y Mercado Pago del backend siguen usando sus modos de prueba actuales. La versión móvil ofrece renovación de una mensualidad; las suscripciones existentes conservan su gestión web y el servidor dispone de la orden de cancelación autenticada.

**Eliminar mi cuenta** registra una solicitud y revoca sesiones, enlaces y códigos QR. Administración puede consultar la cola con `GET /api/staff/member-deletions`. Antes del lanzamiento, el gimnasio debe establecer quién completa las eliminaciones, el plazo comunicado al socio, la confirmación de finalización, el tratamiento de registros que deba conservar y la cancelación de cualquier cobro recurrente. Este flujo sigue pendiente de cierre operativo.

También quedan pendientes el dominio HTTPS, los avisos públicos de privacidad y soporte, los datos del titular, las cuentas de publicación y las pruebas con dispositivos y proveedores reales. No se han creado cuentas de tiendas ni enviado una compilación a revisión.
