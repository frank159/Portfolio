"use client";

import {
    useEffect,
    useRef,
    useState,
    type ChangeEvent,
    type DragEvent,
    type FocusEvent,
    type FormEvent,
    type ReactNode,
} from "react";
import Text from "@/src/components/Text/Text";
import Script from "next/script";
import {
    formatPhone,
    normalizePhoneDigits,
    validateContact,
    type FieldErrors,
} from "@/src/lib/contact-schema";
import { ApiError, carregarOpcoes, recarregarOpcoes, enviarLead, iniciarSessao, registrarEvento, type Opcao } from "@/src/lib/crm-api";

const BLUE = "#5a7a8a";
const RED = "#8b0000";

const ACCEPTED_EXTENSIONS = ["pdf", "doc", "docx", "txt", "jpg", "jpeg", "png", "tif", "psd", "ai", "cdr"];
const MAX_FILE_SIZE_MB = 30;
const MAX_FILE_SIZE = MAX_FILE_SIZE_MB * 1024 * 1024;
const MAX_FILES = 10;
const MAX_TOTAL_SIZE_MB = 100;
const MAX_TOTAL_SIZE = MAX_TOTAL_SIZE_MB * 1024 * 1024;

const CONSENT_ERROR = "Para enviar, é preciso aceitar o uso dos seus dados.";
const GENERIC_ERROR = "Não foi possível enviar agora. Tente novamente ou chame no WhatsApp.";

// O provedor é configurado no build do Portfólio. O segredo do CAPTCHA fica somente na API.
const CAPTCHA_PROVIDER = (process.env.NEXT_PUBLIC_CRM_CAPTCHA_PROVIDER ?? "none").toLowerCase();
const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";

type TurnstileOptions = {
    sitekey: string;
    theme?: "light" | "dark" | "auto";
    callback: (token: string) => void;
    "expired-callback"?: () => void;
    "error-callback"?: () => void;
    "timeout-callback"?: () => void;
};

declare global {
    interface Window {
        turnstile?: {
            render: (container: HTMLElement, options: TurnstileOptions) => string;
            reset: (widgetId?: string) => void;
            remove: (widgetId: string) => void;
        };
    }
}

/** Ordem visual dos campos (usada para focar o primeiro com erro). */
const FIELD_ORDER = ["nome", "email", "telefone", "motivo", "origem", "mensagem"] as const;
type FieldName = (typeof FIELD_ORDER)[number];

type Status = "idle" | "sending" | "success" | "error";

type ContactFormProps = {
    /**
     * Sobrescreve o envio padrão (que vai direto para a CRM API, veja src/lib/crm-api.ts).
     * Recebe o FormData com os nomes antigos do formulário (nome, email, telefone, motivo, origem, mensagem, arquivos).
     */
    onSubmit?: (data: FormData) => Promise<void>;
    className?: string;
};

/* Campos: mesma família (sans) e tamanho do corpo do site (15px), semibold como na referência. */
const fieldBase =
    "w-full border border-[#5a7a8a] bg-transparent px-4 py-[11px] font-sans text-[15px] leading-snug font-semibold text-black " +
    "placeholder:text-[#5a7a8a] outline-none transition-colors " +
    "focus:border-[#37525f] focus-visible:ring-1 focus-visible:ring-[#37525f] " +
    "aria-invalid:border-[#8b0000] aria-invalid:focus:border-[#8b0000] aria-invalid:focus-visible:ring-[#8b0000]";

/* Botões preenchidos em azul, texto branco, mesma largura mínima (como na referência). */
const buttonBase =
    "inline-flex min-w-[189px] items-center justify-center border border-[#5a7a8a] bg-[#5a7a8a] px-6 py-[9px] " +
    "font-sans text-[15px] leading-snug font-normal text-white transition-opacity " +
    "hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60 " +
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5a7a8a]";

function Field({ children, className }: { children: ReactNode; className?: string }) {
    return <div className={className}>{children}</div>;
}

function FieldLabel({ htmlFor, children }: { htmlFor: string; children: ReactNode }) {
    return (
        <Text as="label" htmlFor={htmlFor} className="sr-only">
            {children}
        </Text>
    );
}

function FieldError({ id, message }: { id: string; message?: string }) {
    if (!message) return null;
    return (
        <p id={id} className="mt-1 text-[13px] leading-snug font-medium" style={{ color: RED }}>
            {message}
        </p>
    );
}

function SelectArrow() {
    return (
        <svg
            aria-hidden="true"
            viewBox="0 0 12 12"
            className="pointer-events-none absolute right-4 top-1/2 h-3 w-3 -translate-y-1/2"
            fill="none"
            stroke={BLUE}
            strokeWidth="1.5"
        >
            <path d="M6 1v9M2 6.5l4 4 4-4" />
        </svg>
    );
}

const getExtension = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";
const fileKey = (f: File) => `${f.name}-${f.size}-${f.lastModified}`;

const fieldNameOf = (target: EventTarget): FieldName | null => {
    const name = (target as HTMLInputElement).name;
    return (FIELD_ORDER as readonly string[]).includes(name) ? (name as FieldName) : null;
};

export default function ContactForm({ onSubmit, className }: ContactFormProps) {
    const formRef = useRef<HTMLFormElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const consentRef = useRef<HTMLInputElement>(null);
    const captchaContainerRef = useRef<HTMLDivElement>(null);
    const captchaWidgetIdRef = useRef<string | null>(null);
    const startedRef = useRef(false);
    const [files, setFiles] = useState<File[]>([]);
    const [fileError, setFileError] = useState<string | null>(null);
    const [dragging, setDragging] = useState(false);
    const [phone, setPhone] = useState("");
    const [motivo, setMotivo] = useState("");
    const [origem, setOrigem] = useState("");
    const [motivos, setMotivos] = useState<Opcao[]>([]);
    const [origens, setOrigens] = useState<Opcao[]>([]);
    const [opcoesCarregando, setOpcoesCarregando] = useState(true);
    const [opcoesErro, setOpcoesErro] = useState<string | null>(null);
    const [captchaToken, setCaptchaToken] = useState("");
    const [captchaCarregado, setCaptchaCarregado] = useState(false);
    const [captchaErroScript, setCaptchaErroScript] = useState(false);
    const [captchaErro, setCaptchaErro] = useState<string | null>(null);
    const [consent, setConsent] = useState(false);
    const [consentError, setConsentError] = useState<string | null>(null);
    const [errors, setErrors] = useState<FieldErrors>({});
    const [status, setStatus] = useState<Status>("idle");
    const [errorMessage, setErrorMessage] = useState<string | null>(null);

    /* Garante a sessão do visitante (UTMs, referrer). Se o <CrmTracking /> já criou, reaproveita. */
    useEffect(() => {
        void iniciarSessao();
        let ativo = true;
        void carregarOpcoes()
            .then((dados) => {
                if (!ativo) return;
                const listaMotivos = dados.motivos.filter((item) => item.nome?.trim());
                const listaOrigens = dados.origens.filter((item) => item.nome?.trim());
                setMotivos(listaMotivos);
                setOrigens(listaOrigens);
                setOpcoesErro(listaMotivos.length && listaOrigens.length
                    ? null
                    : "O formulário ainda não possui motivos ou origens ativos. Entre em contato com a equipe.");
            })
            .catch((erro: unknown) => {
                if (!ativo) return;
                setOpcoesErro(erro instanceof Error ? erro.message : "Não foi possível carregar as opções do formulário.");
            })
            .finally(() => { if (ativo) setOpcoesCarregando(false); });
        return () => { ativo = false; };
    }, []);

    useEffect(() => {
        if (CAPTCHA_PROVIDER !== "turnstile" || !TURNSTILE_SITE_KEY || !captchaCarregado || !captchaContainerRef.current) return;
        if (!window.turnstile) {
            setCaptchaErro("O serviço de verificação não foi carregado. Verifique sua conexão e tente novamente.");
            return;
        }
        if (captchaWidgetIdRef.current) return;
        try {
            captchaWidgetIdRef.current = window.turnstile.render(captchaContainerRef.current, {
                sitekey: TURNSTILE_SITE_KEY,
                theme: "light",
                callback: (token) => { setCaptchaToken(token); setCaptchaErro(null); },
                "expired-callback": () => { setCaptchaToken(""); setCaptchaErro("A verificação expirou. Faça a verificação novamente."); },
                "error-callback": () => { setCaptchaToken(""); setCaptchaErro("Não foi possível concluir a verificação. Tente novamente."); },
                "timeout-callback": () => { setCaptchaToken(""); setCaptchaErro("A verificação demorou demais. Tente novamente."); },
            });
        } catch {
            setCaptchaErro("Não foi possível iniciar a verificação. Confira a chave pública e o domínio cadastrado no Cloudflare.");
        }
        return () => {
            const id = captchaWidgetIdRef.current;
            captchaWidgetIdRef.current = null;
            if (id && window.turnstile) window.turnstile.remove(id);
        };
    }, [captchaCarregado]);

    const resetCaptcha = () => {
        setCaptchaToken("");
        if (captchaWidgetIdRef.current && window.turnstile) window.turnstile.reset(captchaWidgetIdRef.current);
    };

    /* Se o arquivo for solto fora da área, o navegador abriria o arquivo e o formulário preenchido seria perdido. */
    useEffect(() => {
        const prevent = (e: Event) => {
            const dt = (e as Event & { dataTransfer?: DataTransfer | null }).dataTransfer;
            if (Array.from(dt?.types ?? []).includes("Files")) e.preventDefault();
        };
        window.addEventListener("dragover", prevent);
        window.addEventListener("drop", prevent);
        return () => {
            window.removeEventListener("dragover", prevent);
            window.removeEventListener("drop", prevent);
        };
    }, []);

    const a11y = (name: FieldName) => ({
        "aria-invalid": errors[name] ? true : undefined,
        "aria-describedby": errors[name] ? `cf-${name}-erro` : undefined,
    });

    const readValues = (form: HTMLFormElement) => {
        const data = new FormData(form);
        return Object.fromEntries(FIELD_ORDER.map((name) => [name, String(data.get(name) ?? "")]));
    };

    const validateField = (name: FieldName) => {
        if (!formRef.current) return;
        const result = validateContact(readValues(formRef.current));
        const message = result.success ? undefined : result.errors[name];
        setErrors((prev) => {
            if (prev[name] === message) return prev;
            const next = { ...prev };
            if (message) next[name] = message;
            else delete next[name];
            return next;
        });
    };

    const focusFirstError = (form: HTMLFormElement, current: FieldErrors) => {
        const first = FIELD_ORDER.find((name) => current[name]);
        if (!first) return;
        const el = form.querySelector<HTMLElement>(`[name="${first}"]`);
        el?.focus({ preventScroll: true });
        el?.scrollIntoView({ block: "center" }); // centraliza: o header fixo não cobre o campo
    };

    const focusConsent = () => {
        consentRef.current?.focus({ preventScroll: true });
        consentRef.current?.scrollIntoView({ block: "center" });
    };

    /* Primeira interação com o formulário: conta como "começou a preencher" no CRM (uma vez por carregamento). */
    const handleFocus = () => {
        if (startedRef.current) return;
        startedRef.current = true;
        void registrarEvento("formulario_inicio", window.location.pathname);
    };

    /* Valida ao sair do campo. */
    const handleBlur = (e: FocusEvent<HTMLFormElement>) => {
        const name = fieldNameOf(e.target);
        if (!name) return;
        // Se o foco foi para um botão (enviar, selecionar arquivos), não valida agora: a mensagem
        // empurraria o botão entre o mouse-down e o mouse-up e o clique se perderia. O envio valida tudo.
        if (e.relatedTarget instanceof HTMLElement && e.relatedTarget.closest("button")) return;
        validateField(name);
    };

    /* Enquanto há erro, revalida a cada alteração; e limpa o aviso de envio anterior. */
    const handleFormChange = (e: FormEvent<HTMLFormElement>) => {
        if (status === "success" || status === "error") setStatus("idle");
        const name = fieldNameOf(e.target);
        if (name && errors[name]) validateField(name);
    };

    const addFiles = (incoming: FileList | File[]) => {
        const messages = new Set<string>();
        const accepted: File[] = [];
        const known = new Set(files.map(fileKey));
        let totalSize = files.reduce((sum, f) => sum + f.size, 0);

        for (const file of Array.from(incoming)) {
            if (!ACCEPTED_EXTENSIONS.includes(getExtension(file.name))) {
                messages.add(`"${file.name}": tipo de arquivo não aceito.`);
            } else if (file.size === 0) {
                messages.add(`"${file.name}": o arquivo está vazio.`);
            } else if (file.size > MAX_FILE_SIZE) {
                messages.add(`"${file.name}": maior que ${MAX_FILE_SIZE_MB} MB.`);
            } else if (known.has(fileKey(file))) {
                messages.add(`"${file.name}": já foi adicionado.`);
            } else if (files.length + accepted.length >= MAX_FILES) {
                messages.add(`Limite de ${MAX_FILES} arquivos por envio.`);
            } else if (totalSize + file.size > MAX_TOTAL_SIZE) {
                messages.add(`O total dos arquivos não pode passar de ${MAX_TOTAL_SIZE_MB} MB.`);
            } else {
                accepted.push(file);
                known.add(fileKey(file));
                totalSize += file.size;
            }
        }

        setFileError(messages.size ? Array.from(messages).join(" ") : null);
        if (accepted.length) setFiles((prev) => [...prev, ...accepted]);
    };

    const handleSelect = (e: ChangeEvent<HTMLInputElement>) => {
        if (e.target.files) addFiles(e.target.files);
        e.target.value = "";
    };

    const handleDrop = (e: DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        setDragging(false);
        addFiles(e.dataTransfer.files);
    };

    const removeFile = (index: number) => {
        setFiles((prev) => prev.filter((_, i) => i !== index));
        setFileError(null);
    };

    const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (status === "sending") return;

        const form = e.currentTarget;
        const result = validateContact(readValues(form));
        const missingConsent = !consent;
        const captchaAtivo = CAPTCHA_PROVIDER !== "none";
        const captchaConfiguracaoInvalida = captchaAtivo && (CAPTCHA_PROVIDER !== "turnstile" || !TURNSTILE_SITE_KEY);
        if (opcoesCarregando || opcoesErro || !motivos.length || !origens.length) {
            setStatus("error");
            setErrorMessage(opcoesErro ?? "As opções do formulário ainda não estão disponíveis. Atualize a página e tente novamente.");
            return;
        }
        if (captchaConfiguracaoInvalida) {
            setStatus("error");
            setErrorMessage("A verificação de segurança do formulário não está configurada corretamente. Entre em contato pelo WhatsApp.");
            return;
        }
        if (CAPTCHA_PROVIDER === "turnstile" && !captchaToken) {
            setCaptchaErro("Conclua a verificação de segurança antes de enviar.");
            setStatus("idle");
            return;
        }
        if (!result.success || missingConsent) {
            setErrors(result.success ? {} : result.errors);
            setConsentError(missingConsent ? CONSENT_ERROR : null);
            setStatus("idle");
            void registrarEvento("formulario_erro", window.location.pathname);
            if (!result.success) focusFirstError(form, result.errors);
            else focusConsent();
            return;
        }

        // Valores já normalizados (sem espaços nas pontas, e-mail em minúsculas, telefone só com dígitos)
        const { data: values } = result;
        const phoneDigits = normalizePhoneDigits(values.telefone);

        setErrors({});
        setConsentError(null);
        setErrorMessage(null);
        setStatus("sending");
        try {
            if (onSubmit) {
                const body = new FormData();
                body.set("nome", values.nome);
                body.set("email", values.email);
                body.set("telefone", phoneDigits);
                body.set("mensagem", values.mensagem);
                if (values.motivo) body.set("motivo", values.motivo);
                if (values.origem) body.set("origem", values.origem);
                files.forEach((file) => body.append("arquivos", file));
                if (captchaToken) body.set("cf-turnstile-response", captchaToken);
                await onSubmit(body);
            } else {
                await enviarLead({
                    nome: values.nome,
                    email: values.email,
                    telefone: phoneDigits,
                    mensagem: values.mensagem,
                    motivo: values.motivo ?? "",
                    origem: values.origem ?? "",
                    consentimento: true,
                    // Campo isca: gente deixa vazio. No HTML ele se chama "cf_isca" (o nome "website" é preenchido
                    // pelo autofill do navegador); a crm-api.ts o envia para a API como "website".
                    website: String(new FormData(form).get("cf_isca") ?? ""),
                    arquivos: files,
                }, captchaToken || undefined);
            }
            setStatus("success");
            form.reset();
            setFiles([]);
            setPhone("");
            setMotivo("");
            setOrigem("");
            setConsent(false);
            setFileError(null);
            resetCaptcha();
        } catch (err) {
            // Tokens Turnstile são de uso único; gere outro após qualquer tentativa de envio.
            resetCaptcha();
            if (err instanceof ApiError) {
                const hasFieldErrors = Object.keys(err.campos).length > 0;
                if (hasFieldErrors || err.consentimento) {
                    // a API rejeitou algum campo: mostra a mensagem no campo certo
                    setErrors(err.campos);
                    setConsentError(err.consentimento ?? null);
                    setStatus("idle");
                    if (hasFieldErrors) focusFirstError(form, err.campos);
                    else focusConsent();
                    return;
                }
                // 429 (muitos envios), 413 (arquivo grande), 415 (tipo) etc.: a mensagem da API já é para a pessoa ler
                setErrorMessage(err.mostravel ? err.message : null);
            } else {
                setErrorMessage(null);
            }
            setStatus("error");
        }
    };

    return (
        <form
            ref={formRef}
            noValidate
            onSubmit={handleSubmit}
            onBlur={handleBlur}
            onFocus={handleFocus}
            onChange={handleFormChange}
            className={`grid w-full gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.38fr)] lg:gap-x-7 lg:gap-y-5 ${className ?? ""}`}
            aria-label="Formulário de contato"
        >
            {/* Campo isca (honeypot): fora da tela e fora da navegação. Robôs preenchem, pessoas não. */}
            <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
                <label>
                    Não preencha este campo
                    <input
                        type="text"
                        name="cf_isca"
                        tabIndex={-1}
                        autoComplete="off"
                        data-1p-ignore
                        data-lpignore="true"
                        defaultValue=""
                    />
                </label>
            </div>

            {/* Coluna esquerda: campos */}
            <div className="flex flex-col gap-4">
                <Field>
                    <FieldLabel htmlFor="cf-nome">Nome completo</FieldLabel>
                    <input
                        id="cf-nome"
                        name="nome"
                        type="text"
                        required
                        autoComplete="name"
                        placeholder="Nome completo*"
                        className={fieldBase}
                        {...a11y("nome")}
                    />
                    <FieldError id="cf-nome-erro" message={errors.nome} />
                </Field>

                <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(10.5rem,0.6fr)]">
                    <Field>
                        <FieldLabel htmlFor="cf-email">E-mail</FieldLabel>
                        <input
                            id="cf-email"
                            name="email"
                            type="email"
                            required
                            inputMode="email"
                            autoComplete="email"
                            autoCapitalize="none"
                            spellCheck={false}
                            placeholder="E-mail*"
                            className={fieldBase}
                            {...a11y("email")}
                        />
                        <FieldError id="cf-email-erro" message={errors.email} />
                    </Field>
                    <Field>
                        <FieldLabel htmlFor="cf-telefone">Telefone</FieldLabel>
                        <input
                            id="cf-telefone"
                            name="telefone"
                            type="tel"
                            required
                            inputMode="tel"
                            autoComplete="tel"
                            placeholder="Telefone*"
                            value={phone}
                            onChange={(e) => setPhone(formatPhone(e.target.value))}
                            className={fieldBase}
                            {...a11y("telefone")}
                        />
                        <FieldError id="cf-telefone-erro" message={errors.telefone} />
                    </Field>
                </div>

                <Field>
                    <FieldLabel htmlFor="cf-motivo">Motivo do contato</FieldLabel>
                    <div className="relative">
                        <select
                            id="cf-motivo"
                            name="motivo"
                            required
                            disabled={opcoesCarregando || motivos.length === 0}
                            value={motivo}
                            onChange={(e) => setMotivo(e.target.value)}
                            data-empty={motivo === ""}
                            className={`${fieldBase} appearance-none pr-10 data-[empty=true]:text-[#5a7a8a]`}
                            {...a11y("motivo")}
                        >
                            <option value="" className="text-[#5a7a8a]">{opcoesCarregando ? "Carregando motivos…" : "Motivo do contato*"}</option>
                            {motivos.map((item) => (
                                <option key={item.id} value={item.nome} className="text-black">{item.nome}</option>
                            ))}
                        </select>
                        <SelectArrow />
                    </div>
                    <FieldError id="cf-motivo-erro" message={errors.motivo} />
                </Field>

                <Field>
                    <FieldLabel htmlFor="cf-origem">Como nos conheceu</FieldLabel>
                    <div className="relative">
                        <select
                            id="cf-origem"
                            name="origem"
                            required
                            disabled={opcoesCarregando || origens.length === 0}
                            value={origem}
                            onChange={(e) => setOrigem(e.target.value)}
                            data-empty={origem === ""}
                            className={`${fieldBase} appearance-none pr-10 data-[empty=true]:text-[#5a7a8a]`}
                            {...a11y("origem")}
                        >
                            <option value="" className="text-[#5a7a8a]">{opcoesCarregando ? "Carregando origens…" : "Como nos conheceu*"}</option>
                            {origens.map((item) => (
                                <option key={item.id} value={item.nome} className="text-black">{item.nome}</option>
                            ))}
                        </select>
                        <SelectArrow />
                    </div>
                    <FieldError id="cf-origem-erro" message={errors.origem} />
                </Field>
            </div>

            {/* Coluna direita: descrição */}
            <Field className="flex flex-col">
                <FieldLabel htmlFor="cf-mensagem">Descreva aqui sua necessidade</FieldLabel>
                <textarea
                    id="cf-mensagem"
                    name="mensagem"
                    required
                    placeholder="Descreva aqui sua necessidade*"
                    className={`${fieldBase} block min-h-[180px] flex-auto resize-y`}
                    {...a11y("mensagem")}
                />
                <FieldError id="cf-mensagem-erro" message={errors.mensagem} />
            </Field>

            {/* Upload ocupa as duas colunas */}
            <div className="flex flex-col gap-2 lg:col-span-2">
                <Text as="span" className="text-[15px] leading-snug font-bold text-[#5a7a8a]">
                    Deseja nos enviar algum arquivo?
                </Text>

                <div
                    onDragOver={(e) => {
                        e.preventDefault();
                        setDragging(true);
                    }}
                    onDragLeave={(e) => {
                        // ignora o "leave" disparado ao passar por cima dos filhos (evita piscar)
                        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
                    }}
                    onDrop={handleDrop}
                    className={`flex min-h-[180px] flex-col items-center justify-center gap-3 border border-[#5a7a8a] px-4 py-5 text-center transition-colors ${dragging ? "bg-[#c4c9cc]" : "bg-[#D9D9D9]"
                        }`}
                >
                    <Text className="text-[15px] leading-snug text-[#5a7a8a]">
                        Solte os arquivos aqui ou
                    </Text>

                    <input
                        ref={inputRef}
                        id="cf-arquivos"
                        name="arquivos"
                        type="file"
                        multiple
                        accept={ACCEPTED_EXTENSIONS.map((ext) => `.${ext}`).join(",")}
                        onChange={handleSelect}
                        className="sr-only"
                        tabIndex={-1}
                    />
                    <button
                        type="button"
                        onClick={() => inputRef.current?.click()}
                        className={buttonBase}
                    >
                        Selecione os arquivos
                    </button>

                    <Text className="text-[10px] leading-relaxed font-medium text-[#5a7a8a]">
                        Tipos de arquivo aceitos: {ACCEPTED_EXTENSIONS.join(", ")}. Tamanho do arquivo máximo: {MAX_FILE_SIZE_MB} MB.
                        <br />
                        Para outros formatos ou arquivos mais pesados, envie por email.
                    </Text>

                    {files.length > 0 && (
                        <ul
                            aria-label="Arquivos selecionados"
                            className="flex max-h-[84px] w-full flex-wrap justify-center gap-x-1 overflow-y-auto"
                        >
                            {files.map((file, i) => (
                                <li key={fileKey(file)} className="flex min-w-0 max-w-full items-center">
                                    <button
                                        type="button"
                                        onClick={() => removeFile(i)}
                                        aria-label={`Remover ${file.name}`}
                                        title="Clique para remover"
                                        className="group min-w-0 max-w-full cursor-pointer truncate py-0.5 font-sans text-sm font-medium text-[#5a7a8a] transition-colors hover:text-[#8b0000] focus-visible:text-[#8b0000] focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#8b0000]"
                                    >
                                        {file.name}
                                        <span
                                            aria-hidden="true"
                                            className="ml-1 font-semibold opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 [@media(pointer:coarse)]:opacity-100"
                                        >
                                            ×
                                        </span>
                                    </button>
                                    {i < files.length - 1 && (
                                        <span aria-hidden="true" className="shrink-0 text-sm text-[#5a7a8a]">,</span>
                                    )}
                                </li>
                            ))}
                        </ul>
                    )}

                    {fileError && (
                        <Text role="alert" className="text-sm leading-snug font-medium" style={{ color: RED }}>
                            {fileError}
                        </Text>
                    )}
                </div>
            </div>

            {opcoesErro && (
                <div className="lg:col-span-2 border border-[#8b0000] p-3 text-sm text-[#8b0000]" role="alert">
                    Não foi possível carregar os motivos e origens do CRM. {opcoesErro}
                    <button type="button" className="ml-2 underline" onClick={() => {
                        setOpcoesCarregando(true); setOpcoesErro(null);
                        void recarregarOpcoes().then((dados) => {
                            const listaMotivos = dados.motivos.filter((item) => item.nome?.trim());
                            const listaOrigens = dados.origens.filter((item) => item.nome?.trim());
                            setMotivos(listaMotivos);
                            setOrigens(listaOrigens);
                            setOpcoesErro(listaMotivos.length && listaOrigens.length ? null : "O formulário ainda não possui motivos ou origens ativos.");
                        }).catch((erro: unknown) => setOpcoesErro(erro instanceof Error ? erro.message : "Falha ao carregar opções."))
                          .finally(() => setOpcoesCarregando(false));
                    }}>Tentar novamente</button>
                </div>
            )}

            {CAPTCHA_PROVIDER === "turnstile" && (
                <div className="lg:col-span-2 flex flex-col gap-2">
                    <Text as="span" className="text-[13px] font-semibold text-[#5a7a8a]">Verificação de segurança</Text>
                    {TURNSTILE_SITE_KEY ? (
                        <>
                            <Script
                                id="cloudflare-turnstile"
                                src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
                                strategy="afterInteractive"
                                onLoad={() => setCaptchaCarregado(true)}
                                onError={() => setCaptchaErroScript(true)}
                            />
                            <div ref={captchaContainerRef} className="min-h-[65px]" />
                            {captchaErroScript && <p className="text-sm text-[#8b0000]" role="alert">Não foi possível carregar a verificação. Desative bloqueadores para este site ou tente novamente.</p>}
                        </>
                    ) : (
                        <p className="text-sm text-[#8b0000]" role="alert">O CAPTCHA está habilitado no site, mas falta configurar NEXT_PUBLIC_TURNSTILE_SITE_KEY.</p>
                    )}
                    {captchaErro && <p className="text-sm text-[#8b0000]" role="alert">{captchaErro}</p>}
                </div>
            )}
            {CAPTCHA_PROVIDER !== "none" && CAPTCHA_PROVIDER !== "turnstile" && (
                <p className="lg:col-span-2 text-sm text-[#8b0000]" role="alert">O provedor CAPTCHA configurado ({CAPTCHA_PROVIDER}) ainda não está integrado neste formulário. Configure Turnstile ou deixe desativado durante a homologação.</p>
            )}

            {/* Aceite LGPD: a API recusa o envio sem ele (EXIGIR_CONSENTIMENTO=true) */}
            <div className="lg:col-span-2">
                <label className="flex cursor-pointer items-start gap-3 font-sans text-[13px] leading-snug font-medium text-[#5a7a8a]">
                    <input
                        ref={consentRef}
                        type="checkbox"
                        name="consentimento"
                        checked={consent}
                        onChange={(e) => {
                            setConsent(e.target.checked);
                            if (e.target.checked) setConsentError(null);
                        }}
                        aria-invalid={consentError ? true : undefined}
                        aria-describedby={consentError ? "cf-consentimento-erro" : undefined}
                        className="mt-[2px] h-4 w-4 shrink-0 cursor-pointer accent-[#5a7a8a]"
                    />
                    <span>
                        Concordo que o Guará Estúdio use meus dados (nome, e-mail, telefone e arquivos enviados) para
                        responder a este contato, conforme a LGPD.*
                    </span>
                </label>
                <FieldError id="cf-consentimento-erro" message={consentError ?? undefined} />
            </div>

            <div className="flex flex-wrap items-center gap-4 lg:col-span-2 lg:-mt-1">
                <button type="submit" disabled={status === "sending" || opcoesCarregando || !!opcoesErro || !motivos.length || !origens.length} className={buttonBase}>
                    {status === "sending" ? "Enviando..." : "Enviar formulário"}
                </button>

                <Text
                    role="status"
                    aria-live="polite"
                    className="text-sm leading-snug font-medium"
                    style={{ color: status === "error" ? RED : BLUE }}
                >
                    {status === "success" && "Mensagem enviada! Em breve entraremos em contato. :)"}
                    {status === "error" && (errorMessage ?? GENERIC_ERROR)}
                </Text>
            </div>
        </form>
    );
}