# Registro de cambios

Todos los cambios notables de SourisBoard se documentan en este archivo.

El formato se basa en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y el proyecto pretende usar [Versionado Semántico](https://semver.org/lang/es/) cuando existan versiones publicadas.

Todavía no se ha publicado ninguna versión. La sección `Unreleased` refleja el estado actual del desarrollo y puede cambiar sin aviso.

## [Unreleased]

### Añadido

- Conjunto inicial de documentación en inglés y español: README, guía de contribución, política de seguridad, registro de cambios, arquitectura, primeros pasos, desarrollo, pruebas y hoja de ruta.
- Comprobaciones del repositorio para la paridad de idiomas inglés/español y los pares de documentación.
- Flujo de CI para lint, comprobación de tipos, idiomas y documentación, pruebas y compilación del frontend, y formato, Clippy y pruebas de Rust.
- Base de diseño del frontend de la Fase 0: tokens de diseño, componentes compartidos, temas claro/oscuro, textos bilingües, barra de título propia, pantallas de bienvenida y espacio de trabajo, y pruebas de componentes.
- Primitivas de vault y registro en `souris-core`: marcador de vault, crear/abrir/detectar/mover, registro externo, escrituras atómicas deterministas y pruebas de Rust.
