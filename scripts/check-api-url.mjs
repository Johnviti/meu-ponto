// O endereço fica gravado no instalador: sem ele, o app distribuído enviaria a senha para localhost.
const value = process.env.MEUPONTO_API_URL;
if (!value || !URL.canParse(value) || new URL(value).protocol !== 'https:') {
  console.error(
    'Defina MEUPONTO_API_URL com o endereço https:// da API antes de gerar o instalador.\n' +
      'Para um instalador só de teste, que fala com http://localhost:3333, use: pnpm dist:local',
  );
  process.exit(1);
}
