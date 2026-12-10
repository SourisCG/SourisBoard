# Política de privacidad de SourisBoard

Última actualización: 2026-12-10

SourisBoard es una aplicación de escritorio local-first para Windows y Linux.

- **Datos del vault:** notas, dibujos, lienzos y adjuntos se guardan en la
  carpeta que elijas. SourisBoard no opera un servidor que almacene el contenido
  de tu vault.
- **Google Drive (opcional):** si conectas Drive, SourisBoard solicita solo
  `https://www.googleapis.com/auth/drive.file`. Crea y accede a archivos en una
  carpeta `SourisBoard` creada por la app. Los tokens OAuth se guardan en el
  keychain del sistema operativo, nunca en el vault ni en los logs.
- **Colaboración en vivo (opcional):** los dibujos se sincronizan peer-to-peer
  por WebRTC. El servicio de señalización reenvía metadatos cifrados de conexión
  y no persiste el contenido. Cualquiera con el enlace de sala puede entrar;
  compártelo solo con personas de confianza.
- **Telemetría:** SourisBoard no incluye analíticas ni telemetría.
- **Logs:** los logs locales no deben contener tokens OAuth, claves de sala ni
  contenido del vault.
- **Terceros:** Google Drive se rige por la política de privacidad de Google. Un
  despliegue propio de Cloudflare es controlado por su operador.
- **Contacto:** abre un issue en
  https://github.com/SourisCG/SourisBoard/issues.
