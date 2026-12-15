// The small icon that says what kind of ticket a card is: epic, bug, task, verification and the rest.
// Drawn in the look Jira gives each kind (an outline in its colour, on a 16-unit grid), so a card on the wall reads like
// the same card in Jira. The kind comes from the type's name, so a local board's cards get the same icons.

const rr = (x, y, w, h, r) => `M${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h - r}Q${x + w} ${y + h} ${x + w - r} ${y + h}H${x + r}Q${x} ${y + h} ${x} ${y + h - r}V${y + r}Q${x} ${y} ${x + r} ${y}Z`;
const PURPLE = '#a64ce0', RED = '#e2483d', GREEN = '#4c7a1d', BLUE = '#2f74e0', ORANGE = '#e06c00', GREY = '#6b7385';

// kind -> [colour, outline]
export const ICONS = {
  epic: [PURPLE, 'M9.4 1.6L3.4 9.1H7.6L6.6 14.4L12.6 6.9H8.4Z'],
  bug: [RED, `${rr(5, 5.6, 6, 8, 3)}M6.1 5.1A1.9 1.9 0 0 1 9.9 5.1M5 8L2.4 6.6M5 10H2M5 12L2.4 13.6M11 8L13.6 6.6M11 10H14M11 12L13.6 13.6M6.3 3.2L5.3 1.9M9.7 3.2L10.7 1.9`],
  story: [GREEN, 'M4.4 2.2H11.6V14L8 11L4.4 14Z'],
  feature: [GREEN, `${rr(2.4, 2.4, 11.2, 11.2, 2)}M8 5.4V10.6M5.4 8H10.6`],
  improvement: [GREEN, 'M8 14V2.6M3.6 7L8 2.6L12.4 7'],
  task: [BLUE, `${rr(2.4, 2.4, 11.2, 11.2, 2)}M5.2 8.2L7.2 10.2L10.8 5.9`],
  subtask: [BLUE, `${rr(2, 2, 7.4, 7.4, 1.8)}${rr(8.4, 8.4, 5.6, 5.6, 1.5)}`],
  change: [BLUE, `${rr(1.4, 3.4, 13.2, 9.2, 2)}M5.4 8.1L7.2 9.9L10.6 6.2`],
  page: [PURPLE, `${rr(2.4, 2.4, 11.2, 11.2, 2)}M5.2 6.5H10.8M5.2 9.5H8.8`],
  verification: [PURPLE, 'M1.8 4L3 5.2L5.2 2.8M7.6 4H14.2M1.8 8.2L3 9.4L5.2 7M7.6 8.2H14.2M1.8 12.4L3 13.6L5.2 11.2M7.6 12.4H14.2'],
  validation: [ORANGE, 'M8.8 5A2.3 2.3 0 1 1 4.2 5A2.3 2.3 0 1 1 8.8 5ZM2.4 13.8C2.4 11.2 4.2 9.6 6.5 9.6C8.8 9.6 10.6 11.2 10.6 13.8M11 6.7L12.2 7.9L14.3 5.4'],
  other: [GREY, 'M12.6 8A4.6 4.6 0 1 1 3.4 8A4.6 4.6 0 1 1 12.6 8Z'],
};

// A type's name -> its kind. The words a board uses, in English and Spanish; anything else is "other".
const WORDS = [
  [/^(sub[\s-]?task|subtarea|sub[\s-]?tarea)s?$/, 'subtask'],
  [/^(epic|épica|epica|workstream|launch|initiative|iniciativa)s?$/, 'epic'],
  [/^(bug|defect|error|fallo|incidencia|incident)s?$/, 'bug'],
  [/^(verification|verificación|verificacion|test|prueba|qa)s?$/, 'verification'],
  [/^(validation|validación|validacion)s?$/, 'validation'],
  [/^(new feature|nueva funcionalidad)s?$/, 'feature'],
  [/^(feature|funcionalidad|story|historia|user story)s?$/, 'story'],
  [/^(improvement|mejora|enhancement)s?$/, 'improvement'],
  [/^(task|tarea|chore|spike)s?$/, 'task'],
  [/^(regression|regresión|regresion|change|cambio|release)s?$/, 'change'],
  [/^(implementation|implantación|implantacion|customer case|case|caso|documentation|doc|document)s?$/, 'page'],
];
export function typeKind(name) {
  const n = String(name || '').trim().toLowerCase();
  if (!n) return '';
  for (const [re, kind] of WORDS) if (re.test(n)) return kind;
  return 'other';
}

const paths = new Map(); // kind -> Path2D, made once
// Draws the icon of a type with its top left corner at (x, y), `size` wide. Returns the width it took (0: no type, nothing drawn).
export function drawTypeIcon(g, type, x, y, size = 22) {
  const kind = typeKind(type);
  if (!kind) return 0;
  const [colour, d] = ICONS[kind];
  if (!paths.has(kind)) paths.set(kind, new Path2D(d));
  g.save(); g.translate(x, y); g.scale(size / 16, size / 16);
  g.strokeStyle = colour; g.lineWidth = 1.6; g.lineJoin = 'round'; g.lineCap = 'round'; g.stroke(paths.get(kind));
  g.restore();
  return size;
}
