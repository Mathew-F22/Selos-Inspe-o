# Rodar o Selos de Inspeção numa máquina da planta

A máquina precisa ficar **ligada o tempo todo**, sem entrar em suspensão. Qualquer PC com Windows 10/11 ou Linux serve, e o sistema é leve.

## 1. Instalar o Node.js (uma vez)

1. Baixe o **Node.js 22 LTS** em https://nodejs.org (botão "LTS") e instale com as opções padrão.
2. Para conferir, abra o **Prompt de Comando** e digite `node --version`. Deve aparecer `v22.` seguido de um número de 22.5 ou maior.

## 2. Copiar o sistema

1. No GitHub, abra o repositório **Mathew-F22/Selos-Inspe-o**, clique em **Code → Download ZIP** e extraia em `C:\SelosInspecao`.
   - A pasta deve ficar assim: `C:\SelosInspecao\server.js`, `C:\SelosInspecao\public\`, `C:\SelosInspecao\maquina\`...
2. Dê dois cliques em `C:\SelosInspecao\maquina\iniciar-windows.bat`. Uma janela preta abre e fica aberta: é o servidor rodando.
3. Na própria máquina, abra o navegador em **http://localhost:3000**.
4. Entre com a matrícula `admin` e a senha `admin123`. O sistema obriga a criar uma senha nova. Depois cadastre os gestores e os inspetores.

Os dados ficam em `C:\SelosInspecao\dados\selos.db`. Todo dia o sistema salva uma cópia em `dados\backups` e guarda os últimos 30 dias. Vale copiar essa pasta de vez em quando para um drive da rede.

## 3. Ligar sozinho quando o Windows iniciar

1. Abra o **Agendador de Tarefas** e clique em **Criar Tarefa...** (não use a opção "básica").
2. Na aba **Geral**:
   - nome `Selos de Inspeção`
   - marque **Executar estando o usuário conectado ou não**
   - marque **Executar com privilégios mais altos**
3. Na aba **Disparadores**, clique em **Novo...** e escolha **Ao inicializar**.
4. Na aba **Ações**, clique em **Novo...**:
   - Programa: `C:\SelosInspecao\maquina\iniciar-windows.bat`
   - Iniciar em: `C:\SelosInspecao`
5. Na aba **Configurações**, desmarque **Interromper a tarefa se ela for executada por mais de...**
6. Em **Configurações do Windows → Sistema → Energia**, coloque **Suspender: Nunca**.

## 4. O link para os colaboradores

### Opção A: só dentro da rede da empresa (Wi-Fi da fábrica)

- Quando o servidor inicia, ele mostra o endereço, por exemplo `http://10.20.30.40:3000`. Esse é o link.
- Peça à TI um **IP fixo** para a máquina, para o link não mudar.
- Na primeira vez, o Windows pergunta sobre o **Firewall**: permita o Node.js em **redes privadas e de domínio**. Se não perguntar, a TI libera a porta TCP 3000.
- O celular precisa estar no Wi-Fi da empresa.
- Nesse modo, sem HTTPS, o atalho na tela inicial funciona, mas abre como um site, não como app instalado.

### Opção B: link HTTPS que funciona em qualquer lugar (inclusive no 4G)

Use o **Tailscale Funnel**, que é gratuito e dá um endereço fixo com HTTPS.

1. Instale o Tailscale em https://tailscale.com/download na máquina e entre com uma conta (Google ou Microsoft).
2. No painel do Tailscale (https://login.tailscale.com/admin), ative **HTTPS** em *DNS → HTTPS Certificates* e ative o **Funnel** em *Access controls*. O próprio painel oferece o botão para isso.
3. No Prompt de Comando, como administrador, rode:
   ```
   tailscale funnel --bg 3000
   ```
4. O comando mostra o link, algo como `https://nome-da-maquina.seu-tailnet.ts.net`. **Esse é o link oficial.** Ele não muda e volta sozinho quando a máquina reinicia.

Com HTTPS, o celular oferece **Instalar app**:
- Android: Chrome → ⋮ → Instalar app
- iPhone: Safari → Compartilhar → Adicionar à Tela de Início

**Antes de abrir o sistema para a internet, confirme com a TI da empresa se isso é permitido.**

## 5. Atualizar o sistema

1. Baixe o ZIP novo do GitHub.
2. Feche a janela do servidor.
3. Substitua todos os arquivos, **menos a pasta `dados`**.
4. Rode o `iniciar-windows.bat` de novo, ou reinicie a máquina.

## Linux (alternativa)

1. Instale o Node 22.
2. Copie a pasta para `/opt/selos-inspecao`.
3. Crie o usuário `selos` e ajuste o arquivo `maquina/selos.service`.
4. Rode:
   ```
   sudo cp maquina/selos.service /etc/systemd/system/
   sudo systemctl enable --now selos
   ```
   O Tailscale Funnel funciona igual: `sudo tailscale funnel --bg 3000`.
