# Hospedagem gratuita: Render e Neon

Para começar com até 5 pessoas. A API fica no Render (plano Free) e o PostgreSQL no Neon (plano Free). O aplicativo
Windows não é hospedado: cada um instala no próprio computador.

## O que esperar do plano gratuito

- O Render desliga a API depois de 15 minutos sem uso e leva perto de um minuto para religar. Marcar o ponto não espera:
  a marcação é gravada no computador e enviada quando a API responder. Só o login e as telas de gestor e RH esperariam,
  e por isso o aplicativo acorda a API ao abrir (inclusive com o Windows) e a mantém acordada enquanto alguém usa o
  computador. A senha só é pedida no primeiro acesso de cada computador, depois de **Sair da conta** ou após 60 dias
  sem uso.
- As 750 horas grátis do Render são da conta inteira e se dividem entre todos os serviços gratuitos dela. Mantida
  acordada só no horário de trabalho, a API gasta perto de 220 por mês.
- O Neon dorme depois de 5 minutos sem consultas e conta as horas acordado. Por isso `GET /health` não consulta o banco e
  o aplicativo, sem nada para enviar, só busca novidades a cada 15 minutos e com alguém no computador.
- Se a cota do mês acabar, a sincronização para até o mês seguinte. O ponto continua funcionando e guardado em cada
  computador.
- Não há garantia de disponibilidade nem cópia de segurança longa. Para uso oficial, passe os dois para um plano pago;
  nada muda no aplicativo.

## 1. Banco (Neon)

1. Crie um projeto em **AWS US East 1 (N. Virginia)**, a mesma região do Render, com a versão mais nova do PostgreSQL.
2. Em **Connect**, desligue _Connection pooling_ e copie o endereço (`postgresql://...`). Ele contém a senha: não mande
   por e-mail nem conversa, e não grave no repositório.

## 2. API (Render)

1. **New > Blueprint** e escolha este repositório. O Render lê o [render.yaml](../render.yaml).
2. Cole o endereço do Neon em `DATABASE_URL`, trocando `sslmode=require` por `sslmode=verify-full`. O segredo dos tokens
   (`JWT_SECRET`) é gerado lá e não precisa ser copiado.
3. Ao terminar, abra `https://<serviço>.onrender.com/health/database`. A resposta certa é `{"status":"ok"}`. As tabelas
   são criadas na primeira partida.

Cada envio para `main` que mexa na API publica uma versão nova, desde que o Render tenha acesso ao repositório pelo
aplicativo dele no GitHub (**Configure account**). Com o repositório ligado só pelo endereço público, o Render não é
avisado: publique em **Manual Deploy > Deploy latest commit**. Publique a API antes de distribuir um instalador novo.

## 3. Primeira pessoa do RH

No computador de quem administra, crie `.env.producao` na raiz do projeto (o git ignora) só com:

```
DATABASE_URL=postgresql://...
```

E crie a primeira conta:

```powershell
pnpm build
node --env-file=.env.producao apps/api/dist/admin/cli.js setup:hr --name "Nome Sobrenome" --username nome.sobrenome --password-file acesso-inicial.txt
```

O arquivo recebe o usuário e a senha inicial, que não aparecem em mais nenhum lugar. Entregue só à própria pessoa, por um
canal privado, e apague o arquivo.

O resto é feito por ela no aplicativo, que guia o primeiro acesso: criar a própria senha, dados da empresa, o próprio
cadastro e jornada, e as outras pessoas em **RH > Pessoas**, com a senha inicial de cada uma. O próprio cadastro só pode ser
mudado pela pessoa até a primeira marcação; depois, por outra do RH ou pela linha de comando.

Se quem cuida do RH esquecer a senha e não houver outra pessoa do RH: `user:reset-password --username nome.sobrenome`.

Não ponha esse endereço no `.env` comum: o ambiente de desenvolvimento passaria a gravar no banco oficial.

## 4. Instalador

```powershell
$env:MEUPONTO_API_URL = 'https://<serviço>.onrender.com'
pnpm run dist
```

O instalador não tem assinatura digital. Por isso o Windows avisa que o editor é desconhecido: a pessoa clica em **Mais
informações > Executar assim mesmo**. O aviso só some com um certificado de código, que é pago.

O aplicativo abre com o Windows, escondido na bandeja. Cada pessoa pode desligar isso em **Preferências**.

## 5. Publicar uma versão do aplicativo

A partir da 0.2.0 o aplicativo se atualiza sozinho: procura versão nova ao abrir e a cada 6 horas, baixa e mostra
**Atualizar agora**. Sem o clique, ela entra quando o aplicativo for encerrado ou quando ele estiver escondido e ninguém
estiver usando o computador. Quem tem a 0.1.0 precisa instalar a 0.2.0 à mão, uma vez.

1. Se a API mudou, publique-a primeiro.
2. Suba a versão, igual nos dois arquivos: `package.json` e `apps/desktop/package.json`. Ela precisa ser maior que a
   anterior.
3. Gere o instalador com `MEUPONTO_API_URL`, como na etapa 4.
4. No GitHub, crie uma Release com a tag `vX.Y.Z` e envie estes três arquivos de `apps/desktop/release`, sem mudar os
   nomes, mais uma cópia do instalador chamada `Meu-Ponto-Setup.exe`:
   - `Meu-Ponto-Setup-X.Y.Z.exe`
   - `Meu-Ponto-Setup-X.Y.Z.exe.blockmap`
   - `latest.yml`
   - `Meu-Ponto-Setup.exe` (mantém o link de download abaixo)
5. Publique como **Latest release**. Rascunho e _pre-release_ não chegam a ninguém.
6. Abra `https://<serviço>.onrender.com/updates/latest.yml`: deve baixar um arquivo com a versão nova.

Link para quem vai instalar, sempre com a versão mais recente:
<https://github.com/Johnviti/meu-ponto/releases/latest/download/Meu-Ponto-Setup.exe>

Os arquivos precisam ser da mesma geração. Se o instalador não bater com o `latest.yml`, o aplicativo recusa a
atualização e continua na versão atual.

O `.blockmap` permite baixar só o que mudou. Enviar também o da versão anterior é opcional e deixa menor a primeira
atualização de cada computador.

### De onde as versões vêm

O aplicativo só conhece a API, em `/updates`. Ela redireciona para `UPDATES_URL`; sem essa variável, vale o endereço das
Releases deste repositório, definido em [config.ts](../apps/api/src/config.ts).

Se este repositório ficar privado, os computadores deixam de conseguir baixar. Nesse caso:

1. Crie um repositório público só para os instaladores, sem código, e publique as Releases nele.
2. No Render, em **Environment**, defina `UPDATES_URL` como
   `https://github.com/<conta>/<repositório>/releases/latest/download`.

Não é preciso reinstalar nada.

## Cópia do banco central

O Neon gratuito só volta 6 horas no tempo. Uma vez por semana, com o Docker aberto, em uma pasta segura **fora do
repositório**:

```powershell
docker run --rm --env-file C:\caminho\do\projeto\.env.producao -v "${PWD}:/copia" postgres:18 sh -c 'pg_dump "$DATABASE_URL" -Fc -f /copia/meu-ponto.dump'
```

A versão da imagem precisa ser igual ou maior que a do banco. O arquivo tem dados pessoais: guarde como tal.

## Microsoft Store

A Store assina o pacote, o que evita o aviso de editor desconhecido, e passa a distribuir as atualizações.

1. No Partner Center, reserve o nome em um produto **Aplicativo MSIX ou PWA**.
2. Copie os três valores de **Identidade do produto** para
   [electron-builder.store.yml](../apps/desktop/electron-builder.store.yml).
3. Gere o pacote em `apps/desktop/release-store`:

   ```powershell
   $env:MEUPONTO_API_URL = 'https://<serviço>.onrender.com'
   pnpm run dist:store
   ```

4. Envie o `.appx` pelo Partner Center. Textos em [loja/ficha.md](loja/ficha.md) e
   [política de privacidade](loja/privacidade.md).

A cada versão, suba o número antes: a Store recusa pacote repetido e versão começando em 0.

Diferenças da versão da Store: não usa as Releases do GitHub, e a inicialização com o Windows é declarada em
[appxmanifest.xml](../apps/desktop/resources/installer/appxmanifest.xml). Com a opção desligada em **Preferências**, o
aplicativo abre e fecha em seguida.
