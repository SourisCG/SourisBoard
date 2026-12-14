# Registro de cambios

Todos los cambios notables de SourisBoard se documentan en este archivo.

El formato se basa en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y el proyecto pretende usar [Versionado Semántico](https://semver.org/lang/es/) cuando existan versiones publicadas.

La última versión publicada es `1.1.0` (2026-12-14). La sección `Unreleased` refleja los cambios posteriores a esa versión.

## [Unreleased]

## [1.1.0] - 2026-12-14

### Añadido

- Indicador compacto estilo VS Code de sincronización con Google Drive (`↻ 0↓ 1↑`) en la barra de título con menú rápido para **Sincronizar (Traer y Subir)**, **Traer de Drive**, **Subir a Drive**, **Comprobar cambios** y **Abrir Google Drive**, respaldado por comprobaciones silenciosas en segundo plano de solo lectura (al abrir el vault, periódicamente mientras está visible, tras sincronizar y con debounce tras cambios locales) y acciones en la Paleta de comandos.
- Controles explícitos para **Traer**, **Subir**, **Comprobar** y **Sincronizar** en la vista de Google Drive, con lista de cambios pendientes, descarga por archivo individual y una nota clara sobre la regla segura de copias de conflicto.
- Descubrimiento de vaults remotos en `Mi unidad / SourisBoard` con el diálogo **Traer a este equipo** para elegir la ubicación predeterminada (`Documents/SourisBoard/<NombreDelVault>`) o seleccionar otra carpeta.
- Recarga automática de Notas, Dibujos y Lienzos (y actualización del índice de búsqueda para archivos `.md` descargados) cuando Google Drive descarga archivos.
- Opción de eliminar en los paneles de Dibujos y Lienzos (menú contextual, menú de acciones de la fila y tecla `Delete` cuando el foco está en la lista).
- Atajos de teclado estilo VS Code:
  - Exploradores de archivos (Notas, Dibujos, Lienzos): `Ctrl+C`/`Ctrl+X`/`Ctrl+V` para copiar, cortar y pegar elementos entre carpetas, además de `Delete` sobre elementos o carpetas enfocadas.
  - Lienzos: `Ctrl+C`/`Ctrl+X`/`Ctrl+V`, `Ctrl+D` (duplicar), `Ctrl+A` (seleccionar todo) y `Ctrl+N` (nuevo lienzo).
  - Editor de notas: `Alt+ArrowUp`/`Alt+ArrowDown` (mover bloque), `Ctrl+Shift+K` (eliminar bloque) y `Ctrl+D` (duplicar bloque).
  - Dibujos: `Ctrl+S` (guardar) y `Ctrl+N` (nuevo dibujo).
  - Navegación global: `Ctrl+Shift+P` (Paleta de comandos con navegación por `ArrowUp`/`ArrowDown`), `Ctrl+,` (Ajustes), `Ctrl+Shift+E` (mostrar/ocultar el panel de lista activo) y `Ctrl+1`–`Ctrl+6` (cambiar de sección).

### Cambiado

- Refactorizado `src-tauri/src/drive/` para que `mod.rs` solo declare submódulos y re-exporte `DriveManager`, separando los DTOs/eventos (`dto.rs`), `DriveManager` (`manager.rs`) y los comandos de Tauri (`commands.rs`).
- Corregido el listener duplicado de teclado en `App.tsx` para que `Ctrl+\` muestre u oculte la barra lateral de forma fiable junto con los nuevos atajos estilo VS Code.

### Eliminado

- Eliminadas las menciones a una compilación planeada para macOS en la documentación y en los avisos del flujo de publicación.

## [1.0.0] - 2026-12-13

### Añadido

- Confirmación por vault antes de sincronizar con Google Drive y carpeta dedicada `Mi unidad / SourisBoard / <NombreDelVault>` para no mezclar vaults ni ensuciar Drive.
- Árbol de carpetas colapsable estilo VSCode, subcarpetas anidadas y arrastrar/soltar en Notas, Dibujos y Lienzos.
- Empaquetado para Fedora COPR (`packaging/fedora/sourisboard.spec`, lanzador `.desktop`, metadatos AppStream y `.copr/Makefile`).
- Soporte de explorador de archivos nativo en Linux (`GTK_USE_PORTAL=1`) y renderizado acelerado por GPU en Wayland.
- Endurecimiento de seguridad: validación previa de tamaño base64 al guardar assets, verificación estricta de URL `https://accounts.google.com` al abrir OAuth, embeds de video externos solo por `https://` e iframes con `sandbox`.
- Los ajustes de Drive permiten usar el cliente OAuth integrado o un ID y secreto de cliente propios. Las credenciales propias se guardan juntas en el llavero del sistema y ninguno de los dos valores se vuelve a mostrar después de guardarlo.
- Menú organizado de Vaults (`VaultsDialog`) en la pantalla de inicio, la barra de título y la barra lateral: búsqueda, orden Reciente/A-Z, lista desplazable para muchos vaults y quitar del registro.
- Manejo de raíz estilo VSCode en Notas, Dibujos y Lienzos: crear en la raíz y mover archivos a la raíz o entre carpetas con arrastrar/soltar, menú contextual o diálogo de mover.
- La construcción de COPR ahora falla si el SHA-256 no coincide o falta; los mosaicos de OpenStreetMap se piden con `no-referrer`; se quitaron datos de contacto personales de los metadatos de empaquetado.

- Host de escritorio Tauri 2 y shell de React/TypeScript con barra de título propia, CSS Modules, primitivas de Radix, temas claro/oscuro e interfaz en inglés/español.
- Ciclo de vida del vault: crear, abrir, detectar, mover, quitar del registro, cerrar, restaurar al iniciar, registro externo, conservación de registros dañados y movimientos verificados entre sistemas de archivos.
- Notas Markdown con Milkdown Crepe, carpetas opcionales, nombres slug seguros, guardado automático, detección de conflictos por hash, borrado recuperable y atajos de teclado.
- Búsqueda SQLite FTS5 fuera del vault con coincidencia insensible a acentos, fragmentos escapados, backlinks, etiquetas, alias y encabezados.
- Dibujos de Excalidraw guardados como archivos `.excalidraw`, con guardado automático, validación JSON, detección de conflictos y papelera.
- Lienzos de React Flow guardados como archivos `.canvas.json`, con tarjetas de notas/dibujos, conexiones, borrado de selección y apertura de documentos enlazados.
- Colaboración en vivo sobre dibujos: paquete `@souris/collab` de salas y sesión Yjs/WebRTC, enlace de Excalidraw, presencia y modo de seguimiento, diálogo de escritorio para crear/unirse, URL y códigos de sala y página estática para compartir.
- Servicio de señalización Cloudflare Worker y Durable Object con el protocolo y-webrtc, hashing de salas, límites de conexión y tasa, limpieza por inactividad y pruebas de protocolo.
- Integración con Google Drive: OAuth PKCE loopback con `drive.file`, tokens en el llavero del sistema operativo, refresco de tokens, sincronización bidireccional selectiva, espacio de Drive, copias de conflicto, resolución conservar-local/conservar-remoto/conservar-ambos y propagación conservadora de borrados.
- Manifiesto y ajustes de sincronización de Drive fuera del vault, con exclusión de Git, caché, papelera, índices y rutas temporales.
- Conjunto de documentación bilingüe: README, guía de usuario, primeros pasos, arquitectura, desarrollo, pruebas, colaboración, Google Drive, hoja de ruta, contribución, seguridad y registro de cambios.
- Trabajos de CI para web (Ubuntu y Windows), share, Worker, formato/Clippy/pruebas de Rust, auditoría de JavaScript, auditoría RustSec y comprobaciones de política con cargo-deny.
- Política de dependencias `deny.toml` para avisos, prohibiciones, licencias y fuentes.
- Pruebas de frontend, Rust, host, Worker, propiedades, instantáneas y HTTP simulado; scripts de paridad de idiomas y documentación.

### Cambiado

- Pantalla de inicio simplificada sin texto genérico, dejando acciones principales y resúmenes breves de funcionamiento.
- Mejoras importantes de rendimiento en Notas, Dibujos, Lienzos, watcher del vault y la app web `share` (reutilización de editores, workspaces persistentes, detección de escena sin asignaciones, sincronización incremental en Yjs y menos re-renders).

- La app de escritorio ya se puede ejecutar desde el código con `pnpm tauri dev`; el frontend está conectado al puente de comandos de Tauri.
- La barra lateral del vault ahora permite cambiar, crear, abrir, mover, quitar y cerrar vaults.
- Las notas, dibujos y lienzos usan escrituras atómicas y guardado automático con detección de conflictos en lugar de reemplazar archivos directamente.
- La documentación refleja el stack implementado, la configuración manual de Google Cloud y Cloudflare, los recuentos actuales de pruebas y el trabajo de publicación pendiente.

### Corregido

- Los cambios de notas y dibujos se guardan antes de cambiar de sección o cerrar la ventana cuando es posible.
- Los conflictos de contenido se muestran en lugar de sobrescribir en silencio archivos cambiados en disco.
- Las rutas de vault y documentos rechazan recorrido, enlaces simbólicos inseguros y segmentos de ruta inválidos de la plataforma.
- Los registros dañados se conservan en lugar de descartarse.
- Endurecimiento de dependencias de Rust y JavaScript, incluida la eliminación de avisos conocidos anteriores.

### Seguridad

- Se añadieron OAuth PKCE S256, validación de estado, redirecciones solo loopback, tokens en el llavero y redacción de tokens para Google Drive.
- Se añadieron protecciones de rutas y enlaces simbólicos para vaults, notas, dibujos, lienzos y movimientos.
- Se añadieron CSP y restricciones de capacidades de Tauri.
- Se añadió el manejo de la clave de sala en el fragmento de la URL y el cifrado de señalización de y-webrtc.
- Se añadieron límites de mensajes, temas, conexiones, tasa e inactividad en el Worker.
- Se añadieron auditorías de dependencias y comprobaciones de política cargo-deny en la CI.
- Los instaladores, la firma de código, la firma del actualizador, la validación en vivo de Google/Cloudflare/TURN y la revisión de seguridad de extremo a extremo siguen pendientes.
