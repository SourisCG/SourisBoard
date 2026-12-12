# Desarrollo

[README](../../README.es.md) · [English](../en/development.md) · **Español**

Esta página describe cómo trabajar en el repositorio de SourisBoard, las convenciones que seguir y las comprobaciones esperadas antes de un pull request.

## Estado

SourisBoard está en desarrollo temprano. El repositorio contiene:

- Un host de Tauri 2 y un shell de React/TypeScript.
- Ciclo de vida de vaults, notas, dibujos, lienzos, búsqueda local, Google Drive y colaboración.
- Una página estática para compartir y un servicio de señalización Cloudflare Worker/Durable Object.
- Interfaz y documentación bilingües inglés/español.
- Comprobaciones de frontend, Rust, Worker, i18n, documentación y CI.

El repositorio incluye un flujo de publicación manual que genera artefactos AppImage, deb y NSIS sin firmar. Todavía no contiene firma de código, actualizador, versión pública, pruebas de extremo a extremo con Playwright, pruebas de regresión visual, vista de grafo ni incrustación de Excalidraw dentro de notas. No presentes esas funciones como disponibles.

## Requisitos

- Node.js 20 o superior.
- pnpm.
- Rust estable con `rustfmt` y `clippy`.
- Dependencias del sistema para compilar Tauri 2: WebView2 y las herramientas de MSVC en Windows, o paquetes de desarrollo de WebKitGTK/GTK en Linux.

No se necesitan variables de entorno para el desarrollo local. Las variables opcionales de compilación como `VITE_COLLAB_BASE_URL` tienen valores predeterminados seguros. Los secretos de OAuth, Cloudflare, TURN o firma de código nunca deben confirmarse.

## Configuración

```bash
pnpm install
pnpm tauri dev
```

`pnpm install` resuelve la app raíz y los proyectos del workspace `packages/collab`, `share` e `infra/cloudflare`. `pnpm tauri dev` inicia Vite en el puerto 1420 y abre la app de escritorio.

Para trabajar solo en la interfaz del navegador:

```bash
pnpm dev
```

El shell del navegador no puede realizar operaciones de vault, notas, dibujos, lienzos, Drive o colaboración que dependen de comandos de Tauri.

## Mapa del repositorio

| Ruta                          | Trabajo que corresponde aquí                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------------ |
| `src/components/`             | Primitivas compartidas de UI, envoltorios de editores, tarjetas de Drive y sus CSS Modules             |
| `src/pages/`                  | Bienvenida, notas, dibujos, lienzos, Drive y laboratorio de UI                                         |
| `src/lib/`                    | Límite de Tauri, clientes de notas/documentos/Drive, tema, ajustes de colaboración, helpers de escenas |
| `src/i18n/`                   | Configuración de i18next y archivos de idioma inglés/español                                           |
| `src/styles/`                 | Tokens de diseño y estilos globales                                                                    |
| `src/test/`                   | Configuración de Vitest                                                                                |
| `src-tauri/`                  | Host de Tauri, capacidades, comandos, llavero, OAuth loopback, sincronización de Drive                 |
| `crates/souris-core/`         | Vaults, registro, notas, documentos, Markdown, índice FTS5, utilidades de archivos                     |
| `crates/souris-drive/`        | OAuth, cliente de Drive, manifiesto, decisiones de sincronización                                      |
| `packages/collab/`            | Sala, presencia, sesión Yjs/WebRTC, enlace de Excalidraw                                               |
| `share/`                      | Página estática de colaboración                                                                        |
| `infra/cloudflare/`           | Worker de señalización, Durable Object, pruebas de protocolo                                           |
| `tests/e2e/`, `tests/visual/` | Reservados para suites de Playwright y visuales                                                        |
| `scripts/`                    | `check-i18n.mjs` y `check-docs.mjs`                                                                    |
| `.github/workflows/`          | Comprobaciones de CI y flujo de publicación manual de artefactos sin firmar                            |

Consulta [Arquitectura](architecture.md) para la superficie de comandos y el modelo de datos.

## Convenciones del frontend

- Usa componentes de función de React y TypeScript. El compilador es estricto; evita `any`.
- Usa el alias `@/` para importar desde `src/`.
- Usa CSS Modules puros. No añadas un framework de CSS. Reutiliza los tokens de `src/styles/tokens.css` en lugar de escribir colores, espaciado o tipografía a mano.
- Usa nombres de clase en camelCase; Stylelint aplica esta convención.
- Usa primitivas de Radix para diálogos, menús desplegables, tooltips y otras capas accesibles. Todo control que solo tenga icono necesita una etiqueta accesible.
- Mantén los textos visibles en `src/i18n/locales/en.json` y `src/i18n/locales/es.json`. No escribas textos visibles directamente en los componentes.
- Conserva el comportamiento bilingüe: detecta el idioma del sistema y usa español como respaldo para claves ausentes.
- Mantén funcionando los temas claro y oscuro. La preferencia de tema se guarda localmente.
- Usa Poppins para texto de exhibición, Inter para texto de interfaz y la pila mono existente para código.
- Mantén la barra de título propia compatible con los controles de ventana de Tauri y con el desarrollo en navegador.
- Mantén el comportamiento de guardado automático coherente: las notas guardan a los 800 ms, los dibujos y lienzos a los 1000 ms. Los guardados incluyen detección de conflictos y no deben sobrescribir archivos cambiados en silencio.
- El editor de notas usa Milkdown Crepe; los dibujos usan Excalidraw; los lienzos usan React Flow. Carga de forma diferida los editores pesados cuando sea práctico.
- La página para compartir es una app separada. No debe obtener acceso a vaults, cuentas, Drive ni analíticas.

## Convenciones de Rust

- `souris-core` y `souris-drive` prohíben el código inseguro.
- Mantén las escrituras de archivos atómicas mediante el helper compartido.
- Serializa el registro, el marcador y el manifiesto de forma determinista, con un salto de línea final cuando el formato lo espere.
- Expón códigos de error estables y legibles por máquina en el límite de Tauri.
- Valida rutas relativas al vault y rechaza rutas absolutas, recorrido del directorio padre, bytes NUL y enlaces simbólicos que escapen del vault.
- Usa directorios temporales en las pruebas. Las pruebas nunca deben tocar un vault real, el llavero ni una cuenta de Google.
- Mantén el estado de la app fuera del vault: registro, índice, puntos de control de sincronización y credenciales no pertenecen al contenido del usuario.
- Mantén explícita la pertenencia al workspace de Cargo. Actualmente incluye `crates/souris-core`, `crates/souris-drive` y `src-tauri`.
- Las transferencias de Drive se limitan a 64 MiB por archivo y usan el modelo puro de decisiones de `souris-drive::sync`. No añadas sincronización oculta en segundo plano.
- Nunca registres tokens de acceso, tokens de refresco, claves de sala ni contenido de notas.

## Reglas de seguridad de datos

- Nunca escribas archivos del usuario directamente desde el webview.
- Usa reemplazo atómico para documentos completos; no dejes escrituras parciales.
- Mantén la salida serializada determinista para que los diffs de Git reflejen cambios reales.
- Usa UTF-8 y saltos de línea LF para las notas.
- No escribas índices, cachés, estado de sincronización, logs ni credenciales dentro de un vault.
- El borrado recuperable pertenece a `.trash/`, no a un borrado permanente inmediato.
- Trata con cuidado los directorios existentes y no vacíos: crear un vault puede añadir archivos a un checkout de Git, pero no debe sobrescribir contenido del usuario.
- Al mover un vault, conserva el marcador y su ID, verifica la copia y solo entonces elimina el origen.
- Ante un conflicto, conserva ambas versiones. Nunca descartes contenido del usuario para simplificar una sincronización.

## Comandos

Ejecuta desde la raíz del repositorio.

| Comando                                                          | Propósito                                                                  | Estado actual                                                     |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `pnpm install`                                                   | Instalar dependencias del workspace desde el archivo de bloqueo.           | Pasa.                                                             |
| `pnpm dev`                                                       | Iniciar Vite en el puerto 1420 para trabajar en la interfaz del navegador. | Inicia Vite; las funciones de vault necesitan Tauri.              |
| `pnpm tauri dev`                                                 | Iniciar la app de escritorio.                                              | Requiere las dependencias del sistema para Tauri.                 |
| `pnpm build`                                                     | Comprobar tipos y crear la compilación de producción del frontend.         | Pasa.                                                             |
| `pnpm lint`                                                      | Ejecutar ESLint y Stylelint.                                               | Pasa.                                                             |
| `pnpm typecheck`                                                 | Ejecutar TypeScript sin emitir archivos.                                   | Pasa.                                                             |
| `pnpm test`                                                      | Ejecutar la suite de Vitest una vez.                                       | Pasa; 367 pruebas y 1 fallo esperado en 34 archivos.              |
| `pnpm test:watch`                                                | Ejecutar Vitest en modo vigilancia.                                        | Comando de desarrollo.                                            |
| `pnpm test:coverage`                                             | Ejecutar Vitest con cobertura V8.                                          | Comando de desarrollo.                                            |
| `cargo test --workspace --locked`                                | Ejecutar todas las pruebas de Rust.                                        | Pasa; 352 pruebas.                                                |
| `cargo clippy --workspace --all-targets --locked -- -D warnings` | Lintar el workspace de Rust.                                               | Pasa limpio en la CI.                                             |
| `cargo fmt --all -- --check`                                     | Comprobar el formato de Rust.                                              | Pasa en la CI.                                                    |
| `pnpm i18n:check`                                                | Comprobar la paridad de claves inglés/español.                             | Pasa.                                                             |
| `pnpm docs:check`                                                | Comprobar pares de documentación y enlaces relativos.                      | Pasa cuando ambos idiomas están completos.                        |
| `pnpm --dir share typecheck`                                     | Comprobar tipos de la página para compartir.                               | Pasa.                                                             |
| `pnpm --dir share build`                                         | Compilar la página estática.                                               | Escribe `share/dist`; los avisos de chunks grandes son esperados. |
| `pnpm --dir infra/cloudflare typecheck`                          | Comprobar tipos del Worker.                                                | Pasa.                                                             |
| `pnpm --dir infra/cloudflare test`                               | Ejecutar las pruebas del protocolo del Worker.                             | Pasa; 22 pruebas.                                                 |
| `cargo deny check advisories bans licenses sources`              | Ejecutar la política de dependencias si `cargo-deny` está instalado.       | La CI ejecuta la acción equivalente.                              |

Si un comando falla, informa del primer error en lugar de ocultarlo. No añadas fallos nuevos.

## Integración continua

`.github/workflows/ci.yml` se ejecuta en pushes y pull requests:

- **Web** en Ubuntu y Windows: instalar, lint, comprobación de tipos, comprobación de i18n, comprobación de documentación, pruebas y compilación.
- **Share:** comprobación de tipos y compilación de `share`, y subida de `share/dist`.
- **Worker:** comprobación de tipos y pruebas de `infra/cloudflare`.
- **Rust:** comprobación de formato, Clippy con avisos como errores y `cargo test --workspace --locked`.
- **Seguridad:** `pnpm audit --prod --audit-level=high`, auditoría RustSec y `cargo-deny` para avisos, prohibiciones, licencias y fuentes.

Las auditorías de dependencias de JavaScript y Rust están limpias para el árbol actual, y el endurecimiento de seguridad está implementado para las protecciones de sincronización de Drive, la validación de enlaces de colaboración y los límites de abuso del Worker.

El empaquetado de escritorio está configurado y se dispara manualmente. `src-tauri/tauri.conf.json` habilita los paquetes `appimage`, `deb`, `rpm` y `nsis`. `.github/workflows/release.yml` se ejecuta únicamente mediante `workflow_dispatch`, comprueba la coherencia de versiones, genera artefactos sin firmar en Linux y Windows, les aplica pruebas de humo, escribe sumas SHA-256, sube los artefactos del flujo de trabajo y crea o actualiza el GitHub Release para el tag indicado. La firma de código, la notarización, las claves y el endpoint del actualizador siguen siendo tareas de la persona responsable; no hay secretos de firma ni de actualización configurados.

## Localización

La app se distribuye en inglés y español. Al añadir interfaz:

1. Añade la clave a `en.json` y `es.json`.
2. Usa la clave mediante `react-i18next`.
3. Mantén la estructura de claves alineada en ambos archivos.
4. Ejecuta `pnpm i18n:check`.

El idioma de respaldo es español. Si falta una clave, corrige los archivos de idioma en lugar de dejar un texto solo en inglés en la interfaz.

## Flujo de documentación

- Cada documento para el usuario tiene un par en inglés y español con encabezados y enlaces equivalentes.
- Actualiza ambos idiomas en el mismo pull request.
- Mantén los comandos, rutas y términos del producto idénticos entre idiomas.
- No añadas capturas falsas, insignias de versión simuladas ni afirmaciones de que funciones pendientes están terminadas.
- Valida los enlaces relativos y la estructura Markdown antes de abrir un pull request.
- Ejecuta `pnpm docs:check`.
- Registra los cambios notables en `CHANGELOG.md` y `CHANGELOG.es.md` bajo `Unreleased`.

## Configuración manual fuera del repositorio

La siguiente configuración es instalación intencionada del usuario y no debe inventarse en código ni en documentación:

- Dominio de producción para enlaces de sala y la página estática.
- Cloudflare Worker, Durable Object y secretos.
- Proyecto OAuth de Google Cloud, pantalla de consentimiento y cliente de escritorio.
- Servicio TURN opcional y credenciales.
- Certificados de firma de código para Windows/Linux, claves de firma del actualizador y claves de publicación.

Consulta [Colaboración](collaboration.md) y [Google Drive](google-drive.md). Usa marcadores de posición hasta que existan valores reales. Nunca confirmes credenciales, tokens ni claves privadas.

## Lista de comprobación del pull request

- El cambio está centrado y no mezcla refactorizaciones no relacionadas.
- Los textos nuevos existen en ambos idiomas.
- La documentación existe en ambos idiomas y los enlaces resuelven.
- Se añaden o actualizan pruebas para cambios de comportamiento.
- Se han ejecutado `pnpm lint`, `pnpm typecheck`, `pnpm test` y `pnpm build`, o se explican sus fallos.
- Se han ejecutado `cargo test --workspace --locked`, `cargo clippy` y `cargo fmt --all -- --check` cuando cambia código Rust.
- Los cambios de share y Worker pasan sus comandos de tipos y pruebas.
- `CHANGELOG.md` y `CHANGELOG.es.md` están actualizados para cambios notables.
- No se incluyen secretos, contenido personal de vaults, tokens OAuth, claves de sala ni artefactos de compilación.

Consulta [Contribuir](../../CONTRIBUTING.es.md) para el proceso de contribución y [Pruebas](testing.md) para la estrategia de pruebas.
