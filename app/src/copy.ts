// All user-facing strings (pt-BR). No i18n framework in v1.
export const copy = {
  appName: "Nightjar",
  connection: {
    unreachable:
      "Não foi possível falar com o servidor. Confira se o Tailscale está ligado e conectado.",
  },
  update: {
    appOutdated: "Este app precisa ser atualizado para falar com o servidor.",
    serverOutdated: "O servidor está desatualizado para este app.",
    retry: "Tentar de novo",
    logout: "Sair",
    checking: "Procurando atualização…",
    updating: (v: string) => `Atualizando para a versão ${v}…`,
    ready: (v: string) => `O Nightjar ${v} está pronto.`,
    restart: "Reiniciar e atualizar",
    later: "Depois",
    leaveCall: "Você vai sair da chamada para atualizar.",
    now: "Atualizar agora",
    download: "Baixar o instalador",
    none: "Ainda não há uma versão nova publicada. Fale com quem cuida do servidor.",
    version: (v: string) => `Versão ${v}`,
    checkNow: "Procurar atualização",
    searching: "Procurando…",
    latest: "Você já está na versão mais nova.",
    failed: "Não foi possível procurar atualização.",
  },
  login: {
    title: "Entrar",
    tagline: "Voz e tela para o seu grupo.",
    tabLogin: "Entrar",
    tabRegister: "Criar conta",
    server: "Endereço do servidor",
    serverShort: "Servidor",
    changeServer: "Trocar",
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
    usernameHint: "3 a 32 caracteres: letras sem acento, números, ponto, hífen ou sublinhado.",
    usernameBadChars: "Sem acento, espaço ou outro símbolo: só letras sem acento, números, ponto, hífen ou sublinhado.",
    usernameBadLength: "Precisa ter de 3 a 32 caracteres: letras sem acento, números, ponto, hífen ou sublinhado.",
    passwordWithRule: "Senha (pelo menos 8 caracteres)",
    repeatPassword: "Repita a senha",
    passwordMismatch: "As senhas não são iguais.",
    repeatMissing: "Repita a senha.",
    invitePlaceholder: "Está na mensagem do convite",
    haveInvite: "Recebeu um convite?",
    haveInviteAction: "Criar conta",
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
  window: {
    group: "Janela",
    minimize: "Minimizar",
    maximize: "Maximizar",
    restore: "Restaurar",
    close: "Fechar",
    testBuild: (commit: string) => `TESTE · ${commit}`,
  },
  shell: {
    // Blocked-mic notice and "Voz e áudio" (plan mic-settings-link; provisional)
    openMicSettings: "Abrir configurações do Windows",
    // Call row under the channel list (plan call-row; provisional)
    callRow: {
      label: "Chamada",
      connected: "Conectado",
      connecting: "Entrando...",
      reconnecting: "Reconectando...",
      serverConnecting: "Conectando...",
      offline: "Sem conexão",
      backToCall: "Voltar para a chamada",
    },
    voiceChannels: "Canais de voz",
    textChannels: "Canais de texto", // provisional
    channels: "Canais", // provisional
    unread: "mensagens não lidas", // provisional
    // Row menu and the muted mark (plan 4d; provisional)
    mute: {
      mute: "Silenciar",
      unmute: "Reativar",
      options: (name: string) => `Opções de ${name}`,
      muted: "silenciado",
    },
    admin: "Administração",
    settings: "Configurações",
    inChannel: (name: string) => `Em ${name}`,
    outOfCall: "Fora de chamada",
    muteMic: "Silenciar microfone",
    unmuteMic: "Ligar microfone",
    // Listen-only: the mic button's title / accessible name (audit N7)
    noMic: "Sem microfone. Clique para tentar de novo.",
    deafen: "Desligar áudio",
    undeafen: "Ligar áudio",
    sharing: "compartilhando tela",
    micOff: "microfone desligado",
    audioOff: "áudio desligado",
    micAndAudioOff: "microfone e áudio desligados",
    you: "você",
    speaking: "falando",
    inVoice: "na chamada",
    join: (name: string) => `Entrar em ${name}`,
  },
  home: {
    nobody: "Ninguém em chamada agora",
    noRooms: "Nenhuma sala ainda",
    createRoom: "Criar sala",
    askAdmin: "Peça a quem administra o servidor para criar uma sala.",
    join: "Entrar",
    empty: "ninguém",
    // No connection for more than a moment (audit D2; provisional)
    away: {
      title: "Sem conexão agora",
      hint: "Confira se o Tailscale está ligado e conectado. O Nightjar volta sozinho quando o servidor responder.",
      lastList: "Na última conexão:",
    },
    // One-time nudge after the first login on this PC (audit N9; provisional)
    micNudge: {
      text: "Antes da primeira chamada, teste seu microfone: grave 5 segundos e ouça como os outros vão te ouvir.",
      open: "Abrir Voz e áudio",
      dismiss: "Agora não",
    },
  },
  stage: {
    call: {
      connecting: "Entrando na chamada...",
      reconnecting: "Reconectando à chamada...",
    },
    meta: {
      inCall: (n: number) => `${n} na chamada`,
      liveShares: (n: number) => (n === 1 ? "1 tela ao vivo" : `${n} telas ao vivo`),
    },
    dock: {
      mic: "Microfone",
      noMic: "Sem microfone",
      pttHint: (key: string) => `Aperte ${key} para falar`,
      audio: "Áudio",
      leave: "Sair",
      leaveLabel: "Sair da chamada",
      share: "Compartilhar",
      sharing: "Compartilhando",
      waitingServer: "Aguardando o servidor",
      swapShare: "Trocar o que compartilho",
      stopShare: "Parar de compartilhar",
      viewers: (names: string) => `Assistindo: ${names}`,
    },
    joinFailed: "Não foi possível entrar na chamada. Tente de novo.",
    muteFailed: "Não foi possível mudar o microfone. Tente de novo.",
    muteFailedDeafen: "Não deu para silenciar o microfone, então o áudio também voltou.",
    drop: {
      "server-restart": "A chamada caiu porque o servidor reiniciou. Entre de novo no canal.",
      "channel-deleted": "A chamada terminou porque o canal foi apagado.",
      "reconnect-failed": "A chamada caiu e não foi possível reconectar. Entre de novo no canal.",
      removed: "Você foi removido da chamada.",
      elsewhere: "A chamada caiu porque sua conta entrou de outro lugar.",
    },
    // Going back to the room after a drop (audit D4; provisional, orquestrador)
    rejoin: {
      back: {
        "server-restart": (room: string) => `O servidor reiniciou. Voltando para ${room}...`,
        "reconnect-failed": (room: string) => `A chamada caiu. Voltando para ${room}...`,
      },
      theRoom: "a sala",
      cancel: "Cancelar",
      gaveUp: {
        "server-restart":
          "A chamada caiu porque o servidor reiniciou, e não deu para voltar em 2 minutos. Entre de novo no canal.",
        "reconnect-failed": "A chamada caiu e não deu para voltar em 2 minutos. Entre de novo no canal.",
      },
    },
    // Joined without a working mic (audit N7; provisional, orquestrador)
    listenOnly: {
      missing: "Você entrou só para ouvir: nenhum microfone encontrado. Conecte um e clique no microfone.",
      blocked:
        "Você entrou só para ouvir: o acesso ao microfone está bloqueado. Libere em Configurações do Windows › Privacidade e segurança › Microfone. Depois clique no microfone.",
      failed: "Você entrou só para ouvir: não foi possível ligar o microfone. Clique no microfone para tentar de novo.",
      lost: "O microfone parou de funcionar. Você continua na chamada só para ouvir; clique no microfone para tentar de novo.",
      back: "Microfone conectado. Os outros já podem ouvir você.",
      backMuted: "Microfone conectado. Você continua silenciado.",
      // A click retry that failed with the cause already shown: the banner changes, so it is seen and announced.
      still: {
        missing: "Ainda sem microfone: nenhum microfone encontrado. Conecte um e clique no microfone.",
        blocked:
          "Ainda sem microfone: o acesso ao microfone está bloqueado. Libere em Configurações do Windows › Privacidade e segurança › Microfone. Depois clique no microfone.",
        failed: "Ainda sem microfone: não foi possível ligar o microfone. Clique no microfone para tentar de novo.",
      },
      // Server-muted (every mic control locked): the same causes without the click instruction.
      locked: {
        missing: "Você entrou só para ouvir: nenhum microfone encontrado.",
        blocked:
          "Você entrou só para ouvir: o acesso ao microfone está bloqueado. Libere em Configurações do Windows › Privacidade e segurança › Microfone.",
        failed: "Você entrou só para ouvir: não foi possível ligar o microfone.",
        lost: "O microfone parou de funcionar. Você continua na chamada só para ouvir.",
      },
    },
  },
  volume: {
    scale: ["0", "100 %", "200 %"],
    pct: (n: number) => `${n} %`,
    hint: "Só muda o que você ouve. Os outros não são afetados.",
  },
  share: {
    fpsCeiling: (max: number) => `o servidor permite até ${max} fps`,
    codecAv1: "AV1",
    watch: "Assistir",
    unwatch: "Parar de assistir",
    live: "ao vivo",
    yourScreen: "Sua tela",
    stopped: (name: string) => `${name} parou de compartilhar`,
    sound: "Som da tela",
    detach: "Destacar",
    detached: "Destacado",
    bringBack: "Trazer de volta",
    fullscreen: "Tela cheia",
    exitFullscreen: "Sair da tela cheia",
    focusOf: (name: string) => `Ver a tela de ${name} em destaque`,
    playerOf: (name: string) => `Tela de ${name}`,
    codecH264: "H.264",
    defaultSuffix: " (padrão)",
    dialogTitle: "Compartilhar tela",
    fps: "Fluidez",
    fpsValue: (n: number) => `${n} fps`,
    content: "Conteúdo",
    contentDetail: "Texto e detalhes",
    contentMotion: "Movimento",
    contentAv1: "Com AV1 o conteúdo é sempre Movimento. Para Texto e detalhes, use H.264.",
    codec: "Codec",
    includeAudio: "Incluir áudio",
    audioHint: "No seletor do Windows que vai abrir, ligue também a opção de áudio. Ela vem desligada.",
    // Provisional wording (final review, 2026-11-14).
    audioServerMuted: "Silenciado no servidor: a transmissão vai sem som.",
    fullScreenWarning: "Tela inteira manda todo o som do PC. Para mandar só o som do jogo, compartilhe a janela dele.",
    choose: "Escolher o que compartilhar",
    cancel: "Cancelar",
    codecExplain: "AV1 tem imagem melhor com menos banda. Use H.264 se o compartilhamento travar ou pesar no seu PC.",
    waitingServer: "Aguardando o servidor para carregar as opções de compartilhamento...",
    audioMissing:
      "O compartilhamento está sem som: a opção de áudio do seletor do Windows ficou desligada. Reinicie e ligue essa opção.",
    restart: "Reiniciar compartilhamento",
    startFailed: "Não foi possível começar o compartilhamento. Tente de novo.",
    stallSwitched: (oldName: string, newName: string) =>
      `O codificador ${oldName} travou. O compartilhamento continuou com ${newName}.`,
    stats: "Estatísticas",
    stallStopped:
      "O compartilhamento parou porque o vídeo travou duas vezes. Tente de novo ou troque o codec em Configurações → Compartilhamento.",
    switchFailed: "O compartilhamento parou: não deu para trocar de codec. Tente compartilhar de novo.",
  },
  diagnostics: {
    title: "Estatísticas do compartilhamento",
    copy: "Copiar estatísticas",
    copied: "Copiado",
    copyFailed: "Não foi possível copiar. Selecione o texto e use Ctrl+C.",
  },
  settings: {
    title: "Configurações",
    voice: "Voz e áudio",
    sharing: "Compartilhamento",
    account: "Conta",
    close: "Fechar",
  },
  voiceSettings: {
    groups: {
      devices: "Dispositivos",
      ptt: "Apertar para falar",
      // Mute and deafen hotkeys (audit D3; provisional, orquestrador)
      hotkeys: "Atalhos",
      sensitivity: "Sensibilidade do microfone",
      processing: "Tratamento do som",
      sounds: "Sons da chamada",
      window: "Janela",
    },
    mic: "Microfone",
    output: "Saída",
    systemDefault: "Padrão do sistema",
    unnamedInput: (n: number) => `Microfone ${n}`,
    unnamedOutput: (n: number) => `Saída ${n}`,
    disconnected: "Dispositivo desconectado",
    deviceGone: "O microfone escolhido não está conectado. Usando o microfone padrão do sistema até ele voltar.",
    deviceBack: "O microfone escolhido foi reconectado e voltou a ser usado.",
    inputFailed: "Não foi possível trocar o microfone. Tente de novo.",
    outputFailed: "Não foi possível trocar a saída de áudio.",
    sensitivityHint: "Corta teclado, ventoinha e barulho de fundo quando você não está falando.",
    auto: "Automático",
    manual: "Manual",
    meter: "Nível do microfone",
    threshold: "limite",
    meterScale: ["silêncio", "ruído de fundo medido", "voz alta"],
    meterHint:
      "Fale normalmente: a barra fica verde quando sua voz passa do limite. No automático, o limite acompanha o ruído de fundo.",
    meterStarting: "Ligando o microfone para medir o nível...",
    meterWaiting: "O nível aparece quando a chamada terminar de conectar.",
    meterUnavailable: "Não foi possível ligar o microfone para medir o nível.",
    meterMissing: "Nenhum microfone encontrado. Conecte um para medir o nível.",
    meterBlocked:
      "O acesso ao microfone está bloqueado. Libere em Configurações do Windows › Privacidade e segurança › Microfone.",
    manualThreshold: "Limite manual (vale no modo Manual)",
    micVolume: "Volume do microfone",
    agc: "Ajuste automático de volume",
    agcOffReason: "Desligado porque você mudou o volume à mão. Os dois juntos brigam entre si.",
    echo: "Cancelamento de eco",
    echoHint: "Deixe ligado se usa caixa de som.",
    noise: "Supressão de ruído",
    noiseOff: "Desligada",
    noiseStandard: "Padrão",
    noiseStrong: "Forte",
    noiseOffHint: "Sem supressão. Use só com um microfone bom num lugar silencioso.",
    noiseStandardHint: "Supressão do navegador. Leve.",
    noiseStrongHint: "RNNoise: tira teclado e ruído de fundo com mais força. Usa um pouco mais de CPU.",
    noiseFallback: "Não foi possível ligar a supressão forte. Usando a padrão.",
    pttHint: "Segure uma tecla ou botão do mouse para falar. Funciona com o Nightjar em segundo plano.",
    pttKey: "Tecla ou botão",
    pttNoKey: "Nenhuma tecla definida",
    pttSetKey: "Definir tecla",
    pttWaiting: "Aperte a tecla ou botão…",
    pttEscCancels: "Esc cancela",
    pttRelease: "Soltar depois de",
    pttReleaseMs: (ms: number) => `${ms} ms`,
    pttCaptureFailed: "Não foi possível ler a tecla. Tente de novo.",
    pttFailed: "O apertar para falar parou de funcionar e o microfone está fechado. Tente de novo.",
    pttRetry: "Tentar de novo",
    // Mute and deafen hotkeys (audit D3; provisional, orquestrador)
    hotkeysHint:
      "Funcionam durante uma chamada, mesmo com um jogo ou outro programa na frente. A tecla também chega a esse programa: escolha uma que ele não use, como F13 a F24, o teclado numérico ou um botão lateral do mouse. Não dá para combinar com Ctrl, Alt ou Shift: vale uma tecla só.",
    hotkeyMute: "Silenciar ou ligar o microfone",
    hotkeyDeafen: "Desligar ou ligar o áudio",
    hotkeyNoKey: "Nenhuma tecla",
    hotkeyRemove: "Remover",
    hotkeysFailed: "Os atalhos pararam de funcionar. Tente de novo.",
    keyInUse: (owner: "ptt" | "mute" | "deafen") =>
      `Essa tecla já é usada ${{ ptt: "pelo apertar para falar", mute: "pelo atalho do microfone", deafen: "pelo atalho do áudio" }[owner]}. Escolha outra.`,
    closeToTray: "Fechar a janela deixa o Nightjar na bandeja",
    autostart: "Iniciar com o Windows",
    autostartHint: "Abre escondido na bandeja quando você entra no Windows.",
    autostartUnavailable: "Só no Nightjar instalado.",
    autostartFailed: "Não foi possível mudar. Tente de novo.",
    autostartReadFailed: "Não foi possível saber se o Nightjar inicia com o Windows.",
    callSounds: "Tocar sons da chamada",
    callSoundsHint:
      "Avisa quando alguém entra ou sai da sua sala, quando você muta ou ensurdece e quando alguém compartilha a tela. Toca também com o Nightjar minimizado.",
    callSoundsKind: "Tipo de som",
    callSoundsMadeira: "Madeira",
    callSoundsMadeiraHint: "Marimba de madeira.",
    callSoundsPoleiro: "Poleiro",
    callSoundsPoleiroHint: "Marimba de madeira com um pio curto no fim.",
    callSoundsVolume: "Volume dos sons",
    callSoundsVolumeValue: (n: number) => `${n} %`,
    callSoundsPreview: "Ouvir exemplo",
    micTest: {
      title: "Testar microfone",
      hint: "Grava 5 segundos do seu microfone, com os ajustes desta tela, e toca de volta.",
      start: "Testar microfone",
      recording: "Gravando…",
      playing: "Reproduzindo…",
      held: "Os outros não ouvem você enquanto a gravação toca.",
      failed: "Não foi possível gravar o teste. Tente de novo.",
      playFailed: "Não foi possível tocar a gravação. Tente de novo.",
    },
  },
  status: {
    online: "Disponível",
    away: "Ausente",
    dnd: "Não perturbe",
    invisible: "Invisível",
    offline: "Offline",
  },
  statusMenu: {
    label: "Mudar status",
    awayHint: "entra sozinho após 10 min parado",
    dndHint: "sem avisos do Windows",
    invisibleHint: "aparece offline para os outros",
  },
  moderation: {
    serverMuted: "Silenciado no servidor",
    serverDeafened: "Áudio desativado no servidor",
  },
  personMenu: {
    profile: "Perfil",
    mention: "Mencionar",
    voiceVolume: "Volume da voz",
    shareVolume: "Volume da transmissão",
    localMute: "Silenciar para mim",
    localMuted: "Silenciado para mim",
    moveTo: "Mover para",
    serverMute: "Silenciar no servidor",
    serverDeafen: "Desativar áudio no servidor",
    disconnect: "Desconectar da chamada",
    closeProfile: "Fechar",
    actionFailed: "Não deu para concluir a ação.",
  },
  profile: {
    edit: "Editar perfil",
    title: "Editar perfil",
    changePhoto: "Trocar foto",
    removePhoto: "Remover",
    nameLabel: "Nome de exibição",
    nameHint: (login: string) => `Login: @${login} · menções usam o login`,
    cancel: "Cancelar",
    save: "Salvar",
    errors: {
      invalidName: "Esse nome tem caracteres que não são aceitos.",
      type: "Use uma imagem PNG, JPEG, WebP ou GIF.",
      size: "A imagem passa de 25 MB.",
      pixels: "A imagem passa de 50 megapixels.",
      decode: "Não foi possível abrir essa imagem.",
      uploadTooLarge: "A imagem passa do limite do servidor (256 KB).", // provisional
    },
  },
  crop: {
    zoom: "Zoom",
    hint: "Arraste para posicionar",
  },
  people: {
    title: "Pessoas",
    online: (n: number) => `Online — ${n}`,
    offline: (n: number) => `Offline — ${n}`,
    inRoom: (name: string) => `na ${name}`,
    show: "Mostrar pessoas",
    hide: "Esconder pessoas",
  },
  account: {
    changePassword: "Alterar senha",
    current: "Senha atual",
    next: "Nova senha",
    confirm: "Repita a nova senha",
    submit: "Alterar senha",
    working: "Aguarde...",
    missingFields: "Preencha a senha atual e a nova senha duas vezes.",
    mismatch: "As duas senhas novas não são iguais.",
    wrongCurrent: "A senha atual está incorreta.",
    changed: "Senha alterada. As outras sessões foram encerradas.",
    logoutTitle: "Sair",
    logoutHint: "Encerra a sessão neste computador.",
  },
  admin: {
    title: "Administração",
    subtitle: "Só você vê esta tela, porque é admin do servidor.",
    close: "Fechar",
    backToCall: "Voltar para a chamada",
    cancel: "Cancelar",
    removePhoto: "Remover foto",
    removeName: "Remover nome",
    server: {
      title: "Servidor",
      nameLabel: "Nome do servidor",
      nameHint: "Aparece no topo da barra lateral. Em branco: Nightjar.",
      changeIcon: "Trocar ícone",
      removeIcon: "Remover",
      save: "Salvar",
      invalidName: "Esse nome tem caracteres que não são aceitos.",
    },
    channels: {
      title: "Canais de voz",
      empty: "Nenhum canal de voz ainda.",
      rename: "Renomear",
      save: "Salvar nome",
      nameOf: (name: string) => `Novo nome para ${name}`,
      delete: "Apagar",
      confirmDelete: (name: string) =>
        `Apagar ${name}? Quem estiver nele sai da chamada. O histórico do chat será apagado junto.`,
      newLabel: "Novo canal de voz",
      placeholder: "Nome do canal",
      create: "Criar canal",
      missingName: "Digite um nome para o canal.",
      tooLong: "O nome do canal pode ter no máximo 40 caracteres.",
    },
    // Text channels (plan 4c); provisional, reviewed by the user at use.
    textChannels: {
      title: "Canais de texto",
      empty: "Nenhum canal de texto ainda.",
      newLabel: "Novo canal de texto",
      confirmDelete: (name: string) => `Apagar #${name}? O histórico do chat será apagado junto.`,
    },
    invites: {
      title: "Convites",
      empty: "Nenhum convite ativo.",
      loading: "Carregando convites...",
      copied: "Copiado",
      copyFailed: "Não foi possível copiar o convite. Mande o código e o endereço do servidor à mão.",
      copyExpired: "Esse convite venceu. Gere um novo.",
      revoke: "Revogar",
      uses: "Usos",
      hours: "Validade (horas)",
      create: "Gerar convite",
      usesText: (uses: number, max: number) => `${uses} de ${max} ${max === 1 ? "uso" : "usos"}`,
      expiresInHours: (h: number) => `vence em ${h} ${h === 1 ? "hora" : "horas"}`,
      expiresInDays: (d: number) => `vence em ${d} dias`,
      expiresInDaysHours: (d: number, h: number) => `vence em ${d} dias e ${h} h`,
      expired: "vencido",
      invalidUses: "Usos: um número inteiro de 1 a 50.",
      invalidHours: "Validade: um número inteiro de 1 a 720 horas.",
      copyInvite: "Copiar convite",
      hint: (address: string) =>
        `"Copiar convite" copia uma mensagem pronta para mandar: endereço do servidor (${address}), código, link para baixar e os passos.`,
      /** The copied invite (spec "N1"): plain text, one step per line, no trailing newline. */
      message: (p: {
        serverName: string | null;
        address: string;
        code: string;
        people: number;
        until: string;
        download: string;
        guide: string;
        tailscale: string;
      }) =>
        [
          p.serverName === null
            ? "Convite para o Nightjar (voz e tela do grupo)."
            : `Convite para o servidor "${p.serverName}" no Nightjar (voz e tela do grupo).`,
          "",
          `1. Instale o Tailscale (${p.tailscale}) e crie uma conta grátis. Depois abra o link de compartilhamento do Tailscale que vou te mandar e aceite.`,
          `2. Baixe o Nightjar: ${p.download}`,
          `Se o Windows avisar que protegeu o computador, clique em "Mais informações" e depois em "Executar assim mesmo".`,
          `3. Abra o Nightjar, clique em "Criar conta" e preencha:`,
          `Endereço do servidor: ${p.address}`,
          `Código de convite: ${p.code}`,
          `4. Em Configurações → Voz e áudio, use "Testar microfone".`,
          "",
          `O convite vale para ${p.people} ${p.people === 1 ? "pessoa" : "pessoas"}, até ${p.until}.`,
          `Passo a passo: ${p.guide}`,
        ].join("\n"),
    },
    users: {
      title: "Usuários",
      activeCount: (n: number) => (n === 1 ? "1 ativo" : `${n} ativos`),
      admin: "admin",
      disable: "Desativar",
      adminCannot: "Admins não podem ser desativados",
      confirmDisable: (name: string) =>
        `Desativar ${name}? A pessoa sai da chamada e não consegue mais entrar.`,
      disabledTitle: "Desativados",
      enable: "Reativar",
      hint: 'Desativar encerra as sessões da pessoa e tira ela da chamada na hora. O nome continua reservado. "Redefinir senha" gera uma senha temporária para a pessoa. Esqueceu a sua senha de admin? Rode',
      resetFlag: "--reset-password",
      hintEnd: "no PC do servidor.",
      // Password reset from the app (audit A1; orquestrador, provisional, 2026-11-14)
      reset: "Redefinir senha",
      confirmReset: (name: string) =>
        `Redefinir a senha de ${name}? A pessoa sai de todas as sessões e só entra de novo com a senha temporária.`,
      resetResult: (name: string) => `Senha temporária de ${name}:`,
      resetOnce: "Ela aparece só agora. Mande para a pessoa; ela troca em Configurações → Conta.",
      resetCopy: "Copiar",
      resetCopied: "Copiado",
      resetCopyFailed: "Não foi possível copiar. Selecione a senha e use Ctrl+C.",
      resetClose: "Fechar",
      resetServerTooOld: "O servidor ainda não tem essa opção. Atualize o servidor.",
      resetAdminCannot: "A senha de um admin não pode ser redefinida por aqui.",
      resetDisabled: "Reative a pessoa antes de redefinir a senha.",
    },
  },
  // Windows notification for a mention (plan 4d; provisional)
  notify: {
    inText: (author: string, channel: string) => `${author} em #${channel}`,
    inRoom: (author: string, room: string) => `${author} em ${room}`,
    image: "Enviou uma imagem",
  },
  // The voice room's chat (plan 4a; the approved sketch chat-mensagens.html). Marked "provisional":
  // not in the sketch, reviewed by the user at M1.
  chat: {
    placeholder: (room: string) => `Mensagem em ${room}`,
    // The `@` list and the mention pill (plan 4d; the list's strings are from the approved sketch)
    mentions: {
      group: "Pessoas",
      inCall: "na chamada",
      everyone: "todos",
      everyoneHint: "avisa o grupo inteiro",
      footer: "↑ ↓ escolhe · Enter ou Tab insere · Esc fecha",
      count: (n: number) => (n === 1 ? "1 menção" : `${n} menções`), // provisional
    },
    newMessages: "Novas mensagens",
    today: "Hoje",
    yesterday: "Ontem",
    /** A day label older than yesterday: `month` is 0–11; `year` only when it is not the current one. */
    date: (day: number, month: number, year?: number) => {
      const months = [
        "janeiro",
        "fevereiro",
        "março",
        "abril",
        "maio",
        "junho",
        "julho",
        "agosto",
        "setembro",
        "outubro",
        "novembro",
        "dezembro",
      ];
      const date = `${day} de ${months[month]}`;
      return year === undefined ? date : `${date} de ${year}`;
    },
    at: (day: string, time: string) => `${day} às ${time}`,
    disabledAccount: "conta desativada",
    edited: "(editado)",
    edit: "Editar",
    delete: "Apagar",
    sending: "enviando…",
    failed: "Não foi enviada",
    retry: "Tentar de novo",
    discard: "Descartar",
    // "Enter salva · Esc cancela": "salva" and "cancela" are the two clickable actions.
    editHint: { saveKey: "Enter", save: "salva", cancelKey: "Esc", cancel: "cancela" },
    confirmDelete: {
      title: "Apagar mensagem?",
      body: "Ela some para todos na sala, e não dá para desfazer.",
      bodyText: "Ela some para todos no canal, e não dá para desfazer.", // provisional
      confirm: "Apagar",
      cancel: "Cancelar",
    },
    textChannel: "canal de texto", // provisional
    roomChat: "Chat da sala",
    joinCall: "Entrar na chamada",
    join: "Entrar",
    leave: "Sair",
    inCall: (n: number) => `${n} na chamada`,
    online: "Conectado",
    empty: "Nenhuma mensagem ainda.", // provisional
    loading: "Carregando mensagens…", // provisional
    loadFailed: "Não deu para carregar as mensagens.", // provisional
    open: (room: string) => `Abrir chat de ${room}`, // provisional
    /** The room chat button's name while it carries my mention count (its aria-label hides the pill's text). */
    openWithMentions: (room: string, n: number) =>
      `Abrir chat de ${room}, ${n === 1 ? "1 menção" : `${n} menções`}`, // provisional
    /** The room chat button's name while it carries the unread dot (its aria-label hides the dot). */
    openWithUnread: (room: string) => `Abrir chat de ${room}, mensagens não lidas`, // provisional
    minimize: "Minimizar chat", // provisional
    close: "Fechar chat", // provisional
    // Images (plan 4b); all provisional, reviewed by the user at use.
    image: {
      add: "Enviar imagem",
      sending: (percent: number) => `Enviando… ${percent} %`,
      cancel: "Cancelar envio",
      alt: (name: string) => `Imagem de ${name}`,
      close: "Fechar imagem",
      escCloses: "Esc fecha",
      unreadable: "Não deu para ler essa imagem.",
      notReady: "Espere o chat carregar para mandar imagens.", // provisional
    },
    // Link previews (plan 4e).
    preview: {
      open: (label: string) => `Abrir ${label} no navegador`, // provisional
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
      invalid_invite_params: "Usos de 1 a 50 e validade de 1 a 720 horas.",
      not_found: "Não encontrado. Talvez já tenha sido apagado.",
      forbidden: "Só quem administra o servidor pode fazer isso.",
      empty_message: "A mensagem está vazia.",
      message_too_long: "A mensagem passa de 4.000 caracteres.",
      invalid_client_id: "Algo deu errado ao enviar.",
      invalid_query: "Algo deu errado ao carregar as mensagens.", // provisional
      unsupported_media_type: "Só dá para mandar imagens PNG, JPEG, GIF ou WebP.", // provisional
      upload_too_large: "A imagem passa de 25 MB.", // provisional
      image_too_large: "Imagem grande demais (máx. 50 megapixels).", // provisional
      invalid_image: "Não deu para anexar a imagem.", // provisional
    } as Readonly<Record<string, string>>,
    unknown: (code: string) => `Algo deu errado (código: ${code}).`,
  },
} as const;
