# Política de seguridad

[README](README.es.md) · [English](SECURITY.md) · **Español**

SourisBoard está en la Fase 0 y no tiene una versión estable. Esta política describe cómo informar de una vulnerabilidad y qué propiedades de seguridad está diseñando el proyecto.

## Versiones soportadas

| Versión                          | Estado de soporte                                                  |
| -------------------------------- | ------------------------------------------------------------------ |
| Desarrollo sin publicar (`main`) | Los informes de seguridad se aceptan con el mejor esfuerzo posible |
| Versiones estables               | Ninguna todavía                                                    |

No hay ventana de soporte a largo plazo, recompensa por errores ni tiempo de respuesta garantizado. No uses compilaciones de la Fase 0 para datos sensibles de producción.

## Informar de una vulnerabilidad

Informa de las vulnerabilidades en privado. No abras una incidencia pública con detalles de explotación, código de prueba de concepto ni datos de usuarios afectados.

1. Abre la [pestaña Security](https://github.com/SourisCG/SourisBoard/security) del repositorio.
2. Elige la opción de reporte privado de vulnerabilidades si está disponible.
3. Si el reporte privado no está disponible, contacta con la persona mantenedora [@SourisCG](https://github.com/SourisCG) en GitHub para acordar un canal privado.

Incluye:

- Una descripción clara del problema y su impacto.
- Pasos para reproducirlo, con el ejemplo fiable más pequeño posible.
- El commit, la versión o la plataforma afectada.
- Si el problema requiere un atacante local, un vault malicioso, acceso a la red o un servicio de terceros.
- Logs o capturas saneadas. Nunca incluyas tokens OAuth, claves de sala, claves de firma ni contenido personal de notas.

Confirmaremos e investigaremos los informes según la capacidad disponible. Deja tiempo para corregir el problema antes de divulgarlo públicamente.

## Alcance

Dentro del alcance:

- La app de escritorio y su límite con Tauri.
- La lectura, escritura, movimiento y recuperación de vaults.
- El índice de búsqueda local y el estado gestionado por la app.
- OAuth y sincronización con Google Drive.
- Colaboración en vivo, URL de salas, señalización, página para compartir y TURN opcional.
- Scripts del repositorio y comandos de configuración documentados.
- Problemas de dependencias y cadena de suministro que afecten a la app.

Fuera del alcance:

- Vulnerabilidades de Windows, Linux, Google Drive, Cloudflare u otros servicios de terceros, salvo que la integración de SourisBoard las haga explotables.
- Ingeniería social y acceso físico a un dispositivo desbloqueado.
- Denegación de servicio contra una instalación personal autoalojada sin impacto realista en otros usuarios.
- Informes que requieran modificar el sistema operativo o el navegador del usuario.

## Diseño de seguridad y privacidad

### Datos locales

- SourisBoard es local-first. Un vault es una carpeta normal y **la app no la cifra**. Cualquiera con acceso al sistema de archivos puede leerla.
- El registro, el índice de búsqueda y el estado de sincronización viven fuera del vault. El índice puede contener texto de notas y debe protegerse como contenido del usuario.
- Los tokens OAuth y otras credenciales nunca deben escribirse dentro de un vault. El diseño del almacenamiento seguro no está finalizado.
- Las escrituras atómicas protegen frente a documentos a medias, no frente a un sistema operativo o disco comprometidos.

### Límite de la aplicación

- Las operaciones de archivos y red pertenecen a Rust, detrás de comandos de Tauri, no al webview.
- El host de Tauri debe validar rutas y comandos en lugar de confiar en la entrada del frontend.
- Los archivos Markdown, Excalidraw, JSON de lienzos y assets importados deben tratarse como contenido no confiable. El renderizado HTML y las vistas previas requieren saneamiento.
- El recorrido de rutas, el manejo de enlaces simbólicos y los errores de permisos necesitan una revisión explícita en las operaciones de vault y movimiento.

### Google Drive

- El flujo OAuth planeado usa PKCE y el permiso `drive.file`.
- `drive.file` limita el acceso a archivos que la app crea o que el usuario abre explícitamente con ella. No es un permiso general de Drive.
- Un cliente OAuth de escritorio no debe incluir un secreto de cliente.
- La sincronización debe ser selectiva, y el usuario debe entender qué se sube.
- Nunca confirmes secretos de cliente OAuth, tokens de refresco ni credenciales de cuentas de prueba.

### Colaboración en vivo

- La URL de sala planeada es `https://<domain>/r/<roomId>#<roomKey>`. La clave viaja en el fragmento de la URL.
- La página estática para compartir y el servicio de señalización están planeados para Cloudflare Pages y un Worker/Durable Object.
- La señalización y TURN introducen metadatos de red. Trata los enlaces de sala como sensibles y no los publiques.
- El manejo de claves de sala, la autorización, las afirmaciones de cifrado y los controles de abuso todavía necesitan una revisión de seguridad. No uses la colaboración para contenido sensible hasta que esa revisión esté completa.

### Dependencias y versiones

- Mantén `pnpm-lock.yaml` y los datos de bloqueo de Cargo bajo revisión.
- No añadas dependencias sin una necesidad clara.
- Los artefactos de publicación deben compilarse desde código revisado.
- Las claves privadas de firma de código, los secretos de Cloudflare, las credenciales de TURN y las credenciales OAuth deben permanecer fuera del repositorio.

## Configuración aplazada y requisitos de seguridad

Lo siguiente no está configurado y debe resolverse antes de publicar:

- Dominio HTTPS para enlaces de sala y la página para compartir.
- Cloudflare Pages, Worker, Durable Object y almacenamiento de secretos.
- Proyecto OAuth de Google Cloud, pantalla de consentimiento, cliente de escritorio y manejo de redirecciones.
- Servicio TURN opcional con credenciales limitadas y rotables.
- Certificados de firma de código para Windows/Linux y claves de publicación seguras.
- Un diseño documentado de claves de colaboración y autorización.

Usa marcadores de posición en la documentación hasta que existan valores reales. Nunca confirmes identificadores de producción ni secretos.

## Divulgación

Preferimos la divulgación coordinada. Intentaremos confirmar el problema, preparar una corrección y dar crédito a quien lo informe cuando quiera recibirlo. Este proyecto no tiene un programa de recompensas por errores.
