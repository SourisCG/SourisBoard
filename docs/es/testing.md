# Pruebas

[README](../../README.es.md) · [English](../en/testing.md) · **Español**

Esta página describe la estrategia de pruebas, los comandos exactos, los resultados esperados y el estado actual de la Fase 0.

## Estado

Las pruebas de Rust de `souris-core` y la suite de componentes del frontend pasan. La configuración de lint y compilación del frontend todavía se está estabilizando. Un flujo de CI ejecuta las comprobaciones web y de Rust en pushes y pull requests, pero puede estar en rojo hasta que termine la estabilización de lint y compilación.

## Estrategia

| Capa                              | Herramientas                                  | Alcance                                                         | Estado             |
| --------------------------------- | --------------------------------------------- | --------------------------------------------------------------- | ------------------ |
| Unidad y componentes del frontend | Vitest, jsdom, Testing Library, jest-dom      | Tema, i18n, estados de componentes, comportamiento de pantallas | Presente y pasando |
| Unidad e integración de Rust      | `cargo test`, `tempfile`, `insta`, `proptest` | Vault, registro, escrituras atómicas, serialización             | Presente y pasando |
| Comprobaciones estáticas          | TypeScript, ESLint, Stylelint                 | Tipos, estilo de código, convenciones CSS                       | En estabilización  |
| Documentación                     | `pnpm i18n:check`, `pnpm docs:check`          | Paridad de idiomas, pares de documentos, enlaces relativos      | Presente           |
| Extremo a extremo                 | Reservado en `tests/e2e/`                     | Flujos de escritorio y operaciones de archivos                  | Planeado           |
| Regresión visual                  | Reservado en `tests/visual/`                  | Estabilidad de temas y diseño                                   | Planeado           |
| Escritorio manual                 | Windows y Linux                               | Webview, permisos, barra de título, comportamiento sin conexión | Planeado           |

## Comandos y resultados esperados

Ejecuta todos los comandos desde la raíz del repositorio.

| Comando           | Resultado esperado                                                      | Estado actual de Fase 0                                                                     |
| ----------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `pnpm test`       | La suite de Vitest pasa y termina con código 0.                         | Pasa.                                                                                       |
| `cargo test`      | Las pruebas del workspace de Rust pasan y terminan con código 0.        | Pasan las pruebas de vault, registro, sistema de archivos y serialización de `souris-core`. |
| `pnpm lint`       | ESLint y Stylelint pasan sin errores.                                   | En estabilización; corrige problemas nuevos en lugar de añadirlos.                          |
| `pnpm build`      | TypeScript pasa y Vite escribe `dist/`.                                 | Incompleto hasta que se conecten el punto de entrada y la integración del frontend.         |
| `cargo clippy`    | Clippy termina sin advertencias.                                        | Pasa limpio; la CI falla ante cualquier advertencia.                                        |
| `pnpm i18n:check` | Las claves de inglés y español coinciden y tienen valores no vacíos.    | Pasa.                                                                                       |
| `pnpm docs:check` | Existen los pares raíz y de `docs/`, y los enlaces relativos resuelven. | Pasa cuando ambos idiomas están completos.                                                  |

Una comprobación en rojo no es motivo para ignorarla. Registra el primer error, confirma si es una carencia conocida de la Fase 0 y evita introducir fallos nuevos.

## Pruebas de Rust

Las pruebas de Rust cubren el núcleo implementado:

- Crear un vault escribe el marcador y las carpetas de contenido.
- Los IDs de vault son UUID v4 y se conservan al mover.
- Los nombres se limpian, se limitan en longitud y se validan.
- Se permiten directorios existentes no vacíos y checkouts de Git.
- Se rechazan vaults existentes, archivos como raíz, marcadores malformados y versiones de formato no soportadas.
- Mover un vault conserva el contenido, rechaza destinos inseguros y verifica copias entre sistemas de archivos.
- Los archivos de registro cargan, guardan, ordenan de forma determinista y rechazan JSON malformado.
- Las escrituras atómicas crean directorios padre, sobrescriben archivos completos, conservan bytes y no dejan archivos temporales.
- Las pruebas de serialización y de propiedades protegen la salida estable.

Las pruebas usan directorios `tempfile` y nunca tocan un vault real de usuario.

## Pruebas del frontend

La suite del frontend usa Vitest con jsdom y Testing Library. Está pensada para cubrir:

- Resolución y persistencia del tema.
- Paridad de claves de idioma y comportamiento de respaldo.
- Estados de componentes, etiquetas accesibles, teclado y estados deshabilitado/cargando.
- Comportamiento de las pantallas de bienvenida y espacio de trabajo con props sintéticas.
- Errores del límite de Tauri cuando se ejecuta fuera del host de escritorio.

Mockea la API de Tauri en lugar de invocar comandos reales en las pruebas de componentes. No dependas de la red, de archivos reales ni del directorio home del usuario.

## Qué probar al añadir funciones

### Ciclo de vida del vault

Cubre crear, abrir, detectar, mover y recuperar. Incluye errores de permisos, rutas ausentes, destinos de movimiento no vacíos, nombres inválidos y corrupción del marcador. Verifica la ruta del registro y el vault activo después de cada operación.

### Escrituras y serialización

Verifica bytes deterministas, reemplazo atómico, saltos de línea finales y conservación de archivos no relacionados. Comprueba que los índices, cachés y estado de sync nunca aparecen dentro del vault.

### Búsqueda

Indexa un vault temporal, reconstruye desde cero, borra y vuelve a indexar, y consulta contenido Unicode. Verifica que borrar el índice no elimina archivos del usuario.

### Sincronización con Drive

Usa una API de Drive falsa y tokens sintéticos. Cubre subida/descarga selectiva, borrado remoto, conflictos, sincronización interrumpida y refresco de tokens. Nunca uses credenciales reales en las pruebas.

### Colaboración

Prueba la convergencia de documentos Yjs con independencia de WebRTC. Cubre reconexión, actualizaciones duplicadas, mensajes malformados y manejo de claves de sala. Hacen falta pruebas manuales con dos pares para el comportamiento real de WebRTC y TURN.

### Editores y lienzos

Pruebas de ida y vuelta para Markdown, escenas de Excalidraw y JSON de lienzos. Cubre escapado, documentos grandes y archivos creados por versiones anteriores.

## Datos de prueba y privacidad

- Usa directorios temporales y nombres sintéticos.
- Nunca copies un vault real al repositorio ni a un fixture de pruebas.
- Nunca confirmes tokens OAuth, claves de sala, notas personales ni datos de producción.
- No hagas que las pruebas dependan del directorio home de una persona.
- Limpia los recursos temporales incluso cuando una prueba falla.
- Redacta secretos en la salida de errores y en las capturas.

## Comprobaciones manuales de escritorio

Cuando el host de Tauri esté conectado, verifica:

- Crear, abrir, detectar, mover y recuperar un vault en Windows y Linux.
- Confirmar que el marcador y las carpetas de contenido se crean en la ubicación esperada.
- Confirmar que los errores de permisos producen un mensaje útil.
- Cambiar entre temas claro/oscuro y ambos idiomas.
- Minimizar, maximizar, restaurar y cerrar desde la barra de título propia.
- Trabajar sin conexión y confirmar que las funciones locales siguen funcionando.
- Confirmar que las funciones de red opcionales están inactivas hasta que se activen explícitamente.

## Resolución de problemas

| Síntoma                                                          | Causa probable                                                         | Acción                                                                             |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `pnpm test` no encuentra pruebas                                 | Vitest no encuentra archivos que coincidan con su patrón.              | Confirma que las pruebas terminan en `.test.ts` o `.test.tsx` y están bajo `src/`. |
| Una prueba de componente falla al añadir comportamiento de Tauri | La prueba invoca el límite real de Tauri.                              | Mockea el módulo de Tauri o prueba el comportamiento puro de la interfaz.          |
| Avisos de `act` en React                                         | Hay actualizaciones de estado fuera de los helpers de Testing Library. | Usa `findBy*`, `waitFor` o `userEvent` según corresponda.                          |
| `cargo test` no encuentra un manifiesto                          | No estás en la raíz del repositorio.                                   | Ejecútalo desde el directorio que contiene `Cargo.toml`.                           |
| Clippy muestra advertencias                                      | El código actual tiene hallazgos conocidos de nivel advertencia.       | Corrígelos o explica por qué se aplazan; no añadas nuevos.                         |
| `pnpm docs:check` informa de un enlace roto                      | Una ruta relativa o un par de archivos es incorrecto.                  | Corrige el enlace o añade el par de idioma que falta.                              |
| `pnpm i18n:check` informa de una clave ausente                   | Se actualizó un idioma sin el otro.                                    | Añade la clave a ambos archivos de idioma.                                         |

Consulta [Desarrollo](development.md) para las convenciones y [Primeros pasos](getting-started.md) para la resolución de problemas de instalación.
