/**
 * Cliente da CRM Leads API (rotas públicas /public/*). Roda no navegador.
 *
 * Aqui NÃO entra nenhuma chave secreta: tudo que vai no JavaScript do site é público.
 * Variáveis (arquivo .env.local do site):
 *   NEXT_PUBLIC_CRM_API_URL      endereço da API, sem barra no fim (ex.: https://api.guaraestudio.com)
 *   NEXT_PUBLIC_CRM_PUBLIC_KEY   opcional; só se a API tiver PUBLIC_API_KEY (vai no header X-Public-Key)
 */

const API_URL = (process.env.NEXT_PUBLIC_CRM_API_URL ?? "").replace(/\/+$/, "");
const PUBLIC_KEY = process.env.NEXT_PUBLIC_CRM_PUBLIC_KEY ?? "";

const CHAVE_VISITANTE = "crm_visitante";
const CHAVE_SESSAO = "crm_sessao";
const TEMPO_LIMITE_MS = 5000;

/* ------------------------------------------------------------------ tipos */

/** Nomes dos campos do formulário do site (não os da API). */
export type CampoForm = "nome" | "email" | "telefone" | "motivo" | "origem" | "mensagem";
export type ErrosCampo = Partial<Record<CampoForm, string>>;

export type Opcao = { id: number; nome: string };
export type Opcoes = { motivos: Opcao[]; origens: Opcao[] };

export type TipoEvento = "pagina_vista" | "formulario_inicio" | "formulario_erro" | "clique";

export type DadosLead = {
    nome: string;
    email: string;
    /** Já normalizado (só dígitos, com ou sem +). */
    telefone: string;
    mensagem: string;
    /** Texto exibido no select (é comparado com o nome cadastrado na API). */
    motivo: string;
    origem: string;
    consentimento: boolean;
    /** Campo isca anti-robô: deve ir vazio. */
    website?: string;
    arquivos: File[];
};

/**
 * Erro devolvido pela API (ou falha de rede, com status 0).
 * `campos` diz qual campo do formulário reclamou; `consentimento` é a mensagem do aceite LGPD.
 */
export class ApiError extends Error {
    status: number;
    campos: ErrosCampo;
    consentimento?: string;

    constructor(status: number, message: string, campos: ErrosCampo = {}, consentimento?: string) {
        super(message);
        this.name = "ApiError";
        this.status = status;
        this.campos = campos;
        this.consentimento = consentimento;
    }

    /** Erro de validação ou limite: vale mostrar a mensagem para a pessoa (não é falha do servidor). */
    get mostravel() {
        return this.status >= 400 && this.status < 500;
    }
}

/* -------------------------------------------------------------- utilidades */

const noNavegador = () => typeof window !== "undefined";

function guardar(tipo: "local" | "session", chave: string, valor?: string): string | null {
    try {
        const s = tipo === "local" ? window.localStorage : window.sessionStorage;
        if (valor !== undefined) s.setItem(chave, valor);
        return s.getItem(chave);
    } catch {
        return null; // navegação privada / armazenamento bloqueado: segue sem
    }
}

function novoUuid(): string {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Compara nomes ignorando acento, caixa e espaços repetidos ("Site / Landing page" = "site / landing page"). */
const normalizar = (s: string) =>
    s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

const achar = (lista: Opcao[], nome: string) => {
    const alvo = normalizar(nome);
    return lista.find((o) => normalizar(o.nome) === alvo);
};

function cabecalhos(): Record<string, string> {
    return PUBLIC_KEY ? { "X-Public-Key": PUBLIC_KEY } : {};
}

const sinalComLimite = () => (typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(TEMPO_LIMITE_MS) : undefined);

/* ----------------------------------------------------------- tratar erros */

const NOME_NA_API: Record<string, CampoForm> = {
    nome_completo: "nome",
    email: "email",
    telefone: "telefone",
    motivo_id: "motivo",
    origem_id: "origem",
    descricao: "mensagem",
};

const MENSAGEM_DO_CAMPO: Record<CampoForm, string> = {
    nome: "Informe seu nome completo.",
    email: "Informe um e-mail válido.",
    telefone: "Informe um telefone válido, com DDD.",
    motivo: "Escolha o motivo do contato.",
    origem: "Escolha como nos conheceu.",
    mensagem: "Confira a descrição (máximo de 10.000 caracteres).",
};

const MENSAGEM_CONSENTIMENTO = "Para enviar, é preciso aceitar o uso dos seus dados.";

async function lerErro(res: Response): Promise<ApiError> {
    let detalhe: unknown;
    try {
        detalhe = ((await res.json()) as { detail?: unknown }).detail;
    } catch {
        /* corpo vazio ou não-JSON */
    }

    // 422 de validação do FastAPI: lista de { loc: ["body", "campo"], msg, type }
    if (Array.isArray(detalhe)) {
        const campos: ErrosCampo = {};
        let consentimento: string | undefined;
        for (const item of detalhe as { loc?: unknown[] }[]) {
            const nome = String(item.loc?.[item.loc.length - 1] ?? "");
            const campo = NOME_NA_API[nome];
            if (campo) campos[campo] = MENSAGEM_DO_CAMPO[campo];
            else if (nome === "consentimento") consentimento = MENSAGEM_CONSENTIMENTO;
        }
        return new ApiError(res.status, "Confira os campos do formulário.", campos, consentimento);
    }

    // HTTPException com texto (422 de telefone/consentimento/motivo, 429, 413, 415...)
    const texto = typeof detalhe === "string" ? detalhe : `HTTP ${res.status}`;
    const campos: ErrosCampo = {};
    let consentimento: string | undefined;
    if (res.status === 422) {
        if (/telefone/i.test(texto)) campos.telefone = MENSAGEM_DO_CAMPO.telefone;
        else if (/consentimento/i.test(texto)) consentimento = MENSAGEM_CONSENTIMENTO;
        else if (/motivo_id/i.test(texto)) campos.motivo = "Essa opção não está mais disponível.";
        else if (/origem_id/i.test(texto)) campos.origem = "Essa opção não está mais disponível.";
    }
    return new ApiError(res.status, texto, campos, consentimento);
}

async function chamar(caminho: string, init: RequestInit): Promise<Response> {
    if (!API_URL) {
        console.error("[crm-api] NEXT_PUBLIC_CRM_API_URL não está definida.");
        throw new ApiError(0, "API não configurada.");
    }
    let res: Response;
    try {
        res = await fetch(`${API_URL}${caminho}`, { ...init, headers: { ...cabecalhos(), ...init.headers } });
    } catch {
        throw new ApiError(0, "Sem conexão com o servidor."); // rede fora, CORS bloqueado, timeout
    }
    if (!res.ok) throw await lerErro(res);
    return res;
}

/* ------------------------------------------------------------ opções/selects */

let opcoesEmCache: Promise<Opcoes> | null = null;

/** Motivos e origens ativos cadastrados no CRM (GET /public/opcoes). Uma chamada por carregamento da página. */
export function carregarOpcoes(): Promise<Opcoes> {
    opcoesEmCache ??= chamar("/public/opcoes", { signal: sinalComLimite() })
        .then((r) => r.json() as Promise<Opcoes>)
        .catch((e) => {
            opcoesEmCache = null; // deixa tentar de novo no próximo envio
            throw e;
        });
    return opcoesEmCache;
}

/** Invalida o cache para permitir nova consulta quando a equipe atualiza motivos/origens no CRM. */
export function recarregarOpcoes(): Promise<Opcoes> {
    opcoesEmCache = null;
    return carregarOpcoes();
}

/* ------------------------------------------------------- sessão e eventos */

let sessaoEmAndamento: Promise<number | null> | null = null;

/**
 * Cria (uma vez por aba) a sessão do visitante com UTMs, referrer e dispositivo. Nunca lança erro:
 * se a API estiver fora, devolve null e o formulário continua funcionando (o lead só perde a origem de tráfego).
 */
export function iniciarSessao(): Promise<number | null> {
    if (!noNavegador() || !API_URL) return Promise.resolve(null);
    sessaoEmAndamento ??= (async () => {
        const guardada = Number(guardar("session", CHAVE_SESSAO));
        if (Number.isInteger(guardada) && guardada > 0) return guardada;

        let visitante = guardar("local", CHAVE_VISITANTE);
        if (!visitante) {
            visitante = novoUuid();
            guardar("local", CHAVE_VISITANTE, visitante);
        }
        const q = new URLSearchParams(window.location.search);
        const recorte = (v: string | null, max: number) => (v ? v.slice(0, max) : null);
        const corpo = {
            visitante_uuid: visitante,
            utm_source: recorte(q.get("utm_source"), 100),
            utm_medium: recorte(q.get("utm_medium"), 100),
            utm_campaign: recorte(q.get("utm_campaign"), 150),
            utm_term: recorte(q.get("utm_term"), 150),
            utm_content: recorte(q.get("utm_content"), 150),
            referrer: recorte(document.referrer, 2048),
            pagina_entrada: recorte(window.location.href, 2048),
            dispositivo: /iPad|Tablet/i.test(navigator.userAgent)
                ? "tablet"
                : /Mobi|Android/i.test(navigator.userAgent)
                  ? "mobile"
                  : "desktop",
        };
        try {
            const res = await chamar("/public/sessoes", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(corpo),
                signal: sinalComLimite(),
            });
            const { sessao_id } = (await res.json()) as { sessao_id: number };
            guardar("session", CHAVE_SESSAO, String(sessao_id));
            return sessao_id;
        } catch {
            sessaoEmAndamento = null; // tenta de novo mais tarde
            return null;
        }
    })();
    return sessaoEmAndamento;
}

/** Registra um evento da sessão (pagina_vista, formulario_inicio, formulario_erro, clique). Silencioso. */
export async function registrarEvento(tipo: TipoEvento, pagina?: string): Promise<void> {
    try {
        const sessao_id = await iniciarSessao();
        if (!sessao_id) return;
        await chamar("/public/eventos", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sessao_id, tipo, pagina: pagina?.slice(0, 2048) ?? null }),
            signal: sinalComLimite(),
        });
    } catch {
        /* evento é só métrica: nunca atrapalha a navegação */
    }
}

/* ------------------------------------------------------------------ envio */

/** Envia o formulário (POST /public/leads, multipart). Lança ApiError se a API recusar. */
export async function enviarLead(d: DadosLead, captchaToken?: string): Promise<{ lead_id: number | null; mensagem: string }> {
    let opcoes: Opcoes;
    try {
        opcoes = await carregarOpcoes();
    } catch (e) {
        throw e instanceof ApiError ? e : new ApiError(0, "Não foi possível carregar o formulário.");
    }

    const motivo = achar(opcoes.motivos, d.motivo);
    const origem = achar(opcoes.origens, d.origem);
    if (!motivo || !origem) {
        // Os textos do select do site precisam existir (com o mesmo nome) em motivos_contato / origens do CRM.
        console.error("[crm-api] Opção sem correspondente no CRM:", {
            motivo: motivo ? "ok" : d.motivo,
            origem: origem ? "ok" : d.origem,
            cadastrados: { motivos: opcoes.motivos.map((o) => o.nome), origens: opcoes.origens.map((o) => o.nome) },
        });
        throw new ApiError(
            422,
            "Confira os campos do formulário.",
            {
                ...(motivo ? {} : { motivo: "Essa opção não está disponível agora. Escolha outra." }),
                ...(origem ? {} : { origem: "Essa opção não está disponível agora. Escolha outra." }),
            },
        );
    }

    const corpo = new FormData();
    corpo.set("nome_completo", d.nome);
    corpo.set("email", d.email);
    corpo.set("telefone", d.telefone);
    corpo.set("motivo_id", String(motivo.id));
    corpo.set("origem_id", String(origem.id));
    if (d.mensagem) corpo.set("descricao", d.mensagem);
    corpo.set("consentimento", d.consentimento ? "true" : "false");
    corpo.set("website", d.website ?? "");

    // Não espera a sessão por mais de 2,5 s; sem ela o lead entra do mesmo jeito. Sem sessão, o campo é omitido
    // (a API recusa "sessao_id" vazio).
    const sessao = await Promise.race([iniciarSessao(), new Promise<null>((ok) => setTimeout(() => ok(null), 2500))]);
    if (sessao) corpo.set("sessao_id", String(sessao));

    d.arquivos.forEach((f) => corpo.append("arquivos", f));

    // Sem Content-Type: o navegador monta o multipart com o boundary. Sem limite de tempo (anexos grandes).
    const headers: Record<string, string> = {};
    if (captchaToken) headers["X-Captcha-Token"] = captchaToken;
    const res = await chamar("/public/leads", { method: "POST", body: corpo, headers });
    return (await res.json()) as { lead_id: number | null; mensagem: string };
}