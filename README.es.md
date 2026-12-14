# SourisBoard

SourisBoard es una aplicación de escritorio local-first para conocimiento y pizarra, pensada para Windows y Linux y construida con Tauri 2. Las notas, dibujos y lienzos viven en una carpeta normal que te pertenece. La app añade edición Markdown, búsqueda local, copia de seguridad opcional en Google Drive y colaboración en vivo sobre dibujos.

[English](README.md) · **Español**

> **Estado: v1.0.0 publicada.** Los paquetes AppImage, deb y rpm para Linux y el instalador NSIS para Windows están publicados en [GitHub Releases](https://github.com/SourisCG/SourisBoard/releases/tag/v1.0.0), con empaquetado disponible en Fedora COPR. Las compilaciones siguen sin firmar: todavía no hay firma de código, notarización ni actualizador automático. No trates las compilaciones sin firmar como tu única copia de seguridad ni las uses para datos sensibles sin tus propias copias.

## Instalación

- **GitHub Releases:** descarga el AppImage, `.deb`, `.rpm` o el `.exe` de Windows desde la [versión v1.0.0](https://github.com/SourisCG/SourisBoard/releases/tag/v1.0.0).
- **Fedora COPR:** `sudo dnf copr enable souriscg/sourisboard && sudo dnf install sourisboard`. Consulta [packaging/fedora/README.md](packaging/fedora/README.md) para configurar COPR.

## Funciones

| Área                  | Lo que existe hoy                                                                                                                                                                                                                          |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Vaults                | Crear, abrir, cambiar, mover, quitar y cerrar vaults. El menú de Vaults permite buscar, ordenar por Reciente/A-Z y desplazar listas largas. Al iniciar se restaura el último vault abierto.                                                |
| Notas                 | Editor Markdown Milkdown Crepe con tablas estilo GitHub, bloques de código, citas, diagramas Mermaid, mapas GeoJSON, subida de imágenes/vídeos, embeds de YouTube/Vimeo y referencias a dibujos Excalidraw. Guardado automático, conflictos, guardado manual y borrado recuperable. |
| Carpetas              | Árboles de carpetas colapsables estilo VS Code con subcarpetas anidadas, creación/renombrado/borrado, arrastrar y soltar, y movimiento a la raíz en Notas, Dibujos y Lienzos.                                                              |
| Búsqueda              | Índice local SQLite FTS5 fuera del vault, búsqueda insensible a acentos, fragmentos resaltados seguros, backlinks, etiquetas y grafo de enlaces.                                                                                           |
| Dibujos               | Editor Excalidraw para escenas `.excalidraw` con guardado automático, detección de conflictos y borrado recuperable.                                                                                                                       |
| Lienzos               | Tablero React Flow para archivos `.canvas.json` con tarjetas de notas y dibujos, conexiones, selección, nodos de texto y guardado automático.                                                                                              |
| Colecciones           | Pantallas de Favoritos y etiquetas con navegación a las notas y estados vacíos/error.                                                                                                                                                      |
| Colaboración          | Documentos Yjs sobre WebRTC (`y-webrtc`), URL y códigos de sala, interfaz de escritorio para crear/unirse, página estática para compartir y señalización cifrada con Cloudflare Worker/Durable Object.                                      |
| Google Drive          | OAuth PKCE loopback con `drive.file`, tokens en el llavero, confirmación por vault, carpetas dedicadas `SourisBoard/<Vault>`, sincronización bidireccional selectiva, copias de conflicto y espacio de trabajo de Drive.                   |
| Entorno de escritorio | Barra de título propia, host de Tauri 2, límite de comandos en Rust, primitivas de Radix, CSS Modules, tokens de diseño, diálogos nativos mediante el portal de Linux y composición Wayland acelerada por GPU.                            |
| Empaquetado           | GitHub Releases genera AppImage, deb, rpm y NSIS `.exe` sin firmar con pruebas de humo y sumas SHA-256. Fedora COPR incluye metadatos AppStream. La firma de código y el actualizador están pendientes.                                    |
| Calidad               | 601 pruebas de frontend, 506 de Rust y 46 del protocolo del Worker, más suites Playwright de extremo a extremo, accesibilidad y regresión visual. CI cubre web, share, Worker, Rust, política de dependencias y auditorías de seguridad.     |

## Todavía pendiente

- Firma de código, notarización o firma equivalente por plataforma, actualizador automático y canales de publicación.
- Una compilación para macOS.
- Validación en vivo completa de Google Drive, el despliegue en Cloudflare y TURN en redes restrictivas.
- Ajustes de TURN en la interfaz de escritorio y documentación con credenciales limitadas y rotables.
- Artefactos de publicación reproducibles, simulacros de copia/recuperación y estrategia de migración para vault, registro, lienzos e índice.
- Navegación y restauración ampliadas de la papelera, y más pulido de teclado y accesibilidad.

El [flujo de publicación](.github/workflows/release.yml) se ejecuta únicamente mediante `workflow_dispatch`, compila artefactos de escritorio sin firmar y los publica en un GitHub Release para el tag indicado. `v1.0.0` es la versión pública actual.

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

### Cliente OAuth propio de Google

Los binarios oficiales de GitHub Releases y COPR ya incluyen la configuración OAuth por defecto compilada en CI (sin secretos en el repositorio). Para usar tu propio cliente de escritorio de Google Cloud, abre **Drive → Avanzado → Usar mi propio cliente OAuth** e introduce el ID y el secreto de cliente. El secreto se guarda en el llavero del sistema y ninguno de los dos valores se vuelve a mostrar después de guardarlo. Cambiar el cliente OAuth desconecta la cuenta de Google actual.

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
pnpm test:e2e
pnpm test:a11y
pnpm test:visual
cargo fmt --all -- --check
```

En el momento de la versión `v1.0.0`, las suites contienen 601 pruebas de frontend en 55 archivos, 506 pruebas de Rust en el workspace y 46 pruebas del protocolo del Worker. Playwright añade 14 pruebas de extremo a extremo (la de colaboración se omite sin relay), 10 de accesibilidad y 10 de regresión visual. Actualiza estas cifras cuando cambien las suites. Consulta [Pruebas](docs/es/testing.md) para la estrategia y las limitaciones actuales.

## Seguridad y privacidad

- SourisBoard es local-first. La app no cifra el vault, así que cualquiera con acceso al sistema de archivos puede leerlo.
- El índice de búsqueda y el manifiesto de Drive pueden contener texto de notas o nombres de archivos. Protege los directorios de configuración y datos de la app como contenido del usuario.
- Los tokens de Google Drive se guardan en el llavero del sistema operativo, no en un vault. `drive.file` da acceso solo a los archivos que la app crea o que el usuario abre explícitamente con ella.
- Las claves de sala viajan en el fragmento de la URL (`#...`) y se usan como contraseña de la sala `y-webrtc`. Trata los enlaces de sala como URL de capacidad sensibles.
- Las auditorías de dependencias de JavaScript y Rust están limpias. El endurecimiento cubre las abortaciones y límites de transferencia de Drive, la validación de enlaces de colaboración, los límites de abuso del Worker, la validación de tamaño de assets, las URL de OAuth, los iframes de vídeo con `sandbox` y los mosaicos de mapa con `no-referrer`.
- Las compilaciones de publicación aún no están firmadas. Verifica las descargas con `SHA256SUMS.txt` del GitHub Release y usa tus propias copias de seguridad.
- No se incluyen analíticas ni telemetría.
- Para informar de una vulnerabilidad, sigue [SECURITY.es.md](SECURITY.es.md). No abras una incidencia pública con detalles de explotación.

## Licencia

SourisBoard se distribuye bajo la GNU General Public License v3.0. Consulta [LICENSE](LICENSE).
