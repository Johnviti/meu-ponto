import illustration from '@/assets/desk-illustration.webp';

/** Pessoa em home office com o ponto marcado na tela. Fundo transparente. Só decorativa. */
export function DeskIllustration({ className }: { className?: string }) {
  return (
    <img
      src={illustration}
      alt=""
      width={814}
      height={524}
      draggable={false}
      className={className}
    />
  );
}
