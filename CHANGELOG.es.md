# Registro de cambios

Todos los cambios notables de SourisBoard se documentan en este archivo.

El formato se basa en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y el proyecto pretende usar [Versionado Semántico](https://semver.org/lang/es/) cuando existan versiones publicadas.

Todavía no se ha publicado ninguna versión. La sección `Unreleased` refleja el estado actual del desarrollo y puede cambiar sin aviso.

## [Unreleased]

### Añadido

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
