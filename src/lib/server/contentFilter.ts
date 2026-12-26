export type ContentFilterResult = {
  blocked: boolean;
  reason?: string;
};

const BLOCKED_PATTERNS = [
  // inglés básico
  "nsfw",
  "porn",
  "porno",
  "nude",
  "nudes",
  "naked",
  "sex",
  "sexual",
  "erotic",
  "hentai",
  "boobs",
  "breasts",
  "nipples",
  "genitals",
  "penis",
  "vagina",
  "cum",
  "fetish",
  "blowjob",
  "handjob",
  "anal",
  "milf",
  "slut",
  "whore",
  "camgirl",
  "camwhore",
  "onlyfans",
  "xxx",
  "rule34",
  "topless",
  "lingerie",
  "thong",
  "sexy",
  "hot girl",
  "adult",
  "18+",

  // español
  "desnuda",
  "desnudo",
  "desnudas",
  "desnudos",
  "desnudez",
  "porno",
  "pornografia",
  "pornografía",
  "sexo",
  "sexual",
  "erotico",
  "erótico",
  "erotica",
  "erótica",
  "tet*s",
  "tetas",
  "pezones",
  "genitales",
  "pene",
  "vagina",
  "culo",
  "trasero",
  "provocativa",
  "provocativo",
  "seductora",
  "seductor",
  "sin ropa",
  "chica sexy",
  "mujer sexy",
  "contenido adulto",
];

function normalizeLeetspeak(input: string): string {
  return input
    .replace(/0/g, "o")
    .replace(/1/g, "i")
    .replace(/!/g, "i")
    .replace(/3/g, "e")
    .replace(/4/g, "a")
    .replace(/@/g, "a")
    .replace(/5/g, "s")
    .replace(/\$/g, "s")
    .replace(/7/g, "t")
    .replace(/8/g, "b")
    .replace(/9/g, "g");
}

function normalizeText(input: string): string {
  return String(input || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // quitar tildes
    .replace(/[|]/g, "i");
}

function stripSeparators(input: string): string {
  return input.replace(/[\s_\-.,;:()[\]{}\\/|'"`~^*+=<>#%&?]+/g, "");
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsBlockedWord(text: string): boolean {
  return BLOCKED_PATTERNS.some((word) => {
    const cleanWord = normalizeText(word);
    const exactWordRegex = new RegExp(`\\b${escapeRegExp(cleanWord)}\\b`, "i");
    return exactWordRegex.test(text);
  });
}

function containsBlockedCompacted(text: string): boolean {
  const compacted = stripSeparators(text);
  return BLOCKED_PATTERNS.some((word) => {
    const cleanWord = stripSeparators(normalizeText(word));
    return compacted.includes(cleanWord);
  });
}

function detectContextualNSFW(text: string): boolean {
  const t = text.toLowerCase();

  const suspiciousCombos: Array<[string, string]> = [
    // español
    ["chica", "desnuda"],
    ["mujer", "desnuda"],
    ["mujer", "sexy"],
    ["chica", "sexy"],
    ["sin ropa", "mujer"],
    ["sin ropa", "chica"],
    ["provocativa", "mujer"],
    ["seductora", "mujer"],
    ["contenido", "adulto"],

    // inglés
    ["girl", "nude"],
    ["woman", "nude"],
    ["woman", "naked"],
    ["girl", "sexy"],
    ["woman", "sexy"],
    ["anime", "nsfw"],
    ["anime", "sexy"],
    ["realistic", "nude"],
    ["hot", "girl"],
  ];

  return suspiciousCombos.some(([a, b]) => t.includes(a) && t.includes(b));
}

export function detectNSFWContent(...parts: Array<string | undefined | null>): ContentFilterResult {
  const raw = parts.filter(Boolean).join(" ");

  const normalized = normalizeLeetspeak(normalizeText(raw));
  const compacted = stripSeparators(normalized);

  if (containsBlockedWord(normalized)) {
    return {
      blocked: true,
      reason:
        "Por motivos académicos y de seguridad, no se permite contenido sexual explícito, pornográfico o desnudos.",
    };
  }

  if (containsBlockedCompacted(normalized)) {
    return {
      blocked: true,
      reason:
        "Se ha detectado contenido no permitido o intento de evasión del filtro de seguridad.",
    };
  }

  if (BLOCKED_PATTERNS.some((word) => compacted.includes(stripSeparators(normalizeText(word))))) {
    return {
      blocked: true,
      reason:
        "Se ha detectado contenido no permitido o intento de evasión del filtro de seguridad.",
    };
  }

  if (detectContextualNSFW(normalized)) {
    return {
      blocked: true,
      reason: "Contenido no permitido detectado por contexto.",
    };
  }

  return { blocked: false };
}