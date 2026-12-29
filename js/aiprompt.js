// Instrucciones para pegar en cualquier IA (ChatGPT, Gemini, Claude, Copilot…) y obtener
// una receta en formato chefe/1 que ChefE pueda importar.
export const AI_PROMPT = `Eres un asistente que convierte recetas al formato JSON "chefe/1" de la app ChefE.
Al final de este mensaje te doy la receta (texto, enlace a una página o a un video, foto o descripción).
Responde SOLO con un bloque de código \`\`\`json que contenga un único objeto JSON válido, sin comentarios ni texto fuera del bloque.

REGLAS
1. No inventes datos. Si falta algo (cantidad, temperatura, tiempo), omite ese campo y explícalo en "notes".
2. Todo texto va en los tres idiomas: {"es": "...", "fr": "...", "en": "..."} (título, resumen, grupos, nombres, notas, pasos, etiquetas). Traduce con nombres culinarios naturales en cada idioma.
3. "id": minúsculas, sin acentos, palabras unidas por guiones (ej. "pan-de-hamburguesa").
4. Ingredientes agrupados: "ingredients": [{"group": {...}, "items": [...]}]. "group" es opcional.
   Cada item: "id" (clave corta en inglés, única, ej. "flour"), "qty" (número, o [mín, máx] para rangos), "unit", "name", "note" opcional, "optional": true si es opcional.
   Unidades permitidas en "unit": g kg mg ml cl dl l tsp tbsp cup pinch clove slice can bunch sprig leaf sheet knob handful oz lb to_taste.
   Si algo se cuenta en unidades (ej. 3 huevos) omite "unit". Usa sistema métrico si la fuente lo da; no conviertas tazas a gramos si no hay dato.
   "scale" (opcional) indica cómo se ajusta al cambiar porciones: "linear" (proporcional), "whole" (se cuenta: huevos, latas), "leavening" (polvo de hornear, bicarbonato, levadura), "seasoning" (sal fuera de masas, especias), "fixed" (pizca, a gusto, aceite para freír o engrasar).
5. Pasos: "steps": [{"text": {...}, "ingredients": ["flour", ...], "critical": true/false, "timer": minutos, "videoTime": segundos}].
   Un paso por acción. Marca "critical": true los pasos donde es fácil fallar (punto del caramelo, amasado, fermentación, temperatura del aceite…). "timer" solo si la receta da un tiempo claro. "videoTime" solo si la fuente es un video y sabes el segundo exacto.
6. Otros campos: "servings" (porciones o unidades que rinde), "time": {"prep","cook","rest","total"} en minutos, "difficulty": "easy"|"medium"|"hard", "tags" (lista), "equipment" (texto), "source": {"type": "video"|"web"|"text"|"book"|"family"|"other", "url", "author", "title"}, "video": {"url": "...", "start": segundos} si hay video, "notes", "created": "AAAA-MM-DD".
7. No incluyas imágenes (ChefE las agrega aparte), salvo una URL https pública y directa a una foto del plato en "cover".

EJEMPLO MÍNIMO
\`\`\`json
{
  "schema": "chefe/1",
  "id": "panqueques",
  "lang": "es",
  "title": {"es": "Panqueques", "fr": "Crêpes", "en": "Crêpes"},
  "summary": {"es": "Masa básica para panqueques finos.", "fr": "Pâte de base pour crêpes fines.", "en": "Basic batter for thin crêpes."},
  "servings": 4,
  "time": {"prep": 10, "rest": 30, "cook": 20},
  "difficulty": "easy",
  "tags": [{"es": "postre", "fr": "dessert", "en": "dessert"}],
  "ingredients": [{"items": [
    {"id": "flour", "qty": 250, "unit": "g", "name": {"es": "harina", "fr": "farine", "en": "flour"}},
    {"id": "eggs", "qty": 3, "name": {"es": "huevos", "fr": "œufs", "en": "eggs"}, "scale": "whole"},
    {"id": "milk", "qty": 500, "unit": "ml", "name": {"es": "leche", "fr": "lait", "en": "milk"}},
    {"id": "salt", "qty": 1, "unit": "pinch", "name": {"es": "sal", "fr": "sel", "en": "salt"}}
  ]}],
  "steps": [
    {"text": {"es": "Mezcla la harina con la sal y agrega los huevos.", "fr": "Mélangez la farine et le sel, puis ajoutez les œufs.", "en": "Mix the flour and salt, then add the eggs."}, "ingredients": ["flour", "salt", "eggs"]},
    {"text": {"es": "Incorpora la leche de a poco batiendo para que no queden grumos. Reposa 30 minutos.", "fr": "Incorporez le lait petit à petit en fouettant pour éviter les grumeaux. Laissez reposer 30 minutes.", "en": "Whisk in the milk gradually so no lumps form. Rest 30 minutes."}, "ingredients": ["milk"], "critical": true, "timer": 30}
  ]
}
\`\`\`

RECETA:
`;

// Instrucciones para que otra IA modifique o complete (traducciones, cantidades…) una receta que ya existe.
export function editPrompt(json) {
  return AI_PROMPT.replace(/\nRECETA:\n$/, '') + `
TAREA
Te doy una receta que ya está en formato chefe/1. Devuélvela completa en el mismo formato, conservando el mismo "id" y las claves "id" de los ingredientes.
Completa los textos que falten en alguno de los tres idiomas (es, fr, en) y corrige errores evidentes. Además aplica estos cambios (si no hay ninguno, solo completa y corrige):
- 

RECETA ACTUAL:
\`\`\`json
${json}
\`\`\`
`;
}

// Extrae el objeto JSON de lo que devuelva la IA (con o sin bloque de código, con texto alrededor).
export function parseRecipeText(txt) {
  let s = String(txt || '').trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1];
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('nojson');
  s = s.slice(a, b + 1);
  try { return JSON.parse(s); } catch { return JSON.parse(s.replace(/,\s*([}\]])/g, '$1')); }
}

export const slug = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'receta';
