# Meu Ponto Certo

Aplicativo Windows de controle de ponto para home office. Funciona sem internet, sincroniza com o servidor quando a
conexão volta e, a cada mês, o colaborador confere e assina o próprio cartão de ponto. Gestores e RH usam o mesmo
aplicativo, com visões próprias: **Minha equipe** e **RH**.

Versão atual: **1.1.0**. O RH cadastra feriados, férias, folgas,
abonos de horas e afastamentos em **RH > Calendário**; quem aprova uma justificativa escolhe abonar ou descontar. O
aplicativo abre com o Windows (dá para desligar em Preferências) e se atualiza sozinho.

## Rodar em desenvolvimento

Precisa de Node 22.13 ou mais novo. Não precisa instalar o PostgreSQL: sem `DATABASE_URL`, a API usa um banco embutido.
Se não tiver o pnpm, troque `pnpm` por `npx pnpm@12.31.0`.

```powershell
pnpm install
pnpm build
pnpm --filter @meuponto/api admin seed:demo
pnpm dev:api
```

Em outro terminal:

```powershell
pnpm dev:desktop
```

Entre com `demo` (colaboradora), `gestor` ou `rh`. A senha e o restante da
equipe de demonstração estão em [docs/api.md](docs/api.md).

## Verificar

```powershell
pnpm typecheck
pnpm lint
pnpm test
pnpm build
node scripts/e2e.mjs
node scripts/e2e-setup.mjs
```

Os dois últimos abrem o aplicativo de verdade contra a API. O primeiro percorre o fluxo da seção 12 da especificação: marcar com e sem
internet, fechar e reabrir, assinar o cartão, reconectar, conferir o banco central e decidir pedidos como gestor e RH. O
segundo faz a implantação do zero: a primeira pessoa do RH cadastra a empresa, a si mesma e a equipe pelo aplicativo.

## Gerar o instalador

O endereço do servidor é gravado no pacote:

```powershell
$env:MEUPONTO_API_URL = 'https://ponto.suaempresa.com.br'
pnpm run dist
```

Sem esse endereço a geração é recusada. Para testar só nesta máquina, com a API em `localhost:3333`, use
`pnpm dist:local`. O instalador sai em `apps/desktop/release`; distribua apenas o arquivo `Meu-Ponto-Setup-*.exe`.

Para quem já tem o aplicativo, a versão nova chega sozinha depois de
[publicada](docs/hospedagem.md#5-publicar-uma-versão-do-aplicativo).

## Colocar em produção

Para começar sem custo, com até 5 pessoas: [Render e Neon, passo a passo](docs/hospedagem.md). Em servidor próprio:

1. Suba um PostgreSQL e a API com `NODE_ENV=production`, `DATABASE_URL` e `JWT_SECRET` (veja `.env.example`), atrás de
   um proxy HTTPS. As migrations rodam na partida.
2. Crie a primeira pessoa do RH com `setup:hr`. Ela cadastra empresa, pessoas, jornadas, feriados e equipes pelo
   aplicativo. Os outros comandos estão em `pnpm --filter @meuponto/api admin help`.
3. Defina `UPDATES_URL` se as versões do aplicativo não vierem das Releases deste repositório.
4. Gere o instalador com o endereço do servidor e distribua.

Antes do uso oficial: assinar o instalador com certificado de código, e validar com o jurídico o enquadramento na
Portaria MTP 671/2021 e na LGPD. A assinatura do cartão é eletrônica simples (senha + hash), não ICP-Brasil.

## Documentação

- [Arquitetura, sincronização e assinatura](docs/architecture.md)
- [API e comandos administrativos](docs/api.md)
- [Banco local e cópias de segurança](docs/database.md)
- [Hospedagem gratuita](docs/hospedagem.md)
