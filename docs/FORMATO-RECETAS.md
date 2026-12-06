# Formato de las recetas ChefE (`chefe/1`)

Cada receta es un archivo JSON en `ChefE/recetas/` de Google Drive. Todos los textos van en los tres idiomas
(`es`, `fr`, `en`); si falta uno, la app muestra otro como respaldo. El esquema formal está en
[`schema/recipe.schema.json`](../schema/recipe.schema.json) y un ejemplo completo en
[`samples/tarte-tatin.json`](../samples/tarte-tatin.json).

## Campos principales

| Campo | Tipo | Para qué sirve |
|---|---|---|
| `schema` | `"chefe/1"` | Versión del formato. |
| `id` | texto | Minúsculas con guiones, igual al nombre del archivo (`tarte-tatin` → `tarte-tatin.json`). |
| `title`, `summary` | texto trilingüe | Título y descripción corta. |
| `lang` | `es` / `fr` / `en` | Idioma original. |
| `servings` | número | Porciones base. La app escala las cantidades con los botones − y +. |
| `time` | `{prep, cook, rest, total}` | Minutos. |
| `difficulty` | `easy` / `medium` / `hard` | Dificultad. |
| `tags` | lista | Etiquetas; texto simple o trilingüe `{es, fr, en}`. |
| `cover` | imagen | Foto de portada en la biblioteca. |
| `source` | `{type, url, author}` | De dónde viene: `video`, `web`, `text`, `book`, `family`, `other`. |
| `video` | `{url, start}` | Se abre en la ventana flotante dentro de la app. |
| `equipment` | texto trilingüe | Utensilios necesarios. |
| `ingredients` | lista de grupos | Ver abajo. |
| `steps` | lista de pasos | Ver abajo. |
| `notes` | texto trilingüe | Consejos finales. |
| `created`, `updated` | `AAAA-MM-DD` | Fechas. |

## Ingredientes

```json
"ingredients": [
  {
    "group": { "es": "Caramelo", "fr": "Caramel", "en": "Caramel" },
    "items": [
      { "id": "sugar", "qty": 150, "unit": "g",
        "name": { "es": "azúcar", "fr": "sucre", "en": "sugar" } },
      { "id": "apples", "qty": [7, 8],
        "name": { "es": "manzanas firmes", "fr": "pommes fermes", "en": "firm apples" },
        "note": { "es": "Golden o Reineta", "fr": "Golden ou reinette", "en": "Golden or Reinette" } }
    ]
  }
]
```

- `qty`: número o rango `[mín, máx]`. Se omite cuando no aplica.
- `unit`: código que la app traduce sola: `g kg mg ml cl dl l tsp tbsp cup pinch clove slice can bunch sprig leaf sheet knob handful oz lb to_taste`.
  Para algo raro se puede poner un texto trilingüe. Sin `unit` la cantidad se lee como unidades (3 huevos).
- `name` es lo que aparece en la ventana emergente con los otros dos idiomas al pasar el cursor o mantener pulsado.
- `id` (en inglés, sin espacios) permite que los pasos indiquen qué ingredientes usan.
- `optional: true` marca un ingrediente opcional.
- `scale` (opcional) dice cómo se ajusta al cambiar las porciones:
  - `linear`: proporcional (harina, azúcar, líquidos, carne…). Es lo normal.
  - `whole`: se cuenta (huevos, latas, dientes de ajo): se redondea a la unidad o a ½, nunca menos de 1.
  - `leavening`: polvo de hornear, bicarbonato, levadura. Al aumentar crece menos (×2 porciones → ×1,74); al reducir, proporcional.
  - `seasoning`: sal fuera de masas, especias, ají, extractos. Al aumentar crece menos (×2 → ×1,6) y conviene probar.
  - `fixed`: pizca, a gusto, aceite para freír o para engrasar: no cambia.
  Si no se indica, ChefE lo deduce del nombre (en masas con harina la sal escala en proporción, como en el porcentaje de panadero).

## Agregar recetas desde otra IA

En ChefE: **+ Agregar receta → Copiar instrucciones para la IA**. Pega ese texto en ChatGPT, Gemini, Claude, etc., y añade la receta al final (texto, enlace o video). Copia el JSON que responde, pégalo en ChefE y pulsa **Importar receta**. Si Drive está conectado, ChefE lo sube (a `ChefE/recetas`, o a la carpeta `ChefE importadas` si Google no le permite escribir ahí) y aparece en tus otros dispositivos al sincronizar.

## Pasos

```json
{ "critical": true,
  "text": { "es": "…", "fr": "…", "en": "…" },
  "ingredients": ["sugar", "butter"],
  "image": "tarte-tatin/paso-3.jpg",
  "imageCaption": { "es": "…", "fr": "…", "en": "…" },
  "timer": 15,
  "videoTime": 125 }
```

- `critical`: paso clave. Se resalta y debería llevar `image` que muestre el punto exacto (color del caramelo, textura, etc.).
- `ingredients`: ids usados; aparecen como etiquetas en el paso y se resaltan en la columna lateral cuando el paso está activo.
- `timer`: minutos; muestra un botón de temporizador con alarma.
- `videoTime`: segundo del video donde se ve el paso; muestra un botón que abre el video justo ahí.

## Imágenes

- Van en `ChefE/imagenes/<id-de-receta>/` y se citan relativas a `imagenes/`: `"tarte-tatin/paso-3.jpg"`.
- También se acepta una URL `https://` completa.
- Formatos: JPG, PNG, WebP o SVG. Ancho recomendado: 1200 px, menos de 400 KB.

## Video

`video.url` acepta YouTube (también Shorts), Vimeo, Dailymotion, TikTok, Instagram, Facebook o un archivo `.mp4`/`.webm`.
Se ve en una ventana flotante que se puede mover, cambiar de tamaño y abrir aparte.

## Instrucciones para Claude (agregar recetas)

Cuando Jose pida agregar una receta (desde un video, una página, un texto o una foto):

1. Extraer ingredientes y pasos fieles a la fuente; no inventar cantidades. Si la fuente no da una, omitir `qty` y decirlo en `note`.
2. Escribir **todos** los textos en `es`, `fr` y `en`, con vocabulario culinario natural de cada idioma.
3. Usar unidades métricas con los códigos de arriba; convertir tazas/onzas si la fuente las usa y anotar el original en `note` si importa.
4. Marcar como `critical` los pasos donde es fácil equivocarse y agregarles una imagen y una leyenda que diga qué mirar.
5. Si la fuente es un video, poner su enlace en `video.url` y `source`, y `videoTime` en los pasos cuando se conozca el momento.
6. Guardar el archivo como `ChefE/recetas/<id>.json` (tipo `application/json`, **sin** convertir a Google Docs) y las imágenes en `ChefE/imagenes/<id>/`.
7. Validar contra `schema/recipe.schema.json` antes de subir.
