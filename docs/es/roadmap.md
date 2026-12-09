# Hoja de ruta

[README](../../README.es.md) · [English](../en/roadmap.md) · **Español**

Esta hoja de ruta describe el orden previsto del trabajo. No es una promesa de publicación y no contiene fechas. Las prioridades pueden cambiar a medida que se valida la base.

## Leyenda de estados

- **Hecho**: la base existe en el repositorio y está cubierta por pruebas o comprobaciones cuando corresponde. No significa necesariamente que se haya publicado a usuarios.
- **En curso**: trabajo activo, no terminado.
- **Planeado**: diseñado a alto nivel, sin implementar.
- **Aplazado**: requiere una decisión o configuración externa antes de implementarse.

SourisBoard está actualmente en la **Fase 0**. No existe una versión estable.

## Fase 0: Base (en curso)

### Hecho

- Decisiones de producto y arquitectura documentadas.
- Conjunto de documentación bilingüe inglés/español.
- Base de diseño del frontend: tokens, componentes básicos, temas, barra de título propia, pantallas de bienvenida y espacio de trabajo.
- Textos de interfaz en inglés y español con detección de idioma y respaldo en español.
- Primitivas de vault y registro en `souris-core`: marcadores, crear/abrir/detectar/mover, escrituras atómicas deterministas, registro externo y pruebas.
- Comprobaciones del repositorio para paridad de idiomas y pares de documentación.

### En curso

- Punto de entrada y app completa del frontend.
- Host de Tauri 2, capacidades y puente de comandos Rust.
- Estabilización de lint y compilación del frontend.
- Base del flujo de CI para comprobaciones web y de Rust.
- Flujo de vault de extremo a extremo desde la interfaz.

### Criterios de salida

- La app de escritorio arranca desde el código fuente.
- El frontend y el límite de comandos de Tauri están conectados.
- Crear, abrir y mover un vault funcionan de extremo a extremo.
- `pnpm build`, `pnpm lint`, `pnpm test`, `cargo test` y `cargo clippy` están limpios para el alcance soportado.
- La documentación coincide con el comportamiento existente.

## Fase 1: Vault local y notas

Estado: **Planeado**

- Edición de Markdown con Milkdown.
- Crear, renombrar, mover y borrar de forma recuperable notas.
- Importación de assets y manejo de referencias.
- Indexación SQLite FTS5 fuera del vault, con reconstrucción.
- Favoritos, etiquetas, recientes y navegación entre múltiples vaults.
- Recuperación básica de vaults y reparación del registro.
- Observación de archivos y manejo de cambios externos.
- Navegación con teclado y revisión de accesibilidad.

## Fase 2: Dibujos y lienzos

Estado: **Planeado**

- Vista de dibujo con Excalidraw y persistencia `.excalidraw`.
- Vista de lienzo con React Flow y persistencia `.canvas.json`.
- Enlaces entre notas, dibujos y lienzos.
- Autoguardado con escrituras atómicas deterministas.
- Estrategia de miniaturas y vistas previas sin introducir archivos propietarios.

## Fase 3: Sincronización con Google Drive

Estado: **Planeado**

- Flujo OAuth PKCE de escritorio con el permiso `drive.file`.
- Sincronización bidireccional elegida por el usuario.
- Estado de sincronización fuera del vault.
- Detección de conflictos y política de resolución.
- Propagación de borrados y recuperación.
- Controles de privacidad claros y logs auditables sin filtrar contenido.
- Pruebas contra una API de Drive falsa y pruebas manuales con una cuenta personal de prueba.

## Fase 4: Colaboración en vivo

Estado: **Planeado**

- Sincronización de documentos Yjs para escenas de Excalidraw.
- Salas P2P WebRTC con ID de sala y clave de sala.
- Señalización con Cloudflare Worker/Durable Object en planes gratuitos.
- Página estática para compartir en Cloudflare Pages en `https://<domain>/r/<roomId>#<roomKey>`.
- TURN opcional para redes restrictivas.
- Respaldos por LAN y por código manual.
- Manejo de claves de sala, autorización y revisión de seguridad antes del uso público.

## Fase 5: Preparación de la publicación

Estado: **Planeado**

- Empaquetado para Windows y Linux.
- Firma de código y proceso de publicación reproducible.
- Estrategia de migración para los formatos de marcador, registro, lienzo e índice.
- Pruebas de rendimiento y de vaults grandes.
- Revisión de accesibilidad y localización.
- Simulacros de copia de seguridad, recuperación y pérdida de datos.
- Documentación de usuario, notas de versión y proceso de soporte.

## Configuración externa aplazada

La persona responsable del proyecto debe proporcionar lo siguiente antes de publicar las fases correspondientes:

- Dominio de producción para compartir.
- Cuenta de Cloudflare, proyecto de Pages, Worker, namespace de Durable Object y secretos.
- Proyecto de Google Cloud y cliente OAuth de escritorio.
- Servicio TURN opcional y credenciales.
- Certificados de firma de código para Windows y Linux.
- Decisiones sobre conflictos de sincronización, retención de la papelera, migraciones del índice y manejo de claves de colaboración.

Estos valores no deben escribirse directamente en el código ni confirmarse en el repositorio. La documentación usa marcadores de posición hasta que exista una configuración real.

## Cómo cambia esta hoja de ruta

- Actualiza ambas versiones de idioma a la vez.
- Registra los cambios notables en ambos registros de cambios dentro de `Unreleased`.
- No marques una fase como completada hasta que sus criterios de salida estén probados y documentados.
- Mantén el trabajo planeado etiquetado como planeado en las páginas de usuario.
