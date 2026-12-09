# Arquitectura

[README](../../README.es.md) · [English](../en/architecture.md) · **Español**

Esta página describe la arquitectura prevista de SourisBoard y separa lo que existe hoy de lo que sigue planeado.

## Propósito

SourisBoard es una app de escritorio local-first para notas, dibujos y lienzos. Un vault es una carpeta normal que se puede copiar, mover, respaldar o confirmar en Git. La app puede añadir sincronización opcional con Google Drive y colaboración entre pares, pero ninguna de las dos es necesaria para trabajar en local.

## Estado actual

| Área                                 | Estado                                                   |
| ------------------------------------ | -------------------------------------------------------- |
| Vault y registro en `souris-core`    | Implementado con pruebas                                 |
| Base de diseño en React              | Implementada, todavía no ejecutable de extremo a extremo |
| Host de Tauri 2 y puente de comandos | En curso                                                 |
| Índice SQLite FTS5                   | Planeado                                                 |
| Sincronización con Drive             | Planeado                                                 |
| Colaboración en vivo                 | Planeado                                                 |

La Fase 0 sigue en curso. El workspace de Rust contiene actualmente solo `souris-core`; `souris-drive` y `souris-collab` son directorios reservados. El host de Tauri y el punto de entrada del frontend se están conectando.

## Descripción general del sistema

```text
┌────────────────────────────────────────────────────┐
│ Webview de Tauri                                   │
│ React + TypeScript + CSS Modules + Radix           │
│ Milkdown, Excalidraw, React Flow (planeado)        │
└────────────────────────┬───────────────────────────┘
                         │ Comandos y eventos de Tauri
┌────────────────────────▼───────────────────────────┐
│ Backend en Rust                                    │
│ souris-core   vault, registro, archivos, índice     │
│ souris-drive  sincronización con Drive (planeado)  │
│ souris-collab colaboración en vivo (planeado)      │
└───────────────┬──────────────────────┬─────────────┘
                │                      │
      Carpeta del vault         Almacenamiento de la app
      archivos portables        registro, índice,
                                estado de sync, logs
```

El webview se encarga de la presentación y del estado local de la interfaz. El backend en Rust se encarga del acceso al sistema de archivos, la persistencia, la sincronización y el transporte de colaboración. El frontend no debe escribir archivos del vault directamente.

## Componentes

### Frontend (`src/`)

- React y TypeScript con configuración estricta del compilador.
- CSS Modules puros y tokens de diseño; sin framework de CSS.
- Primitivas de Radix UI para diálogos, tooltips y comportamiento accesible de capas.
- `src/lib/tauri.ts` encapsula el límite de comandos de Tauri y devuelve un error claro fuera de Tauri.
- `src/i18n` ofrece textos en inglés y español. La app detecta el idioma y usa español como respaldo.
- `src/styles/tokens.css` define los temas claro y oscuro con acento violeta, espaciado, tipografía y movimiento.
- `src/components` contiene primitivas compartidas; `src/pages` contiene las pantallas de bienvenida, espacio de trabajo y UI lab.

Milkdown, Excalidraw y React Flow forman parte del diseño del producto, pero todavía no están integrados en el frontend.

### Host de Tauri (`src-tauri/`)

El host de Tauri 2 se está conectando. Expondrá una superficie pequeña de comandos al frontend y mantendrá las operaciones privilegiadas en Rust. El contrato actual del frontend incluye:

- `get_default_vault_path`
- `list_vaults`
- `create_vault`
- `open_vault`
- `remove_vault`
- `move_vault`
- `get_active_vault`

Estos comandos están declarados en `src/lib/tauri.ts`; los manejadores correspondientes en Tauri siguen pendientes. El host también controla la barra de título propia y, más adelante, el almacenamiento seguro de credenciales OAuth.

### Crates de Rust

| Crate           | Responsabilidad                                                                                                    | Estado                             |
| --------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| `souris-core`   | Marcador y ciclo de vida del vault, registro, escrituras atómicas, utilidades de archivos, futuro acceso al índice | Implementado para vault y registro |
| `souris-drive`  | OAuth PKCE, acceso a la API de Drive, sincronización bidireccional selectiva, estado de sync                       | Planeado                           |
| `souris-collab` | Ciclo de vida de salas, manejo de documentos Yjs, cliente de señalización WebRTC, TURN opcional                    | Planeado                           |

El workspace de Cargo en la raíz del repositorio incluye actualmente solo `souris-core`.

### Página para compartir e infraestructura

- `share/` contendrá la página estática para compartir salas, desplegada en Cloudflare Pages.
- `infra/cloudflare/` contendrá el Worker y el Durable Object de señalización.
- Una URL de sala tiene la forma `https://<domain>/r/<roomId>#<roomKey>`.
- La señalización está planeada sobre los planes gratuitos de Cloudflare Worker/Durable Object. TURN es opcional.
- Los respaldos por LAN y por código manual están planeados para cuando no haya conectividad directa o señalización.

El dominio de producción y los recursos de Cloudflare todavía no están configurados.

## Estructura del repositorio

| Ruta                                  | Propósito                                                              | Estado                    |
| ------------------------------------- | ---------------------------------------------------------------------- | ------------------------- |
| `src/`                                | Frontend React, componentes, páginas, i18n, tema, envoltorios de Tauri | Base presente             |
| `src-tauri/`                          | Host de Tauri 2, capacidades, iconos, manejadores Rust                 | Reservado; en integración |
| `crates/souris-core/`                 | Vault, registro, escrituras atómicas, pruebas                          | Implementado              |
| `crates/souris-drive/`                | Crate de sincronización con Google Drive                               | Reservado                 |
| `crates/souris-collab/`               | Crate de colaboración en vivo                                          | Reservado                 |
| `share/`                              | Página estática de sala/compartir                                      | Planeado                  |
| `infra/cloudflare/`                   | Worker y Durable Object de señalización                                | Planeado                  |
| `tests/e2e/`                          | Pruebas de escritorio de extremo a extremo                             | Reservado                 |
| `tests/visual/`                       | Pruebas de regresión visual                                            | Reservado                 |
| `scripts/`                            | Comprobaciones de paridad de i18n y documentación                      | Presente                  |
| `docs/en/`, `docs/es/`                | Documentación bilingüe                                                 | Presente                  |
| `Cargo.toml`                          | Manifiesto del workspace de Rust                                       | Presente; solo core       |
| `package.json`, `pnpm-workspace.yaml` | Scripts del frontend y definición del workspace                        | Presente                  |

## Modelo de datos

### Marcador del vault

Cada vault contiene `.sourisboard/vault.json`. El marcador es la fuente de verdad de la identidad del vault, de modo que se puede mover o copiar fuera de la app sin perderla.

| Campo           | Tipo   | Notas                                                               |
| --------------- | ------ | ------------------------------------------------------------------- |
| `id`            | string | UUID v4, creado una sola vez                                        |
| `name`          | string | Nombre visible, sin espacios en los extremos, máximo 120 caracteres |
| `formatVersion` | number | Actualmente `1`                                                     |

La validación rechaza IDs vacíos, versiones de formato no soportadas, JSON malformado y nombres con separadores de ruta o bytes NUL. El marcador se escribe de forma atómica y termina con un salto de línea.

### Contenido del vault

```text
mi-vault/
  .sourisboard/vault.json
  notes/*.md
  drawings/*.excalidraw
  canvases/*.canvas.json
  assets/
  .trash/
```

- Las notas son archivos Markdown normales.
- Los dibujos son archivos de escena de Excalidraw.
- Los lienzos son documentos JSON de SourisBoard.
- Assets contiene imágenes y otros medios referenciados.
- `.trash/` está reservada para borrados recuperables.

El núcleo actual crea `.sourisboard/`, `notes/`, `drawings/`, `canvases/` y `assets/`. `.trash/` todavía no se crea. Sus reglas de retención y restauración están por definir.

### Registro de vaults

El registro de múltiples vaults vive fuera del vault, en el directorio de configuración de la plataforma, en un archivo llamado `vaults.json`.

- Versión del esquema: `1`.
- Los registros contienen `id`, `name`, `path`, `createdAt` y `lastOpenedAt`.
- Las fechas usan RFC 3339 con milisegundos en UTC.
- Los registros se ordenan por apertura más reciente, luego por nombre y luego por ID.
- Un registro ausente se trata como un registro vacío.
- El registro se escribe de forma atómica y determinista.
- Un registro perdido o dañado debería poder recuperarse escaneando ubicaciones conocidas; el flujo automático de recuperación aún no está implementado.

### Índice y estado de sincronización

El índice SQLite FTS5 y el estado de sincronización vivirán fuera del vault, en almacenamiento gestionado por la app. Son estado reconstruible, no documentos del usuario.

- El índice contendrá texto de las notas y debe tratarse como dato local sensible.
- Los puntos de control de sincronización nunca deben confirmarse en Git ni escribirse dentro del vault.
- Las rutas exactas por plataforma y las reglas de migración no están finalizadas.

## Modelo de escritura y recuperación

`souris-core` escribe archivos mediante un helper atómico compartido:

1. Crea un archivo temporal en el directorio de destino.
2. Escribe el contenido completo.
3. Vacía y sincroniza el archivo.
4. Lo renombra sobre el destino.
5. En Unix, sincroniza el directorio padre con el mejor esfuerzo posible.

Esto evita marcadores de vault y registros escritos a medias. El registro se serializa desde una copia ordenada para que un mismo estado lógico produzca los mismos bytes.

La creación de un vault permite un directorio existente y no vacío, lo que hace posible convertir un checkout de Git en un vault. Un marcador existente se rechaza. Mover un vault conserva el marcador y su ID; los movimientos entre sistemas de archivos hacen una copia recursiva, la verifican y después eliminan el origen.

La reparación automática, la recuperación de conflictos y la restauración desde la papelera están planeadas.

## Flujos principales

### Crear un vault

La app elige una ruta, valida el nombre, crea el marcador y las carpetas de contenido, y registra el vault. El núcleo actual implementa la parte del sistema de archivos; el comando de Tauri y el flujo de interfaz se están conectando.

### Abrir y detectar un vault

Abrir un vault valida el marcador y la versión del formato. La detección comprueba la presencia de `.sourisboard/vault.json`. Una carpeta sin marcador no es un vault.

### Mover un vault

Un vault se puede mover a una ruta inexistente o a un directorio vacío. Se rechaza moverlo dentro de sí mismo, sobre un archivo o sobre un directorio no vacío. La ruta del registro se actualiza tras un movimiento correcto.

### Recuperar un vault

Como el marcador es la fuente de verdad, un vault se puede volver a registrar desde su carpeta. El descubrimiento y la recuperación automáticos están planeados.

### Búsqueda

Planeado: un indexador en segundo plano escribe en una base SQLite FTS5 local fuera del vault y sirve resultados ordenados al frontend. El índice debe poder borrarse y reconstruirse sin pérdida de datos.

### Sincronización con Google Drive

Planeado: OAuth PKCE con el permiso `drive.file`, contenido seleccionado por el usuario, sincronización bidireccional y estado de sync fuera del vault. La resolución de conflictos y la propagación de borrados no están finalizadas.

### Colaboración en vivo

Planeado: una escena de Excalidraw se sincroniza mediante un documento Yjs sobre WebRTC. La señalización usa un Worker y un Durable Object de Cloudflare; la página estática para compartir se aloja en Cloudflare Pages. La clave de sala viaja en el fragmento de la URL. TURN, LAN y el código manual son rutas opcionales. El diseño completo de manejo de claves y autorización necesita una revisión de seguridad antes de publicarse.

## Decisiones clave

- **Vaults local-first en carpetas normales.** El contenido del usuario permanece en archivos portables; no hace falta una base propietaria para leerlo.
- **Estado de la app separado.** Registro, índice y estado de sync viven fuera del vault para que la carpeta siga limpia y sea compatible con Git.
- **Escrituras atómicas deterministas.** Las actualizaciones no deben dejar documentos a medias ni diffs ruidosos.
- **Tauri 2 con backend en Rust.** El trabajo privilegiado de archivos y red queda fuera del webview.
- **React, TypeScript, CSS Modules y Radix.** La interfaz es propia, accesible y sin framework de CSS.
- **Stack de producto explícito.** Milkdown, Excalidraw, React Flow, SQLite FTS5, WebRTC y Yjs son integraciones planeadas, no funciones actuales.
- **Bilingüe por defecto.** Los textos de la app y la documentación se mantienen en inglés y español.
- **GPL-3.0.** La app y las contribuciones se licencian bajo GPL-3.0.

## Decisiones pendientes y configuración del usuario

Los siguientes puntos se aplazan intencionadamente y debe configurarlos la persona responsable del proyecto antes de publicar las funciones correspondientes:

- Dominio de producción para enlaces de sala y la página estática.
- Cuenta de Cloudflare, proyecto de Pages, Worker, namespace de Durable Object y secretos.
- Proyecto de Google Cloud, pantalla de consentimiento OAuth, cliente OAuth de escritorio y manejo de redirecciones.
- Servicio TURN opcional y sus credenciales.
- Certificados de firma de código para Windows/Linux y pipeline de publicación.
- Política de conflictos de sincronización, retención de la papelera, esquema del índice y estrategia de migración.
- Manejo de claves de colaboración, autorización y revisión de seguridad de extremo a extremo.

Ninguna credencial ni identificador de producción debe estar en el repositorio.

## Documentos relacionados

- [Primeros pasos](getting-started.md)
- [Desarrollo](development.md)
- [Pruebas](testing.md)
- [Hoja de ruta](roadmap.md)
- [Política de seguridad](../../SECURITY.es.md)
