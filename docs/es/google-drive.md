# Google Drive

[README](../../README.es.md) · [English](../en/google-drive.md) · **Español**

SourisBoard puede respaldar carpetas seleccionadas del vault en un Google Drive personal y sincronizar cambios en ambas direcciones. La integración usa OAuth PKCE, el permiso mínimo `drive.file` y almacenamiento en el llavero del sistema para tokens y credenciales opcionales de un cliente OAuth propio.

La función está implementada y probada con una API de Drive simulada y pruebas de OAuth en loopback. Las protecciones de sincronización abortan antes de aplicar un plan cuando el escaneo local está incompleto o se detecta un borrado remoto masivo, y los cambios locales detectados durante una descarga se conservan como copias de conflicto. Una cuenta real de Google y un flujo de consentimiento OAuth de producción no se validan en la CI. Prueba con datos no críticos antes de confiar en ella.

## A qué puede acceder SourisBoard

`drive.file` permite a la app acceder solo a los archivos que crea o a los archivos que el usuario abre explícitamente con ella. No es un permiso general de Drive y no puede explorar todo tu Drive.

SourisBoard:

- Busca o crea una carpeta llamada `SourisBoard` en Mi unidad.
- Refleja las carpetas de nivel superior seleccionadas del vault bajo esa carpeta de la app.
- Sube y descarga los archivos que seleccionas.
- Guarda tokens de acceso y refresco en el llavero del sistema operativo.
- Guarda el estado de sincronización en el directorio de datos de la app, nunca en el vault.

No hace lo siguiente:

- Leer archivos de Drive no relacionados.
- Borrar archivos de forma permanente. Los borrados remotos usan la papelera de Drive.
- Ejecutarse en segundo plano. La sincronización empieza solo al seleccionar **Sincronizar ahora**.
- Subir metadatos de Git, `.trash`, `.sourisboard`, rutas de caché configuradas, índices ni archivos temporales.
- Transferir un archivo de más de 64 MiB.

## Requisitos

- SourisBoard ejecutándose como app de escritorio (`pnpm tauri dev` o una futura compilación instalada).
- Una cuenta de Google.
- Un proyecto de Google Cloud que controles.
- La API de Google Drive habilitada.
- Una pantalla de consentimiento OAuth configurada.
- Un cliente OAuth de tipo **Aplicación de escritorio**.

Las compilaciones oficiales incluyen un cliente OAuth de Google. Solo necesitas tu propio cliente si quieres usar otro proyecto de Google Cloud. En ese caso hacen falta el ID y el secreto de cliente; SourisBoard los guarda en el llavero del sistema y no los vuelve a mostrar.

## Crear el cliente OAuth de Google Cloud

1. Abre la [consola de Google Cloud](https://console.cloud.google.com/).
2. Crea un proyecto o selecciona uno existente.
3. Abre **APIs y servicios > Biblioteca**, busca **Google Drive API** y habilítala.
4. Abre **APIs y servicios > Pantalla de consentimiento de OAuth**.
   - Elige el tipo de usuario que corresponda. Para pruebas personales, lo habitual es **Externo** con tu cuenta añadida como usuario de prueba.
   - Rellena el nombre de la app y el correo de soporte.
   - Añade el permiso `https://www.googleapis.com/auth/drive.file` si la consola te pide declarar permisos.
   - Añade tu cuenta de Google como usuario de prueba mientras la app esté en pruebas.
5. Abre **APIs y servicios > Credenciales > Crear credenciales > ID de cliente de OAuth**.
6. Elige **Aplicación de escritorio** como tipo de aplicación.
7. Crea el cliente y copia el **ID de cliente** y el **secreto de cliente**. El ID tiene un aspecto como `1234567890-abc.apps.googleusercontent.com`.
8. Introduce ambos valores en SourisBoard desde **Drive → Avanzado → Usar mi propio cliente OAuth**. El secreto se guarda en el llavero del sistema y no se vuelve a mostrar.

La app usa una redirección loopback en `127.0.0.1` con un puerto aleatorio y la ruta `/oauth/callback`. El navegador del sistema realiza el consentimiento y la app recibe el código de autorización en local. La petición OAuth incluye PKCE S256 y un valor `state` aleatorio que se valida al volver.

## Conectar SourisBoard

1. Abre el espacio de **Drive** en SourisBoard.
2. Para usar el cliente integrado, salta al paso 3. Para usar tu propio cliente, abre **Avanzado → Usar mi propio cliente OAuth**, introduce el ID y el secreto, y selecciona **Guardar cliente personalizado**.
3. Selecciona **Conectar Google Drive**.
4. En el navegador, elige la cuenta de Google, revisa el acceso `drive.file` y aprueba.
5. Vuelve a SourisBoard. La app muestra la cuenta conectada y la cuota de almacenamiento cuando está disponible.

Si se cancela el navegador o el callback no coincide con la petición, la app informa del error y no guarda tokens. El callback de autorización caduca a los cinco minutos.

### Dónde viven las credenciales

- Los tokens se guardan en el llavero del sistema operativo bajo el servicio `sourisboard-drive`. El nombre de cuenta es el correo de Google cuando se puede leer; si no, `default`.
- El ID y el secreto de un cliente OAuth propio se guardan juntos en el llavero del sistema, bajo la cuenta `oauth-client`. Nunca se escriben en `drive.json`, en el almacenamiento local, en logs ni en la interfaz después de guardarlos.
- Los tokens de acceso se refrescan automáticamente cuando caducan o cuando quedan 60 segundos o menos. Google suele omitir el token de refresco al refrescar, así que SourisBoard conserva el anterior.
- **Desconectar** borra la entrada del llavero y limpia el estado de la cuenta. Cambiar o quitar el cliente OAuth propio también desconecta la cuenta actual. Ninguna de estas acciones borra archivos de Drive ni contenido del vault.

## Elegir qué sincronizar

La selección predeterminada es:

- `notes`
- `drawings`
- `canvases`
- `assets`

Desmarca una carpeta para excluirla y selecciona **Guardar selección**. **Todas las carpetas** selecciona las cuatro raíces. Si no hay nada seleccionado, **Sincronizar ahora** no transfiere nada.

Las rutas de selección son relativas al vault y deben permanecer bajo una de las cuatro raíces de contenido. Se rechazan rutas con `..`, rutas absolutas, caracteres de control u otras raíces. La app sanea después las selecciones guardadas y vuelve a las raíces predeterminadas si una selección almacenada deja de ser utilizable.

## Semántica de sincronización

La sincronización compara tres estados por cada ruta seleccionada:

- **Local:** existe o falta, hash MD5 del contenido y hora de modificación local.
- **Remoto:** existe o falta, en papelera o disponible, MD5 de Drive (cuando se proporciona) y hora de modificación remota.
- **Base:** hash de contenido y marcas de tiempo registrados en la última sincronización correcta.

| Local                                                    | Remoto     | Resultado                                                                         |
| -------------------------------------------------------- | ---------- | --------------------------------------------------------------------------------- |
| Solo existe en local                                     | Falta      | Subir.                                                                            |
| Solo existe en remoto                                    | Disponible | Descargar.                                                                        |
| Ambos existen con contenido idéntico                     | Disponible | Registrar solo la base.                                                           |
| Local cambió, remoto sin cambios                         | Disponible | Subir.                                                                            |
| Remoto cambió, local sin cambios                         | Disponible | Descargar.                                                                        |
| Ambos cambiaron de forma distinta                        | Disponible | Crear una copia de conflicto; no sobrescribir ningún lado.                        |
| Ambos crearon contenido diferente de forma independiente | Disponible | Crear una copia de conflicto.                                                     |
| Local sin cambios, remoto borrado o en papelera          | Falta      | Mover el archivo local a `.trash/`.                                               |
| Local borrado, remoto sin cambios                        | Disponible | Mover el archivo remoto a la papelera de Drive.                                   |
| Local borrado, remoto cambiado                           | Disponible | Restaurar el archivo remoto en local.                                             |
| Local cambiado, remoto borrado                           | Falta      | Conservar el contenido local como copia de conflicto y recrear el archivo remoto. |
| Ambos faltan                                             | Falta      | Eliminar la entrada base.                                                         |

Los borrados son deliberadamente conservadores: SourisBoard propaga un borrado solo cuando la copia superviviente sigue coincidiendo con la última base sincronizada. Si la superviviente cambió, el contenido cambiado se restaura o se conserva.

Protecciones adicionales:

- La sincronización se aborta con `sync_incomplete` cuando el escaneo local no puede leer todos los archivos seleccionados, de modo que un escaneo parcial no planifique borrados.
- La sincronización se aborta con `mass_deletion_blocked` cuando un plan borraría más de 10 archivos remotos o más de una cuarta parte de los archivos rastreados en una ejecución.
- Las transferencias se limitan a 64 MiB por archivo y 256 MiB agregados por sincronización. Superar cualquiera de los límites detiene la transferencia con `download_too_large` o `content_too_large`.
- Si un archivo local cambia después de planificar pero antes de que una descarga lo reemplace, SourisBoard conserva el contenido local en una copia de conflicto y registra `local_changed_before_overwrite`.

Los archivos se leen en memoria para la transferencia y se limitan a 64 MiB. Se excluyen los metadatos de Git, `.trash`, `.sourisboard`, `.cache`, `node_modules`, archivos SQLite, archivos temporales, `.DS_Store` y `Thumbs.db`.

El manifiesto de sincronización se guarda como SQLite en `drive/<id-de-vault-seguro>.sqlite3`, en el directorio de datos de la app. Registra estados base, IDs remotos y lápidas. Los conflictos sin resolver y la hora de la última sincronización se guardan en `drive.json`.

## Copias de conflicto

Las copias de conflicto usan una marca de tiempo portable y conservan la extensión original:

```text
nota (conflict 2026-12-09 123456).md
tablero (conflict 2026-12-09 123456) (2).excalidraw
```

El nombre se sanea para Windows y Unix, se limita a los límites habituales de nombre de archivo y se hace único entre archivos hermanos locales y remotos.

Motivos que aparecen en el espacio de Drive:

- **Ambos lados crearon contenido diferente**: no existe una base compartida y los archivos difieren.
- **Ambos lados modificaron el archivo**: ambos lados cambiaron desde la última sincronización.
- **La copia remota se borró mientras el archivo local cambió**: el cambio local no debe perderse.
- **El archivo local cambió durante la sincronización**: el contenido local se conservó en una copia de conflicto en lugar de ser sobrescrito por una descarga.

Opciones de resolución:

- **Conservar local**: sube el original local como archivo remoto actual y elimina la copia de conflicto local. La versión remota se reemplaza.
- **Conservar remoto**: descarga el original remoto sobre el original local y elimina la copia de conflicto. La versión local se reemplaza.
- **Conservar ambos**: sube el original local y la copia de conflicto como dos archivos de Drive, conservando ambas versiones.

Los conflictos sin resolver se listan en el espacio de Drive. Resuélvelos antes de confiar en que esa ruta se estabilice, porque la ruta original sigue en conflicto hasta que se elige una opción.

## Ejecutar una sincronización

1. Conecta Drive.
2. Elige y guarda las carpetas.
3. Usa el indicador de sincronización estilo VS Code (`↻ 0↓ 1↑`) en la barra superior o abre la sección **Drive** para **Comprobar**, **Traer (Pull)**, **Subir (Push)** o **Sincronizar ahora**.
4. Revisa la lista de **Cambios pendientes** para ver archivos por bajar (`↓`), por subir (`↑`) y conflictos, o descarga archivos individuales directamente.
5. Observa las fases de progreso: escaneo, comparación, subida, descarga, borrado y finalización.
6. Revisa los recuentos de subidos, descargados, conflictos y errores, y resuelve cualquier copia de conflicto en la tarjeta de conflictos.

Cuando un vault tiene la sincronización activada, SourisBoard comprueba los cambios pendientes en segundo plano al abrir el vault, tras guardar archivos locales y periódicamente mientras la ventana está visible, sin modificar archivos automáticamente hasta que pulses **Traer**, **Subir** o **Sincronizar**.

También puedes traer un vault existente desde `Mi unidad / SourisBoard / ...` a otro equipo desde la tarjeta **Vaults en Google Drive**: elige la ubicación predeterminada (`Documentos/SourisBoard`) o una carpeta personalizada, y SourisBoard lo crea, vincula, descarga y abre.

Solo se ejecuta una sincronización o resolución de conflicto a la vez. Iniciar otra mientras hay una activa devuelve `sync_in_progress`. Si un archivo falla, la ejecución continúa e informa de un recuento de errores; el último código de error aparece en el estado.

La sincronización también puede abortarse antes de cambiar archivos cuando el escaneo local está incompleto o se activa la protección contra borrados masivos. El espacio de Drive explica por qué se detuvo y pide corregir permisos, la selección de carpetas o los conflictos pendientes antes de reintentar. Los archivos que superan el límite de transferencia fallan con un error de tamaño claro en lugar de truncarse.

## Desconectar

Selecciona **Desconectar** en el espacio de Drive. SourisBoard borra la entrada del llavero, limpia la cuenta, la cuota y el estado de conexión, y deja intactos los archivos de Drive y el contenido del vault.

Para volver a conectar, configura el cliente OAuth integrado o el propio si hace falta y conéctate de nuevo. Google puede mostrar otra vez la pantalla de consentimiento.

## Resolución de problemas

| Síntoma                                                 | Causa probable                                                           | Acción                                                                                       |
| ------------------------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `Add a Google OAuth client ID before connecting.`       | No hay cliente OAuth configurado.                                        | Usa el cliente integrado o guarda un ID y secreto de cliente propios.                        |
| `Google sign-in was cancelled.`                         | Se cerró el navegador, se denegó el consentimiento o el callback caducó. | Inicia la conexión de nuevo y termina en el navegador.                                       |
| `The sign-in response did not match this request.`      | Falló la comprobación de estado OAuth.                                   | Reintenta. No uses una URL de callback antigua.                                              |
| `Your Google session expired. Reconnect Google Drive.`  | Falta el token de refresco, fue revocado o no es válido.                 | Desconecta y vuelve a conectar.                                                              |
| `Google Drive denied access to this file or folder.`    | La app no tiene acceso o el archivo está fuera de `drive.file`.          | Confirma que el archivo está en la carpeta de la app o que se abrió explícitamente con ella. |
| `Google Drive is rate limiting requests.`               | Drive devolvió `429` o repetidos `5xx`.                                  | Espera y reintenta; el cliente ya reintenta peticiones idempotentes con retroceso.           |
| `A sync is already running.`                            | Hay otra sincronización o resolución activa.                             | Espera a que termine.                                                                        |
| `The file content is not valid.` o un error de 64 MiB   | Un archivo es demasiado grande o un documento descargado no es válido.   | Reduce el tamaño o exclúyelo de la sincronización.                                           |
| `Sync aborted … local vault scan was incomplete`        | Un archivo o carpeta seleccionada no se puede leer.                      | Corrige los permisos o los archivos ilegibles y vuelve a intentarlo.                         |
| `Sync aborted … would delete many Drive files at once`  | La protección contra borrados masivos bloqueó un plan sospechoso.        | Revisa la selección de carpetas y que el vault esté disponible por completo, y reintenta.    |
| `Sync aborted … exceeds the 64 MiB limit`               | Un archivo de Drive supera el límite de transferencia.                   | Reduce el archivo o exclúyelo y vuelve a intentarlo.                                         |
| Conectado pero no se transfiere nada                    | La selección está vacía o las carpetas están vacías.                     | Guarda al menos una carpeta y confirma que contiene archivos.                                |
| Error del llavero                                       | El llavero del sistema está bloqueado o no disponible.                   | Desbloquéalo o revisa el servicio de credenciales de la plataforma.                          |
| Aparece una copia de conflicto tras cada sincronización | El conflicto no se resolvió.                                             | Elige conservar local, conservar remoto o conservar ambos.                                   |

No pegues tokens, secretos de cliente ni nombres de archivos personales en incidencias públicas.

## Seguridad y privacidad

- La app solicita solo `drive.file`.
- PKCE S256 protege el intercambio del código de autorización.
- La redirección loopback solo acepta `127.0.0.1` o `localhost` con un puerto explícito y rechaza fragmentos y userinfo.
- El valor de estado OAuth se valida antes de intercambiar el código.
- Los tokens se guardan en el llavero del sistema operativo y se redactan en la salida de depuración.
- El ID y el secreto de un cliente propio se guardan solo en el llavero bajo `oauth-client`; la app no los vuelve a mostrar después de guardarlos.
- Las credenciales OAuth integradas se compilan en las compilaciones oficiales y nunca se escriben en los ajustes del usuario ni en el frontend.
- La sincronización es selectiva y manual. La app no escanea archivos de Drive no relacionados.
- La sincronización se aborta ante un escaneo local incompleto o un borrado remoto masivo, aplica límites de transferencia por archivo y por ejecución, y conserva los cambios locales detectados durante una descarga como copias de conflicto.
- El manejo de conflictos conserva contenido en lugar de sobrescribirlo en silencio.
- El estado y los manifiestos de Drive permanecen fuera del vault.
- La integración no ofrece cifrado de extremo a extremo. Google puede leer los archivos guardados en Drive y SourisBoard no cifra los archivos locales del vault.

Verificación pendiente:

- Un flujo de consentimiento real con una app externa en estado de producción.
- Refresco de tokens durante periodos largos y comportamiento del llavero en Windows y Linux.
- Archivos grandes, transferencias interrumpidas y todas las combinaciones de conflicto con una cuenta real.
- Una revisión dedicada del manejo de errores y del comportamiento de borrado de Drive.

## Documentos relacionados

- [Guía de usuario](user-guide.md)
- [Arquitectura](architecture.md)
- [Pruebas](testing.md)
- [Política de seguridad](../../SECURITY.es.md)
- [Hoja de ruta](roadmap.md)
