# Política de seguridad

[README](README.es.md) · [English](SECURITY.md) · **Español**

SourisBoard está en desarrollo temprano y no tiene una versión estable. Esta política describe cómo informar de una vulnerabilidad, los controles de seguridad implementados hoy y lo que todavía necesita verificación antes de publicar.

## Versiones soportadas

| Versión                          | Estado de soporte                                                  |
| -------------------------------- | ------------------------------------------------------------------ |
| Desarrollo sin publicar (`main`) | Los informes de seguridad se aceptan con el mejor esfuerzo posible |
| Versiones estables               | Ninguna todavía                                                    |

No hay ventana de soporte a largo plazo, recompensa por errores ni tiempo de respuesta garantizado. No uses compilaciones de desarrollo para datos sensibles de producción sin tus propias copias de seguridad y tu propia evaluación de riesgos.

## Informar de una vulnerabilidad

Informa de las vulnerabilidades en privado. No abras una incidencia pública con detalles de explotación, código de prueba de concepto ni datos de usuarios afectados.

1. Abre la [pestaña Security](https://github.com/SourisCG/SourisBoard/security) del repositorio.
2. Elige la opción de reporte privado de vulnerabilidades si está disponible.
3. Si el reporte privado no está disponible, contacta con la persona mantenedora [@SourisCG](https://github.com/SourisCG) en GitHub para acordar un canal privado.

Incluye:

- Una descripción clara del problema y su impacto.
- Pasos para reproducirlo, con el ejemplo fiable más pequeño posible.
- El commit, la versión o la plataforma afectada.
- Si el problema requiere un atacante local, un vault malicioso, acceso a la red o un servicio de terceros.
- Logs o capturas saneadas. Nunca incluyas tokens OAuth, claves de sala, claves de firma, secretos de cliente ni contenido personal de notas.

Confirmaremos e investigaremos los informes según la capacidad disponible. Deja tiempo para corregir el problema antes de divulgarlo públicamente.

## Alcance

Dentro del alcance:

- La app de escritorio, el límite con Tauri, las capacidades y la CSP.
- Creación, lectura, escritura, movimiento, eliminación y recuperación de vaults.
- Notas, dibujos, lienzos, manejo de rutas y borrado recuperable.
- El índice de búsqueda local, el registro, los ajustes de Drive y el manifiesto de Drive.
- OAuth de Google Drive, almacenamiento de tokens, sincronización selectiva y manejo de conflictos.
- Colaboración en vivo, URL de salas, la página para compartir, señalización y TURN opcional.
- Scripts del repositorio, flujos de CI y comandos de configuración documentados.
- Problemas de dependencias y cadena de suministro que afecten a la app.

Fuera del alcance:

- Vulnerabilidades de Windows, Linux, Google Drive, Cloudflare u otros servicios de terceros, salvo que la integración de SourisBoard las haga explotables.
- Ingeniería social y acceso físico a un dispositivo desbloqueado.
- Denegación de servicio contra una instalación personal autoalojada sin impacto realista en otros usuarios.
- Informes que requieran modificar el sistema operativo o el navegador del usuario.
- La seguridad de la cuenta de Google o Cloudflare del usuario fuera de la integración de la app.

## Controles implementados

### Datos locales

- SourisBoard es local-first. Un vault es una carpeta normal y **la app no la cifra**. Cualquiera con acceso al sistema de archivos puede leerla.
- El registro, el índice de búsqueda, los ajustes de Drive y el manifiesto de Drive viven fuera del vault, en almacenamiento gestionado por la app.
- El índice de búsqueda puede contener texto de notas. En Unix, el directorio del índice se crea con modo `0700` y la base de datos con modo `0600` cuando es posible.
- Las escrituras atómicas protegen frente a documentos a medias, no frente a un sistema operativo o disco comprometidos.
- Las rutas del vault se validan como relativas. Se rechazan rutas absolutas, `..`, bytes NUL, rutas de unidad de Windows, dos puntos de flujo de datos alternativo y puntos/espacios finales.
- Se rechazan los enlaces simbólicos que resuelven fuera del vault en notas y documentos. Las operaciones de vault y movimiento rechazan marcadores, directorios de marcador, directorios de contenido y componentes de destino simbólicos.
- Las notas, dibujos y lienzos borrados se mueven a `.trash/<marca-de-tiempo>/...` en lugar de borrarse.
- Un registro dañado se conserva como `vaults.json.corrupt-<marca-de-tiempo>` antes de que la app empiece con un registro vacío.
- Las notas se normalizan a UTF-8 con saltos de línea LF. El UTF-8 inválido se sustituye de forma lossy al leer y se hashea de forma coherente.
- El JSON de los documentos se valida y se limita a 64 MiB antes de escribir.

### Límite de la aplicación

- Las operaciones de archivos y red están implementadas en Rust detrás de comandos de Tauri, no en el webview.
- Las capacidades de Tauri se limitan a la ventana principal, la apertura de diálogos y los controles de ventana de la barra de título propia.
- La CSP de producción restringe scripts, estilos, imágenes, fuentes, conexiones, objetos, framing y URL base. La CSP de desarrollo permite además tráfico local de Vite y WebSocket.
- La barra de título y los controles de ventana usan APIs de Tauri; el desarrollo solo en navegador devuelve `not_tauri` en lugar de intentar operaciones privilegiadas.
- Los fragmentos de búsqueda y backlinks escapan el contenido de las notas. Solo se renderizan las etiquetas `<mark>` añadidas por SourisBoard.
- Las rutas de notas y documentos se comprueban de nuevo al leer, escribir, borrar y mover, no solo al crearlas.
- Un plugin de instancia única enfoca la ventana existente en lugar de iniciar un segundo proceso de escritorio.

### Google Drive

- OAuth usa el flujo de código de autorización con PKCE S256 y un valor `state` aleatorio.
- El permiso solicitado es solo `https://www.googleapis.com/auth/drive.file`.
- La redirección loopback solo acepta `http://127.0.0.1:<puerto>` o `http://localhost:<puerto>`, sin fragmento ni userinfo, y valida el estado antes de intercambiar el código.
- La app requiere solo un ID de cliente. No requiere un secreto de cliente, no lo guarda y nunca debe confirmarse en el repositorio.
- Los tokens de acceso y refresco se guardan en el llavero del sistema operativo bajo el servicio `sourisboard-drive`. La salida de depuración de tokens está redactada.
- Los tokens se refrescan cuando caducan o cuando quedan 60 segundos o menos. Una respuesta de refresco que omite el token de refresco no borra el existente.
- Desconectar borra la entrada del llavero, pero no borra archivos de Drive.
- La sincronización es selectiva y manual. No ejecuta un demonio en segundo plano ni escanea archivos de Drive no relacionados.
- La sincronización usa MD5 y marcas de tiempo para detectar cambios. El contenido en conflicto crea una copia en lugar de sobrescribir en silencio ninguna de las dos versiones.
- Los borrados se propagan solo cuando la copia superviviente sigue coincidiendo con la última base sincronizada.
- Los archivos locales eliminados por la sincronización se mueven a `.trash/`; los borrados remotos usan la papelera de Drive.
- Las transferencias se limitan a 64 MiB por archivo en memoria.
- Los metadatos de Git, `.trash`, `.sourisboard`, las rutas de caché configuradas, los índices y los archivos temporales se excluyen de la sincronización.
- Los manifiestos y ajustes de Drive permanecen fuera del vault.

### Colaboración en vivo

- La URL de sala es `https://<domain>/r/<roomId>#<roomKey>`. La clave viaja en el fragmento de la URL, no en la ruta de una petición HTTP ni en la URL del WebSocket de señalización.
- `y-webrtc` deriva el cifrado de señalización de la contraseña de sala.
- Los canales de datos WebRTC usan DTLS.
- La página estática para compartir tiene una CSP estricta, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff` y permisos restrictivos. No tiene analíticas, cuentas, cookies ni integraciones HTTP de terceros.
- El Worker valida los IDs de sala, rechaza peticiones no WebSocket en la ruta de señalización, valida la forma de los mensajes y los temas, y aplica:
  - Tamaño máximo de mensaje de 64 KiB.
  - 8 temas por mensaje y por conexión.
  - 32 conexiones por sala.
  - 240 publicaciones cada 10 segundos por conexión.
  - Limpieza por inactividad a las 12 horas con alarmas de Durable Object.
- El Worker usa un digest SHA-256 del ID de sala para `idFromName` y no registra cargas de señalización ni claves de sala.
- La página para compartir y el Worker deben compartir el mismo origen para la señalización `wss://`.

### Dependencias y publicaciones

- `pnpm-lock.yaml` y `Cargo.lock` están confirmados.
- La CI ejecuta `pnpm audit --prod --audit-level=high`, una auditoría RustSec y `cargo-deny check advisories bans licenses sources`.
- `deny.toml` restringe las fuentes de registro, define la lista de licencias permitidas y falla ante avisos salvo que se ignoren explícitamente con un motivo.
- El workspace de Rust ejecuta `cargo fmt --check`, Clippy con `-D warnings` y `cargo test --workspace --locked`.
- La CI no compila instaladores ni firma artefactos. `bundle.active` es `false`, no hay clave ni endpoint de firma de actualizador configurados y no existen artefactos de publicación.
- Gitleaks no está activado intencionadamente porque su acción de GitHub requiere un secreto de licencia para repositorios de organizaciones. No añadas secretos al repositorio.

## Verificación pendiente y carencias conocidas

El siguiente trabajo de seguridad no está completo:

- Validación en vivo completa del consentimiento OAuth de Google, refresco de tokens, comportamiento del llavero, sincronización selectiva, conflictos y propagación de borrados en Windows y Linux.
- Validación en vivo de Cloudflare Pages, rutas del Worker, enlace del Durable Object, `wss://` del mismo origen y límites de abuso.
- Despliegue y validación de TURN con credenciales limitadas y rotables. La interfaz de escritorio todavía no expone ajustes de TURN.
- Una revisión de seguridad dedicada de autorización de colaboración, manejo de claves de sala, revocación, controles de moderación y respuesta ante abusos. No hay autenticación ni revocación por sala.
- Pruebas de extremo a extremo con Playwright y de regresión visual para la app de escritorio real.
- Instaladores para Windows/Linux, firma de código, notarización o equivalente, seguridad del actualizador y verificación de artefactos de publicación.
- Vigilancia de cambios externos y la revisión de coherencia del índice correspondiente.
- Simulacros de migración y recuperación para marcadores de vault, registros, lienzos, índices y manifiestos de Drive.
- Una revisión de avisos de dependencias de terceros y obligaciones de licencia en el momento de publicar.

No uses la colaboración para contenido de alto riesgo hasta que termine la revisión de autorización y manejo de claves. No confíes en Google Drive como única copia de seguridad de datos importantes.

## Divulgación

Preferimos la divulgación coordinada. Intentaremos confirmar el problema, preparar una corrección y dar crédito a quien lo informe cuando quiera recibirlo. Este proyecto no tiene un programa de recompensas por errores.
