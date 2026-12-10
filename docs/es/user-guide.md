# Guía de usuario

[README](../../README.es.md) · [English](../en/user-guide.md) · **Español**

Esta guía describe el comportamiento de la app de escritorio SourisBoard. Para instalar desde el código fuente, consulta [Primeros pasos](getting-started.md).

## Conceptos

- **Vault:** una carpeta normal con un marcador `.sourisboard/vault.json` y tu contenido.
- **Nota:** un archivo Markdown, normalmente dentro de `notes/`.
- **Dibujo:** una escena de Excalidraw guardada como archivo `.excalidraw`.
- **Lienzo:** un tablero de SourisBoard guardado como archivo `.canvas.json` con tarjetas de notas y dibujos.
- **Estado de la app:** el registro, el índice de búsqueda, los ajustes de Drive y el manifiesto de Drive. Vive fuera del vault.
- **Sala:** una sesión efímera de colaboración identificada por un ID de sala y protegida por una clave de sala.

## Vaults

### Crear un vault

En la pantalla de primer uso:

- **Crear vault predeterminado** usa tu carpeta de Documentos (o la carpeta personal como respaldo) y crea `SourisBoard`.
- **Crear vault** pide una carpeta y crea el vault allí.
- **Abrir carpeta como vault** registra una carpeta de vault existente.

Un vault puede crearse dentro de una carpeta existente y no vacía, incluido un checkout de Git. SourisBoard escribe `.sourisboard/vault.json`, `notes/`, `drawings/`, `canvases/` y `assets/`, y se niega a sobrescribir un marcador existente.

### Cambiar, mover, quitar y cerrar

Usa el menú del vault en la parte superior de la barra lateral:

- **Vaults recientes** lista los vaults registrados. Al seleccionar uno se abre.
- **Crear vault predeterminado**, **Crear vault** y **Abrir carpeta como vault** añaden otro vault.
- **Mover vault** copia el vault a una nueva ubicación, verifica la copia, elimina la carpeta anterior y conserva el mismo ID. El destino debe no existir o ser una carpeta vacía; moverlo dentro del vault se rechaza.
- **Quitar del registro** elimina la entrada solo de SourisBoard. **Tus archivos no se borran.**
- **Cerrar vault** vuelve a la pantalla de bienvenida sin quitar la entrada del registro.

SourisBoard restaura el vault abierto más recientemente al iniciar. Si el registro está dañado, conserva el archivo como `vaults.json.corrupt-<marca-de-tiempo>` y empieza con un registro vacío en lugar de descartarlo.

### Contenido del vault

```text
mi-vault/
  .sourisboard/vault.json
  notes/
  drawings/
  canvases/
  assets/
  .trash/
```

- `.sourisboard/vault.json` guarda el ID estable, el nombre visible y la versión de formato.
- `.trash/` contiene borrados recuperables agrupados por marca de tiempo. Todavía no hay navegador de papelera ni comando de restauración; restaura archivos con las herramientas normales del sistema.
- No pongas índices, cachés, credenciales ni estado de sincronización dentro del vault.

## Notas

### Crear y editar

1. Abre la sección **Notas**.
2. Selecciona **Nueva nota**.
3. Escribe un título y una carpeta opcional relativa al vault. Deja la carpeta vacía para usar `notes/`.
4. Escribe en el editor Milkdown Crepe.

El título se convierte en un nombre de archivo seguro. Los títulos duplicados reciben `-2`, `-3`, etc. Una nota nueva empieza con `# Título`; el título mostrado procede del `title` del frontmatter, luego del primer encabezado H1 y, por último, del nombre del archivo.

Las notas se guardan automáticamente 800 ms después de dejar de escribir. `Ctrl+S`/`Cmd+S` guarda de inmediato. La cabecera muestra si la nota está guardada, sin guardar, guardándose, en conflicto o con error.

### Búsqueda, backlinks y etiquetas

- Escribe al menos dos caracteres en el campo de búsqueda de notas. Los resultados se ordenan con SQLite FTS5 e incluyen un fragmento resaltado. La búsqueda no distingue mayúsculas ni acentos.
- El panel lateral lista las notas que enlazan con la nota abierta. Los enlaces pueden usar `[[Wiki links]]`, `[[Destino|etiqueta]]` o enlaces Markdown a archivos `.md`.
- Las etiquetas proceden del texto como `#proyecto` y del `tags` del frontmatter.
- Usa `Ctrl+P`/`Cmd+P` o `Ctrl+K`/`Cmd+K` para enfocar la búsqueda y `Ctrl+N`/`Cmd+N` para crear una nota.

La búsqueda y los backlinks usan el índice local. SourisBoard actualiza el índice cuando crea, guarda o elimina notas. Todavía no vigila cambios externos; las notas editadas fuera de la app aparecen en la lista, pero pueden no aparecer en la búsqueda hasta que se reconstruya el índice. Borrar el índice es seguro porque es estado reconstruible.

### Conflictos de guardado

Si una nota cambia en disco después de abrirla, SourisBoard se niega a sobrescribirla en silencio. El editor muestra un conflicto:

- **Recargar** descarta los cambios sin guardar del editor y carga la versión del disco.
- **Sobrescribir** guarda la versión del editor sobre la del disco.

Mientras una nota está en conflicto o error, no se puede cambiar de nota ni eliminarla hasta resolver el problema.

### Eliminar una nota

Selecciona el botón de papelera en la cabecera de la nota y confirma. La nota se mueve a `.trash/<marca-de-tiempo>/<ruta-original>`; la app no la borra de forma permanente.

## Dibujos

1. Abre **Dibujos** y selecciona **Nuevo dibujo**.
2. Escribe un título. El archivo se crea como `drawings/<slug>.excalidraw`.
3. Dibuja con el editor Excalidraw integrado.

Los dibujos se guardan automáticamente alrededor de un segundo después de un cambio. El botón de guardar guarda de inmediato y el de eliminar mueve el dibujo a `.trash/` tras confirmar. Un archivo cambiado en disco produce las mismas opciones de recargar/sobrescribir que las notas.

El botón de colaboración de la cabecera del dibujo abre el diálogo de colaboración en vivo. Consulta [Colaboración](#colaboración) más abajo.

Los archivos de dibujo son escenas JSON de Excalidraw. La app valida que sean JSON y limita cada documento a 64 MiB. Los dibujos de Excalidraw todavía no se pueden incrustar dentro de una nota; está en la [Hoja de ruta](roadmap.md).

## Lienzos

1. Abre **Lienzos** y selecciona **Nuevo lienzo**.
2. Escribe un título. El archivo se crea como `canvases/<slug>.canvas.json`.
3. Abre la paleta y añade notas o dibujos como tarjetas.
4. Arrastra las tarjetas para colocarlas y arrastra entre sus puntos de conexión para conectarlas.
5. Haz doble clic en una tarjeta para abrir su nota o dibujo.

Selecciona una tarjeta o conexión y usa el botón de eliminar selección para quitarla. El lienzo serializa `nodes` y `edges` a JSON y se guarda automáticamente alrededor de un segundo después de un cambio. Usa `Ctrl+S`/`Cmd+S` para guardar de inmediato.

Abrir una nota o dibujo enlazado guarda primero los cambios pendientes del lienzo y después cambia de sección. El lienzo no integra el editor del documento enlazado.

## Colaboración

La colaboración en vivo es para un dibujo abierto cada vez. Sincroniza elementos de Excalidraw, archivos incrustados, punteros, selecciones y presencia de participantes mediante un documento Yjs sobre WebRTC.

### Configurar el servidor

1. Abre **Ajustes**.
2. Escribe un origen de servidor de colaboración, por ejemplo `https://sourisboard.souriscg.dev`.
3. Selecciona **Guardar servidor**.

La URL base se usa para construir enlaces de sala (`https://<domain>/r/<roomId>#<roomKey>`) y el WebSocket de señalización (`wss://<domain>/signal/<roomId>`). Una compilación puede proporcionar un valor predeterminado con `VITE_COLLAB_BASE_URL`; el valor guardado en Ajustes lo sustituye.

El servidor y la página para compartir deben estar desplegados primero. Consulta [Configuración de colaboración](collaboration.md).

### Crear o unirse a una sala

1. Abre un dibujo y selecciona el botón de colaboración.
2. Para crear una sala, mantén la pestaña **Crear sala** y selecciona **Empezar a colaborar**. Copia el enlace de sala o el código `roomId:roomKey`.
3. Para unirte, abre **Unirse a sala** y pega una URL completa, un enlace `sourisboard://room/...` o un código `roomId:roomKey`.

Los participantes aparecen en el diálogo. Selecciona otro participante para seguir su vista. El indicador de estado muestra conectando, esperando, sincronizado o desconectado. Si la conexión se cae, la edición local continúa y los cambios se sincronizan al reconectar.

Selecciona **Dejar de colaborar** para terminar la sesión en tu app. La clave de sala nunca se escribe en el archivo del dibujo.

### Página para compartir

La página estática en `/r/<roomId>#<roomKey>` permite que un invitado se una desde el navegador sin instalar SourisBoard. La página pide un nombre visible y abre la pizarra. No tiene cuentas, analíticas ni almacenamiento de documentos en la nube.

En la página para compartir, **Finalizar y borrar enlace** quita la clave de esa pestaña y cierra la sesión. No borra el dibujo ni revoca el enlace para otros participantes. Trata los enlaces de sala como URL de capacidad sensibles.

TURN todavía no está expuesto en la interfaz. La API de sesión de colaboración acepta servidores ICE adicionales, pero la configuración predeterminada usa solo STUN de Cloudflare. Las redes restrictivas pueden bloquear las conexiones WebRTC directas.

## Google Drive

La compatibilidad con Google Drive es opcional y manual. Sincroniza las carpetas de nivel superior seleccionadas con una carpeta `SourisBoard` de tu Google Drive.

### Conectar

1. Crea un cliente OAuth de tipo aplicación de escritorio en Google Cloud, como se describe en [Configuración de Google Drive](google-drive.md).
2. Abre el espacio de **Drive**.
3. Pega el ID de cliente OAuth y selecciona **Guardar ID de cliente**.
4. Selecciona **Conectar Google Drive**. SourisBoard abre el navegador del sistema y espera en un callback de loopback.
5. Inicia sesión, revisa el consentimiento `drive.file` y vuelve a la app.

El espacio de Drive muestra la cuenta conectada, la cuota de almacenamiento, la última sincronización, la selección de carpetas, la actividad de sincronización y los conflictos sin resolver. Los tokens se guardan en el llavero del sistema operativo, no en el vault.

### Seleccionar carpetas y sincronizar

La selección predeterminada es `notes`, `drawings`, `canvases` y `assets`. Desmarca las carpetas que no quieras subir y selecciona **Guardar selección**.

Selecciona **Sincronizar ahora** para ejecutar una sincronización bidireccional. SourisBoard compara los archivos locales con la carpeta de Drive y el último estado sincronizado:

- Un archivo que solo existe en un lado se sube o se descarga.
- Un archivo cambiado en un lado se sube o se descarga.
- Un archivo idéntico en ambos lados se registra como sincronizado.
- Si ambos lados cambian de forma distinta, se crea una copia de conflicto en lugar de sobrescribir datos.
- Un borrado solo se propaga cuando la copia superviviente sigue coincidiendo con el último estado sincronizado. Una copia superviviente modificada se restaura o se conserva como copia de conflicto.

La sincronización es manual; no hay un demonio en segundo plano. Los archivos se transfieren en memoria y se limitan a 64 MiB cada uno. Se excluyen los metadatos de Git, `.trash`, `.sourisboard`, las rutas de caché configuradas, `node_modules`, archivos SQLite, archivos temporales, `.DS_Store` y `Thumbs.db`.

La sincronización también se aborta antes de cambiar archivos cuando el escaneo local está incompleto o cuando borraría muchos archivos de Drive a la vez. Los archivos que superan el límite de transferencia fallan en lugar de truncarse. Corrige los permisos de las carpetas, la selección o los conflictos pendientes y vuelve a intentarlo; el espacio de Drive explica el motivo en cada caso.

### Conflictos

Los conflictos aparecen en el espacio de Drive con uno de estos motivos:

- Ambos lados crearon contenido diferente.
- Ambos lados modificaron el archivo.
- La copia remota se borró mientras el archivo local cambió.
- El archivo local cambió durante la sincronización; su contenido se guardó en una copia de conflicto en lugar de sobrescribirse.

SourisBoard escribe una copia con un nombre como `nota (conflict 2026-12-09 123456).md` en la misma carpeta. Usa una de estas opciones:

- **Conservar local**: sube el original local y elimina la copia de conflicto local.
- **Conservar remoto**: descarga el original remoto sobre el original local y elimina la copia de conflicto.
- **Conservar ambos**: sube el original local y la copia de conflicto como archivos separados en Drive.

Resuelve los conflictos antes de seguir con sincronizaciones normales. Los borrados realizados por la sincronización de Drive mueven los archivos locales a `.trash/` en lugar de borrarlos.

### Desconectar

Selecciona **Desconectar** para borrar los tokens guardados del llavero del sistema operativo y limpiar el estado de la cuenta conectada. Desconectar no borra archivos de Google Drive ni del vault.

La integración se ha probado con una API de Drive simulada y pruebas de OAuth en loopback, no con una cuenta de producción real en la CI. Consulta [Google Drive](google-drive.md) para configuración, seguridad y resolución de problemas.

## Apariencia e idioma

Abre **Ajustes** para elegir:

- **Tema:** Sistema, Claro u Oscuro. La preferencia se guarda localmente.
- **Idioma:** Español o English. La app detecta el idioma del sistema y usa español como respaldo para claves ausentes.

El idioma del documento actualiza el idioma de accesibilidad de la interfaz. La barra de título propia permite arrastrar la ventana y usar los controles habituales de minimizar, maximizar, restaurar y cerrar.

## Seguridad de los datos

- El vault no está cifrado. Usa cifrado de disco completo y permisos del sistema de archivos si los datos son sensibles.
- Haz copias de seguridad de la carpeta del vault con tu herramienta habitual. El índice de búsqueda y el manifiesto de Drive son reconstruibles o prescindibles, pero el estado base de Drive ayuda a evitar transferencias innecesarias.
- No edites `.sourisboard/vault.json` a mano. Un marcador dañado hace que la carpeta no supere la validación.
- Mantén una sola instancia de la app por sesión de colaboración para evitar flujos de edición confusos.
- Nunca confirmes tokens OAuth, claves de sala, secretos de cliente ni notas personales en un repositorio.

## Documentos relacionados

- [Primeros pasos](getting-started.md)
- [Colaboración](collaboration.md)
- [Google Drive](google-drive.md)
- [Arquitectura](architecture.md)
- [Pruebas](testing.md)
- [Hoja de ruta](roadmap.md)
