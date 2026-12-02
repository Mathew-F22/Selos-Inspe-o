# Colocar no ar com GitHub Pages + Firebase

O site fica no GitHub Pages (grátis). O login e os dados ficam no Firebase, no plano gratuito Spark. Nada precisa ficar ligado.

## 1. Firebase (cerca de 5 minutos)

1. Abra https://console.firebase.google.com e clique em **Criar um projeto**.
   - Nome sugerido: `selos-inspecao`.
   - Pode desativar o Google Analytics.
2. **Login:** no menu, abra **Criação → Authentication → Vamos começar**. Em *Método de login*, escolha **E-mail/senha**, ative a primeira chave e salve.
   - Ninguém precisa ter e-mail. O app cria um endereço técnico a partir da matrícula.
3. **Banco de dados:** abra **Criação → Firestore Database → Criar banco de dados**.
   - Local: `southamerica-east1 (São Paulo)`.
   - Modo: **produção**.
4. **Regras:** na aba **Regras** do Firestore, apague o texto, cole todo o conteúdo do arquivo `firestore.rules` deste repositório e clique em **Publicar**.
5. **Configuração do app:** clique na engrenagem ao lado de *Visão geral do projeto* e abra **Configurações do projeto**. Em *Seus apps*, clique no ícone **Web `</>`**, dê o apelido `selos` e clique em **Registrar app**. Não marque o Firebase Hosting.
   - Copie o bloco `const firebaseConfig = { ... }` que aparece.
   - Esses valores não são senha: eles ficam visíveis no site e a proteção vem das regras do passo 4.
6. Cole o bloco em `public/js/firebase-config.js`, no lugar de `null`:
   ```js
   export const firebaseConfig = { apiKey: "...", authDomain: "...", projectId: "...", storageBucket: "...", messagingSenderId: "...", appId: "..." };
   ```

## 2. GitHub Pages

1. No repositório, abra **Settings → General → Danger Zone → Change visibility** e escolha **Public**.
   - O GitHub Pages gratuito exige repositório público. O código fica visível, mas os dados não, porque ficam no Firebase.
2. Abra **Settings → Pages** e, em *Build and deployment → Source*, escolha **GitHub Actions**.
3. Cada push na branch `main` publica a pasta `public/` sozinho. Para publicar agora, abra **Actions → Publicar no GitHub Pages → Run workflow**.
4. O link fica assim: `https://SEU-USUARIO.github.io/NOME-DO-REPOSITORIO/`.

## 3. Primeiro acesso

Abra o link **logo depois de publicar**. A tela **Criar gestor** aparece uma única vez, e quem preencher primeiro vira o gestor principal. Depois disso:

1. Em **Inspetores**, cadastre cada colaborador com nome, matrícula, número de inspetor e uma senha. Se deixar a senha em branco, o app gera uma senha provisória.
2. Em **Parâmetros**, confira a margem de segurança, as cartelas e as bobinas.
3. Mande o link para a equipe. Para instalar no celular:
   - Android: Chrome → ⋮ → **Instalar app**
   - iPhone: Safari → Compartilhar → **Adicionar à Tela de Início**

## Quando as regras mudarem

Sempre que o arquivo `firestore.rules` for atualizado, abra **Firestore Database → Regras**, apague o texto, cole o conteúdo novo e clique em **Publicar**. Sem isso o site novo funciona com as regras antigas e algumas ações (por exemplo, as do ADM) são recusadas.

## Limites do plano gratuito

O plano Spark permite 50 mil leituras e 20 mil gravações por dia. Uma equipe de cerca de 20 pessoas usa uma pequena fração disso. O app só lê o que mudou, graças à sincronização em tempo real e ao cache no aparelho.

## Senhas

- **Redefinir senha:** o gestor gera uma provisória e a senha antiga deixa de funcionar na hora.
- **Excluir colaborador:** o acesso é cortado imediatamente.
- **Tentativas erradas:** o Firebase bloqueia sozinho quem erra a senha muitas vezes seguidas.
