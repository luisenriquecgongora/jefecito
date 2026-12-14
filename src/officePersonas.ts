export type PersonaStyleMode = "mixed" | "humans";

export type PersonaSpecies = "human" | "cat" | "fox" | "owl" | "robot" | "ghost" | "wizard";
export type HumanHairStyle = "short" | "ponytail" | "bob" | "afro" | "bun" | "curly";

export interface DeskPersona {
  species: PersonaSpecies;
  label: string;
  emoji: string;
  hairStyle: HumanHairStyle;
  skin: string;
  hair: string;
  outfit: string;
  accent: string;
  glasses: boolean;
  /** Emote shown when the user pets/clicks-interacts with this character. */
  emote: string;
}

export const PERSONA_MODE_KEY = "jefecito.officePersonas";

const SKIN_TONES = ["#F8D5B8", "#F1C4A2", "#E0A882", "#C68658", "#8D5524", "#6B3E26"];
const HAIR_COLORS = ["#1F1A17", "#4A2E1B", "#8C4A27", "#D9A441", "#A8324A", "#334155", "#6D28D9"];
const HAIR_STYLES: HumanHairStyle[] = ["ponytail", "bob", "short", "afro", "bun", "curly"];

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * Picks a distinct, expressive 3D character persona based on ticket topic/kind, harness,
 * and deterministic ticket ID hash so neighboring desks never look like clones.
 */
export function resolveDeskPersona(
  taskId: string,
  title: string,
  kind: string,
  harness: string | null | undefined,
  outfitHex: string,
  accentHex: string,
  mode: PersonaStyleMode = "mixed",
): DeskPersona {
  const h = hashStr(taskId || title || "desk");
  const lower = `${title} ${kind}`.toLowerCase();
  const hk = (harness || "").toLowerCase();

  const skin = SKIN_TONES[h % SKIN_TONES.length];
  const hair = HAIR_COLORS[(h >> 3) % HAIR_COLORS.length];
  const hairStyle = HAIR_STYLES[(h >> 6) % HAIR_STYLES.length];
  const glasses = ((h >> 9) % 3) === 0;

  if (mode === "humans") {
    return {
      species: "human",
      label: hairStyle === "ponytail" || hairStyle === "bob" || hairStyle === "bun" ? "Engineer" : "Builder",
      emoji: "🧑‍💻",
      hairStyle,
      skin,
      hair,
      outfit: outfitHex,
      accent: accentHex,
      glasses,
      emote: "★",
    };
  }

  // Topic- and harness-adaptive character assignment in "mixed" mode
  if (/(fix|bug|crash|debug|error|leak|broken|ghost)/.test(lower)) {
    return {
      species: "ghost",
      label: "Debug Ghost",
      emoji: "👻",
      hairStyle,
      skin: "#E0F2FE",
      hair: "#BAE6FD",
      outfit: h % 2 === 0 ? "#A5F3FC" : "#DDD6FE",
      accent: accentHex,
      glasses: false,
      emote: "✨",
    };
  }
  if (/(plan|research|arch|doc|spec|design doc|analyz|audit|review)/.test(lower)) {
    const isWizard = h % 2 === 0;
    return isWizard
      ? {
          species: "wizard",
          label: "Plan Wizard",
          emoji: "🧙",
          hairStyle,
          skin,
          hair: "#CBD5E1",
          outfit: "#4F46E5",
          accent: "#FACC15",
          glasses: true,
          emote: "✨",
        }
      : {
          species: "owl",
          label: "Research Owl",
          emoji: "🦉",
          hairStyle,
          skin: "#F5E6D3",
          hair: "#78350F",
          outfit: "#92400E",
          accent: "#FDE047",
          glasses: true,
          emote: "★",
        };
  }
  if (/(ui|css|theme|logo|3d|pixel|visual|anim|screen|modal|color|style)/.test(lower)) {
    return {
      species: "cat",
      label: "Pixel Cat",
      emoji: "🐱",
      hairStyle,
      skin: h % 2 === 0 ? "#FDBA74" : "#E2E8F0",
      hair: h % 2 === 0 ? "#EA580C" : "#475569",
      outfit: outfitHex,
      accent: "#FDA4AF",
      glasses: false,
      emote: "♥",
    };
  }
  if (hk.includes("emiliano") || hk.includes("ollama") || hk === "local" || /(ci|build|deploy|docker|infra|pipeline|factory|bot|auto)/.test(lower)) {
    const isRobot = hk.includes("emiliano") || hk.includes("ollama") || hk === "local" || h % 2 === 0;
    return isRobot
      ? {
          species: "robot",
          label: hk.includes("emiliano") ? "Emiliano Bot" : "Ops Robot",
          emoji: "🤖",
          hairStyle,
          skin: "#CBD5E1",
          hair: "#64748B",
          outfit: outfitHex,
          accent: "#38BDF8",
          glasses: false,
          emote: "⚡",
        }
      : {
          species: "fox",
          label: "Build Fox",
          emoji: "🦊",
          hairStyle,
          skin: "#FB923C",
          hair: "#9A3412",
          outfit: outfitHex,
          accent: "#FFF7ED",
          glasses: false,
          emote: "♥",
        };
  }

  // General tickets: varied mix of diverse human silhouettes + companion pets
  const pool: PersonaSpecies[] = ["human", "human", "cat", "fox", "owl", "human"];
  const picked = pool[h % pool.length];
  if (picked === "cat") {
    return { species: "cat", label: "Pixel Cat", emoji: "🐱", hairStyle, skin: "#FDE68A", hair: "#B45309", outfit: outfitHex, accent: "#FDA4AF", glasses: false, emote: "♥" };
  }
  if (picked === "fox") {
    return { species: "fox", label: "Pixel Fox", emoji: "🦊", hairStyle, skin: "#FB923C", hair: "#C2410C", outfit: outfitHex, accent: "#FFF7ED", glasses: false, emote: "♥" };
  }
  if (picked === "owl") {
    return { species: "owl", label: "Pixel Owl", emoji: "🦉", hairStyle, skin: "#E7E5E4", hair: "#57534E", outfit: "#78716C", accent: "#FDE047", glasses: true, emote: "★" };
  }
  return {
    species: "human",
    label: "Teammate",
    emoji: "🧑‍💻",
    hairStyle,
    skin,
    hair,
    outfit: outfitHex,
    accent: accentHex,
    glasses,
    emote: "★",
  };
}
