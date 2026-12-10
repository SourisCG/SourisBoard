# Contribuir a SourisBoard

[README](README.es.md) · [English](CONTRIBUTING.md) · **Español**

Gracias por tu interés en SourisBoard. El proyecto está en desarrollo temprano. Las contribuciones más valiosas son correcciones concretas, pruebas, documentación y mejoras pequeñas que respeten la arquitectura.

## Antes de empezar

- Lee [Arquitectura](docs/es/architecture.md), [Desarrollo](docs/es/development.md) y [Pruebas](docs/es/testing.md).
- Lee la [Guía de usuario](docs/es/user-guide.md) para conocer el comportamiento actual.
- SourisBoard no está lista para uso en producción. No presentes funciones pendientes como terminadas.
- Para cambios grandes, abre una incidencia primero para acordar el enfoque antes de implementarlo.
- Sé respetuoso y constructivo en debates y revisiones.

## Formas de contribuir

- Corregir errores en la app de escritorio, `souris-core`, `souris-drive`, la página para compartir o el Worker.
- Añadir o mejorar pruebas del comportamiento existente.
- Mejorar la documentación en inglés y español.
- Informar de errores reproducibles con detalles del entorno.
- Informar de problemas de seguridad en privado, siguiendo [SECURITY.es.md](SECURITY.es.md).

## Configuración

Requisitos: Node.js 20 o superior, pnpm, Rust estable y las dependencias del sistema para Tauri 2. En Linux, la CI instala WebKitGTK, GTK, libsoup y herramientas de compilación.

```bash
git clone https://github.com/SourisCG/SourisBoard.git
cd SourisBoard
pnpm install
pnpm tauri dev
```

`pnpm dev` inicia solo el servidor de desarrollo del navegador. Usa `pnpm tauri dev` para las funciones de vault, notas, dibujos, lienzos, Drive y colaboración. Consulta [Primeros pasos](docs/es/getting-started.md) si un comando falla.

## Convenciones del proyecto

### Frontend

- Componentes de función de React y TypeScript estricto.
- CSS Modules puros y tokens de diseño. No añadas un framework de CSS.
- Primitivas de Radix para capas accesibles; etiqueta los controles que solo tienen icono.
- Sin textos visibles escritos directamente. Añade claves a ambos archivos de idioma.
- Mantén funcionando los temas claro y oscuro.
- Mantén el guardado automático y la detección de conflictos de notas, dibujos y lienzos.
- Carga de forma diferida los editores pesados cuando sea práctico.
- La página para compartir es una app separada y no debe obtener acceso a vaults, Drive, cuentas ni analíticas.

### Rust

- Mantén `souris-core` y `souris-drive` libres de código inseguro.
- Usa escrituras atómicas para archivos y serialización determinista.
- Valida rutas relativas al vault y rechaza escapes y enlaces simbólicos que escapan.
- Mantén el estado de la app fuera del vault.
- Añade pruebas con directorios temporales, nunca con datos reales de usuario ni el llavero del sistema.
- Añade los crates nuevos explícitamente al workspace de Cargo.
- Mantén las transferencias de Drive limitadas y manuales; no añadas sincronización oculta en segundo plano.

### Documentación

- Mantén los documentos en inglés y español en pares con encabezados y enlaces equivalentes.
- Actualiza ambos idiomas en el mismo pull request.
- Usa marcadores de posición para los valores aplazados de dominio, Cloudflare, OAuth, TURN y firma.
- No añadas capturas falsas ni insignias que impliquen una versión publicada.
- Ejecuta `pnpm docs:check`.

## Pruebas y comprobaciones

Ejecuta desde la raíz del repositorio:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
cargo test --workspace --locked
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo fmt --all -- --check
pnpm i18n:check
pnpm docs:check
```

Para cambios de share o Worker:

```bash
pnpm --dir share typecheck
pnpm --dir share build
pnpm --dir infra/cloudflare typecheck
pnpm --dir infra/cloudflare test
```

Estado actual: las pruebas de frontend, Rust y Worker pasan; lint, comprobación de tipos y compilaciones pasan. No añadas fallos nuevos. Explica cualquier fallo conocido en el pull request.

Añade pruebas para el comportamiento nuevo. Si un cambio todavía no se puede probar, explica por qué y qué verificación manual se hizo. Consulta [Pruebas](docs/es/testing.md).

## Commits y pull requests

- Mantén cada pull request centrado en un cambio.
- Escribe mensajes de commit claros que expliquen el porqué, no solo el qué.
- Describe el cambio de comportamiento, las pruebas ejecutadas y las limitaciones conocidas.
- Actualiza la documentación y los registros de cambios para cambios notables.
- Nunca incluyas secretos, contenido personal de vaults, tokens OAuth, claves de sala ni credenciales de firma.
- No confirmes artefactos de compilación, cobertura ni archivos generados de plataforma.

## Configuración manual

Google Drive y la colaboración requieren cuentas externas. Documenta la configuración con marcadores de posición y enlaza a [Google Drive](docs/es/google-drive.md) y [Colaboración](docs/es/collaboration.md). No confirmes IDs de cliente, dominios, credenciales de TURN ni material de firma.

## Seguridad

No abras una incidencia pública para una vulnerabilidad. Sigue las instrucciones de reporte privado de [SECURITY.es.md](SECURITY.es.md). Para sugerencias de endurecimiento no sensibles, una incidencia normal es suficiente.

## Licencia

SourisBoard se distribuye bajo GPL-3.0. Las contribuciones se aceptan bajo la misma licencia. Consulta [LICENSE](LICENSE).
