# Contribuir a SourisBoard

[README](README.es.md) · [English](CONTRIBUTING.md) · **Español**

Gracias por tu interés en SourisBoard. El proyecto está en la Fase 0, así que las contribuciones más valiosas son correcciones concretas, pruebas, documentación y mejoras pequeñas que respeten la arquitectura.

## Antes de empezar

- Lee las páginas de [Arquitectura](docs/es/architecture.md) y [Desarrollo](docs/es/development.md).
- SourisBoard no está lista para uso en producción. No presentes funciones planeadas como terminadas.
- Para cambios grandes, abre una incidencia primero para acordar el enfoque antes de implementarlo.
- Sé respetuoso y constructivo en debates y revisiones.

## Formas de contribuir

- Corregir errores en la base actual del frontend o en `souris-core`.
- Añadir o mejorar pruebas del comportamiento existente.
- Mejorar la documentación en inglés y español.
- Informar de errores reproducibles con detalles del entorno.
- Informar de problemas de seguridad en privado, siguiendo [SECURITY.es.md](SECURITY.es.md).

## Configuración

Requisitos: Node.js 20 o superior, pnpm y Rust estable. Las dependencias del sistema para Tauri 2 serán necesarias cuando el host de escritorio esté conectado.

```bash
git clone https://github.com/SourisCG/SourisBoard.git
cd SourisBoard
pnpm install
pnpm dev
```

El frontend todavía se está conectando a Tauri, así que la app completa puede no arrancar aún. Consulta [Primeros pasos](docs/es/getting-started.md) si un comando falla.

## Convenciones del proyecto

### Frontend

- Componentes de función de React y TypeScript estricto.
- CSS Modules puros y tokens de diseño. No añadas un framework de CSS.
- Primitivas de Radix para capas accesibles; etiqueta los controles que solo tienen icono.
- Sin textos visibles escritos directamente. Añade claves a ambos archivos de idioma.
- Mantén funcionando los temas claro y oscuro.
- No añadas Milkdown, Excalidraw ni React Flow de forma aislada sin una ruta de integración acordada.

### Rust

- Mantén `souris-core` libre de código inseguro.
- Usa escrituras atómicas para archivos y serialización determinista.
- Mantén el estado de la app fuera del vault.
- Añade pruebas con directorios temporales, nunca con datos reales de usuario.
- Añade los crates nuevos explícitamente al workspace de Cargo.

### Documentación

- Mantén los documentos en inglés y español en pares con encabezados y enlaces equivalentes.
- Actualiza ambos idiomas en el mismo pull request.
- Usa marcadores de posición para los valores aplazados de dominio, Cloudflare, OAuth, TURN y firma.
- No añadas capturas falsas ni insignias que impliquen una versión publicada.

## Pruebas y comprobaciones

Ejecuta desde la raíz del repositorio:

```bash
pnpm lint
pnpm test
pnpm build
cargo test
cargo clippy
pnpm i18n:check
pnpm docs:check
```

Estado de la Fase 0: las pruebas de Rust de `souris-core` pasan y Clippy está limpio; la suite de pruebas del frontend pasa. El lint y la compilación del frontend todavía se están estabilizando. No añadas fallos nuevos. Explica cualquier fallo conocido en el pull request.

Añade pruebas para el comportamiento nuevo. Si un cambio todavía no se puede probar, explica por qué y qué verificación manual se hizo. Consulta [Pruebas](docs/es/testing.md).

## Commits y pull requests

- Mantén cada pull request centrado en un cambio.
- Escribe mensajes de commit claros que expliquen el porqué, no solo el qué.
- Describe el cambio de comportamiento, las pruebas ejecutadas y las limitaciones conocidas.
- Actualiza la documentación y los registros de cambios para cambios notables.
- Nunca incluyas secretos, contenido personal de vaults, tokens OAuth, claves de sala ni credenciales de firma.
- No confirmes artefactos de compilación, cobertura ni archivos generados de plataforma.

## Seguridad

No abras una incidencia pública para una vulnerabilidad. Sigue las instrucciones de reporte privado de [SECURITY.es.md](SECURITY.es.md). Para sugerencias de endurecimiento no sensibles, una incidencia normal es suficiente.

## Licencia

SourisBoard se distribuye bajo GPL-3.0. Las contribuciones se aceptan bajo la misma licencia. Consulta [LICENSE](LICENSE).
