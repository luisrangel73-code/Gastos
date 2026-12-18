# Gastos compartidos (Android + Windows 11)

Una sola app web instalable (PWA) que funciona igual en **Android** y en **Windows 11**.
Cada gasto se guarda en **Google Drive**, en la carpeta `Gastos/AAAA-MM/`.

## Qué hace

- **Persona**: se elige de una lista. La lista se edita en Ajustes y se comparte entre todos los dispositivos.
- **Concepto, importe (€) y fecha**: la fecha es hoy por defecto y se puede cambiar.
- **Foto o captura**:
  - En Android, "Cámara" abre la cámara del móvil y "Galería" sirve para capturas de pantalla.
  - Desde cualquier app de Android puedes usar *Compartir → Gastos* con una imagen.
  - En Windows, "Cámara" usa la webcam. También puedes pegar una captura con **Ctrl+V** (después de **Win+Shift+S**) o arrastrar una imagen.
  - Se admiten varias fotos y PDF por gasto. Las fotos grandes se reducen a 2000 px.
- **Solo foto**: si añades una foto, puedes guardar sin rellenar nada más.
  - El registro se marca con `"pendiente_revision": true` y aparece en el Historial como "por revisar".
  - El proyecto de Claude extraerá después los datos del ticket.
  - Para no asignarlo a nadie, toca la persona marcada y se desmarca.
- **Sin conexión**: los gastos se guardan en el dispositivo y se suben solos cuando vuelve la red.
- **Historial**: muestra los gastos del mes con el total general y el total por persona. Desde ahí se pueden eliminar (van a la papelera de Drive).

## Cómo quedan los datos en Drive

```
Gastos/
├── config.json                       ← lista de personas
├── 2026-12/
│   ├── 2026-12-18_143012_Luis_Compra-super_a1b2c3.json
│   ├── 2026-12-18_143012_Luis_Compra-super_a1b2c3_1.jpg
│   └── ...
└── 2027-01/
```

Cada `.json`:

```json
{
  "id": "a1b2c3d4-…",
  "version": 1,
  "persona": "Luis",
  "concepto": "Compra supermercado",
  "importe": 45.3,
  "moneda": "EUR",
  "fecha": "2026-12-18",
  "creado": "2026-12-18T13:30:12.000Z",
  "pendiente_revision": false,
  "dispositivo": "android",
  "adjuntos": ["2026-12-18_143012_Luis_Compra-super_a1b2c3_1.jpg"]
}
```

Cada gasto es un archivo independiente. Así, aunque varias personas registren gastos a la vez, no se pisan entre ellas.

---

## Puesta en marcha (una sola vez, ~20 min)

### 1. Cuenta de Google compartida
Usad **una cuenta de Google común** para todos, por ejemplo una cuenta nueva solo para los gastos. La carpeta `Gastos` se crea en esa cuenta.
La app solo tiene permiso `drive.file`: ve únicamente lo que ella misma crea, nada más de ese Drive.

### 2. Publicar la app (GitHub Pages, gratis)
1. Crea un repositorio en GitHub, por ejemplo `gastos`, y sube el contenido de esta carpeta.
2. Ve a *Settings → Pages → Deploy from branch → main / (root)*.
3. La app quedará en `https://TU-USUARIO.github.io/gastos/`.

> Si no quieres que el código sea público, Cloudflare Pages o Netlify funcionan igual con un repositorio privado. Los datos nunca están en GitHub: van directos a Drive.

### 3. Crear el ID de cliente de Google
En <https://console.cloud.google.com/>, con la cuenta compartida:
1. **Crea un proyecto**, por ejemplo "Gastos".
2. Ve a *APIs y servicios → Biblioteca* y **habilita "Google Drive API"**.
3. **Configura la pantalla de consentimiento OAuth** (*Google Auth Platform*):
   - Tipo: **Externo**.
   - Nombre de la app: "Gastos" y tu correo.
   - En **Público / Usuarios de prueba**, añade la cuenta compartida.
   - Déjala en modo **"Prueba"**: solo podrán entrar las cuentas de la lista.
4. En **Clientes**, pulsa *Crear cliente* y elige **Aplicación web**:
   - **Orígenes de JavaScript autorizados**: `https://TU-USUARIO.github.io`. Para probar en el PC, añade también `http://localhost:8080`.
   - No hace falta poner URI de redirección.
5. Copia el **ID de cliente** (`xxxx.apps.googleusercontent.com`) y pégalo en `config.js` → `CLIENT_ID`. Vuelve a subir ese archivo.
   - Otra opción es pegarlo en la app, en *Ajustes → Avanzado*.
6. En `config.js` puedes cambiar `DEFAULT_PEOPLE` por los nombres reales. También se pueden editar después desde la app.

### 4. Instalar
- **Android (Chrome)**: abre la URL, menú ⋮ → **Instalar aplicación**. Quedará con su icono, igual que una app normal.
- **Windows 11 (Edge o Chrome)**: abre la URL y pulsa el icono **Instalar** de la barra de direcciones. Aparecerá en el menú Inicio y se puede anclar a la barra de tareas.
- La primera vez, toca **"Conectar Drive"** e inicia sesión con la cuenta compartida.
  - Google mostrará el aviso "app no verificada". Es normal porque es tu propia app: pulsa *Continuar*.

> El inicio de sesión dura 1 hora. Después, si hay gastos pendientes, toca el aviso naranja ("N pendientes · subir") para volver a conectar en un toque. Mientras tanto se pueden seguir registrando gastos.

### Probar en el PC sin publicar
```bash
python -m http.server 8080 --directory gastos-app
```
Abre `http://localhost:8080`. Necesitas haber añadido ese origen al cliente OAuth (paso 3.4).

---

## Archivos

| Archivo | Función |
|---|---|
| `index.html`, `styles.css` | Interfaz |
| `app.js` | Lógica: formulario, fotos, historial, sincronización |
| `drive.js` | Inicio de sesión de Google y llamadas a la API de Drive |
| `store.js` | Cola de gastos sin conexión (IndexedDB) |
| `config.js` | ID de cliente, carpeta raíz, personas por defecto |
| `sw.js`, `manifest.webmanifest`, `icons/` | Instalación como app, uso sin conexión y "Compartir → Gastos" |

Al cambiar el código, sube también `sw.js` con la constante `VERSION` cambiada, para que los dispositivos reciban la actualización.
