# Selos de Inspeção · Electrolux Group

Sistema para os colaboradores pedirem selos de inspeção (adesivo verde redondo com o número do inspetor) em **cartelas**, com workflow de aprovação do gestor, ordem de impressão em **bobinas** e projeção matemática do estoque de cada inspetor.

- **App web instalável (PWA):** abre no navegador do celular e pode ser adicionado à tela inicial (Android e iPhone), sem loja de aplicativos.
- **Login por matrícula e senha.** Nenhum e-mail é pedido. O gestor cadastra o colaborador (número de inspetor, nome, matrícula e senha).
- **Zero dependências:** Node.js 22+ com o SQLite embutido (`node:sqlite`). Não tem `npm install`.

## Unidades

- Pedido em **cartelas** (padrão 500 selos por cartela, ajustável em Parâmetros).
- Material em **bobinas** de 15.000 selos (= 30 cartelas no padrão).

## Perfis

**Requerente (inspetor)**
- Estoque atual estimado, data de reimpressão (com margem de segurança) e data em que os selos acabam
- Só pode pedir pelo fluxo normal quando o estoque atinge a margem de segurança e não há outro pedido em andamento; antes disso o app mostra a mensagem e o dia em que poderá pedir
- **Solicitação extraordinária (emergência)** a qualquer momento, com justificativa obrigatória
- Pedido registra data e hora, quem pediu e se é emergencial
- Avisos: aprovado ou recusado, com o motivo escrito pelo gestor
- Acompanhamento (Enviada → Aprovada → Impressão → Pronta → Entregue), confirmação de recebimento, contagem de estoque, calculadora

**ADM**
- Cadastra inspetores, que entram automaticamente no time dele
- Vê e gere **só o próprio time**: aprovações, produção, levantamento, contagens, senhas e exclusões
- Não cria outros ADMs, não vê outros times e não altera Parâmetros nem Auditoria
- Calculadora com a divisão de bobinas entre os inspetores do time

**Gestor (acesso total)**
- Vê todas as pessoas, agrupadas por time (cada ADM e "Direto com o gestor"), e faz tudo o que o ADM faz
- Aba **ADMs**: cria, edita e exclui ADMs e gestores, vê o time de cada ADM e move inspetores entre times. Ao excluir um ADM, o time passa para o gestor

- Painel: pendências, bobinas no workflow, bobinas necessárias, entregas do mês, previsão semanal, quem está na margem e reimpressões dos próximos 14 dias
- Aprovações: emergenciais primeiro com a justificativa, aprovar, ajustar, recusar com motivo (vira aviso para o inspetor), aprovação em lote
- Produção: ordem de impressão em cartelas e bobinas, etapas até a entrega (a entrega entra no levantamento sozinha)
- **Levantamento de entregas** por colaborador: total entregue em cartelas, selos e bobinas, e registro de entregas feitas fora do sistema
- Histórico com data e hora, solicitante, emergencial, decisão, filtros e CSV
- Inspetores: cadastro com número, nome, matrícula, turno (1º, 2º ou 3º Turno), time e senha; redefinir ou definir senha; excluir; mapa de números
- **Exclusão de registros** de teste ou errados (pedidos, entregas e contagens), sempre confirmada com a senha de login de quem está excluindo
- **Calculadora** de cenários (inspetores, takt, tempo de operação, rodízio, postos por dia, período, cartela, bobina, margem)
- **Distribuir bobinas:** informe quantas bobinas há em mãos e o app divide em cartelas por inspetor (por consumo, partes iguais ou menor estoque primeiro), com a cobertura em dias antes e depois
- Parâmetros (incluindo a margem de segurança em dias, selos ou % da bobina), backup em JSON e auditoria

## Cálculos

| Item | Fórmula |
|---|---|
| Produtos por hora em cada posto | mín(takt 240/h, 3600 ÷ tempo de operação 15 s) = 240 |
| Selos por posto | produtos/h × rodízio (1 h) × selos por produto |
| Selos por inspetor por dia | postos no dia (1 a 3, média 2) × selos por posto = 480 (240 a 720) |
| Consumo usado | Média exponencial das taxas observadas (contagens e entregas), puxada para o modelo acima quando há pouco histórico e limitada ao máximo físico (3 postos) |
| Estoque estimado | Última contagem + entregas posteriores − consumo × dias úteis decorridos |
| Margem de segurança | definida pelo gestor: dias de consumo, selos fixos ou % da bobina |
| Ponto de reimpressão | consumo × prazo de entrega + margem |
| Data de reimpressão / fim | dias úteis até o estoque chegar ao ponto de reimpressão / a zero |
| Sugestão | consumo × (prazo + cobertura) + margem − estoque, em cartelas inteiras |
| Bobinas necessárias | selos pendentes + aprovados ainda não impressos ÷ 15.000, arredondado para cima |
| Previsão semanal | Holt nas semanas fechadas, combinada 50/50 com o consumo somado dos inspetores, faixa de 80% |

## Rodar localmente

```bash
node --version        # precisa ser 22.5 ou mais novo
npm start             # base vazia: entra com matrícula "admin" e senha "admin123" (troca obrigatória)
npm run demo          # base de demonstração: gestor 1001/gestor123, inspetor 2001/selo123
```

Abra `http://localhost:3000`. Os dados ficam em `./data/selos.db` (mude com a variável `DATA_DIR`).

## Colocar no ar: GitHub Pages + Firebase (recomendado)

Passo a passo em [`CONFIGURAR-FIREBASE.md`](CONFIGURAR-FIREBASE.md). Com `public/js/firebase-config.js` preenchido, o app usa Firebase Auth (login por matrícula) e Firestore, com as regras de `firestore.rules`. O workflow `.github/workflows/pages.yml` publica a pasta `public/` a cada push. Sem configuração, o mesmo código funciona com o servidor Node abaixo ou em modo demonstração.

## Rodar numa máquina da planta

Passo a passo em [`maquina/COMO-INSTALAR.md`](maquina/COMO-INSTALAR.md): Node.js 22, `maquina/iniciar-windows.bat` (ou `maquina/selos.service` no Linux), início automático, link na rede interna ou HTTPS pelo Tailscale Funnel. O servidor faz backup diário em `dados/backups`.

## Publicar no Railway (alternativa)

1. Crie um repositório no GitHub com o conteúdo desta pasta.
2. No Railway: **New Project → Deploy from GitHub repo** e escolha o repositório. O `Dockerfile` e o `railway.json` já estão prontos.
3. No serviço criado: **Settings → Volumes → New Volume**, com *mount path* `/data`. **Sem o volume, os dados se perdem a cada deploy.**
4. **Settings → Networking → Generate Domain** para ter o endereço HTTPS.
5. Acesse o endereço, entre com `admin` / `admin123`, crie sua senha, cadastre os gestores e inspetores.
6. Mande o link para os colaboradores. No celular: Chrome → menu ⋮ → **Instalar app**; iPhone: Safari → Compartilhar → **Adicionar à Tela de Início**.

Variáveis opcionais: `ADMIN_PASSWORD` (senha inicial do `admin`, em vez de `admin123`), `PORT` (o Railway define sozinho), `DATA_DIR` (padrão `/data`; com volume no Railway o caminho do volume é usado automaticamente), `SEED_DEMO=1` para iniciar com dados de exemplo.

Para conferir se o volume está ativo, abra `https://SEU-ENDERECO/api/health`: deve aparecer `"persistent":true`.

**Render:** o `render.yaml` também funciona, mas o disco persistente do Render só existe no plano pago. No plano grátis os dados somem quando o serviço reinicia.

## Segurança

- Senhas com PBKDF2-SHA256 (120 mil iterações) e sal individual
- Sessão por token aleatório de 192 bits, válida por 90 dias no aparelho; redefinir a senha derruba todas as sessões do usuário
- Bloqueio de 10 minutos após 5 senhas erradas; limite de tentativas de login por IP
- Requerente só enxerga os próprios pedidos; toda ação de gestor é checada no servidor e registrada na auditoria

## Marca

Cores do brand book (Electrolux Blue `#041E41`, Mystic `#EAEEF2`, branco). A fonte proprietária Electrolux Sans não pode ser redistribuída, então o app usa a fonte do sistema (SF Pro no iPhone/Mac) com Inter como alternativa. Se a TI tiver os arquivos licenciados, basta declarar o `@font-face` no topo de `public/css/app.css` e colocar `"Electrolux Sans"` no início de `--font`.

## Estrutura

```
server.js                  servidor HTTP + SQLite + API (/api/rpc)
public/index.html          app
public/js/app.js           telas do requerente e do gestor
public/js/ui.js            janelas estilo macOS/iOS, gráficos SVG, selo
public/js/api.js           conexão com o servidor (ou modo demonstração local)
public/js/core/service.js  regras de negócio, permissões, dados de exemplo
public/js/core/analytics.js cálculos de estoque e previsão
public/sw.js, manifest     PWA (instalação e funcionamento offline do app)
```
