import { DeskPerson } from './desk-person';

/** Ilustração própria: pessoa em home office com o cartão de ponto na tela. Só decorativa. */
export function DeskIllustration({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 340 220" className={className} aria-hidden>
      <circle cx="196" cy="112" r="96" fill="#dcd8fa" />
      {/* relógio de parede */}
      <circle cx="74" cy="52" r="25" fill="#fff" />
      <circle cx="74" cy="52" r="25" fill="none" stroke="#12172d" strokeWidth="4" />
      <path
        d="M74 37v15l10 7"
        fill="none"
        stroke="#3366ff"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* quadros */}
      <rect x="276" y="40" width="38" height="48" rx="5" fill="#fff" />
      <path d="M283 78l9-13 7 8 5-6 6 11z" fill="#b9c6ff" />
      <circle cx="303" cy="54" r="4" fill="#f0b429" />
      <DeskPerson transform="translate(194 74) scale(0.4)" />
      {/* notebook */}
      <rect x="150" y="167" width="88" height="36" rx="6" fill="#12172d" />
      <rect x="155" y="172" width="78" height="28" rx="3" fill="#2a3152" />
      <circle cx="194" cy="185" r="9" fill="#2bb58a" />
      <path
        d="M189 185l3.5 3.5 6-7"
        fill="none"
        stroke="#fff"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M134 201h120l6 7H128z" fill="#454d73" />
      {/* planta */}
      <path d="M292 176c-22-10-25-30-19-46 15 8 21 24 19 46z" fill="#0f9d8a" />
      <path d="M292 176c0-26 10-41 27-46 4 19-5 38-27 46z" fill="#2bb58a" />
      <path d="M292 178c-5-28-3-48 2-62 9 17 9 40-2 62z" fill="#0a6b4d" />
      <path d="M275 174h35l-5 34h-25z" fill="#fff" />
      {/* caneca e cartão */}
      <path d="M80 182h26v18a8 8 0 0 1-8 8H88a8 8 0 0 1-8-8z" fill="#f0b429" />
      <path d="M106 187h4a7 7 0 0 1 0 14h-4" fill="none" stroke="#f0b429" strokeWidth="4" />
      <path
        d="M90 175c-3-5 3-7 0-12M98 175c-3-5 3-7 0-12"
        fill="none"
        stroke="#a79ff0"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path d="M22 200h46v8H22z" fill="#8b5cf6" />
      <path d="M27 192h38v8H27z" fill="#b9c6ff" />
      <rect x="6" y="208" width="328" height="6" rx="3" fill="#a79ff0" />
    </svg>
  );
}
