# Primeros pasos

[README](../../README.es.md) · [English](../en/getting-started.md) · **Español**

Esta guía explica cómo ejecutar SourisBoard desde el código fuente y crear tu primer vault. Los artefactos AppImage, deb, rpm y NSIS `.exe` sin firmar se pueden generar y publicar en un GitHub Release con el [flujo de publicación](../../.github/workflows/release.yml) manual, aunque las compilaciones todavía no están firmadas. Para un recorrido función por función, consulta la [Guía de usuario](user-guide.md).

## Lo que necesitas

SourisBoard está en desarrollo temprano. El host de escritorio, los vaults, las notas, los dibujos, los lienzos, la búsqueda, Google Drive y la colaboración existen en el repositorio. El flujo de publicación manual genera instaladores de escritorio sin firmar con pruebas de humo y sumas SHA-256. La firma de código, el actualizador, la versión pública y la validación en vivo de los servicios externos siguen pendientes.

### Requisitos

| Requisito                             | Por qué                                                                                                         |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Windows 10/11 o Linux                 | Plataformas de desarrollo actuales                                                                              |
| Git                                   | Clonar el repositorio                                                                                           |
| Node.js 20 o superior                 | Requerido por `package.json`; la CI usa Node.js 22                                                              |
| pnpm                                  | Gestor de paquetes del repositorio y de la CI                                                                   |
| Rust estable                          | Requerido por el host de Tauri, `souris-core` y `souris-drive`                                                  |
| Dependencias del sistema para Tauri 2 | WebView2 y las herramientas de compilación de MSVC en Windows; paquetes de desarrollo de WebKitGTK/GTK en Linux |

En Debian/Ubuntu, la CI instala estos paquetes para compilar en Linux:

```bash
sudo apt-get update
sudo apt-get install -y \
  libwebkit2gtk-4.1-dev \
  libappindicator3-dev \
  librsvg2-dev \
  patchelf \
  libgtk-3-dev \
  libsoup-3.0-dev \
  build-essential \
  curl \
  wget \
  file
```

Consulta los [requisitos de Tauri](https://v2.tauri.app/start/prerequisites/) para las instrucciones actuales de cada plataforma. No se necesitan variables de entorno para el uso local. Las credenciales de Google Drive, Cloudflare y TURN solo hacen falta al configurar esas funciones opcionales.

## Clonar e instalar

```bash
git clone https://github.com/SourisCG/SourisBoard.git
cd SourisBoard
pnpm install
```

Resultado esperado: pnpm instala la app raíz y los proyectos del workspace `packages/collab`, `share` e `infra/cloudflare` desde el archivo de bloqueo y termina con código 0.

## Ejecutar la app de escritorio

```bash
pnpm tauri dev
```

Resultado esperado: Tauri inicia el servidor de desarrollo de Vite en `http://localhost:1420/` y abre la ventana de SourisBoard. La primera compilación de Rust puede tardar varios minutos.

La barra de título propia usa los controles de ventana de Tauri, así que minimizar, maximizar, restaurar y cerrar necesitan la ventana de escritorio. Si solo trabajas en componentes React compartidos, `pnpm dev` inicia Vite en el navegador, pero las funciones de vault y archivos devuelven `not_tauri`.

## Crear tu primer vault

La pantalla de primer uso ofrece:

1. **Crear vault predeterminado**: crea `SourisBoard` dentro de tu carpeta de Documentos, o en tu carpeta personal si Documentos no está disponible.
2. **Crear vault**: elige una carpeta. SourisBoard crea la carpeta si hace falta.
3. **Abrir carpeta como vault**: abre un vault existente seleccionando su carpeta raíz.

Crear un vault escribe `.sourisboard/vault.json` y las carpetas de contenido `notes/`, `drawings/`, `canvases/` y `assets/`. Se permite una carpeta existente y no vacía, así que un checkout de Git puede convertirse en vault; una carpeta que ya contiene un marcador se abre en lugar de sobrescribirse.

Con un vault abierto, usa el menú del vault en la parte superior de la barra lateral para cambiar de vault, crear otro, abrir una carpeta como vault, mover el vault actual, quitarlo del registro o cerrarlo. Quitar un vault solo elimina la entrada del registro; no borra tus archivos. Mover un vault conserva su marcador e ID.

El último vault abierto se restaura en el siguiente inicio. El registro de vaults vive fuera del vault, en el directorio de configuración de la app, en `vaults.json`.

## Crear tu primer contenido

### Nota

1. Selecciona **Notas** en la barra lateral.
2. Selecciona **Nueva nota**.
3. Escribe un título y, opcionalmente, una carpeta relativa al vault como `notes/proyectos`.
4. Empieza a escribir en el editor.

Las notas nuevas se crean como archivos Markdown con `# Título`. Si el título ya existe, SourisBoard añade `-2`, `-3`, etc. El editor guarda automáticamente tras una pausa breve; `Ctrl+S`/`Cmd+S` guarda de inmediato. Usa `Ctrl+N`/`Cmd+N` para una nota nueva y `Ctrl+P`/`Cmd+P` o `Ctrl+K`/`Cmd+K` para enfocar la búsqueda.

La búsqueda se ejecuta al escribir al menos dos caracteres. El panel lateral muestra los backlinks y las etiquetas de la nota abierta.

### Dibujo

1. Selecciona **Dibujos** en la barra lateral.
2. Selecciona **Nuevo dibujo**.
3. Escribe un título y crea la escena `.excalidraw`.

Los cambios se guardan automáticamente. Usa el botón de colaboración en la cabecera del dibujo para crear o unirte a una sala en vivo. La configuración de salas se describe en [Colaboración](collaboration.md).

### Lienzo

1. Selecciona **Lienzos** en la barra lateral.
2. Selecciona **Nuevo lienzo**.
3. Abre la paleta de tarjetas, añade notas o dibujos y conecta las tarjetas arrastrando entre sus puntos de conexión.
4. Haz doble clic en una tarjeta para abrir la nota o el dibujo enlazado.

Los cambios del lienzo se guardan automáticamente. Al cambiar de sección se guardan primero los cambios pendientes de notas, dibujos o lienzos.

## Funciones opcionales

- [Colaboración en vivo](collaboration.md): configura un dominio, Cloudflare Workers y el Worker de señalización.
- [Google Drive](google-drive.md): crea un cliente OAuth de escritorio en Google Cloud y conecta una cuenta de Drive.

Ambas funciones existen, pero la CI no las valida contra cuentas ni despliegues de producción reales. Prueba primero con datos no críticos.

## Ejecutar las comprobaciones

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

Resultado esperado: ESLint, Stylelint, TypeScript, Vitest, las pruebas del workspace de Rust, Clippy, la paridad de idiomas y la paridad de documentación pasan. Las suites actuales contienen 601 pruebas de frontend, 506 de Rust y 46 del protocolo del Worker, además de cobertura Playwright de extremo a extremo, accesibilidad y regresión visual. Consulta [Pruebas](testing.md) para más detalles.

Compilaciones adicionales:

```bash
pnpm --dir share build
pnpm --dir infra/cloudflare typecheck
pnpm --dir infra/cloudflare test
```

## Dónde viven los datos

- **Vault:** notas, dibujos, lienzos, assets, `.sourisboard/vault.json` y `.trash/`.
- **Directorio de configuración de la app:** `vaults.json` (registro), `indexes/<hash>.sqlite3` (un índice FTS5 por vault) y `drive.json` (ajustes de Drive y conflictos sin resolver).
- **Directorio de datos de la app:** `drive/<id-de-vault>.sqlite3` (manifiesto y estado base de Drive).
- **Llavero del sistema operativo:** tokens de acceso y refresco de Google Drive, bajo el servicio `sourisboard-drive`.
- **Almacenamiento local del navegador:** tema, idioma, identidad de colaboración, servidor de colaboración y una copia en caché del ID de cliente de Drive.

Tauri resuelve los directorios exactos de cada plataforma para el identificador de aplicación `sourisboard.souriscg.dev`. Están fuera del vault y deben protegerse como contenido del usuario.

## Resolución de problemas

| Síntoma                                      | Causa probable                                                                        | Acción                                                                                             |
| -------------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `pnpm: command not found`                    | pnpm no está instalado o no está en `PATH`.                                           | Instala pnpm y vuelve a abrir la shell.                                                            |
| Se rechaza la versión de Node                | Node.js es anterior a 20.                                                             | Instala Node.js 20 o superior.                                                                     |
| `Port 1420 is already in use`                | Hay otro servidor de Vite o Tauri en marcha.                                          | Detén el otro proceso y ejecuta `pnpm tauri dev` de nuevo.                                         |
| La compilación de Tauri falla en Linux       | Faltan paquetes de desarrollo de WebKitGTK, GTK o libsoup.                            | Instala los paquetes indicados arriba o sigue los requisitos de Tauri.                             |
| La compilación de Tauri falla en Windows     | Faltan WebView2 o las herramientas de compilación de MSVC.                            | Instala las herramientas de compilación de C++ de Visual Studio y el runtime de WebView2.          |
| El navegador muestra `not_tauri`             | Usaste `pnpm dev` sin el host de Tauri.                                               | Ejecuta `pnpm tauri dev` para las funciones de vault y archivos.                                   |
| `pnpm tauri dev` no abre ventana             | La compilación de Rust falló o el frontend no arrancó.                                | Lee el primer error de la terminal; ejecuta `pnpm build` y `cargo check --workspace` por separado. |
| Se rechaza la creación del vault             | La carpeta contiene un marcador existente o no es un directorio.                      | Usa **Abrir carpeta como vault** para un vault existente o elige otra carpeta.                     |
| Se rechaza el destino al mover               | El destino es la misma carpeta, está dentro del vault, es un archivo o no está vacío. | Elige una ruta inexistente o un directorio vacío.                                                  |
| Una nota o dibujo informa `content_conflict` | El archivo cambió en disco después de abrirlo.                                        | Usa **Recargar** para cargar la versión del disco o **Sobrescribir** para conservar la del editor. |
| Google Drive dice que falta un ID de cliente | No hay un ID de cliente OAuth guardado.                                               | Sigue la [configuración de Google Drive](google-drive.md).                                         |
| La colaboración dice que falta el servidor   | No hay una URL base de colaboración configurada.                                      | Configúrala en **Ajustes**, como se describe en [Colaboración](collaboration.md).                  |
| La señalización está desconectada            | La ruta del Worker, el dominio o la red no están disponibles.                         | Comprueba `https://<domain>/healthz` y la ruta del Worker.                                         |
| `pnpm docs:check` informa de un enlace roto  | Una ruta relativa o un par de idiomas es incorrecto.                                  | Corrige el enlace o añade el archivo correspondiente en el otro idioma.                            |

Nunca pegues tokens OAuth, claves de sala, secretos de cliente ni contenido personal de vaults en una incidencia.

## Siguientes pasos

- Lee la [Guía de usuario](user-guide.md) para el comportamiento diario.
- Lee [Arquitectura](architecture.md) para el diseño del sistema.
- Sigue el flujo de [Desarrollo](development.md).
- Revisa [Pruebas](testing.md) y la [Hoja de ruta](roadmap.md).
