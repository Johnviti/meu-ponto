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

## 3. Empresa e primeiras pessoas

No computador de quem administra, crie `.env.producao` na raiz do projeto (o git ignora) só com:

```
DATABASE_URL=postgresql://...
```

E rode os comandos com ele:

```powershell
pnpm build
function admin { node --env-file=.env.producao apps/api/dist/admin/cli.js @args }
admin company:set --name "Empresa" --document "00.000.000/0001-00" --address "Rua, 100"
```

Quem bate ponto precisa de conta e jornada; gestor e RH, também do papel:

```powershell
admin user:create --name "Nome Sobrenome" --username nome.sobrenome --registration 001 --admission 2026-01-05
admin schedule:set --username nome.sobrenome --from 2026-01-05 --start 08:00 --break-start 12:00 --break-end 13:00 --end 17:00
admin user:set-roles --username nome.sobrenome --roles hr,manager
admin user:set-manager --username outra.pessoa --manager nome.sobrenome
```

Quem só acompanha a equipe, sem bater ponto, leva `--no-clock` no `user:create` e não tem jornada.

Cada `user:create` mostra **uma vez** a senha inicial. Entregue só à própria pessoa, por um canal privado. No primeiro
acesso o aplicativo obriga a criar outra. Se ela esquecer: `admin user:reset-password --username nome.sobrenome`.

Não ponha esse endereço no `.env` comum: o ambiente de desenvolvimento passaria a gravar no banco oficial.

## 4. Instalador

```powershell
$env:MEUPONTO_API_URL = 'https://<serviço>.onrender.com'
pnpm run dist
```

## Cópia do banco central

O Neon gratuito só volta 6 horas no tempo. Uma vez por semana, com o Docker aberto, em uma pasta segura **fora do
repositório**:

```powershell
docker run --rm --env-file C:\caminho\do\projeto\.env.producao -v "${PWD}:/copia" postgres:18 sh -c 'pg_dump "$DATABASE_URL" -Fc -f /copia/meu-ponto.dump'
```

A versão da imagem precisa ser igual ou maior que a do banco. O arquivo tem dados pessoais: guarde como tal.
