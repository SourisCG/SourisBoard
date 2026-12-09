# SourisBoard

SourisBoard es una aplicación de conocimiento y pizarra local-first para Windows y Linux. Tus notas, dibujos y lienzos viven en una carpeta normal que te pertenece; la app añade edición, búsqueda, copia de seguridad opcional en Google Drive y colaboración en vivo sobre dibujos.

[English](README.md) · **Español**

> **Estado: Fase 0 en curso.** SourisBoard todavía no está lista para uso diario ni para datos de producción. "Hecho" significa que la base existe en el repositorio, no que una función se haya publicado.

## Qué quiere ser SourisBoard

SourisBoard está pensada como un espacio tranquilo para pensar y dibujar:

- Escribir notas en Markdown portable.
- Dibujar y crear diagramas con Excalidraw.
- Organizar ideas en lienzos con React Flow.
- Encontrarlo todo con un índice local SQLite FTS5.
- Respaldar el contenido seleccionado en un Google Drive personal.
- Colaborar en vivo sobre dibujos, directamente entre pares.

El objetivo es una app de escritorio que funcione primero sin conexión y trate la nube como algo opcional.

## Estado actual

| Área                            | Estado   | Detalles                                                                                                                                                                                            |
| ------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base de diseño del frontend     | Hecho    | Base de interfaz en React y TypeScript, tokens de diseño, componentes básicos, barra de título propia, pantallas de bienvenida y espacio de trabajo, textos en inglés/español y temas claro/oscuro. |
| Primitivas del núcleo de vaults | Hecho    | `souris-core` implementa el marcador de vault, crear/abrir/detectar/mover, un registro externo de vaults, escrituras atómicas deterministas y pruebas unitarias/de integración.                     |
| Documentación bilingüe          | Hecho    | README, guía de contribución, seguridad, registro de cambios y páginas de `docs/` en inglés y español.                                                                                              |
| Integración de escritorio       | En curso | El host de Tauri 2, el puente de comandos Rust, el punto de entrada del frontend y la app completa todavía se están conectando.                                                                     |
| Notas, dibujos y lienzos        | Planeado | Milkdown, Excalidraw y React Flow forman parte del diseño del producto, pero aún no están integrados.                                                                                               |
| Búsqueda                        | Planeado | El índice SQLite FTS5 está planeado y vivirá fuera del vault.                                                                                                                                       |
| Sincronización con Google Drive | Planeado | Sincronización bidireccional y selectiva con OAuth PKCE y el permiso `drive.file`.                                                                                                                  |
| Colaboración en vivo            | Planeado | WebRTC P2P con Yjs, salas propias, señalización en Cloudflare, página estática para compartir y TURN opcional.                                                                                      |
| Empaquetado y versiones         | Planeado | Todavía no hay instaladores ni compilaciones firmadas para Windows/Linux.                                                                                                                           |

## Principios del producto

- **Local-first.** La app debe seguir siendo útil sin cuenta y sin conexión.
- **Archivos normales.** Un vault es una carpeta normal de archivos Markdown, Excalidraw y JSON.
- **Compatible con Git.** Las escrituras son deterministas y atómicas para que los diffs reflejen cambios reales.
- **Nube opcional.** La copia en Google Drive y la colaboración en vivo son funciones opcionales.
- **Bilingüe.** La app y la documentación se mantienen en inglés y español.
- **Accesible por defecto.** Se prefieren las primitivas de Radix y los patrones de interfaz que funcionan con teclado.

## Tecnología

| Capa                     | Elección                                   | Estado en Fase 0          |
| ------------------------ | ------------------------------------------ | ------------------------- |
| Entorno de escritorio    | Tauri 2 + Rust                             | En integración            |
| Interfaz                 | React + TypeScript                         | Base presente             |
| Estilos                  | CSS Modules puros y tokens de diseño       | Base presente             |
| Primitivas headless      | Radix UI                                   | En uso para capas básicas |
| Editor de notas          | Milkdown                                   | Planeado                  |
| Dibujos                  | Excalidraw                                 | Planeado                  |
| Lienzos                  | React Flow                                 | Planeado                  |
| Índice de búsqueda       | SQLite FTS5                                | Planeado                  |
| Sincronización con Drive | Google Drive API, OAuth PKCE, `drive.file` | Planeado                  |
| Colaboración             | WebRTC + Yjs                               | Planeado                  |
| Tipografía               | Poppins + Inter                            | En uso                    |
| Acento                   | Violeta                                    | En uso                    |

La dirección visual está inspirada en AppFlowy: una superficie tranquila, un acento violeta, temas claro y oscuro, y una barra de título propia dibujada en el webview.

## Formato del vault

Un **vault** es una carpeta normal que SourisBoard puede abrir. La estructura objetivo es:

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

- `.sourisboard/vault.json` es el marcador que identifica la carpeta como vault.
- `notes/`, `drawings/`, `canvases/` y `assets/` contienen el contenido del usuario.
- `.trash/` está reservada para borrados recuperables.
- El índice SQLite, el estado de sincronización y el registro de vaults viven fuera del vault, en almacenamiento gestionado por la app, nunca dentro del vault.

El marcador guarda actualmente un UUID estable, el nombre del vault y la versión del formato. El núcleo actual crea el marcador y las cuatro carpetas de contenido; `.trash/` y el índice aún no están implementados. Consulta [Arquitectura](docs/es/architecture.md) para el modelo de datos.

## Documentación

| English                                       | Español                                      |
| --------------------------------------------- | -------------------------------------------- |
| [Getting started](docs/en/getting-started.md) | [Primeros pasos](docs/es/getting-started.md) |
| [Architecture](docs/en/architecture.md)       | [Arquitectura](docs/es/architecture.md)      |
| [Development](docs/en/development.md)         | [Desarrollo](docs/es/development.md)         |
| [Testing](docs/en/testing.md)                 | [Pruebas](docs/es/testing.md)                |
| [Roadmap](docs/en/roadmap.md)                 | [Hoja de ruta](docs/es/roadmap.md)           |
| [Contributing](CONTRIBUTING.md)               | [Contribuir](CONTRIBUTING.es.md)             |
| [Security](SECURITY.md)                       | [Seguridad](SECURITY.es.md)                  |
| [Changelog](CHANGELOG.md)                     | [Registro de cambios](CHANGELOG.es.md)       |

La documentación se mantiene en pares inglés/español con la misma estructura. Si cambias un idioma, actualiza el otro en el mismo pull request.

## Inicio rápido de desarrollo

Requisitos: Node.js 20 o superior y pnpm. Rust estable y las dependencias del sistema para Tauri 2 serán necesarios cuando el host de escritorio esté conectado.

```bash
git clone https://github.com/SourisCG/SourisBoard.git
cd SourisBoard
pnpm install
pnpm dev
```

`pnpm dev` inicia el servidor de desarrollo de Vite en el puerto 1420. La app de escritorio completa todavía no se puede ejecutar.

Comprobaciones habituales:

```bash
pnpm build
pnpm lint
pnpm test
cargo test
cargo clippy
```

Los comandos de Rust cubren actualmente solo el workspace `souris-core`. La integración con Tauri sigue en curso y algunas comprobaciones del frontend pueden fallar durante la Fase 0. Consulta [Desarrollo](docs/es/development.md) y [Pruebas](docs/es/testing.md) para el estado actual y la resolución de problemas.

## Seguridad y privacidad

SourisBoard está diseñada para mantener tus datos en local. La app no cifra el vault, así que cualquiera con acceso a la carpeta puede leerlo. El índice de búsqueda puede contener texto de las notas y debe protegerse junto con el directorio de datos de la app. El acceso a la red se limita a funciones opcionales como la sincronización con Google Drive y la colaboración en vivo. Para informar de una vulnerabilidad, sigue [SECURITY.es.md](SECURITY.es.md); no abras una incidencia pública con detalles de explotación.

## Licencia

SourisBoard se distribuye bajo la GNU General Public License v3.0. Consulta [LICENSE](LICENSE).
