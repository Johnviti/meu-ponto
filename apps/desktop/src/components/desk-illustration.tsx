import standard from '@/assets/desk-illustration.webp';
import second from '@/assets/desk-illustration-2.webp';
import third from '@/assets/desk-illustration-3.webp';

const STANDARD = { src: standard, width: 814, height: 524 };
/** Quem tem o próprio desenho. A chave é um resumo do usuário: o código não expõe os nomes. */
const PERSONAL: Record<string, typeof STANDARD> = {
  '9b1f5f69': { src: second, width: 900, height: 706 },
  '9bd13a35': { src: third, width: 900, height: 706 },
};

/** FNV-1a de 32 bits; não protege nada, só evita escrever o usuário aqui. */
function keyOf(username: string): string {
  let hash = 0x811c9dc5;
  for (const char of username) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0;
  return hash.toString(16);
}

interface DeskIllustrationProps {
  /** Quem está conectado; sem ele, o desenho padrão. */
  username?: string;
  className?: string;
}

/** Pessoa em home office com o ponto marcado na tela. Fundo transparente. Só decorativa. */
export function DeskIllustration({ username = '', className }: DeskIllustrationProps) {
  const image = PERSONAL[keyOf(username)] ?? STANDARD;
  return <img {...image} alt="" draggable={false} className={className} />;
}
