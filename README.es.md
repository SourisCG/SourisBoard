# SourisBoard

SourisBoard es una aplicación de escritorio local-first para conocimiento y pizarra, pensada para Windows y Linux y construida con Tauri 2. Las notas, dibujos y lienzos viven en una carpeta normal que te pertenece. La app añade edición Markdown, búsqueda local, copia de seguridad opcional en Google Drive y colaboración en vivo sobre dibujos.

[English](README.md) · **Español**

> **Estado: desarrollo temprano.** Las funciones descritas existen en el repositorio y están cubiertas por pruebas automatizadas cuando corresponde. Un flujo de publicación manual puede generar artefactos AppImage, deb y NSIS sin firmar, pero todavía no hay firma de código, actualizador automático ni versión pública. No trates las compilaciones de desarrollo o sin firmar como una copia de seguridad de producción ni las uses para datos sensibles sin tus propias copias.

## Funciones

| Área                  | Lo que existe hoy                                                                                                                                                                                                       |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vaults                | Crear un vault en la ubicación predeterminada o en una carpeta elegida, abrir uno existente, cambiar entre vaults recientes, moverlo, quitarlo del registro y cerrarlo. Al iniciar se restaura el último vault abierto. |
| Notas                 | Editor Markdown Milkdown Crepe, guardado automático, detección de conflictos, guardado manual, borrado recuperable, interfaz en inglés/español y temas claro/oscuro.                                                    |
| Búsqueda              | Índice local SQLite FTS5 fuera del vault, búsqueda insensible a acentos, fragmentos resaltados seguros, backlinks y etiquetas.                                                                                          |
| Dibujos               | Editor Excalidraw para escenas `.excalidraw`, guardado automático, detección de conflictos y borrado recuperable.                                                                                                       |
| Lienzos               | Tablero React Flow para archivos `.canvas.json` con tarjetas de notas y dibujos, conexiones, selección y guardado automático.                                                                                           |
| Colaboración          | Documentos Yjs sobre WebRTC (`y-webrtc`), URL de salas, interfaz de escritorio para crear/unirse, página estática para compartir y señalización con Cloudflare Worker/Durable Object.                                   |
| Google Drive          | Flujo OAuth PKCE con loopback y permiso `drive.file`, tokens en el llavero del sistema, sincronización bidireccional selectiva, copias de conflicto y espacio de trabajo de Drive.                                      |
| Entorno de escritorio | Barra de título propia, host de Tauri 2, límite de comandos en Rust, primitivas de Radix, CSS Modules y tokens de diseño.                                                                                               |
| Empaquetado           | Un flujo de publicación manual genera artefactos AppImage, deb, rpm y NSIS `.exe` sin firmar con pruebas de humo, sumas SHA-256 y publicación de GitHub Release. La firma de código y el actualizador están pendientes. |
| Calidad               | Pruebas de frontend, Rust y Worker; comprobaciones de paridad de idiomas y documentación; CI para web, share, Worker, Rust, política de dependencias y auditorías de seguridad.                                         |

## Todavía pendiente

- Firma de código, notarización o firma equivalente por plataforma, actualizador y versión pública.
- Pruebas de extremo a extremo con Playwright y regresión visual.
- Incrustar dibujos de Excalidraw dentro de las notas.
- Vista de grafo.
- Validación en vivo completa de Google Drive, el despliegue en Cloudflare y TURN.
- Renombrar/mover notas, vigilancia de cambios externos y pantallas completas de Favoritos/Etiquetas.

El [flujo de publicación](.github/workflows/release.yml) manual se ejecuta únicamente mediante `workflow_dispatch`, compila artefactos de escritorio sin firmar y los publica en un GitHub Release para el tag indicado. Favoritos y Etiquetas aparecen en la barra lateral, pero esas pantallas de colección son marcadores de posición; las etiquetas están disponibles en el panel lateral de la nota.

## Inicio rápido

Requisitos:

- Windows 10/11 o Linux.
- Node.js 20 o superior y pnpm.
- Rust estable.
- Dependencias del sistema para Tauri 2: WebView2 y las herramientas de compilación de MSVC en Windows, o los paquetes de desarrollo de WebKitGTK/GTK en Linux. Consulta los [requisitos de Tauri](https://v2.tauri.app/start/prerequisites/).

```bash
git clone https://github.com/SourisCG/SourisBoard.git
cd SourisBoard
pnpm install
pnpm tauri dev
```

Resultado esperado: Vite arranca en `http://localhost:1420/` y se abre una ventana de escritorio de SourisBoard. La primera compilación de Rust puede tardar varios minutos.

`pnpm dev` inicia solo el servidor de desarrollo del navegador. Las funciones de vault, notas, dibujos, lienzos, Drive y colaboración requieren el host de escritorio Tauri. Consulta [Primeros pasos](docs/es/getting-started.md) para la configuración completa y la resolución de problemas.

## Configuración manual

Dos funciones opcionales requieren cuentas y configuración fuera del repositorio:

- [Colaboración en vivo](docs/es/collaboration.md): un Cloudflare Worker con assets estáticos y un Durable Object, un dominio propio y TURN opcional.
- [Google Drive](docs/es/google-drive.md): un proyecto de Google Cloud, la API de Drive, una pantalla de consentimiento OAuth y un cliente OAuth de tipo aplicación de escritorio.

Ningún dominio de producción, ID de cliente, credencial de TURN ni clave de firma debe estar en el repositorio.

## Resumen de arquitectura

```text
Webview de Tauri (React + TypeScript + CSS Modules + Radix)
  notas, dibujos, lienzos, espacio de Drive, ajustes
        │ Comandos y eventos de Tauri
Backend en Rust (src-tauri, souris-core, souris-drive)
  archivos de vault y notas, índice FTS5, OAuth, sync, llavero
        │                         │
  Carpeta del vault        Directorios de configuración/datos
  archivos portables       registro, índice, manifiesto de Drive

Colaboración:
  escritorio o página share ── Yjs/y-webrtc ── pares WebRTC
            └── señalización wss ── Cloudflare Worker/Durable Object
```

- El webview se encarga de la presentación y del estado de la interfaz.
- Rust se encarga de archivos y red detrás de comandos de Tauri.
- Un vault contiene solo contenido portable y `.sourisboard/vault.json`.
- El registro, el índice de búsqueda, los ajustes de Drive y el manifiesto de sincronización viven fuera del vault.
- La página para compartir y el servicio de señalización son independientes del vault.

Consulta [Arquitectura](docs/es/architecture.md) para ver comandos, modelos de datos y flujos.

## Formato del vault

```text
mi-vault/
  .sourisboard/
    vault.json
  notes/
    *.md
  drawings/
    *.excalidraw
  canvases/
    *.canvas.json
  assets/
  .trash/
```

- `.sourisboard/vault.json` es el marcador que identifica la carpeta como vault. Guarda un UUID estable, el nombre del vault y la versión de formato `1`.
- Las notas son archivos Markdown. Las notas nuevas empiezan con un título `# H1`.
- Los dibujos son escenas JSON de Excalidraw.
- Los lienzos son documentos JSON de SourisBoard con `nodes` y `edges`.
- Las notas, dibujos y lienzos borrados se mueven a `.trash/<marca-de-tiempo>/...` en lugar de borrarse.
- El índice SQLite, el registro, los ajustes de Drive y el manifiesto de Drive son estado gestionado por la app y nunca viven dentro del vault.

## Documentación

| English                                       | Español                                      |
| --------------------------------------------- | -------------------------------------------- |
| [Getting started](docs/en/getting-started.md) | [Primeros pasos](docs/es/getting-started.md) |
| [User guide](docs/en/user-guide.md)           | [Guía de usuario](docs/es/user-guide.md)     |
| [Architecture](docs/en/architecture.md)       | [Arquitectura](docs/es/architecture.md)      |
| [Development](docs/en/development.md)         | [Desarrollo](docs/es/development.md)         |
| [Testing](docs/en/testing.md)                 | [Pruebas](docs/es/testing.md)                |
| [Collaboration](docs/en/collaboration.md)     | [Colaboración](docs/es/collaboration.md)     |
| [Google Drive](docs/en/google-drive.md)       | [Google Drive](docs/es/google-drive.md)      |
| [Roadmap](docs/en/roadmap.md)                 | [Hoja de ruta](docs/es/roadmap.md)           |
| [Contributing](CONTRIBUTING.md)               | [Contribuir](CONTRIBUTING.es.md)             |
| [Security](SECURITY.md)                       | [Seguridad](SECURITY.es.md)                  |
| [Changelog](CHANGELOG.md)                     | [Registro de cambios](CHANGELOG.es.md)       |

La documentación se mantiene en pares inglés/español con la misma estructura. Si cambias un idioma, actualiza el otro en el mismo pull request. Ejecuta `pnpm docs:check` antes de abrir un pull request.

## Comprobaciones de desarrollo

Ejecuta desde la raíz del repositorio:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
cargo test --workspace --locked
cargo clippy --workspace --all-targets --locked -- -D warnings
pnpm i18n:check
pnpm docs:check
```

Comprobaciones adicionales:

```bash
pnpm --dir share build
pnpm --dir infra/cloudflare typecheck
pnpm --dir infra/cloudflare test
cargo fmt --all -- --check
```

En el momento de esta actualización, las suites contienen 367 pruebas de frontend que pasan y 1 fallo esperado en 34 archivos, 352 pruebas de Rust en el workspace y 22 pruebas del protocolo del Worker. Actualiza estas cifras cuando cambien las suites. Consulta [Pruebas](docs/es/testing.md) para la estrategia y las limitaciones actuales.

## Seguridad y privacidad

- SourisBoard es local-first. La app no cifra el vault, así que cualquiera con acceso al sistema de archivos puede leerlo.
- El índice de búsqueda y el manifiesto de Drive pueden contener texto de notas o nombres de archivos. Protege los directorios de configuración y datos de la app como contenido del usuario.
- Los tokens de Google Drive se guardan en el llavero del sistema operativo, no en un vault. `drive.file` da acceso solo a los archivos que la app crea o que el usuario abre explícitamente con ella.
- Las claves de sala viajan en el fragmento de la URL (`#...`) y se usan como contraseña de la sala `y-webrtc`. Trata los enlaces de sala como URL de capacidad sensibles.
- Las auditorías de dependencias de JavaScript y Rust están limpias, y el endurecimiento de seguridad cubre las abortaciones y límites de transferencia de Drive, la validación de enlaces de colaboración y los límites de abuso del Worker.
- No se incluyen analíticas ni telemetría.
- Para informar de una vulnerabilidad, sigue [SECURITY.es.md](SECURITY.es.md). No abras una incidencia pública con detalles de explotación.

## Licencia

SourisBoard se distribuye bajo la GNU General Public License v3.0. Consulta [LICENSE](LICENSE).
