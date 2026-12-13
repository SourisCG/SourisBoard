# Pruebas

[README](../../README.es.md) · [English](../en/testing.md) · **Español**

Esta página describe la estrategia de pruebas, los comandos exactos, los resultados esperados y lo que todavía se valida manualmente.

## Estado

El repositorio tiene pruebas automatizadas para el frontend web, el workspace de Rust, el protocolo del Cloudflare Worker y las páginas de escritorio/share. En el momento de la versión `v1.0.0`:

- `pnpm test`: pasan 602 pruebas de frontend en 55 archivos.
- `cargo test --workspace --locked`: pasan 503 pruebas de Rust.
- `pnpm --dir infra/cloudflare test`: pasan 46 pruebas del protocolo del Worker.
- `pnpm test:e2e`: pasan 14 pruebas Playwright; la de colaboración en vivo se omite sin relay.
- `pnpm test:a11y`: pasan 10 pruebas de accesibilidad.
- `pnpm test:visual`: pasan 10 pruebas de regresión visual.
- `pnpm --dir share build` produce la página estática para compartir.

Playwright cubre los flujos de escritorio en `tests/e2e` y las bases visuales en `tests/visual`. Los trabajos de E2E y accesibilidad se ejecutan en la CI de pull requests; el flujo de regresión visual se ejecuta cada noche y también puede lanzarse manualmente. Google Drive y la colaboración siguen usando pruebas unitarias, con HTTP simulado y en memoria en CI; las cuentas reales de Google, un dominio desplegado en Cloudflare y TURN siguen siendo validación manual. El flujo de publicación aplica pruebas de humo a los artefactos Linux y Windows sin firmar.

## Estrategia

| Capa                             | Herramientas                                              | Alcance                                                                                                                                                           |
| -------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unidad y componentes de frontend | Vitest, jsdom, Testing Library, jest-dom                  | Tema, i18n, envoltorios de editores, diálogos, comportamiento de vault y espacios de trabajo, interfaz de Drive, helpers de escenas, ajustes de colaboración      |
| Unidad e integración de Rust     | `cargo test`, `tempfile`, `insta`, `proptest`, `wiremock` | Vaults, registro, notas, documentos, rutas, escrituras atómicas, Markdown, FTS5, OAuth, HTTP de Drive, decisiones de sincronización, manifiestos, lógica del host |
| Protocolo del Worker             | Vitest                                                    | Análisis de mensajes, temas, suscripciones, fan-out, límites de tasa, IDs de sala                                                                                 |
| Comprobaciones estáticas         | TypeScript, ESLint, Stylelint, rustfmt, Clippy            | Tipos, estilo de código, convenciones CSS, lints de Rust                                                                                                          |
| Comprobaciones de documentación  | `pnpm i18n:check`, `pnpm docs:check`                      | Paridad de idiomas, pares, enlaces relativos                                                                                                                      |
| Comprobaciones de compilación    | Vite, Tauri, build de share, typecheck del Worker         | Frontend de producción, página para compartir, tipos del Worker                                                                                                   |
| Extremo a extremo                | Playwright, puente Tauri simulado                          | Bienvenida, ajustes, página share, espacio del vault, notas, carpetas, dibujos, lienzos y comprobaciones a11y                                                      |
| Regresión visual                 | Capturas Playwright                                        | Bienvenida, UI Lab, página share, temas, idiomas y estabilidad del diseño                                                                                          |
| Validación manual en vivo        | Windows, Linux, Google Drive, Cloudflare, TURN            | Consentimiento OAuth, sincronización real, señalización desplegada, redes restrictivas                                                                            |

## Comandos y resultados esperados

Ejecuta todos los comandos desde la raíz del repositorio.

| Comando                                                          | Resultado esperado                                                     | Estado actual                                        |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------- |
| `pnpm test`                                                      | La suite de Vitest pasa y termina con código 0.                        | Pasa; 602 pruebas en 55 archivos.                    |
| `pnpm test:watch`                                                | Vitest sigue en marcha y repite las pruebas afectadas.                 | Comando de desarrollo.                               |
| `pnpm test:coverage`                                             | Vitest escribe cobertura V8.                                           | Comando de desarrollo.                               |
| `pnpm test:e2e`                                                  | Las pruebas Playwright de escritorio y share pasan.                    | Pasa; 14 pruebas, 1 omitida sin relay.               |
| `pnpm test:a11y`                                                 | Las pruebas de accesibilidad con Axe pasan.                            | Pasa; 10 pruebas.                                    |
| `pnpm test:visual`                                               | Las capturas coinciden con las bases visuales.                         | Pasa; 10 pruebas.                                    |
| `cargo test --workspace --locked`                                | Todas las pruebas de Rust pasan y terminan con código 0.               | Pasa; 503 pruebas.                                   |
| `pnpm lint`                                                      | ESLint y Stylelint pasan sin errores.                                  | Pasa.                                                |
| `pnpm typecheck`                                                 | TypeScript pasa sin errores.                                           | Pasa.                                                |
| `pnpm build`                                                     | TypeScript pasa y Vite escribe `dist/`.                                | Pasa.                                                |
| `cargo fmt --all -- --check`                                     | El formato de Rust está limpio.                                        | Pasa en la CI.                                       |
| `cargo clippy --workspace --all-targets --locked -- -D warnings` | Clippy termina sin avisos.                                             | Pasa en la CI.                                       |
| `pnpm i18n:check`                                                | Las claves inglés/español coinciden y los valores no están vacíos.     | Pasa.                                                |
| `pnpm docs:check`                                                | Los pares raíz y de `docs/` existen y los enlaces relativos resuelven. | Pasa cuando ambos idiomas están completos.           |
| `pnpm --dir share typecheck`                                     | TypeScript de la página para compartir pasa.                           | Pasa.                                                |
| `pnpm --dir share build`                                         | TypeScript pasa y Vite escribe `share/dist`.                           | Pasa; los avisos de chunks grandes son esperados.    |
| `pnpm --dir infra/cloudflare typecheck`                          | TypeScript del Worker pasa.                                            | Pasa.                                                |
| `pnpm --dir infra/cloudflare test`                               | Las pruebas del protocolo del Worker pasan.                            | Pasa; 46 pruebas.                                    |

Un check rojo no es motivo para ignorarlo. Registra el primer error y evita introducir fallos nuevos.

## Pruebas de Rust

El workspace de Rust cubre el backend implementado.

### `souris-core`

- Crear un vault escribe el marcador y las carpetas de contenido.
- Los IDs de vault son UUID v4 y sobreviven a un movimiento.
- Los nombres se recortan, limitan y validan.
- Se permiten directorios existentes no vacíos y checkouts de Git.
- Se rechazan vaults existentes, archivos como raíz, marcadores malformados, versiones no soportadas y marcadores simbólicos.
- Mover un vault copia contenido, verifica hashes, rechaza destinos inseguros y conserva el ID del marcador.
- Los archivos de registro cargan, guardan, ordenan de forma determinista y rechazan JSON malformado o IDs inválidos.
- Las escrituras atómicas crean directorios padre, sobrescriben archivos completos, conservan bytes y no dejan temporales.
- Las notas crean slugs seguros, admiten carpetas, normalizan saltos de línea, listan de forma determinista, detectan conflictos de hash y se mueven a la papelera.
- Se rechazan recorrido de rutas, rutas absolutas, rutas de unidad de Windows, puntos/espacios finales y enlaces simbólicos que escapan.
- Los dibujos y lienzos validan JSON y extensiones, aplican el límite de 64 MiB, detectan conflictos de mtime, listan los más recientes primero y borran a la papelera.
- El análisis Markdown cubre frontmatter, encabezados, enlaces wiki, enlaces Markdown, etiquetas, alias, bloques de código y frontmatter malformado.
- La indexación FTS5 cubre reconstrucción, actualización incremental, borrado, búsqueda insensible a acentos, fragmentos escapados, backlinks, etiquetas, alias y datos de grafo.
- Las pruebas de propiedades protegen la serialización estable y la normalización de rutas.

### `souris-drive`

- La generación PKCE coincide con el vector de prueba RFC 7636.
- Las URL de autorización incluyen acceso offline, consentimiento, estado y PKCE S256.
- La validación de redirección loopback solo acepta `127.0.0.1` o `localhost` con puerto explícito y rechaza fragmentos, userinfo, HTTPS y otros hosts.
- Se cubren el análisis de tokens, la fusión tras refresco, el margen de expiración y la redacción de secretos.
- Las pruebas HTTP de Drive usan `wiremock` para listar, subir, actualizar, descargar, cambios, papelera, reintentos y errores.
- Las decisiones de sincronización cubren solo local, solo remoto, idéntico, cambios en un lado, conflictos en ambos, borrados, archivos remotos en papelera y respaldo por marcas de tiempo.
- Los nombres de conflicto son portables, limitados, saneados y únicos.
- Las pruebas de manifiesto y serialización usan instantáneas de `insta`.

### `src-tauri`

- Los helpers de comandos de vault, notas, dibujos, lienzos, búsqueda y backlinks se prueban con directorios temporales.
- El inicio restaura el último vault abierto y reconstruye un índice ausente.
- Un registro dañado se conserva antes de que la app empiece vacía.
- Se cubren ajustes de Drive, fusión de tokens, OAuth loopback, validación de selección y flujos de sincronización en memoria.
- Las pruebas de sincronización de Drive confirman que Git, caché, índice y papelera nunca se suben.

Las pruebas usan directorios temporales y nunca tocan un vault real ni el llavero.

## Pruebas del frontend

La suite del frontend usa Vitest con jsdom y Testing Library. Cubre:

- Resolución y persistencia del tema.
- Paridad de claves de idioma y comportamiento del idioma.
- Renderizado de botones, inputs, diálogos, tooltips, botones de icono y fragmentos.
- Comportamiento de la barra de título y la barra lateral, incluidos los menús de vault.
- Bienvenida, espacio de notas, lista de notas, editor, panel lateral, diálogos de crear/borrar y estados de guardado.
- Espacios de trabajo de dibujos y lienzos.
- Ajustes de colaboración, análisis de salas, construcción de URL y estados del diálogo de colaboración.
- Mapeo de la API de Drive, claves de error, helpers de selección, formato de bytes/fechas e interfaz del espacio de Drive.
- Análisis y serialización de escenas de dibujos y lienzos.
- Errores del límite de Tauri fuera del host de escritorio.

Simula la API de Tauri en lugar de invocar comandos reales en las pruebas de componentes. No dependas de la red, archivos reales, el llavero ni la carpeta personal del usuario.

## Pruebas del Worker

`infra/cloudflare/test/protocol.test.ts` prueba la capa pura del protocolo sin Miniflare ni un Durable Object en vivo:

- Validación de IDs de sala y extracción de rutas.
- Análisis JSON y códigos de cierre para mensajes inválidos, binarios y demasiado grandes.
- La validación de temas limita publicar y suscribirse al tema propio de la sala.
- Las actualizaciones de suscripción aplican el límite de temas.
- El fan-out incluye solo a los clientes suscritos.
- El límite de publicación usa una ventana fija.
- Los IDs de sala se extraen de las rutas de señalización.

Un despliegue en vivo todavía necesita una comprobación manual de la ruta del Worker, el enlace del Durable Object, la actualización WebSocket, el enrutado de Pages y el dominio propio.

## Comprobaciones de la página para compartir

`share` no tiene suite de pruebas unitarias. La CI ejecuta TypeScript y una compilación de producción, y sube `share/dist`. El análisis de salas de la página no tiene cobertura de Playwright todavía; haz comprobaciones manuales con dos navegadores después de cambiar algo.

## Comprobaciones manuales aún necesarias

- Crear, abrir, cambiar, mover, quitar y cerrar un vault en Windows y Linux.
- Confirmar que el marcador y las carpetas de contenido se crean en la ubicación esperada.
- Confirmar que los errores de permisos producen mensajes útiles.
- Cambiar temas e idiomas.
- Minimizar, maximizar, restaurar y cerrar desde la barra de título propia.
- Trabajar sin conexión y confirmar que las funciones locales siguen funcionando.
- Crear y editar notas, dibujos y lienzos con guardado automático y manejo de conflictos.
- Conectar una cuenta real de Google, conceder `drive.file`, subir, descargar, borrar y resolver cada tipo de conflicto.
- Desplegar el Worker y Pages en un dominio propio; unirse desde escritorio y navegador; comprobar reconexiones y limpieza por inactividad.
- Probar redes restrictivas con y sin TURN.
- Verificar archivos grandes y el límite de transferencia de 64 MiB.
- Verificar que las funciones de red opcionales están inactivas hasta activarlas explícitamente.

## Datos de prueba y privacidad

- Usa directorios temporales y nombres sintéticos.
- Nunca copies un vault real al repositorio ni a un fixture.
- Nunca confirmes tokens OAuth, claves de sala, notas personales, dominios de producción ni secretos de cliente.
- No hagas que las pruebas dependan de la carpeta personal del desarrollador ni del llavero del sistema.
- Limpia recursos temporales incluso cuando una prueba falle.
- Redacta secretos y contenido personal de la salida de fallos y las capturas.

## Resolución de problemas

| Síntoma                                                            | Causa probable                                                         | Acción                                                                              |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `pnpm test` no informa de pruebas                                  | Vitest no encuentra archivos que coincidan con su patrón.              | Confirma que los archivos terminan en `.test.ts` o `.test.tsx` y están bajo `src/`. |
| Una prueba de componente falla tras añadir comportamiento de Tauri | La prueba invoca el límite real de Tauri.                              | Simula el módulo de Tauri o prueba el comportamiento puro de la interfaz.           |
| Avisos de `act` en React                                           | Hay actualizaciones de estado fuera de los helpers de Testing Library. | Usa `findBy*`, `waitFor` o `userEvent`.                                             |
| `cargo test` no encuentra un manifiesto                            | No estás en la raíz del repositorio.                                   | Ejecútalo desde el directorio que contiene `Cargo.toml`.                            |
| Clippy informa de avisos                                           | Se introdujo un lint nuevo o código sin usar.                          | Corrige el aviso; la CI trata los avisos como errores.                              |
| Las pruebas de Drive intentan HTTP real                            | Una prueba no usa el cliente inyectado o el servidor simulado.         | Usa `wiremock` o el backend en memoria.                                             |
| `pnpm docs:check` informa de un enlace roto                        | Una ruta relativa o un par de archivos es incorrecto.                  | Corrige el enlace o añade el par de idioma que falta.                               |
| `pnpm i18n:check` informa de una clave ausente                     | Se actualizó un idioma sin el otro.                                    | Añade la clave a ambos archivos de idioma.                                          |
| La compilación de share avisa de chunks grandes                    | Excalidraw y las dependencias de diagramas son grandes.                | Es esperado; valora mejorar el code splitting sin cambiar el comportamiento.        |

Consulta [Desarrollo](development.md) para las convenciones y [Primeros pasos](getting-started.md) para la resolución de problemas de instalación.
