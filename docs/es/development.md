# Desarrollo

[README](../../README.es.md) · [English](../en/development.md) · **Español**

Esta página describe cómo trabajar en el repositorio de SourisBoard. Cubre el estado actual de la Fase 0, las convenciones y las comprobaciones esperadas antes de un pull request.

## Estado

La Fase 0 está en curso. El repositorio contiene:

- Una base de diseño en React y TypeScript con CSS Modules, primitivas de Radix, textos bilingües, temas y pantallas base.
- Un crate `souris-core` probado con primitivas de vault y registro.
- Documentación bilingüe y comprobaciones de paridad de i18n y documentación.

Todavía no contiene un host de Tauri funcional, el punto de entrada del frontend, los editores de notas/dibujos/lienzos, el índice SQLite, la sincronización con Drive ni la colaboración. No presentes funciones planeadas como disponibles.

## Requisitos

- Node.js 20 o superior.
- pnpm.
- Rust estable para el workspace `souris-core`.
- Dependencias del sistema para Tauri 2 cuando el host de escritorio esté conectado.

Hoy no se necesitan variables de entorno para trabajar en el frontend. Los secretos de OAuth, Cloudflare, TURN o firma de código nunca deben confirmarse en el repositorio.

## Configuración

```bash
pnpm install
pnpm dev
```

`pnpm install` instala las dependencias del frontend. `pnpm dev` inicia Vite en el puerto 1420.

El punto de entrada del frontend y la integración con Tauri todavía se están conectando, así que la app completa puede no renderizarse aún.

## Mapa del repositorio

| Ruta                          | Trabajo que corresponde aquí                                       |
| ----------------------------- | ------------------------------------------------------------------ |
| `src/components/`             | Primitivas compartidas de interfaz y sus CSS Modules               |
| `src/pages/`                  | Pantallas de bienvenida, espacio de trabajo y UI lab               |
| `src/lib/`                    | Límite con Tauri, controles de ventana, tema y utilidades pequeñas |
| `src/i18n/`                   | Configuración de i18next y archivos de idioma inglés/español       |
| `src/styles/`                 | Tokens de diseño y estilos globales                                |
| `src/test/`                   | Configuración de Vitest                                            |
| `src-tauri/`                  | Host de Tauri, capacidades y manejadores Rust                      |
| `crates/souris-core/`         | Ciclo de vida del vault, registro, utilidades atómicas de archivos |
| `crates/souris-drive/`        | Sincronización con Drive, cuando se implemente                     |
| `crates/souris-collab/`       | Colaboración en vivo, cuando se implemente                         |
| `share/`                      | Página estática para compartir, cuando se implemente               |
| `infra/cloudflare/`           | Worker y Durable Object de señalización, cuando se implementen     |
| `tests/e2e/`, `tests/visual/` | Suites de extremo a extremo y visuales, cuando se implementen      |
| `scripts/`                    | Comprobaciones de i18n y documentación                             |

Consulta [Arquitectura](architecture.md) para el modelo de datos y las responsabilidades de cada componente.

## Convenciones del frontend

- Usa componentes de función de React y TypeScript. El compilador es estricto; evita `any`.
- Usa el alias `@/` para importar desde `src/`.
- Usa CSS Modules puros. No añadas un framework de CSS. Reutiliza los tokens de `src/styles/tokens.css` en lugar de escribir colores, espaciado o tipografía a mano.
- Usa nombres de clase en camelCase; Stylelint aplica esta convención.
- Usa primitivas de Radix para diálogos, tooltips, menús y otras capas accesibles. Todo control que solo tenga icono necesita una etiqueta accesible.
- Mantén los textos visibles en `src/i18n/locales/en.json` y `src/i18n/locales/es.json`. No escribas cadenas visibles directamente en los componentes.
- Respeta las reglas bilingües del producto: detectar el idioma del sistema y usar español como respaldo.
- Mantén funcionando los temas claro y oscuro. La preferencia de tema se guarda en local.
- Usa Poppins para texto de display, Inter para la interfaz y la pila mono existente para código.
- Mantén la barra de título propia compatible con los controles de ventana de Tauri y con el desarrollo en navegador.

Milkdown, Excalidraw y React Flow son integraciones planeadas. No los añadas de forma aislada sin una ruta de integración acordada.

## Convenciones de Rust

- `souris-core` prohíbe el código inseguro.
- Mantén las escrituras de archivos atómicas mediante `fsutil::atomic_write`.
- Serializa el registro y el marcador JSON de forma determinista, con un salto de línea final.
- Expón códigos de error estables y legibles por máquina en el límite de Tauri.
- Usa directorios temporales en las pruebas. Las pruebas nunca deben tocar un vault real de usuario.
- Mantén el estado de la app fuera del vault: registro, índice, puntos de control de sync y credenciales no pertenecen al contenido del usuario.
- El workspace de Cargo incluye actualmente solo `souris-core`. Añade los crates nuevos explícitamente al workspace.
- El host de Tauri no está conectado. El contrato de comandos del frontend en `src/lib/tauri.ts` es el límite previsto, pero los manejadores correspondientes todavía deben implementarse.

## Reglas de seguridad de datos

- Nunca escribas archivos de usuario directamente desde el webview.
- Usa reemplazo atómico para documentos completos; no dejes escrituras a medias.
- Mantén la salida serializada determinista para que los diffs de Git reflejen cambios reales.
- Usa UTF-8 y finales de línea LF en archivos de texto.
- No escribas índices, cachés, estado de sync, logs ni credenciales dentro de un vault.
- Los borrados recuperables pertenecen a `.trash/`, no a un borrado permanente inmediato.
- Trata con cuidado los directorios existentes y no vacíos: crear un vault puede añadir archivos a un checkout de Git, pero no debe sobrescribir contenido del usuario.
- Al mover un vault, conserva el marcador y su ID.

## Comandos

| Comando           | Propósito                                                          | Estado actual                                    |
| ----------------- | ------------------------------------------------------------------ | ------------------------------------------------ |
| `pnpm install`    | Instalar dependencias del frontend desde el lockfile.              | Pasa.                                            |
| `pnpm dev`        | Iniciar Vite en el puerto 1420.                                    | Vite arranca; la app completa no está conectada. |
| `pnpm build`      | Comprobar tipos y crear la compilación de producción del frontend. | Incompleto durante la Fase 0.                    |
| `pnpm lint`       | Ejecutar ESLint y Stylelint.                                       | En estabilización.                               |
| `pnpm test`       | Ejecutar la suite de Vitest una vez.                               | Pasa.                                            |
| `cargo test`      | Ejecutar las pruebas del workspace de Rust.                        | Las pruebas de `souris-core` pasan.              |
| `cargo clippy`    | Analizar el workspace de Rust.                                     | Pasa limpio; la CI exige cero advertencias.      |
| `pnpm i18n:check` | Verificar la paridad de claves entre inglés y español.             | Pasa.                                            |
| `pnpm docs:check` | Verificar los pares de documentación y los enlaces relativos.      | Pasa cuando ambos idiomas están completos.       |

Ejecuta los comandos desde la raíz del repositorio. Si un comando falla, informa del primer error en lugar de ocultarlo. No añadas fallos nuevos.

## Localización

La app se distribuye en inglés y español. Al añadir interfaz:

1. Añade la clave a `en.json` y a `es.json`.
2. Usa la clave mediante `react-i18next`.
3. Mantén la estructura de claves alineada en ambos archivos.
4. Ejecuta `pnpm i18n:check`.

El idioma de respaldo es el español. Si falta una clave, corrige los archivos de idioma en lugar de dejar un texto solo en inglés en la interfaz.

## Flujo de documentación

- Cada documento de usuario tiene su par en inglés y español con encabezados y enlaces equivalentes.
- Actualiza ambos idiomas en el mismo pull request.
- Mantén los comandos, rutas y términos de producto idénticos entre idiomas.
- No añadas capturas falsas, insignias de versión ficticias ni afirmaciones de que funciones planeadas están terminadas.
- Valida los enlaces relativos y la estructura Markdown antes de abrir un pull request.
- Ejecuta `pnpm docs:check`.
- Registra los cambios notables en `CHANGELOG.md` y `CHANGELOG.es.md` dentro de `Unreleased`.

## Configuración aplazada

La siguiente configuración es trabajo futuro deliberado y no debe inventarse en el código ni en la documentación:

- Dominio de producción para enlaces de sala y la página estática.
- Cloudflare Pages, Worker, Durable Object y secretos.
- Proyecto de Google Cloud y cliente de escritorio OAuth para PKCE con `drive.file`.
- Servicio TURN opcional y credenciales.
- Firma de código para Windows/Linux y pipeline de publicación.

Usa marcadores de posición en la documentación hasta que existan valores reales. Nunca confirmes credenciales, tokens ni claves privadas.

## Lista de comprobación para pull requests

- El cambio es concreto y no mezcla refactorizaciones no relacionadas.
- Los textos nuevos de usuario existen en ambos idiomas.
- La documentación existe en ambos idiomas y los enlaces resuelven.
- Se añaden o actualizan pruebas para cambios de comportamiento.
- Se han ejecutado `pnpm lint`, `pnpm test` y `pnpm build`, o se explican sus fallos.
- Se han ejecutado `cargo test` y `cargo clippy` cuando cambia código Rust.
- `CHANGELOG.md` y `CHANGELOG.es.md` están actualizados para cambios notables.
- No se incluyen secretos, contenido personal de vaults ni artefactos de compilación.

Consulta [Contribuir](../../CONTRIBUTING.es.md) para el proceso de contribución y [Pruebas](testing.md) para la estrategia de pruebas.
