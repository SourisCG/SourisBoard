# Registro de cambios

Todos los cambios notables de SourisBoard se documentan en este archivo.

El formato se basa en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y este proyecto sigue [Versionado Semántico](https://semver.org/lang/es/).

La última versión publicada es `1.2.0` (2026-12-14). La sección `Unreleased` refleja los cambios posteriores a esa versión.

## [Unreleased]

## [1.2.0] - 2026-12-14

### Añadido

- **Hooks de aplicación:** Extraídos `useAppDriveSync` y `useAppShortcuts` en `src/app/` para mantener la orquestación raíz clara y modular.

### Cambiado

- **Arquitectura Rust:** Divididos los módulos grandes de un solo archivo en submódulos por carpeta con archivos `mod.rs` dedicados únicamente a declarar y re-exportar (`src-tauri/src/drive/sync/`, `crates/souris-core/src/documents/`, `crates/souris-core/src/index/`, `crates/souris-core/src/markdown/`, `crates/souris-drive/src/drive/`).
- **Pruebas unitarias en Rust:** Extraídos todos los bloques `#[cfg(test)] mod tests` fuera de los archivos de producción hacia archivos dedicados en `unit_tests/` dentro de `crates/` y `src-tauri/`.
- **Arquitectura frontend:** Organizados `src/features/notes/`, `src/features/drawings/`, `src/features/canvas/` y `src/features/drive/` en subcarpetas claras (`api/`, `components/`, `dialogs/`, `editor/`, `hooks/`, `lib/`, `markdown/`), y movido `TextNodeChangeContext` a `CanvasNodeContext.ts` para eliminar el último aviso de ESLint.
- **Pruebas unitarias de frontend y paquetes:** Movidas todas las pruebas unitarias y utilidades de configuración fuera de `src/`, `packages/collab/src/` y `share/src/` hacia `tests/unit/`, `tests/setup/`, `packages/collab/tests/` y `share/tests/`.
- **Lint y dependencias:** Ampliada la cobertura de ESLint a `packages/collab`, `infra/cloudflare` y `vite.config.ts`, eliminados imports sin uso y la dependencia no utilizada `nanoid`, y actualizadas dependencias compatibles minor/patch de JavaScript y Rust (`Cargo.lock` y `pnpm-lock.yaml`).
- **Colaboración:** Usa siempre el servidor de colaboración predeterminado integrado (`https://sourisboard.souriscg.dev`, o `VITE_COLLAB_BASE_URL` en compilación) e ignora cualquier URL personalizada guardada anteriormente.

### Eliminado

- **Ajustes:** Eliminado el campo manual **Servidor de colaboración** del diálogo de Ajustes, conservando **Identidad de colaboración** (nombre visible y color).
- **Herramientas:** Eliminado el workflow nocturno de regresión visual (`.github/workflows/visual-nightly.yml`), las capturas base (`tests/visual/`) y los scripts `test:visual`.

## [1.1.0] - 2026-12-14

### Añadido

- **Indicador de Drive en la barra de título:** Indicador compacto estilo VS Code (`0↓ 1↑`) en la barra de título con menú rápido para **Sincronizar (Traer y Subir)**, **Traer de Drive**, **Subir a Drive**, **Comprobar cambios** y **Abrir Google Drive**, respaldado por comprobaciones silenciosas de solo lectura y acciones en la Paleta de comandos.
- **Controles de Google Drive:** Botones explícitos para **Traer**, **Subir**, **Comprobar** y **Sincronizar**, con lista de cambios pendientes, descarga por archivo individual y nota clara sobre la regla segura de copias de conflicto.
- **Importación de vaults remotos:** Descubrimiento de vaults existentes en `Mi unidad / SourisBoard` con el diálogo **Traer a este equipo** para elegir `Documents/SourisBoard/<NombreDelVault>` o una carpeta personalizada.
- **Refresco automático de tableros:** Recarga automática de Notas, Dibujos y Lienzos (y actualización del índice de búsqueda para archivos `.md` descargados) cuando Google Drive descarga cambios.
- **Eliminación en tableros:** Opción de eliminar en los paneles de Dibujos y Lienzos (menú contextual, menú de acciones de la fila y tecla `Delete` cuando el foco está en la lista).
- **Atajos de teclado estilo VS Code:**
  - Exploradores de archivos (Notas, Dibujos, Lienzos): `Ctrl+C`/`Ctrl+X`/`Ctrl+V` para copiar, cortar y pegar elementos entre carpetas, además de `Delete` sobre elementos o carpetas enfocadas.
  - Lienzos: `Ctrl+C`/`Ctrl+X`/`Ctrl+V`, `Ctrl+D` (duplicar), `Ctrl+A` (seleccionar todo) y `Ctrl+N` (nuevo lienzo).
  - Editor de notas: `Alt+ArrowUp`/`Alt+ArrowDown` (mover bloque), `Ctrl+Shift+K` (eliminar bloque) y `Ctrl+D` (duplicar bloque).
  - Dibujos: `Ctrl+S` (guardar) y `Ctrl+N` (nuevo dibujo).
  - Navegación global: `Ctrl+Shift+P` (Paleta de comandos con `ArrowUp`/`ArrowDown`), `Ctrl+,` (Ajustes), `Ctrl+Shift+E` (mostrar/ocultar el panel de lista activo) y `Ctrl+1`–`Ctrl+6` (cambiar de sección).

### Cambiado

- **Estructura del backend de Drive:** Refactorizado `src-tauri/src/drive/` para que `mod.rs` solo declare submódulos y re-exporte `DriveManager`, separando los DTOs/eventos (`dto.rs`), `DriveManager` (`manager.rs`) y los comandos de Tauri (`commands.rs`).
- **Manejo de teclado:** Corregido el listener duplicado en `App.tsx` para que `Ctrl+\` muestre u oculte la barra lateral de forma fiable junto con los nuevos atajos.

### Eliminado

- **Documentación y flujo de publicación:** Eliminadas las menciones a una compilación planeada para macOS.

## [1.0.0] - 2026-12-13

### Añadido

- **Shell de escritorio y ciclo de vida de vaults:** Host de Tauri 2 y shell React/TypeScript con barra de título propia, CSS Modules, primitivas de Radix, temas claro/oscuro, interfaz inglés/español, diálogos nativos mediante el portal de Linux (`GTK_USE_PORTAL=1`), composición Wayland acelerada por GPU, menú organizado `VaultsDialog` (búsqueda, orden Reciente/A-Z, quitar del registro), restauración al iniciar, registro externo con conservación de registros dañados y movimientos verificados entre sistemas de archivos.
- **Notas Markdown y búsqueda local:** Editor Milkdown Crepe con tablas estilo GitHub, bloques de código, citas, diagramas Mermaid, mapas GeoJSON, subida de imágenes/vídeos, embeds de YouTube/Vimeo solo HTTPS, referencias a Excalidraw, borrado recuperable e índice externo SQLite FTS5 con búsqueda insensible a acentos, fragmentos escapados, backlinks, etiquetas, alias y grafo de enlaces.
- **Dibujos y lienzos:** Dibujos `.excalidraw` con Excalidraw y tableros `.canvas.json` con React Flow, tarjetas de notas/dibujos, conexiones, árboles de carpetas colapsables estilo VS Code, subcarpetas anidadas, arrastrar/soltar y movimiento de documentos a la raíz.
- **Colaboración en vivo:** Paquete `@souris/collab` sobre Yjs/WebRTC, diálogo de escritorio para crear/unirse, página estática `share` y servicio de señalización en Cloudflare Worker/Durable Object.
- **Integración con Google Drive:** OAuth PKCE loopback (`drive.file`), tokens en el llavero del sistema operativo con refresco automático, cliente OAuth integrado o personalizado, confirmación por vault, carpetas dedicadas `Mi unidad / SourisBoard / <NombreDelVault>`, sincronización bidireccional selectiva, copias de conflicto con resolución conservar-local/conservar-remoto/conservar-ambos y propagación conservadora de borrados.
- **Empaquetado, CI y documentación:** Empaquetado para Fedora COPR (`sourisboard.spec`, lanzador `.desktop`, metadatos AppStream, `.copr/Makefile` con verificación SHA-256), trabajos de CI (web, share, Worker, Rust, auditorías de seguridad, `cargo-deny`), pruebas unitarias/integración/propiedades/HTTP simulado/Playwright, scripts de paridad i18n/documentación y documentación bilingüe.

### Cambiado

- **Bienvenida y rendimiento:** Pantalla de inicio simplificada y mejoras importantes de rendimiento en Notas, Dibujos, Lienzos, watcher del vault y `share` (reutilización de editores, workspaces persistentes, detección de escena sin asignaciones e incremental en Yjs).
- **Seguridad en persistencia:** Las notas, dibujos y lienzos usan escrituras atómicas y guardado automático con detección de conflictos en lugar de reemplazar archivos directamente.

### Corregido

- **Integridad de datos:** Los cambios sin guardar en notas y dibujos se guardan antes de cambiar de sección o cerrar la ventana cuando es posible; los conflictos de contenido se muestran en lugar de sobrescribir en silencio; las rutas rechazan recorrido y enlaces simbólicos inseguros; los registros dañados se conservan.

### Seguridad

- **Endurecimiento:** OAuth PKCE S256 con redirecciones solo loopback, validación estricta de URL `https://accounts.google.com`, almacenamiento de tokens en el llavero, CSP y capacidades restringidas en Tauri, límites de tamaño en assets base64, embeds de vídeo con `sandbox`, mosaicos OpenStreetMap con `no-referrer`, claves de sala en el fragmento `#` con señalización y-webrtc cifrada y límites de mensajes/conexiones/tasa en el Worker.

[Unreleased]: https://github.com/SourisCG/SourisBoard/compare/v1.2.0...HEAD
[1.2.0]: https://github.com/SourisCG/SourisBoard/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/SourisCG/SourisBoard/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/SourisCG/SourisBoard/releases/tag/v1.0.0
