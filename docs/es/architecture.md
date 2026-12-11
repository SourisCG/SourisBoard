# Arquitectura

[README](../../README.es.md) · [English](../en/architecture.md) · **Español**

Esta página describe cómo está construida SourisBoard hoy y qué partes siguen en validación. No es una especificación de versión publicada.

## Propósito

SourisBoard es una app de escritorio local-first para notas, dibujos y lienzos. Un vault es una carpeta normal que se puede copiar, mover, respaldar o confirmar en Git. La copia en Google Drive y la colaboración entre pares son opcionales y nunca son necesarias para trabajar en local.

## Estado actual

| Área                                                                    | Estado                                                   |
| ----------------------------------------------------------------------- | -------------------------------------------------------- |
| Host de Tauri 2 y shell de React                                        | Implementado                                             |
| Ciclo de vida del vault y registro                                      | Implementado y probado                                   |
| Notas, dibujos y lienzos                                                | Implementado y probado                                   |
| Búsqueda SQLite FTS5, backlinks y etiquetas                             | Implementado y probado                                   |
| OAuth de Google Drive, sincronización selectiva y copias de conflicto   | Implementado; validación en vivo pendiente               |
| Colaboración Yjs, relay cifrado, página para compartir y Worker         | Implementado; validación de despliegue en vivo pendiente |
| AppImage/deb/NSIS sin firmar y flujo de publicación manual              | Implementado; firma y actualizador pendientes            |
| Pruebas de extremo a extremo y visuales con Playwright                  | No implementado                                          |
| Vista de grafo y Excalidraw dentro de notas                             | Vista de grafo implementada; dibujos en notas pendientes |

## Descripción general del sistema

```text
┌──────────────────────────────────────────────────────────────┐
│ Webview de Tauri                                             │
│ React + TypeScript + CSS Modules + Radix                     │
│ Notas (Milkdown Crepe), Dibujos (Excalidraw),                │
│ Lienzos (React Flow), espacio de Drive, Ajustes              │
└──────────────────────────┬───────────────────────────────────┘
                           │ Comandos y eventos de Tauri
┌──────────────────────────▼───────────────────────────────────┐
│ Backend en Rust                                              │
│ souris-core   vaults, notas, documentos, markdown, FTS5      │
│ souris-drive  OAuth PKCE, cliente de Drive, modelo de sync   │
│ src-tauri     comandos, llavero, loopback, sincronización    │
└──────────────┬──────────────────────────┬────────────────────┘
               │                          │
       Carpeta del vault          Directorios de config./datos
       archivos portables         registro, índice, estado Drive

Colaboración:
  app de escritorio ─┐
                     ├─ relay Yjs cifrado ── WebSocket
  página share ──────┘             │
                                   └─ wss://<domain>/sync/<roomId>
                                      Cloudflare Worker/Durable Object
```

El webview se encarga de la presentación y del estado de la interfaz. El backend en Rust se encarga del acceso a archivos, la persistencia, OAuth, la sincronización y el almacenamiento de credenciales. El frontend no escribe archivos del vault directamente.

## Componentes

### Frontend (`src/`)

- React 18 y TypeScript con configuración estricta del compilador.
- CSS Modules puros y tokens de diseño; sin framework de CSS.
- Primitivas de Radix UI para diálogos, menús desplegables y tooltips.
- `src/shared/lib/tauri.ts` encapsula el límite de comandos de Tauri y lanza `not_tauri` fuera del host de escritorio.
- `src/features/notes/notes.ts`, `src/shared/documents/documents.ts` y `src/features/drive/drive.ts` exponen clientes tipados de comandos y mapeo de errores.
- `src/features/graph/graph.ts`, `src/features/notes/drawingReferences.ts`, `src/features/canvas/canvasScene.ts` y `src/features/drawings/drawingScene.ts` llaman a Rust para el layout del grafo, el análisis de referencias Markdown y el parseo/serialización/mezcla de escenas cuando corren en Tauri, y usan sus implementaciones TypeScript fuera del host de escritorio.
- `src/features/drawings/collabSettings.ts` hidrata los ajustes de colaboración desde `get_app_settings` y los persiste mediante `save_app_settings` en Tauri; el almacenamiento local del navegador sigue siendo la fuente de verdad fuera de Tauri.
- `src/i18n` ofrece textos en inglés y español, detecta el idioma del sistema y usa español como respaldo para claves ausentes.
- `src/app` contiene el shell de la aplicación; `src/features` agrupa los módulos de dominio de notas, dibujos, lienzos, grafo, Drive, colecciones y bienvenida; `src/shared` contiene UI reutilizable, layout, documentos, hooks e infraestructura.
- Milkdown Crepe se carga de forma diferida para notas. Excalidraw se carga de forma diferida para dibujos. React Flow renderiza los lienzos.
- La barra de título propia usa los controles de ventana de Tauri y tiene un respaldo seguro en el navegador.

El estado propio de la interfaz, como el tema, el idioma, la identidad de colaboración y el servidor de colaboración, se guarda en el almacenamiento local del navegador. El contenido del vault permanece en el vault.

El frontend usa una estructura basada en funcionalidades:

```text
src/
  app/                        shell de la aplicación (App.tsx, estilos, pruebas)
  features/
    notes/                    espacio de notas, editor, paneles, diálogos y API de notas
    drawings/                 espacio y editor de dibujos, colaboración y helpers de escena
    canvas/                   espacio de lienzos, nodos y helpers de escena
    graph/                    espacio del grafo y API del grafo
    drive/                    espacio de Drive, tarjetas y API de Drive
    collections/              colecciones de favoritos y etiquetas
    onboarding/               flujo de bienvenida y laboratorio de UI
  shared/
    ui/                       Button, IconButton, Input, Dialog, Tooltip, SnippetText
    layout/                   TitleBar, Sidebar, CommandPalette, SettingsDialog, CloseGuardDialog
    documents/                lista de documentos, estado de guardado, diálogos y API
    hooks/                    useCloseGuard, useMediaQuery
    lib/                      tauri, theme, window, cx
  i18n/                       recursos de traducción
  styles/                     tokens de diseño y CSS global
  test/                       configuración de Vitest
  main.tsx                    punto de entrada de la aplicación
```

### Host de Tauri (`src-tauri/`)

El host está implementado en `src-tauri/src/lib.rs` y `src-tauri/src/drive/`. Resuelve el registro y el índice del vault desde el directorio de configuración de la app y los manifiestos de Drive desde el directorio de datos. También controla el acceso al llavero del sistema, el listener loopback de OAuth, la apertura del navegador y la ejecución de la sincronización de Drive. Los nuevos manejadores delegan el layout del grafo en `crates/souris-core/src/graph.rs` y los ajustes de colaboración en `crates/souris-core/src/settings.rs`, que es dueño del almacén atómico `settings.json`.

El contrato de comandos del frontend es:

| Grupo        | Comandos                                                                                                                                                                                                          |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vaults       | `get_default_vault_path`, `list_vaults`, `create_vault`, `open_vault`, `remove_vault`, `move_vault`, `get_active_vault`                                                                                           |
| Notas        | `list_notes`, `create_note`, `read_note`, `save_note`, `delete_note`                                                                                                                                              |
| Dibujos      | `list_drawings`, `create_drawing`, `read_drawing`, `save_drawing`, `delete_drawing`                                                                                                                               |
| Lienzos      | `list_canvases`, `create_canvas`, `read_canvas`, `save_canvas`, `delete_canvas`                                                                                                                                   |
| Índice       | `search_notes`, `get_backlinks`, `get_tags`                                                                                                                                                                       |
| Grafo        | `get_graph`, `get_graph_layout`                                                                                                                                                                                   |
| Escenas      | `parse_drawing_references`, `append_drawing_reference`, `parse_canvas_scene`, `serialize_canvas_scene`, `parse_drawing_scene`, `merge_drawing_scene_extras`                                                       |
| Ajustes      | `get_app_settings`, `save_app_settings`                                                                                                                                                                           |
| Google Drive | `drive_get_settings`, `drive_set_client_id`, `drive_connect`, `drive_disconnect`, `drive_status`, `drive_get_selection`, `drive_set_selection`, `drive_sync_now`, `drive_get_conflicts`, `drive_resolve_conflict` |

Los comandos de Drive emiten los eventos `drive://progress`, `drive://conflict`, `drive://done` y `drive://error`. Los errores cruzan el límite como códigos estables como `content_conflict`, `vault_not_found` y `missing_client_id`.

Las capacidades de Tauri se limitan a la ventana principal, la apertura de diálogos y las acciones de ventana de la barra de título propia. La política de seguridad de contenido permite assets locales, IPC y conexiones `wss:`; la política de desarrollo también permite tráfico local de Vite y WebSocket.

### Crates de Rust

| Crate          | Responsabilidad                                                                                                                                   | Estado       |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| `souris-core`  | Marcadores y ciclo de vida del vault, registro, notas, dibujos/lienzos, análisis Markdown, rutas seguras, escrituras atómicas, índice SQLite FTS5, layout del grafo (`graph.rs`), ajustes de colaboración (`settings.rs`) | Implementado |
| `souris-drive` | Ayudantes OAuth PKCE, cliente de Drive v3, manifiesto, decisiones puras de sincronización a tres bandas, nombres de conflicto, lápidas            | Implementado |
| `src-tauri`    | Comandos de Tauri para vaults, documentos, grafo, escenas y ajustes, almacén de tokens en llavero, OAuth loopback y orquestación de sincronización | Implementado |

El workspace de Cargo contiene `crates/souris-core`, `crates/souris-drive` y `src-tauri`. `souris-core` y `souris-drive` prohíben el código inseguro.

### Paquete de colaboración, página para compartir e infraestructura

- `packages/collab/` es el paquete TypeScript `@souris/collab`. Crea IDs y claves de sala, construye y analiza URL de sala, crea documentos Yjs, ejecuta el `RelayProvider` cifrado y enlaza elementos, archivos, presencia, punteros y modo de seguimiento de Excalidraw.
- `share/` es una página estática de React/Vite desplegada en Cloudflare Workers. Valida `/r/<roomId>#<roomKey>`, pide un nombre visible y se une a la misma sala Yjs sin instalar la app de escritorio.
- `infra/cloudflare/` es un Worker y el Durable Object `SyncRoom`. Atiende el relay cifrado en `/sync/:roomId`, hashea los IDs de sala con SHA-256 para `idFromName`, aplica límites de sala y de tasa, y limpia el almacenamiento de salas inactivas con alarmas. El Durable Object `SignalRoom` y la ruta `/signal/:roomId` se conservan para la ruta de señalización anterior.
- Los enlaces de sala tienen la forma `https://<domain>/r/<roomId>#<roomKey>`. El relay se conecta a `wss://<domain>/sync/<roomId>` en el mismo hostname. La clave permanece en el fragmento de la URL y nunca se envía a Pages ni al Worker.
- Los frames del relay son ciphertext AES-GCM de 256 bits. La clave de sala se deriva con PBKDF2-SHA256 (100.000 iteraciones) y una sal específica de la sala, así que el Worker solo retransmite frames cifrados opacos.
- Los recursos de Cloudflare y el dominio de producción no están configurados en el repositorio. Consulta [Colaboración](collaboration.md).

## Estructura del repositorio

| Ruta                            | Propósito                                                                            |
| ------------------------------- | ------------------------------------------------------------------------------------ |
| `src/`                          | Shell de la app, módulos de funcionalidades, UI/lib compartidas, i18n y estilos    |
| `src-tauri/`                    | Host de Tauri, capacidades, comandos Rust, gestor de Drive y OAuth                   |
| `crates/souris-core/`           | Vault, registro, notas, documentos, Markdown, índice FTS5, utilidades de archivos    |
| `crates/souris-drive/`          | OAuth, cliente de Drive, modelo de sincronización, manifiesto                        |
| `packages/collab/`              | Enlaces de sala, presencia, sesión y colaboración de Excalidraw                      |
| `share/`                        | Página estática de colaboración                                                      |
| `infra/cloudflare/`             | Worker y Durable Object de señalización                                              |
| `tests/e2e/`, `tests/visual/`   | Reservados para pruebas automáticas de escritorio y visuales                         |
| `scripts/`                      | `check-i18n.mjs` y `check-docs.mjs`                                                  |
| `docs/en/`, `docs/es/`          | Documentación bilingüe                                                               |
| `.github/workflows/ci.yml`      | Trabajos de web, share, Worker, Rust y seguridad                                     |
| `.github/workflows/release.yml` | Empaquetado manual de escritorio sin firmar y comprobaciones de artefactos           |
| `deny.toml`                     | Política de dependencias de Cargo usada por la CI                                    |

## Modelo de datos

### Marcador del vault

Cada vault contiene `.sourisboard/vault.json`.

| Campo           | Tipo   | Notas                                                               |
| --------------- | ------ | ------------------------------------------------------------------- |
| `id`            | string | UUID v4, creado una sola vez                                        |
| `name`          | string | Nombre visible, sin espacios en los extremos, máximo 120 caracteres |
| `formatVersion` | number | Actualmente `1`                                                     |

La validación rechaza IDs inválidos, versiones de formato no soportadas, JSON malformado, separadores de ruta, bytes NUL y espacios al principio o al final del nombre. El marcador se escribe de forma atómica y termina con un salto de línea. El marcador y las carpetas de contenido no pueden ser enlaces simbólicos que escapen del vault.

### Contenido del vault

```text
mi-vault/
  .sourisboard/vault.json
  notes/*.md
  drawings/*.excalidraw
  canvases/*.canvas.json
  assets/
  .trash/
```

- Las notas son Markdown UTF-8 normalizado a LF, con un bloque YAML opcional al principio.
- Los dibujos son escenas JSON de Excalidraw.
- Los lienzos son objetos JSON con `nodes` y `edges`.
- Assets contiene medios referenciados y no se indexa.
- `.trash/<marca-de-tiempo>/...` contiene notas, dibujos y lienzos borrados. La carpeta se crea de forma perezosa con el primer borrado.

Crear un vault crea `.sourisboard/`, `notes/`, `drawings/`, `canvases/` y `assets/`. `.trash/` no se crea hasta que hace falta.

### Notas

- Las notas nuevas se colocan en `notes/` o en una carpeta opcional relativa al vault y empiezan con `# Título`.
- Los títulos se convierten en slugs: normalizados NFKC, en minúsculas, seguros para Windows, limitados a 120 caracteres y deduplicados con `-2`, `-3`, etc.
- Las lecturas y escrituras rechazan rutas absolutas, `..`, bytes NUL, dos puntos de flujo de datos alternativo, puntos/espacios finales, rutas de nota que no sean `.md` y enlaces simbólicos que resuelvan fuera del vault.
- El guardado normaliza BOM y CRLF/CR a LF. El hash devuelto es BLAKE3 sobre el texto normalizado.
- Los conflictos de guardado usan el hash de contenido esperado. Una discrepancia devuelve `content_conflict` y no escribe nada.
- El borrado mueve la nota a `.trash/<marca-de-tiempo>/<ruta-original>`.
- La lista de notas incluye archivos Markdown en cualquier parte del vault excepto directorios ocultos y enlaces simbólicos, ordenados por ruta.

Los datos analizados de una nota incluyen título, cuerpo, frontmatter, enlaces (`[[wiki]]`, enlaces Markdown a notas y enlaces a assets), etiquetas (`#etiqueta` y `tags` del frontmatter), alias y encabezados. Se ignoran los bloques y el código en línea.

### Dibujos y lienzos

- `FileDocumentService` maneja ambos formatos con una implementación compartida de rutas seguras y escrituras atómicas.
- Los dibujos usan `drawings/` y `.excalidraw`; los lienzos usan `canvases/` y `.canvas.json`.
- Los dibujos nuevos contienen `{"type":"excalidraw","version":2,"source":"sourisboard","elements":[],"appState":{},"files":{}}`.
- Los lienzos nuevos contienen `{"nodes":[],"edges":[]}`.
- El contenido debe ser JSON válido y como máximo de 64 MiB.
- Los conflictos de guardado usan la hora de modificación esperada.
- El borrado mueve el archivo a `.trash/`.

### Registro de vaults

El registro vive fuera del vault en el directorio de configuración de la app, en `vaults.json`.

- Versión del esquema `1`.
- Los registros contienen `id`, `name`, `path`, `createdAt` y `lastOpenedAt`.
- Las fechas usan RFC 3339 con milisegundos en UTC.
- Los registros se ordenan por apertura más reciente, luego por nombre y luego por ID.
- Un registro ausente se trata como vacío.
- Las escrituras son atómicas y deterministas.
- Un registro dañado se conserva como `vaults.json.corrupt-<marca-de-tiempo>` antes de que la app empiece con un registro vacío.
- El vault abierto más recientemente se restaura al iniciar si todavía se abre y su índice se inicializa.

### Índice de búsqueda

El índice SQLite FTS5 vive fuera del vault en `indexes/<blake3(id-de-vault)>.sqlite3`, en el directorio de configuración de la app. El ID del vault se hashea antes de usarse como nombre de archivo.

- Versión del esquema `1`.
- Tablas: `notes`, `links`, `tags`, `aliases`, `headings` y la tabla de contenido externo `notes_fts`.
- El tokenizador es `unicode61 remove_diacritics 2`, así que la búsqueda no distingue mayúsculas ni acentos.
- Los fragmentos se escapan como HTML y solo se renderizan las etiquetas `<mark>` añadidas por SourisBoard.
- El índice se reconstruye cuando falta, está vacío o no contiene notas.
- Las operaciones de notas actualizan el índice de forma incremental.
- Los cambios externos de archivos no se vigilan, así que una nota editada fuera puede no ser buscable hasta una reconstrucción. La vigilancia de archivos está pendiente.
- En Unix, el directorio del índice se crea con permisos `0700` y el archivo de base de datos con `0600` cuando es posible.
- El índice es estado reconstruible. Borrarlo no borra archivos del usuario.

### Estado de Drive

- `drive.json` en el directorio de configuración de la app guarda el ID de cliente OAuth, el correo de la cuenta, el ID de la carpeta raíz, la cuota, la última sincronización, la selección y los conflictos sin resolver.
- `drive/<id-de-vault-seguro>.sqlite3` en el directorio de datos de la app guarda el manifiesto, los estados base y las lápidas de un vault.
- Los tokens OAuth se guardan en el llavero del sistema operativo bajo el servicio `sourisboard-drive`, no en ninguno de esos archivos.
- La sincronización compara hashes MD5 y horas de modificación. Nunca escribe estado de Drive dentro del vault.

### Ajustes de colaboración

`crates/souris-core/src/settings.rs` guarda la URL del servidor de colaboración y la identidad local en `settings.json`, dentro del directorio de configuración de la app.

- Las claves usan camelCase: `collabBaseUrl` y `collabIdentity`.
- `collabIdentity` contiene un `id` estable, un `name` visible limitado a 40 caracteres y un `color` hexadecimal.
- Los ajustes nuevos generan una identidad invitada y una URL de servidor `null`.
- Las escrituras son atómicas. Un archivo dañado se conserva como `settings.json.corrupt-<marca-de-tiempo>` y se reemplaza por valores recuperados.
- La capa de Tauri expone el archivo como `get_app_settings` / `save_app_settings` con los campos `baseUrl` e `identity`; el webview replica los mismos valores en el almacenamiento local.

## Modelo de escritura y recuperación

`souris-core` escribe archivos mediante un helper atómico compartido:

1. Crea un archivo temporal en el directorio de destino.
2. Escribe el contenido completo.
3. Vacía y sincroniza el archivo.
4. Lo renombra sobre el destino.
5. En Unix, sincroniza el directorio padre con el mejor esfuerzo posible.

Esto evita marcadores, notas, documentos y registros escritos a medias. El JSON del registro y del marcador se serializa de forma determinista y termina con un salto de línea.

La creación de un vault permite un directorio existente y no vacío, lo que hace posible convertir un checkout de Git en un vault. Un marcador existente se rechaza. Mover un vault copia el contenido a un directorio temporal privado, verifica tipos de archivo y hashes BLAKE3, lo sincroniza, lo renombra a su lugar, vuelve a abrir y validar el destino y solo entonces elimina el origen. El marcador y el ID nunca se reescriben.

## Flujos principales

### Crear, abrir y restaurar un vault

La interfaz elige una ruta, valida el nombre, crea el marcador y las carpetas de contenido, registra el vault y abre los servicios de notas, dibujos, lienzos e índice. Abrir una carpeta existente valida el marcador y la versión de formato. Al iniciar se restaura el registro abierto más recientemente.

### Mover, quitar y cerrar un vault

Mover valida el destino, copia y verifica el vault, actualiza la ruta del registro y activa la nueva ubicación. Quitar elimina solo la entrada del registro y desactiva el vault si está activo. Cerrar desactiva el estado de la app sin eliminar la entrada del registro.

### Notas

El frontend lista notas, lee una nota y su hash, guarda automáticamente con el hash esperado y actualiza los metadatos de búsqueda. Crear, guardar y borrar actualizan el índice. La búsqueda devuelve resultados ordenados con fragmentos escapados. Los backlinks resuelven enlaces wiki, enlaces Markdown, títulos, alias y nombres de archivo.

### Dibujos y lienzos

El frontend lista documentos, lee JSON y guarda automáticamente con la hora de modificación esperada. Los dibujos se abren en Excalidraw; los lienzos en React Flow. Las tarjetas del lienzo guardan un `type`, una `position` y `data` con título y ruta relativa al vault. Abrir un documento enlazado guarda primero el lienzo.

### Google Drive

El usuario guarda un ID de cliente OAuth, se conecta mediante un flujo PKCE loopback y concede `drive.file`. El host guarda los tokens en el llavero, busca o crea la carpeta `SourisBoard` en Mi unidad, lista el árbol remoto, calcula decisiones con el estado local, remoto y base, y aplica subidas, descargas, borrados y copias de conflicto. El manifiesto se actualiza después de la ejecución. La sincronización es manual y transfiere como máximo 64 MiB por archivo en memoria.

### Colaboración en vivo

La app de escritorio o la página para compartir crea un documento Yjs y una sesión cifrada de `RelayProvider`. La clave de sala se deriva con PBKDF2-SHA256 a una clave AES-GCM, y cada frame del relay se cifra antes de salir del cliente. El relay se conecta a la ruta `wss://<host>/sync/<roomId>` del Worker en el mismo hostname que la página, así que los pares sincronizan elementos, archivos y presencia de Excalidraw a través del Worker sin exponer texto plano. La página para compartir no tiene acceso al vault ni a Drive. El Worker solo guarda metadatos de sala para la limpieza de inactividad y no puede descifrar las cargas porque nunca recibe la clave de sala.

## Límites de seguridad

- El webview nunca escribe archivos del vault directamente; todas las operaciones de archivos cruzan comandos de Tauri.
- Rust valida rutas relativas al vault, rechaza escapes y enlaces simbólicos que escapan, y mantiene el estado de la app fuera del vault.
- El contenido no confiable de las notas solo se analiza para metadatos. Los fragmentos de búsqueda y backlinks se escapan como HTML antes de renderizarse.
- Drive usa el permiso mínimo `drive.file`, PKCE S256, validación de redirección loopback, validación de estado y tokens en el llavero. No requiere secreto de cliente.
- La sincronización de Drive se aborta antes de aplicar un plan cuando el escaneo local está incompleto o cuando los borrados remotos superan la protección contra borrados masivos, limita cada transferencia a 64 MiB con un límite agregado por ejecución y conserva los cambios locales detectados durante una descarga como copias de conflicto.
- Los enlaces de colaboración deben usar HTTPS salvo en desarrollo en localhost, mantener la clave de sala en el fragmento de la URL y coincidir con el host del servidor configurado. Se rechazan las URL inseguras, los enlaces con `?key=` y las invitaciones de otro host.
- Las claves de colaboración permanecen en el fragmento de la URL y nunca se envían al relay. Los clientes derivan una clave AES-GCM de 256 bits con PBKDF2-SHA256, una sal específica de la sala y 100.000 iteraciones; el Worker solo retransmite frames cifrados opacos.
- El Worker limita el tamaño de mensaje, las salas, las conexiones y la tasa de frames, y no registra cargas ni claves de sala.
- Las auditorías de dependencias de JavaScript y Rust están limpias para el árbol actual.
- Las afirmaciones de seguridad completas y la verificación pendiente están en [SECURITY.es.md](../../SECURITY.es.md).

## Trabajo pendiente

El siguiente trabajo no está completo de forma intencionada:

- Firma de código, notarización o firma equivalente por plataforma, actualizador y versión pública.
- Pruebas de extremo a extremo y de regresión visual con Playwright.
- Dibujos de Excalidraw incrustados dentro de notas.
- Renombrar/mover notas y vigilancia de cambios externos.
- Pantallas de colección de Favoritos y Etiquetas.
- Validación en vivo con una cuenta real de Google, un dominio desplegado en Cloudflare y TURN.
- Una revisión dedicada de autorización de colaboración, manejo de claves y controles de abuso.

## Documentos relacionados

- [Primeros pasos](getting-started.md)
- [Guía de usuario](user-guide.md)
- [Desarrollo](development.md)
- [Pruebas](testing.md)
- [Colaboración](collaboration.md)
- [Google Drive](google-drive.md)
- [Hoja de ruta](roadmap.md)
- [Política de seguridad](../../SECURITY.es.md)
