# Primeros pasos

[README](../../README.es.md) · [English](../en/getting-started.md) · **Español**

Esta guía explica cómo ejecutar SourisBoard desde el código fuente durante la Fase 0. Todavía no hay instalador ni versión estable.

## Antes de empezar

SourisBoard está en construcción activa. La base de diseño del frontend y las primitivas de vault de `souris-core` existen, pero el host de Tauri y la app completa todavía se están conectando. Es normal encontrar comportamiento incompleto y comprobaciones que fallan mientras se monta la base.

### Requisitos

| Requisito                             | Motivo                                                                                                                  |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Windows 10/11 o Linux                 | Plataformas objetivo actuales                                                                                           |
| Git                                   | Clonar el repositorio                                                                                                   |
| Node.js 20 o superior                 | Requerido por `package.json`                                                                                            |
| pnpm                                  | Gestor de paquetes del repositorio                                                                                      |
| Rust estable                          | Necesario para el workspace de Rust y, más adelante, para el host de Tauri                                              |
| Dependencias del sistema para Tauri 2 | Necesarias cuando el host de escritorio esté conectado: WebView2 en Windows, WebKitGTK y paquetes relacionados en Linux |

Hoy no se necesitan variables de entorno para desarrollar el frontend. Las credenciales de OAuth, Cloudflare, TURN y firma no hacen falta hasta que se implementen sus funciones.

## Obtener el repositorio

```bash
git clone https://github.com/SourisCG/SourisBoard.git
cd SourisBoard
```

Resultado esperado: el repositorio se clona y la shell queda dentro de la raíz del proyecto. Ejecuta todos los comandos desde la raíz del repositorio salvo que una sección indique lo contrario.

## Instalar dependencias

```bash
pnpm install
```

Resultado esperado: pnpm instala las dependencias del frontend desde `pnpm-lock.yaml` y termina con código 0.

## Ejecutar el servidor de desarrollo

```bash
pnpm dev
```

Resultado esperado: Vite arranca en `http://localhost:1420/`. El puerto está fijado en `vite.config.ts`.

Durante la Fase 0, el servidor de desarrollo puede arrancar antes de que la app esté completa. Si la página aparece en blanco o falta el punto de entrada del frontend, la interfaz de escritorio todavía no está conectada.

## Compilar el frontend

```bash
pnpm build
```

Resultado esperado cuando la integración esté completa: TypeScript pasa la comprobación de tipos y Vite escribe la compilación de producción en `dist/`.

Durante la Fase 0, el comando puede detenerse en la comprobación de TypeScript mientras se añaden el punto de entrada, los tipos de Node y los archivos de integración. Trata el error concreto como trabajo en curso, no como el comportamiento de una versión publicada.

## Ejecutar las comprobaciones

```bash
pnpm lint
pnpm test
cargo test
cargo clippy
```

Resultado esperado cuando la Fase 0 esté estable:

- `pnpm lint` termina con código 0 cuando pasan ESLint y Stylelint.
- `pnpm test` ejecuta la suite de Vitest y termina con código 0.
- `cargo test` ejecuta las pruebas del workspace de Rust y termina con código 0.
- `cargo clippy` termina sin advertencias.

Estado actual: las pruebas de Rust de `souris-core` pasan, Clippy está limpio y la suite de pruebas del frontend pasa. El lint y la compilación del frontend todavía se están estabilizando. Consulta [Pruebas](testing.md) para más detalles y resolución de problemas.

## Crear el primer vault (planeado)

El flujo previsto en el primer arranque es:

1. Abrir SourisBoard.
2. Crear el vault predeterminado, crear uno en una carpeta personalizada o abrir una carpeta existente.
3. SourisBoard escribe `.sourisboard/vault.json` y las carpetas de contenido.
4. El vault se añade al registro de múltiples vaults y aparece en los recientes.

El núcleo del vault existe, pero este flujo no está disponible de extremo a extremo hasta que se conecten los comandos de Tauri y el punto de entrada del frontend. No crees datos de producción con la compilación actual.

## Dónde viven los datos

- El contenido del usuario vive dentro de la carpeta del vault: notas, dibujos, lienzos y assets.
- El índice de búsqueda SQLite y el estado de sincronización vivirán fuera del vault, en almacenamiento gestionado por la app.
- El registro de múltiples vaults vive fuera del vault, en el directorio de configuración de la plataforma, en `vaults.json`.
- Las rutas exactas por plataforma no están finalizadas y se documentarán cuando el host esté conectado.

Como el vault son archivos normales, puedes moverlo o copiarlo con las herramientas del sistema. El marcador es la fuente de verdad de la identidad del vault.

## Resolución de problemas

| Síntoma                                                   | Causa probable                                                     | Acción                                                                                                                  |
| --------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `pnpm: command not found`                                 | pnpm no está instalado o no está en `PATH`.                        | Instala pnpm y abre una shell nueva.                                                                                    |
| Se rechaza la versión de Node                             | Node.js es anterior a 20.                                          | Instala Node.js 20 o superior.                                                                                          |
| `Port 1420 is already in use`                             | Hay otro servidor de desarrollo en marcha.                         | Detén el otro proceso o servidor y vuelve a ejecutar `pnpm dev`.                                                        |
| Vite arranca pero la interfaz está en blanco              | El punto de entrada o la app todavía no están conectados.          | Confirma que estás en el commit más reciente de la Fase 0; es lo esperado hasta que llegue la integración.              |
| `pnpm build` falla en TypeScript                          | Configuración o archivos de entrada incompletos de la Fase 0.      | Lee el primer error, revisa la rama actual y no des por hecho que la compilación ya está soportada.                     |
| `pnpm lint` falla                                         | La base de lint del frontend se está estabilizando.                | Ejecuta el comando desde la raíz del repositorio y usa la salida como lista de trabajo; consulta [Pruebas](testing.md). |
| `cargo test` o `cargo clippy` no encuentran un manifiesto | No estás en la raíz del repositorio.                               | Cambia a la raíz, donde está `Cargo.toml`.                                                                              |
| Una acción de vault devuelve `not_tauri`                  | El frontend se ejecuta en un navegador, no en el host de Tauri.    | Usa el entorno de escritorio cuando esté conectado; el navegador por sí solo no puede operar vaults.                    |
| Permiso denegado al abrir un vault                        | La carpeta seleccionada no es legible o escribible por tu usuario. | Elige una carpeta propia o corrige sus permisos.                                                                        |

Si una comprobación falla, incluye el comando completo, el primer error, tu sistema operativo y las versiones de Node/Rust cuando pidas ayuda. Nunca pegues tokens OAuth, claves de sala ni contenido personal de un vault.

## Siguientes pasos

- Lee la [Arquitectura](architecture.md).
- Sigue el flujo de [Desarrollo](development.md).
- Revisa la estrategia y el estado de [Pruebas](testing.md).
- Consulta la [Hoja de ruta](roadmap.md) para lo planeado.
