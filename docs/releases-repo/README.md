<!--
  Draft of the README for the public releases repo jpst-dev/nightjar-releases (design:
  docs/superpowers/specs/2026-11-14-friend-kit-design.md). The user publishes it. It is public: never put an IP, a
  tailnet or machine name, or real names in it. The address and the code always travel in the invite message.
-->

# Nightjar

Nightjar é um app de voz e compartilhamento de tela para Windows, feito para um grupo pequeno de amigos.

Esta página explica como instalar e entrar pela primeira vez.

## O que você recebe de quem te convidou

- Uma **mensagem de convite** com o endereço do servidor e um código de convite. O código tem prazo e vale para um
  número certo de pessoas.
- Um **link de compartilhamento do Tailscale**, mandado à parte.

O servidor não fica aberto na internet. Você chega até ele pelo Tailscale, que liga o seu PC ao PC do servidor de
forma privada.

## 1. Tailscale

1. Baixe e instale o Tailscale para Windows: <https://tailscale.com/download>.
2. Crie uma conta grátis e entre com ela no Tailscale.
3. Abra o link de compartilhamento que você recebeu e aceite. O PC do servidor passa a aparecer na sua lista de
   máquinas do Tailscale.
4. Deixe o Tailscale ligado sempre que for usar o Nightjar (ícone na bandeja do Windows, perto do relógio).

O compartilhamento dá acesso só àquela máquina, mais nada da rede de quem te convidou.

## 2. Baixar e instalar o Nightjar

1. Baixe o instalador da versão mais nova: <https://github.com/jpst-dev/nightjar-releases/releases/latest>
   (o arquivo que termina em `-setup.exe`).
2. Abra o instalador.
3. O instalador ainda não tem assinatura digital, então o Windows pode mostrar a tela azul
   "O Windows protegeu o computador". Clique em **Mais informações** e depois em **Executar assim mesmo**.
4. Se o antivírus bloquear o arquivo, não force: fale com quem te convidou.

## 3. Criar a sua conta

1. Abra o Nightjar. Na primeira vez ele abre em **Criar conta**.
2. Preencha com o que veio na mensagem de convite:
   - **Endereço do servidor**
   - **Código de convite**
3. Escolha um **usuário**: de 3 a 32 caracteres, só letras sem acento, números, ponto, hífen ou sublinhado
   (por exemplo `joao`, não `joão`). É o nome que as pessoas usam para te mencionar no chat. Depois você pode
   escolher um nome de exibição com acentos e espaços no seu perfil.
4. Escolha uma **senha** de pelo menos 8 caracteres e repita.
5. Clique em **Criar conta**.

Guarde a senha. Ainda não dá para recuperar a senha pelo app; se esquecer, peça para quem administra o servidor
trocar.

## 4. Testar o microfone

Antes da primeira chamada, abra **Configurações → Voz e áudio** e use **Testar microfone**: o app grava 5 segundos
e toca de volta, já com o tratamento do som. Ali também ficam a escolha do microfone, a sensibilidade e o
"Apertar para falar".

## Atualizações

Quando sair uma versão nova, o Nightjar baixa sozinho e avisa; é só clicar em **Reiniciar e atualizar**. Não precisa
baixar o instalador de novo.

## Problemas comuns

- **"Não foi possível falar com o servidor"**: confira se o Tailscale está ligado e conectado, e se o PC do servidor
  aparece na sua lista de máquinas do Tailscale. O servidor também pode estar desligado; pergunte no grupo.
- **"Convite inválido, usado ou vencido"**: peça um convite novo.
- **"Nome de usuário inválido"**: tire acentos e espaços (veja o passo 3).
- **Fechei a janela e o app sumiu**: ele continua na bandeja do Windows, perto do relógio. Para sair de vez, clique
  com o botão direito no ícone e escolha **Sair**.

## Ajuda

Qualquer dúvida, fale com a pessoa que te convidou.
