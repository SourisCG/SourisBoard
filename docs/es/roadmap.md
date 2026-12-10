# Hoja de ruta

[README](../../README.es.md) · [English](../en/roadmap.md) · **Español**

Esta hoja de ruta describe el estado actual y el trabajo previsto. No es una promesa de publicación y no contiene fechas.

## Leyenda de estados

- **Implementado:** existe en el repositorio y tiene cobertura automatizada cuando es práctico. Aún puede necesitar validación en vivo.
- **En verificación:** implementado, pero no validado en el entorno objetivo o con cuentas reales.
- **Pendiente:** diseñado o esperado, no implementado.
- **Aplazado:** requiere una decisión, una cuenta externa o un proceso de publicación.

## Implementado

### Base y entorno de escritorio

- Host de Tauri 2 y shell de React/TypeScript.
- Barra de título propia con controles de ventana.
- CSS Modules, tokens de diseño, primitivas de Radix y temas claro/oscuro.
- Interfaz inglés/español con detección de idioma y respaldo en español.
- Pantallas de bienvenida, notas, dibujos, lienzos, Drive y ajustes.

### Vaults

- Marcador de vault, crear/abrir/detectar/mover y registro externo.
- Restauración al iniciar del último vault abierto.
- Cambio, movimiento, eliminación del registro y cierre de vaults en la barra lateral.
- Conservación de registros dañados.
- Rutas seguras, comprobaciones de enlaces simbólicos, escrituras atómicas deterministas y movimientos verificados.
- Borrado recuperable en `.trash/`.

### Notas

- Editor Markdown Milkdown Crepe.
- Crear con carpeta opcional, nombres slug seguros y sufijos para duplicados.
- Guardado automático con detección de conflictos por hash y opciones de recargar/sobrescribir.
- Lista de Markdown, búsqueda, backlinks y etiquetas.
- Índice SQLite FTS5 fuera del vault, búsqueda insensible a acentos y fragmentos escapados.
- Frontmatter, enlaces wiki, enlaces Markdown, alias y encabezados.

### Dibujos y lienzos

- Dibujos `.excalidraw` con Excalidraw, guardado automático y detección de conflictos.
- Tableros `.canvas.json` con React Flow, tarjetas de notas/dibujos, conexiones, selección y borrado.
- Apertura de notas y dibujos enlazados desde un lienzo.
- Límite compartido de 64 MiB por documento y validación JSON.

### Colaboración

- Paquete `@souris/collab` de salas, presencia, Yjs y sesión `y-webrtc`.
- Sincronización de elementos, archivos, punteros, selección y seguimiento de Excalidraw.
- Interfaz de escritorio para crear/unirse a salas con enlace y código `roomId:roomKey`.
- Página estática para compartir con lobby, participantes, seguimiento, tema e idioma.
- Señalización con Cloudflare Worker y Durable Object con pruebas de protocolo.
- Clave de sala en el fragmento de la URL usada como contraseña de y-webrtc.
- Validación de enlaces que rechaza URL inseguras fuera de localhost, claves en la cadena de consulta e invitaciones de otro host.
- Servidores ICE adicionales opcionales en la API de sesión.

### Google Drive

- Flujo OAuth PKCE loopback con `drive.file`.
- Tokens en el llavero del sistema operativo y refresco.
- Sincronización bidireccional selectiva de notas, dibujos, lienzos y assets.
- Carpeta `SourisBoard` en Mi unidad.
- Copias de conflicto y resolución conservar-local/conservar-remoto/conservar-ambos.
- Propagación conservadora de borrados y papelera local.
- Protecciones de sincronización que abortan ante un escaneo local incompleto o un borrado remoto masivo antes de cambiar archivos.
- Cambios locales detectados durante una descarga conservados como copias de conflicto en lugar de sobrescribirse.
- Espacio de Drive con conexión, cuota, selección, progreso de sincronización y conflictos.

### Empaquetado y publicación

- Flujo de publicación manual para artefactos AppImage, deb y NSIS sin firmar.
- Comprobación de coherencia de versiones, pruebas de humo de los paquetes, sumas SHA-256 y subida de artefactos del flujo de trabajo.
- Empaquetado configurado para `appimage`, `deb` y `nsis`; el flujo de trabajo nunca crea una versión en GitHub.

### Calidad y documentación

- Pruebas de frontend, Rust, host, Worker y propiedades.
- CI para web, share, Worker, Rust, auditorías de seguridad y cargo-deny.
- Auditorías de dependencias de JavaScript y Rust limpias para el árbol actual.
- Endurecimiento de seguridad para las protecciones de sincronización de Drive, la validación de enlaces de colaboración y los límites de abuso del Worker.
- Scripts de paridad de idiomas y documentación.
- README, guía de usuario, arquitectura, desarrollo, pruebas, colaboración, Drive, hoja de ruta, contribución, seguridad y registro de cambios bilingües.

## En verificación

- Google Drive con una cuenta real: consentimiento, refresco de tokens, sincronización selectiva, cada caso de conflicto, propagación de borrados y comportamiento del llavero en Windows y Linux.
- Cloudflare Pages, Worker, Durable Object, dominio propio y señalización `wss://` del mismo origen en un despliegue real.
- Comportamiento de TURN en redes restrictivas. La API acepta servidores ICE, pero la interfaz de escritorio no tiene ajustes de TURN.
- Pruebas manuales de escritorio en Windows y Linux.
- El flujo de publicación manual en runners Linux y Windows alojados en GitHub y los artefactos sin firmar resultantes.
- Rendimiento con vaults grandes y el límite de 64 MiB por archivo.
- Revisión de accesibilidad y localización de todos los flujos de escritorio y de la página para compartir.

## Pendiente

### Flujo local

- Renombrar y mover notas.
- Vigilancia de cambios externos con actualización del índice.
- Pantallas completas de Favoritos y Etiquetas.
- Interfaz de importación de assets y gestión de referencias.
- Vista de grafo de notas y enlaces.
- Dibujos de Excalidraw incrustados dentro de notas.
- Navegación y restauración ampliadas de la papelera.
- Más navegación por teclado y pulido de accesibilidad.

### Publicación y validación

- Firma de código y notarización o firma equivalente por plataforma.
- Actualizador y canales de publicación.
- Artefactos de publicación reproducibles y una versión pública.
- Pruebas de extremo a extremo con Playwright para flujos de escritorio.
- Pruebas de regresión visual para temas y diseños.
- Simulacros de copia de seguridad, recuperación y pérdida de datos.
- Estrategia de migración para el marcador del vault, el registro, los lienzos y el índice.

### Colaboración

- Revisión de seguridad completa de claves de sala, autorización y controles de abuso.
- Ajustes de TURN y documentación de despliegue con credenciales limitadas y rotables.
- Alternativas por LAN o sin conexión si siguen siendo deseables.
- Comportamiento explícito de duración y revocación de salas. "Finalizar y borrar enlace" en la página para compartir solo borra el enlace de esa pestaña.

## Configuración externa aplazada

La persona responsable del proyecto o el usuario deben proporcionar:

- Un dominio de producción para la página para compartir y la señalización.
- Una cuenta de Cloudflare, proyecto de Pages, Worker, namespace de Durable Object y secretos.
- Un proyecto de Google Cloud, pantalla de consentimiento OAuth y cliente OAuth de aplicación de escritorio.
- Servicio TURN opcional y credenciales.
- Certificados de firma de código para Windows/Linux, claves de firma del actualizador y claves de publicación.
- Una decisión y un proceso para publicar una versión pública.

Estos valores no deben codificarse ni confirmarse. La documentación usa marcadores de posición hasta que exista una configuración real.

## Cómo cambia esta hoja de ruta

- Actualiza ambas versiones de idioma juntas.
- Registra los cambios notables en ambos registros de cambios bajo `Unreleased`.
- No marques un elemento como implementado hasta que el comportamiento exista y esté probado o verificado manualmente en el entorno correspondiente.
- Mantén el trabajo pendiente y en verificación etiquetado con claridad en las páginas para el usuario.
