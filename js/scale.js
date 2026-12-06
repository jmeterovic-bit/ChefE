// Escalado inteligente de cantidades.
// No todo crece en línea recta al cambiar las porciones:
//  - linear:    harina, azúcar, líquidos, grasa, carne… (proporcional).
//  - whole:     cosas que se cuentan (huevos, latas, dientes): se redondea a ½ o a la unidad, nunca menos de 1.
//  - leavening: polvo de hornear, bicarbonato, levadura: al aumentar crece menos (f^0,8; ×2 → ×1,74),
//               al reducir es proporcional. Así un cambio pequeño casi no lo mueve.
//  - seasoning: sal (fuera de masas), especias, ají, ajo en polvo, extractos: al aumentar f^0,7 (×2 → ×1,6)
//               y probar; al reducir, proporcional.
//  - fixed:     pizca, a gusto, aceite para freír o engrasar: no cambia.
// La receta puede fijar el modo de cada ingrediente con "scale"; si no, se deduce del nombre.
const WORDS = {
  whole: /\b(huevos?|eggs?|œufs?|oeufs?|yemas?|yolks?|jaunes?|claras?|whites?|blancs?)\b/,
  leavening: /(polvo de hornear|polvos de hornear|royal|baking powder|levure chimique|bicarbonat|baking soda|levadura|yeast|levure)/,
  spice: /(pimienta|pepper|poivre|piment|aji|ají|chili|chile|cayen|comino|cumin|canela|cinnamon|cannelle|clavo de olor|cloves?\b|girofle|nuez moscada|nutmeg|muscade|jengibre|ginger|gingembre|pimenton|pimentón|paprika|curry|oregano|orégano|origan|merken|merkén|anis|anís|cardamom|cardamomo|cardamome|curcuma|cúrcuma|turmeric|ajo en polvo|garlic powder|ail en poudre|extracto|extract|vainilla|vanilla|vanille|esencia|essence|tomillo|thyme|thym|romero|rosemary|romarin|laurel|bay leaf|laurier)/,
  salt: /\b(sal|salt|sel)\b/,
  fixedNote: /(fre[ií]r|frying|friture|engrasar|greas|graisser|espolvorear la mesa|dusting|fariner|para el molde|for the pan|pour le moule)/,
  flour: /(harina|flour|farine|almid[oó]n|f[eé]cula|starch|amidon|f[eé]cule|maicena|chu[ñn]o)/,
};
const COUNT_UNITS = ['clove', 'can', 'slice', 'sheet', 'bunch', 'sprig', 'leaf', 'knob', 'handful'];
const allText = o => (o && typeof o === 'object') ? Object.values(o).join(' ') : String(o || '');
const low = s => s.toLowerCase();

export function isBaking(recipe) {
  return (recipe.ingredients || []).some(g => (g.items || []).some(it => WORDS.flour.test(low(allText(it.name)))));
}

export function scaleMode(it, baking) {
  if (it.scale) return it.scale;
  if (it.unit === 'to_taste' || it.unit === 'pinch') return 'fixed';
  const name = low(allText(it.name) + ' ' + (it.id || ''));
  const note = low(allText(it.note));
  if (WORDS.fixedNote.test(note) || WORDS.fixedNote.test(name)) return 'fixed';
  if (WORDS.leavening.test(name)) return 'leavening';
  if (WORDS.whole.test(name) && (!it.unit || typeof it.unit === 'object')) return 'whole';
  if (WORDS.salt.test(name) && !/(salsa|sauce)/.test(name)) return baking ? 'linear' : 'seasoning';
  if (WORDS.spice.test(name) && it.unit && (!['g', 'kg'].includes(it.unit) || it.qty < 20)) return 'seasoning';
  if (!it.unit || COUNT_UNITS.includes(it.unit)) return 'whole';
  return 'linear';
}

// Devuelve { v: cantidad escalada, mode, adj: true si no es simplemente proporcional }.
export function scaleValue(v, f, mode) {
  if (f === 1) return { v, mode, adj: false };
  switch (mode) {
    case 'fixed': return { v, mode, adj: true };
    case 'leavening': return f > 1 ? { v: v * Math.pow(f, 0.8), mode, adj: true } : { v: v * f, mode, adj: false };
    case 'seasoning': return f > 1 ? { v: v * Math.pow(f, 0.7), mode, adj: true } : { v: v * f, mode, adj: false };
    case 'whole': {
      const raw = v * f;
      // Cuenta entera si el original era entero; si no, admite medios.
      const step = Number.isInteger(v) && raw >= 1.5 ? (Math.abs(raw - Math.round(raw)) <= 0.3 ? 1 : 0.5) : 0.5;
      const r = Math.max(Number.isInteger(v) ? 1 : 0.5, Math.round(raw / step) * step);
      return { v: r, mode, adj: Math.abs(r - raw) > 0.01 };
    }
    default: return { v: v * f, mode, adj: false };
  }
}
