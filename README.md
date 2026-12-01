# FacturaFEL

Aplicación de escritorio para preparar y emitir facturas electrónicas de Guatemala mediante [API FelCore](https://apifelcore.com).

## Funciones

- Borradores locales en SQLite, archivados (no eliminados) después de 30 días.
- Emisión manual de FACT/FPEQ.
- Validación de receptor por NIT.
- Historial local, descarga de PDF y anulación.
- Catálogo local de objetos frecuentes con descripción y precio.
- Autocompletado editable de descripciones y precios al facturar.
- Receptores por NIT guardados localmente con autocompletado.
- Origen local por objeto (`Orden` o `WhatsApp`) y fecha de agregado.
- Tokens guardados en el almacén seguro del sistema operativo.
- Soporte para token sandbox de FelCore.

> Un borrador no es un documento fiscal. FelCore acepta una `fecha_emision` de hasta cinco días atrás; esta aplicación usa la fecha del momento en que se pulsa **Emitir**.

## Desarrollo

Requisitos: Node.js 18+, Rust 1.92+ y las dependencias de Tauri 2.

```bash
npm install
npm run desktop:dev
```

Validaciones:

```bash
npm run build
cd src-tauri
cargo test
```

## Instalador para Windows

En Windows, instala Rust y Microsoft C++ Build Tools y ejecuta:

```powershell
npm install
npm run desktop:build
```

Los instaladores MSI y NSIS se generan en `src-tauri\target\release\bundle`.

### Descargar el instalador compilado

Cada cambio en la rama `main` ejecuta el flujo **Instalador de Windows** en
GitHub Actions. Al finalizar, abre la ejecución y descarga el artefacto
`FacturaFEL-Windows-Installer`, que contiene el instalador `.exe`.

## Configuración de FelCore

En **Configuración** ingresa:

1. NIT del emisor.
2. Número de establecimiento.
3. Bearer token permanente creado en el portal FelCore.
4. `token_fel` cifrado del cliente.

Para pruebas, ingresa un **Bearer token sandbox** y activa el indicador “Modo sandbox”. El indicador no transforma un token de producción en sandbox: el entorno lo determina el propio token.

La base de datos se guarda en el directorio de datos de la aplicación. Los tokens no se guardan en SQLite.
