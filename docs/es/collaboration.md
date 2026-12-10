# Colaboración en vivo

[README](../../README.es.md) · [English](../en/collaboration.md) · **Español**

La colaboración de SourisBoard sincroniza un dibujo de Excalidraw abierto entre ventanas de escritorio y la página estática para compartir. Usa un documento Yjs sobre WebRTC (`y-webrtc`) y un pequeño servicio de señalización en Cloudflare.

Esta función está implementada y cubierta por pruebas de protocolo y de sesión. El endurecimiento de seguridad para la validación de enlaces de sala y los límites de abuso del Worker está implementado. Un despliegue de producción completo, la validación en vivo de TURN y una revisión de seguridad independiente siguen pendientes. Prueba primero con dibujos no críticos.

## Cómo funciona

```text
App de escritorio ─┐
                   ├─ documento Yjs ── y-webrtc ── canales de datos WebRTC
Página share ──────┘          │
                              └─ wss://<domain>/signal/<roomId>
                                   Cloudflare Worker + Durable Object
```

- La clave de sala se usa como contraseña de la sala `y-webrtc`. Viaja en el fragmento de la URL (`#...`), así que los navegadores no la envían a Cloudflare Pages ni al Worker.
- El Worker ve el ID de sala y cargas cifradas de señalización. No necesita la clave de sala.
- Los elementos y archivos incrustados del dibujo viajan directamente entre pares por WebRTC, no a través del Worker.
- La configuración ICE predeterminada usa `stun:stun.cloudflare.com:3478`.
- La API de sesión acepta servidores ICE adicionales para TURN, pero la interfaz de escritorio todavía no expone ajustes de TURN.

## Formato de la URL de sala

```text
https://<domain>/r/<roomId>#<roomKey>
```

- `roomId` tiene de 16 a 128 caracteres URL-safe. SourisBoard genera un valor de 22 caracteres a partir de 16 bytes aleatorios.
- `roomKey` tiene de 1 a 1024 caracteres URL-safe. SourisBoard genera un valor de 43 caracteres a partir de 32 bytes aleatorios.
- La app de escritorio también muestra un código `roomId:roomKey` y acepta entradas `sourisboard://room/...`.
- La página para compartir solo acepta `/r/<roomId>` con un fragmento no vacío.
- Los enlaces de sala deben usar HTTPS salvo en desarrollo en localhost. La clave debe permanecer en el fragmento después de `#`; por seguridad se rechazan los enlaces con `?key=`.
- Se rechaza una invitación cuyo host difiera del servidor de colaboración configurado hasta que uses un enlace coincidente o actualices el servidor en Ajustes.
- La clave nunca se escribe en el archivo `.excalidraw`.

Trata la URL completa como una capacidad. Cualquiera con el enlace puede intentar unirse. No publiques enlaces de sala ni los reutilices para sesiones sensibles.

## Lo que necesitas

- Un dominio cuyo DNS gestione Cloudflare.
- Una cuenta de Cloudflare con Workers, Durable Objects y Pages disponibles.
- Node.js 20 o superior y pnpm.
- Wrangler mediante la dependencia del workspace `infra/cloudflare`. Ejecútalo como `pnpm --dir infra/cloudflare exec wrangler ...`, o usa `npx wrangler` desde la raíz del repositorio.
- El repositorio instalado con `pnpm install`.

No se necesitan secretos del Worker para la señalización. Si añades TURN más adelante, mantén sus credenciales fuera del repositorio.

## Desarrollo local

Inicia el Worker de señalización:

```bash
pnpm --dir infra/cloudflare dev
```

Resultado esperado: `wrangler dev` escucha en `http://127.0.0.1:8787`.

En otra terminal, inicia la página para compartir:

```bash
pnpm --dir share dev
```

Resultado esperado: Vite sirve la página en `http://localhost:5173` y hace proxy de `/signal` (incluidas las actualizaciones WebSocket) al Worker local.

Inicia la app de escritorio:

```bash
pnpm tauri dev
```

En **Ajustes**, configura el servidor de colaboración como `http://localhost:5173`. Así los enlaces de sala apuntan a la página local y la señalización de escritorio pasa por el proxy de Vite.

Abre una sala en la app de escritorio y únete al mismo enlace en dos ventanas del navegador:

```text
http://localhost:5173/r/0123456789abcdef0123#local-test-key
```

Usa el enlace exacto que genera la app en lugar de copiar este ejemplo. El ID de sala debe tener entre 16 y 128 caracteres URL-safe.

## Desplegar el Worker de señalización

1. Autentica Wrangler:

   ```bash
   pnpm --dir infra/cloudflare exec wrangler login
   ```

2. Revisa `infra/cloudflare/wrangler.toml`. Define el enlace `SIGNAL_ROOMS` y la clase `SignalRoom` respaldada por SQLite con la etiqueta de migración `v1`.

3. Añade rutas para el hostname de producción. Las rutas están comentadas en el archivo:

   ```toml
   [[routes]]
   pattern = "board.example.com/signal/*"
   zone_name = "example.com"

   [[routes]]
   pattern = "board.example.com/healthz"
   zone_name = "example.com"
   ```

   Sustituye `board.example.com` y `example.com` por valores reales. `/signal/*` es obligatorio. `/healthz` es opcional pero útil.

4. Despliega:

   ```bash
   pnpm --dir infra/cloudflare deploy
   ```

5. Comprueba el endpoint de salud:

   ```bash
   curl https://board.example.com/healthz
   ```

   Resultado esperado:

   ```json
   { "ok": true, "service": "sourisboard-signal" }
   ```

El Worker hashea el ID de sala con SHA-256 y usa el digest con `idFromName`, así que cada sala se asigna a un Durable Object. Las peticiones no WebSocket a `/signal/<roomId>` devuelven `426`; otras rutas devuelven `404`.

No cambies la etiqueta de migración después del primer despliegue. Añade una migración nueva para futuros cambios de esquema o de clase.

## Desplegar la página para compartir

1. Crea un proyecto de Cloudflare Pages desde el repositorio.
2. Usa la raíz del repositorio como raíz del proyecto, `pnpm install && pnpm --dir share build` como comando de compilación y `share/dist` como directorio de salida.
3. Añade el dominio propio, por ejemplo `board.example.com`.
4. Mantén el Worker y las rutas de Pages en el mismo hostname. Pages sirve `/r/*`; el Worker atiende `/signal/*`.

La subida directa también funciona:

```bash
pnpm --dir share build
npx wrangler pages deploy share/dist --project-name sourisboard-share
```

La página para compartir deriva su URL base de señalización de `window.location.origin`. Un hostname separado `*.workers.dev` no es del mismo origen y no funcionará sin cambiar el código del cliente.

`share/public/_headers` establece una política de seguridad de contenido estricta, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff` y permisos restrictivos. `_redirects` reescribe `/r/*` a `index.html` para la ruta de la aplicación de una sola página.

## Configurar la app de escritorio

1. Despliega primero el Worker y la página para compartir.
2. Abre **Ajustes** en SourisBoard.
3. Configura **Servidor de colaboración** con el origen HTTPS, por ejemplo `https://board.example.com`.
4. Selecciona **Guardar servidor**.
5. Abre un dibujo y selecciona el botón de colaboración.

Los enlaces de sala se construyen a partir del origen guardado y la señalización pasa a `wss://board.example.com/signal/<roomId>`.

Una compilación puede proporcionar un origen predeterminado con `VITE_COLLAB_BASE_URL`. El valor guardado en Ajustes tiene prioridad. Borrar el valor guardado vuelve al valor predeterminado de la compilación.

## Crear, unirse y salir

- **Crear sala:** genera una sala, copia el enlace completo o el código `roomId:roomKey` y selecciona **Empezar a colaborar**.
- **Unirse a sala:** pega una URL completa, un enlace `sourisboard://room/...` o un código `roomId:roomKey`.
- **Participantes:** el diálogo lista a los participantes. Al seleccionar uno se sigue su vista.
- **Estado:** conectando, esperando participantes, sincronizado o desconectado.
- **Dejar de colaborar:** termina la sesión de colaboración en la app actual. El dibujo sigue en local y puede guardarse con normalidad.

Si la señalización se cae, la app muestra el estado desconectado y mantiene la edición local disponible. Al reconectar se inicia una nueva conexión de señalización; los pares vuelven a intercambiar el estado de Yjs.

La página para compartir pide un nombre visible y no tiene cuentas. Su acción **Finalizar y borrar enlace** quita la clave de esa pestaña y cierra la sesión. No borra el dibujo ni revoca el enlace para otros.

## Límites y protecciones

| Límite                       | Valor                                               |
| ---------------------------- | --------------------------------------------------- |
| ID de sala                   | 16-128 caracteres URL-safe                          |
| Clave de sala                | 1-1024 caracteres URL-safe                          |
| Mensaje WebSocket            | 64 KiB                                              |
| Temas por mensaje y conexión | 8; solo se acepta el tema propio de la sala         |
| Conexiones por sala          | 32                                                  |
| Tasa de publicación          | 240 mensajes cada 10 segundos por conexión          |
| Limpieza de sala inactiva    | 12 horas después de la última actividad de conexión |

- El JSON inválido y los mensajes binarios cierran con `1003`.
- Los mensajes demasiado grandes cierran con `1009`.
- Los mensajes inválidos, los temas inválidos y el exceso de publicaciones cierran con `1008`.
- Una sala llena devuelve HTTP `503` con `Retry-After: 30`.
- El Worker no registra cargas de señalización, claves de sala ni datos por mensaje.

Las cuotas gratuitas de Cloudflare cambian. Comprueba los precios actuales de Workers y Durable Objects antes de confiar en cifras concretas de peticiones o almacenamiento.

## TURN y redes restrictivas

El servidor STUN predeterminado basta en muchas redes domésticas y de oficina, pero algunas bloquean el tráfico WebRTC directo. TURN retransmite el tráfico por un servidor y aumenta el uso de ancho de banda.

Estado actual:

- `@souris/collab` acepta `iceServers` en `CollabSessionOptions`.
- La app de escritorio y la página para compartir no exponen credenciales ni ajustes de TURN.
- No hay ningún servicio TURN desplegado ni validado.

Si añades TURN, no incluyas credenciales en el código del cliente. Usa credenciales de corta duración desde un backend de confianza o un proveedor que admita credenciales TURN efímeras, y documenta el despliegue.

## Notas de seguridad

- Mantén los enlaces de sala en privado. La clave de sala es la capacidad.
- Los enlaces de sala se validan antes de usarse: se rechazan las URL inseguras fuera de localhost, las claves en la cadena de consulta y las invitaciones de otro host.
- La clave permanece en el fragmento de la URL y no se envía en peticiones HTTP ni en la URL del WebSocket de señalización.
- `y-webrtc` cifra las cargas de señalización con una clave derivada de la contraseña de sala.
- Los canales de datos WebRTC usan DTLS.
- La página para compartir no tiene analíticas, cuentas, cookies ni peticiones HTTP a terceros más allá de STUN/WebRTC y la señalización del mismo origen.
- El Worker no autentica usuarios. Cualquiera que conozca un ID de sala puede abrir un socket de señalización; sin la clave no puede descifrar las cargas ni unirse al documento.
- No hay autorización por sala, moderador, revocación ni registro de auditoría. No uses la colaboración para contenido de alto riesgo hasta que una revisión de seguridad cubra el manejo de claves, la autorización y los controles de abuso.
- Nunca añadas registro de cargas ni recogida de claves de sala al Worker.

## Resolución de problemas

| Síntoma                                             | Causa probable                                                                           | Acción                                                                     |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Ajustes dice que falta el servidor de colaboración  | No hay URL base guardada y la compilación no tiene valor predeterminado.                 | Guarda el origen HTTPS en **Ajustes**.                                     |
| `No signal` o señalización desconectada             | La ruta del Worker, el dominio propio, el DNS o el proxy WebSocket no están disponibles. | Comprueba `/healthz` y confirma que `/signal/*` llega al Worker.           |
| El WebSocket devuelve `404`                         | La ruta o el ID de sala es incorrecto.                                                   | Usa el hostname correcto y un ID de sala URL-safe de 16 a 128 caracteres.  |
| El WebSocket devuelve `503`                         | La sala tiene 32 conexiones.                                                             | Espera o usa otra sala.                                                    |
| El WebSocket cierra con `1008`                      | Tema/mensaje inválido o tasa de publicación excedida.                                    | Vuelve a unirte con el enlace generado; no alteres el protocolo de sala.   |
| La página dice que el enlace no es válido           | La ruta no es `/r/<roomId>` o falta la clave del fragmento.                              | Pide al propietario un enlace completo nuevo.                              |
| La app dice que el enlace usa un protocolo inseguro | La URL es `http://` en un host que no es localhost.                                      | Usa un enlace `https://`; `http://` solo se acepta para localhost.         |
| La app dice que la clave debe ir en el fragmento    | La invitación contiene `?key=` en la cadena de consulta.                                 | Usa el enlace completo con la clave después de `#`.                        |
| La app dice que la invitación es de otro servidor   | El host de la invitación difiere del servidor de colaboración configurado.               | Usa un enlace del servidor configurado o actualiza el servidor en Ajustes. |
| La señalización conecta pero no aparecen pares      | WebRTC directo está bloqueado o nadie más se ha unido.                                   | Confirma que otro participante se unió; prueba en otra red o añade TURN.   |
| Escritorio y página no conectan                     | Usan orígenes distintos o el Worker no es del mismo origen.                              | Usa el mismo dominio propio para Pages y la ruta del Worker.               |
| Los cambios no persisten tras la sesión             | La colaboración es efímera; el dibujo local debe guardarse igualmente.                   | Guarda el dibujo y confirma el contenido del archivo `.excalidraw`.        |

Al pedir ayuda, incluye el comando que falla, la forma exacta de la URL sin la clave, el estado HTTP/WebSocket y la versión del navegador o de escritorio. Nunca pegues una clave de sala.

## Documentos relacionados

- [Guía de usuario](user-guide.md)
- [Arquitectura](architecture.md)
- [Pruebas](testing.md)
- [Política de seguridad](../../SECURITY.es.md)
- [README de la página para compartir](../../share/README.md)
- [README del Worker](../../infra/cloudflare/README.md)
