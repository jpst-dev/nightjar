// All user-facing strings (pt-BR). No i18n framework in v1.
export const copy = {
  appName: "Pátio",
  connection: {
    unreachable:
      "Não foi possível falar com o servidor. Confira se o Tailscale está ligado e conectado.",
  },
  update: {
    appOutdated: "Este app precisa ser atualizado para falar com o servidor.",
    serverOutdated: "O servidor está desatualizado para este app.",
  },
  login: {
    title: "Entrar",
    tabLogin: "Entrar",
    tabRegister: "Criar conta",
    server: "Endereço do servidor",
    serverPlaceholder: "meu-pc.tailnet.ts.net",
    username: "Usuário",
    password: "Senha",
    invite: "Código de convite",
    firstAccount: "Criar a primeira conta (admin)",
    submitLogin: "Entrar",
    submitRegister: "Criar conta",
    working: "Aguarde...",
    missingFields: "Preencha usuário e senha.",
    invalidServer: "Endereço do servidor inválido. Use https:// ou o nome do servidor.",
  },
  main: {
    loggedAs: (name: string) => `Conectado como ${name}`,
    logout: "Sair",
    status: {
      connecting: "Conectando ao servidor...",
      online: "Conectado",
      offline: "Sem conexão com o servidor. Tentando de novo...",
    },
  },
  errors: {
    unauthorized: "Sua sessão terminou. Entre de novo.",
    byCode: {
      invalid_credentials: "Usuário ou senha incorretos.",
      account_disabled: "Conta desativada. Fale com quem administra o servidor.",
      rate_limited: "Muitas tentativas. Espere alguns minutos e tente de novo.",
      username_taken: "Esse nome de usuário já existe.",
      invalid_username:
        "Nome de usuário inválido: use de 3 a 32 caracteres, só letras sem acento, números, ponto, hífen ou sublinhado.",
      reserved_username: "Esse nome de usuário é reservado.",
      invalid_password: "A senha precisa ter de 8 a 128 caracteres.",
      invite_required: "Precisa de um código de convite.",
      invite_invalid: "Convite inválido, usado ou vencido.",
      cannot_disable_admin: "Admins não podem ser desativados.",
      invalid_name: "Nome de canal inválido.",
    } as Readonly<Record<string, string>>,
    unknown: (code: string) => `Algo deu errado (código: ${code}).`,
  },
} as const;
