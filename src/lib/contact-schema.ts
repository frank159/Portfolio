import { z } from "zod";

export const REASONS = [
    "Website / Landing page",
    "Design gráfico",
    "Serigrafia",
    "Tecnologia (jogos e aplicativos)",
    "Outro",
] as const;

export const SOURCES = ["Instagram", "Behance", "GitHub", "Google", "Indicação", "Outro"] as const;

export const MESSAGE_MIN = 10;
export const MESSAGE_MAX = 2000;

/* DDDs em uso no Brasil. */
const VALID_DDDS = new Set([
    "11", "12", "13", "14", "15", "16", "17", "18", "19",
    "21", "22", "24", "27", "28",
    "31", "32", "33", "34", "35", "37", "38",
    "41", "42", "43", "44", "45", "46", "47", "48", "49",
    "51", "53", "54", "55",
    "61", "62", "63", "64", "65", "66", "67", "68", "69",
    "71", "73", "74", "75", "77", "79",
    "81", "82", "83", "84", "85", "86", "87", "88", "89",
    "91", "92", "93", "94", "95", "96", "97", "98", "99",
]);

/** Só dígitos: remove +55 (quando explícito), zero à esquerda e limita a 11 (DDD + número). */
export function normalizePhoneDigits(raw: string) {
    let digits = raw.replace(/\D/g, "");
    const hasCountryCode = /^\s*\+\s*55/.test(raw) || (digits.length === 13 && digits.startsWith("55"));
    if (hasCountryCode) digits = digits.slice(2);
    return digits.replace(/^0+/, "").slice(0, 11);
}

export function formatPhone(raw: string) {
    const d = normalizePhoneDigits(raw);
    if (d.length <= 2) return d;
    if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
    if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

export function isValidBrazilianPhone(raw: string) {
    const d = normalizePhoneDigits(raw);
    if (d.length !== 10 && d.length !== 11) return false;
    if (!VALID_DDDS.has(d.slice(0, 2))) return false;
    if (/^(\d)\1+$/.test(d)) return false; // 00000000000, 99999999999...
    // celular (11 dígitos) começa com 9; fixo (10 dígitos) começa com 2 a 5
    return d.length === 11 ? d[2] === "9" : /[2-5]/.test(d[2]);
}

export const contactSchema = z.object({
    nome: z
        .string()
        .trim()
        .min(1, "Informe seu nome completo.")
        .regex(/\p{L}{2,}/u, "Informe um nome válido.")
        .max(100, "O nome pode ter no máximo 100 caracteres."),
    email: z
        .string()
        .trim()
        .toLowerCase()
        .min(1, "Informe seu e-mail.")
        .max(254, "E-mail muito longo.")
        .email("Informe um e-mail válido, como nome@dominio.com."),
    telefone: z
        .string()
        .trim()
        .min(1, "Informe seu telefone.")
        .refine(isValidBrazilianPhone, "Informe um telefone válido com DDD, ex.: (41) 99999-9999."),
    mensagem: z
        .string()
        .trim()
        .min(1, "Descreva sua necessidade.")
        .min(MESSAGE_MIN, `Conte um pouco mais (mínimo de ${MESSAGE_MIN} caracteres).`)
        .max(MESSAGE_MAX, `Máximo de ${MESSAGE_MAX} caracteres.`),
    motivo: z.enum(REASONS, {
        error: (issue) => issue.input === undefined
            ? "Selecione um motivo."
            : "Selecione um motivo válido.",
    }),
    origem: z.enum(SOURCES, {
        error: (issue) => issue.input === undefined
            ? "Selecione uma origem."
            : "Selecione uma origem válida.",
    }),
});

export type ContactData = z.infer<typeof contactSchema>;
export type FieldErrors = Partial<Record<keyof ContactData, string>>;

/** Valida e devolve só a primeira mensagem de cada campo. Serve para front e back. */
export function validateContact(
    values: unknown,
): { success: true; data: ContactData } | { success: false; errors: FieldErrors } {
    const result = contactSchema.safeParse(values);
    if (result.success) return { success: true, data: result.data };

    const errors: FieldErrors = {};
    for (const issue of result.error.issues) {
        const key = issue.path[0];
        if (typeof key === "string" && !(key in errors)) {
            errors[key as keyof ContactData] = issue.message;
        }
    }
    return { success: false, errors };
}