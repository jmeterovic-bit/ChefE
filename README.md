# ChefE

Recetario personal que funciona en el celular, la PC con Windows y una tablet Boox (e-ink). Es una aplicación web
instalable (PWA) publicada con GitHub Pages:

**<https://jmeterovic-bit.github.io/ChefE/>**

- Ingredientes en una columna lateral y la receta en el resto de la pantalla, cada una con su propio scroll (en el celular vertical, con pestañas).
- Cambio de idioma francés / español / inglés. Al pasar el cursor o mantener pulsado un ingrediente aparece su nombre en los otros dos idiomas.
- Recetas sincronizadas desde la carpeta `ChefE` de Google Drive, también disponibles sin conexión.
- Imágenes en los pasos clave, temporizadores por paso, escalado inteligente de porciones (huevos redondeados; levadura, polvo de hornear y especias crecen menos) y pantalla siempre encendida.
- **Editar** cualquier receta (botón *Editar* en la receta) y **escribir recetas nuevas a mano**: ingredientes, pasos, temporizadores, video y etiquetas, en el idioma que elijas, con aviso de los textos que faltan traducir. Los cambios se guardan en el dispositivo y se suben a Drive.
- **+ Agregar receta**: a mano, con otra IA (botón *Copiar instrucciones para la IA*, pegas su respuesta JSON y ChefE la guarda y la sube a Drive) o importando archivos `.json`. Desde el editor también se puede copiar un prompt con la receta actual para que otra IA la modifique o complete las traducciones.
- Videos de YouTube, Vimeo, TikTok, Instagram, etc. en una ventana flotante (picture-in-picture) dentro de la app.
- Temas claro, oscuro, **E-ink color** (para Boox Kaleido: colores planos y saturados, sin animaciones) y E-ink blanco y negro, y tamaño de texto ajustable.

## Instalar

- **Android / Boox**: abre el enlace en Chrome → menú ⋮ → *Instalar app* (o *Agregar a pantalla principal*).
- **Windows**: abre el enlace en Chrome o Edge → icono de instalar en la barra de direcciones.
- **iPhone**: Safari → Compartir → *Agregar a inicio*.

En la Boox, entra a **Ajustes → Apariencia → E-ink color (Kaleido)**. Conviene también activar en el *Optimizador E-Ink* de la Boox
el modo de refresco *Normal* o *Calidad* para la app.

## Configuración

1. [Configurar Google Drive](docs/CONFIGURAR-GOOGLE-DRIVE.md) (una sola vez).
2. [Formato de las recetas](docs/FORMATO-RECETAS.md) y [esquema JSON](schema/recipe.schema.json).

## Desarrollo

Sin dependencias ni paso de compilación: HTML, CSS y JavaScript (módulos ES).

```
python3 -m http.server 8000   # y abrir http://localhost:8000
```

| Ruta | Contenido |
|---|---|
| `index.html`, `css/app.css` | Interfaz y temas |
| `js/app.js` | Vistas, popups de idiomas, video flotante, temporizadores |
| `js/editor.js` | Editor de recetas (editar y crear a mano) |
| `js/aiprompt.js` | Prompt para otra IA y lectura de su respuesta |
| `js/drive.js` | Inicio de sesión de Google y lectura de la carpeta ChefE |
| `js/store.js` | Guardado local (IndexedDB y caché de imágenes) |
| `js/i18n.js` | Textos de la interfaz y unidades en FR/ES/EN |
| `sw.js` | Funcionamiento sin conexión |
| `samples/` | Receta de ejemplo con sus ilustraciones |
